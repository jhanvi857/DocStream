package image

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"docstream/internal/auth"
	"docstream/internal/document"
	"docstream/internal/storage"
	pkgErrors "docstream/pkg/errors"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	MaxImageSizeBytes = 5 * 1024 * 1024 // 5 MB
	DefaultSignedTTL  = 24 * time.Hour
)

// Handler serves permission-gated image upload, signing, and retrieval endpoints.
type Handler struct {
	pool          *pgxpool.Pool
	docService    document.Service
	store         storage.ObjectStore
	signingSecret []byte
}

// NewHandler creates an image Handler.
func NewHandler(pool *pgxpool.Pool, docService document.Service, store storage.ObjectStore, signingSecret string) *Handler {
	return &Handler{
		pool:          pool,
		docService:    docService,
		store:         store,
		signingSecret: []byte(signingSecret),
	}
}

type uploadResponse struct {
	ID        string `json:"id"`
	URL       string `json:"url"`
	ExpiresAt int64  `json:"expires_at"`
}

// Upload handles POST /documents/{id}/images (owner/editor only, <=5MB, png/jpg/webp).
func (h *Handler) Upload(w http.ResponseWriter, r *http.Request) {
	userID, ok := auth.GetUserIDFromContext(r.Context())
	if !ok {
		pkgErrors.NewUnauthorizedError("unauthorized").WriteJSON(w)
		return
	}

	docID := chi.URLParam(r, "id")
	if docID == "" {
		pkgErrors.NewValidationError("missing document id").WriteJSON(w)
		return
	}

	doc, err := h.docService.GetByID(r.Context(), docID, userID)
	if err != nil {
		if strings.Contains(err.Error(), "forbidden") {
			pkgErrors.NewForbiddenError(err.Error()).WriteJSON(w)
			return
		}
		if strings.Contains(err.Error(), "not found") {
			pkgErrors.NewNotFoundError(err.Error()).WriteJSON(w)
			return
		}
		pkgErrors.NewInternalError(err.Error()).WriteJSON(w)
		return
	}
	if doc.UserRole != string(document.RoleOwner) && doc.UserRole != string(document.RoleEditor) {
		pkgErrors.NewForbiddenError("forbidden: viewer cannot upload images").WriteJSON(w)
		return
	}

	// Enforce 5MB limit + small multipart overhead
	r.Body = http.MaxBytesReader(w, r.Body, MaxImageSizeBytes+64*1024)
	if err := r.ParseMultipartForm(MaxImageSizeBytes + 64*1024); err != nil {
		pkgErrors.NewValidationError("image exceeds 5MB limit or invalid multipart body").WriteJSON(w)
		return
	}

	file, _, err := r.FormFile("file")
	if err != nil {
		pkgErrors.NewValidationError("missing file field").WriteJSON(w)
		return
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, MaxImageSizeBytes+1))
	if err != nil {
		pkgErrors.NewValidationError("failed to read uploaded file").WriteJSON(w)
		return
	}
	if len(data) == 0 {
		pkgErrors.NewValidationError("empty image file").WriteJSON(w)
		return
	}
	if len(data) > MaxImageSizeBytes {
		pkgErrors.NewValidationError("image exceeds 5MB maximum size").WriteJSON(w)
		return
	}

	contentType, ext, valid := detectAllowedImageType(data)
	if !valid {
		pkgErrors.NewValidationError("unsupported image type: only png, jpg, and webp are allowed").WriteJSON(w)
		return
	}

	imageID := uuid.New().String()
	objectKey := fmt.Sprintf("docs/%s/%s.%s", docID, imageID, ext)

	if err := h.store.PutObject(r.Context(), objectKey, contentType, data); err != nil {
		pkgErrors.NewInternalError(fmt.Sprintf("failed to store image: %v", err)).WriteJSON(w)
		return
	}

	if err := h.saveMetadata(r.Context(), imageID, docID, userID, objectKey, contentType, int64(len(data))); err != nil {
		cleanupCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if cleanupErr := h.store.DeleteObject(cleanupCtx, objectKey); cleanupErr != nil {
			slog.Error("failed to clean up orphaned image", "key", objectKey, "error", cleanupErr)
		}
		pkgErrors.NewInternalError("failed to record image metadata").WriteJSON(w)
		return
	}

	expiresAt := time.Now().Add(DefaultSignedTTL).Unix()
	signedURL := h.buildSignedPath(docID, imageID, expiresAt)

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(uploadResponse{
		ID:        imageID,
		URL:       signedURL,
		ExpiresAt: expiresAt,
	})
}

// Get handles GET /documents/{id}/images/{imageID}?expires=...&sig=...
// Enforces HMAC-SHA256 signed URL verification so private images cannot be accessed without a valid signature.
func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	docID := chi.URLParam(r, "id")
	imageID := chi.URLParam(r, "imageID")
	if docID == "" || imageID == "" {
		pkgErrors.NewValidationError("missing document or image id").WriteJSON(w)
		return
	}

	expiresStr := r.URL.Query().Get("expires")
	sig := r.URL.Query().Get("sig")
	if !h.verifySignature(docID, imageID, expiresStr, sig) {
		pkgErrors.NewForbiddenError("invalid or expired image signature").WriteJSON(w)
		return
	}

	objectKey, contentType, err := h.lookupMetadata(r.Context(), imageID, docID)
	if err != nil {
		pkgErrors.NewNotFoundError("image not found").WriteJSON(w)
		return
	}

	data, storedCT, err := h.store.GetObject(r.Context(), objectKey)
	if err != nil {
		if os.IsNotExist(err) {
			pkgErrors.NewNotFoundError("image object not found").WriteJSON(w)
			return
		}
		pkgErrors.NewInternalError("failed to retrieve image").WriteJSON(w)
		return
	}

	if contentType == "" {
		contentType = storedCT
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "private, max-age=300")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

// Sign handles POST /documents/{id}/images/{imageID}/sign for authorized document viewers/editors.
func (h *Handler) Sign(w http.ResponseWriter, r *http.Request) {
	userID, _ := auth.GetUserIDFromContext(r.Context())
	docID := chi.URLParam(r, "id")
	imageID := chi.URLParam(r, "imageID")
	if docID == "" || imageID == "" {
		pkgErrors.NewValidationError("missing document or image id").WriteJSON(w)
		return
	}

	if _, err := h.docService.GetByID(r.Context(), docID, userID); err != nil {
		pkgErrors.NewForbiddenError("forbidden").WriteJSON(w)
		return
	}

	if _, _, err := h.lookupMetadata(r.Context(), imageID, docID); err != nil {
		pkgErrors.NewNotFoundError("image not found").WriteJSON(w)
		return
	}

	expiresAt := time.Now().Add(DefaultSignedTTL).Unix()
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(uploadResponse{
		ID:        imageID,
		URL:       h.buildSignedPath(docID, imageID, expiresAt),
		ExpiresAt: expiresAt,
	})
}

// Delete handles DELETE /documents/{id}/images/{imageID} (owner/editor only).
// Removes the object from CloudWeave/local storage and deletes its metadata row.
func (h *Handler) Delete(w http.ResponseWriter, r *http.Request) {
	userID, ok := auth.GetUserIDFromContext(r.Context())
	if !ok {
		pkgErrors.NewUnauthorizedError("unauthorized").WriteJSON(w)
		return
	}

	docID := chi.URLParam(r, "id")
	imageID := chi.URLParam(r, "imageID")
	if docID == "" || imageID == "" {
		pkgErrors.NewValidationError("missing document or image id").WriteJSON(w)
		return
	}

	doc, err := h.docService.GetByID(r.Context(), docID, userID)
	if err != nil {
		if strings.Contains(err.Error(), "forbidden") {
			pkgErrors.NewForbiddenError(err.Error()).WriteJSON(w)
			return
		}
		if strings.Contains(err.Error(), "not found") {
			pkgErrors.NewNotFoundError(err.Error()).WriteJSON(w)
			return
		}
		pkgErrors.NewInternalError(err.Error()).WriteJSON(w)
		return
	}
	if doc.UserRole != string(document.RoleOwner) && doc.UserRole != string(document.RoleEditor) {
		pkgErrors.NewForbiddenError("forbidden: viewer cannot delete images").WriteJSON(w)
		return
	}

	tx, err := h.pool.Begin(r.Context())
	if err != nil {
		pkgErrors.NewInternalError("failed to start image deletion transaction").WriteJSON(w)
		return
	}
	defer func() { _ = tx.Rollback(context.Background()) }()

	var objectKey string
	const delQ = `DELETE FROM document_images WHERE id = $1 AND doc_id = $2 RETURNING object_key`
	if err := tx.QueryRow(r.Context(), delQ, imageID, docID).Scan(&objectKey); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			pkgErrors.NewNotFoundError("image not found").WriteJSON(w)
			return
		}
		pkgErrors.NewInternalError("failed to delete image metadata").WriteJSON(w)
		return
	}

	const outboxQ = `INSERT INTO image_cleanup_outbox (object_key) VALUES ($1)`
	if _, err := tx.Exec(r.Context(), outboxQ, objectKey); err != nil {
		pkgErrors.NewInternalError("failed to queue image object cleanup").WriteJSON(w)
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		pkgErrors.NewInternalError("failed to commit image deletion").WriteJSON(w)
		return
	}

	// Best-effort immediate cleanup; any transient failure will be retried by the outbox worker.
	go h.ProcessOutbox(context.Background())

	w.WriteHeader(http.StatusNoContent)
}

// ProcessOutbox attempts to delete queued image objects from storage, retrying failures with backoff.
func (h *Handler) ProcessOutbox(ctx context.Context) {
	if h.pool == nil || h.store == nil {
		return
	}
	processCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()

	const selectQ = `
		SELECT id, object_key, attempts
		FROM image_cleanup_outbox
		WHERE next_retry_at <= NOW()
		ORDER BY created_at ASC
		LIMIT 50`

	rows, err := h.pool.Query(processCtx, selectQ)
	if err != nil {
		slog.Warn("failed to query image cleanup outbox", "error", err)
		return
	}

	type outboxItem struct {
		id        string
		objectKey string
		attempts  int
	}
	var items []outboxItem
	for rows.Next() {
		var it outboxItem
		if scanErr := rows.Scan(&it.id, &it.objectKey, &it.attempts); scanErr == nil {
			items = append(items, it)
		}
	}
	rows.Close()

	for _, it := range items {
		if err := h.store.DeleteObject(processCtx, it.objectKey); err != nil {
			backoffSec := 30 * (1 << min(it.attempts, 5))
			const failQ = `
				UPDATE image_cleanup_outbox
				SET attempts = attempts + 1,
				    last_error = $2,
				    next_retry_at = NOW() + ($3 * INTERVAL '1 second')
				WHERE id = $1`
			if _, updErr := h.pool.Exec(processCtx, failQ, it.id, err.Error(), backoffSec); updErr != nil {
				slog.Warn("failed to update image cleanup outbox retry", "id", it.id, "error", updErr)
			}
			continue
		}

		const delQ = `DELETE FROM image_cleanup_outbox WHERE id = $1`
		if _, delErr := h.pool.Exec(processCtx, delQ, it.id); delErr != nil {
			slog.Warn("failed to delete completed image cleanup outbox row", "id", it.id, "error", delErr)
		}
	}
}

// StartCleanupWorker periodically drains the image_cleanup_outbox and sweeps orphaned images until ctx is cancelled.
func (h *Handler) StartCleanupWorker(ctx context.Context) {
	h.ProcessOutbox(ctx)
	outboxTicker := time.NewTicker(30 * time.Second)
	sweepTicker := time.NewTicker(10 * time.Minute)
	defer outboxTicker.Stop()
	defer sweepTicker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-outboxTicker.C:
			h.ProcessOutbox(ctx)
		case <-sweepTicker.C:
			h.SweepOrphanedImages(ctx, 24*time.Hour)
		}
	}
}

// SweepOrphanedImages queues unreferenced document images older than gracePeriod into image_cleanup_outbox
// and deletes their metadata rows, preserving undo/version-restore within the grace window.
func (h *Handler) SweepOrphanedImages(ctx context.Context, gracePeriod time.Duration) {
	cutoff := time.Now().Add(-gracePeriod)
	const q = `
		WITH candidates AS (
			SELECT di.id, di.object_key
			FROM document_images di
			JOIN documents d ON d.id = di.doc_id
			WHERE di.created_at < $1
			  AND POSITION(di.id::text IN COALESCE(d.content::text, '')) = 0
			  AND NOT EXISTS (
				  SELECT 1 FROM ops_log o
				  WHERE o.doc_id = di.doc_id
				    AND o.created_at >= $1
				    AND POSITION(di.id::text IN o.char) > 0
			  )
			LIMIT 100
		),
		enqueued AS (
			INSERT INTO image_cleanup_outbox (object_key)
			SELECT object_key FROM candidates
		)
		DELETE FROM document_images di
		USING candidates c
		WHERE di.id = c.id`
	if _, err := h.pool.Exec(ctx, q, cutoff); err != nil {
		slog.Warn("failed to sweep orphaned document images", "error", err)
	}
}

// ListObjectKeysForDoc returns all stored object keys belonging to a document.
func (h *Handler) ListObjectKeysForDoc(ctx context.Context, docID string) ([]string, error) {
	const q = `SELECT object_key FROM document_images WHERE doc_id = $1`
	rows, err := h.pool.Query(ctx, q, docID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var keys []string
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			return nil, err
		}
		keys = append(keys, key)
	}
	return keys, rows.Err()
}

// DeleteObjectKeys removes the given object keys from the underlying object store.
func (h *Handler) DeleteObjectKeys(ctx context.Context, keys []string) {
	for _, key := range keys {
		if err := h.store.DeleteObject(ctx, key); err != nil {
			slog.Warn("failed to delete orphaned document image object", "key", key, "error", err)
		}
	}
}

func (h *Handler) deleteMetadata(ctx context.Context, imageID, docID string) error {
	const q = `DELETE FROM document_images WHERE id = $1 AND doc_id = $2`
	_, err := h.pool.Exec(ctx, q, imageID, docID)
	return err
}

func (h *Handler) saveMetadata(ctx context.Context, imageID, docID, userID, objectKey, contentType string, size int64) error {
	const q = `
		INSERT INTO document_images (id, doc_id, user_id, object_key, content_type, size_bytes)
		VALUES ($1, $2, $3, $4, $5, $6)
	`
	_, err := h.pool.Exec(ctx, q, imageID, docID, userID, objectKey, contentType, size)
	return err
}

func (h *Handler) lookupMetadata(ctx context.Context, imageID, docID string) (string, string, error) {
	const q = `SELECT object_key, content_type FROM document_images WHERE id = $1 AND doc_id = $2`
	var objectKey, contentType string
	err := h.pool.QueryRow(ctx, q, imageID, docID).Scan(&objectKey, &contentType)
	return objectKey, contentType, err
}

func (h *Handler) buildSignedPath(docID, imageID string, expiresAt int64) string {
	sig := h.computeSignature(docID, imageID, strconv.FormatInt(expiresAt, 10))
	return fmt.Sprintf("/documents/%s/images/%s?expires=%d&sig=%s", docID, imageID, expiresAt, sig)
}

func (h *Handler) computeSignature(docID, imageID, expiresStr string) string {
	mac := hmac.New(sha256.New, h.signingSecret)
	_, _ = mac.Write([]byte(docID + ":" + imageID + ":" + expiresStr))
	return hex.EncodeToString(mac.Sum(nil))
}

func (h *Handler) verifySignature(docID, imageID, expiresStr, providedSig string) bool {
	if expiresStr == "" || providedSig == "" {
		return false
	}
	expiresAt, err := strconv.ParseInt(expiresStr, 10, 64)
	if err != nil || time.Now().Unix() > expiresAt {
		return false
	}
	expected := h.computeSignature(docID, imageID, expiresStr)
	return hmac.Equal([]byte(expected), []byte(providedSig))
}

func detectAllowedImageType(data []byte) (contentType, ext string, ok bool) {
	if len(data) >= 12 && bytes.Equal(data[0:4], []byte("RIFF")) && bytes.Equal(data[8:12], []byte("WEBP")) {
		return "image/webp", "webp", true
	}
	detected := http.DetectContentType(data)
	switch detected {
	case "image/png":
		return "image/png", "png", true
	case "image/jpeg":
		return "image/jpeg", "jpg", true
	case "image/webp":
		return "image/webp", "webp", true
	default:
		return "", "", false
	}
}
