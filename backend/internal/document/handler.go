package document

import (
	"context"
	"encoding/json"
	"net/http"
	"net/mail"
	"strconv"
	"strings"

	"docstream/internal/auth"
	pkgErrors "docstream/pkg/errors"

	"github.com/go-chi/chi/v5"
)

// ImageCleaner removes stored image objects when a document is deleted.
type ImageCleaner interface {
	ProcessOutbox(ctx context.Context)
}

// Handler serves HTTP endpoints for document resources.
type Handler struct {
	docService   Service
	imageCleaner ImageCleaner
}

// NewHandler instantiates a document Handler.
func NewHandler(docService Service) *Handler {
	return &Handler{docService: docService}
}

// SetImageCleaner configures optional object-storage cleanup when deleting a document.
func (h *Handler) SetImageCleaner(cleaner ImageCleaner) {
	h.imageCleaner = cleaner
}

type createRequest struct {
	Title string `json:"title"`
}

type updateRequest struct {
	Title string          `json:"title"`
	Style json.RawMessage `json:"style"`
}

type shareRequest struct {
	Email string `json:"email"`
	Role  Role   `json:"role"`
}

type sharePublicRequest struct {
	Enabled bool `json:"enabled"`
	Role    Role `json:"role"`
}

// List returns all documents a user owns or collaborates on.
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	userID, ok := auth.GetUserIDFromContext(r.Context())
	if !ok {
		pkgErrors.NewUnauthorizedError("unauthorized").WriteJSON(w)
		return
	}

	docs, err := h.docService.List(r.Context(), userID)
	if err != nil {
		pkgErrors.NewInternalError(err.Error()).WriteJSON(w)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(docs)
}

// Create generates a new document with the current user as owner.
func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	userID, ok := auth.GetUserIDFromContext(r.Context())
	if !ok {
		pkgErrors.NewUnauthorizedError("unauthorized").WriteJSON(w)
		return
	}

	var req createRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		pkgErrors.NewValidationError("invalid request body").WriteJSON(w)
		return
	}

	doc, err := h.docService.Create(r.Context(), req.Title, userID)
	if err != nil {
		if strings.Contains(err.Error(), "cannot be empty") {
			pkgErrors.NewValidationError(err.Error()).WriteJSON(w)
			return
		}
		pkgErrors.NewInternalError(err.Error()).WriteJSON(w)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(doc)
}

// Get fetches document details, verifying the user is a collaborator.
func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	userID, _ := auth.GetUserIDFromContext(r.Context())

	id := chi.URLParam(r, "id")
	if id == "" {
		pkgErrors.NewValidationError("missing document id").WriteJSON(w)
		return
	}

	doc, err := h.docService.GetByID(r.Context(), id, userID)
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

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(doc)
}

// Update renames a document's title. Requires editor/owner permission.
func (h *Handler) Update(w http.ResponseWriter, r *http.Request) {
	userID, _ := auth.GetUserIDFromContext(r.Context())

	id := chi.URLParam(r, "id")
	if id == "" {
		pkgErrors.NewValidationError("missing document id").WriteJSON(w)
		return
	}

	var req updateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		pkgErrors.NewValidationError("invalid request body").WriteJSON(w)
		return
	}

	if len(req.Style) > 0 && string(req.Style) != "null" {
		if err := h.docService.UpdateStyle(r.Context(), id, req.Style, userID); err != nil {
			if strings.Contains(err.Error(), "forbidden") {
				pkgErrors.NewForbiddenError("forbidden: insufficient permission").WriteJSON(w)
				return
			}
			if strings.Contains(err.Error(), "not found") {
				pkgErrors.NewNotFoundError("document not found").WriteJSON(w)
				return
			}
			if strings.Contains(err.Error(), "invalid style") {
				pkgErrors.NewValidationError(err.Error()).WriteJSON(w)
				return
			}
			pkgErrors.NewInternalError(err.Error()).WriteJSON(w)
			return
		}
		if req.Title == "" {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			_ = json.NewEncoder(w).Encode(map[string]string{"message": "document style updated successfully"})
			return
		}
	}

	err := h.docService.UpdateTitle(r.Context(), id, req.Title, userID)
	if err != nil {
		if strings.Contains(err.Error(), "forbidden") {
			pkgErrors.NewForbiddenError("forbidden: insufficient permission").WriteJSON(w)
			return
		}
		if strings.Contains(err.Error(), "not found") {
			pkgErrors.NewNotFoundError("document not found").WriteJSON(w)
			return
		}
		if strings.Contains(err.Error(), "cannot be empty") {
			pkgErrors.NewValidationError(err.Error()).WriteJSON(w)
			return
		}
		pkgErrors.NewInternalError(err.Error()).WriteJSON(w)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]string{"message": "document title updated successfully"})
}

// Delete removes a document. Requires owner permission.
func (h *Handler) Delete(w http.ResponseWriter, r *http.Request) {
	userID, ok := auth.GetUserIDFromContext(r.Context())
	if !ok {
		pkgErrors.NewUnauthorizedError("unauthorized").WriteJSON(w)
		return
	}

	id := chi.URLParam(r, "id")
	if id == "" {
		pkgErrors.NewValidationError("missing document id").WriteJSON(w)
		return
	}

	err := h.docService.Delete(r.Context(), id, userID)
	if err != nil {
		if strings.Contains(err.Error(), "forbidden") {
			pkgErrors.NewForbiddenError("forbidden: insufficient permission").WriteJSON(w)
			return
		}
		if strings.Contains(err.Error(), "not found") {
			pkgErrors.NewNotFoundError("document not found").WriteJSON(w)
			return
		}
		pkgErrors.NewInternalError(err.Error()).WriteJSON(w)
		return
	}

	if h.imageCleaner != nil {
		go h.imageCleaner.ProcessOutbox(context.Background())
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]string{"message": "document deleted successfully"})
}

// Share registers an editor or viewer permission for a target user.
func (h *Handler) Share(w http.ResponseWriter, r *http.Request) {
	userID, ok := auth.GetUserIDFromContext(r.Context())
	if !ok {
		pkgErrors.NewUnauthorizedError("unauthorized").WriteJSON(w)
		return
	}

	id := chi.URLParam(r, "id")
	if id == "" {
		pkgErrors.NewValidationError("missing document id").WriteJSON(w)
		return
	}

	var req shareRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		pkgErrors.NewValidationError("invalid request body").WriteJSON(w)
		return
	}

	if _, err := mail.ParseAddress(strings.TrimSpace(req.Email)); err != nil {
		pkgErrors.NewValidationError("valid email is required").WriteJSON(w)
		return
	}
	if req.Role != RoleEditor && req.Role != RoleViewer {
		pkgErrors.NewValidationError("role must be 'editor' or 'viewer'").WriteJSON(w)
		return
	}

	err := h.docService.Share(r.Context(), id, strings.TrimSpace(req.Email), req.Role, userID)
	if err != nil {
		if strings.Contains(err.Error(), "forbidden") {
			pkgErrors.NewForbiddenError("forbidden: insufficient permission").WriteJSON(w)
			return
		}
		if strings.Contains(err.Error(), "user not found") {
			pkgErrors.NewNotFoundError(err.Error()).WriteJSON(w)
			return
		}
		if strings.Contains(err.Error(), "cannot modify owner") {
			pkgErrors.NewValidationError(err.Error()).WriteJSON(w)
			return
		}
		if strings.Contains(err.Error(), "not found") {
			pkgErrors.NewNotFoundError("document not found").WriteJSON(w)
			return
		}
		if strings.Contains(err.Error(), "cannot assign owner") {
			pkgErrors.NewValidationError(err.Error()).WriteJSON(w)
			return
		}
		pkgErrors.NewInternalError(err.Error()).WriteJSON(w)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]string{"message": "Access granted to " + strings.TrimSpace(req.Email) + "."})
}

// GetCollaborators returns all persisted collaborators for a document.
func (h *Handler) GetCollaborators(w http.ResponseWriter, r *http.Request) {
	userID, _ := auth.GetUserIDFromContext(r.Context())

	id := chi.URLParam(r, "id")
	if id == "" {
		pkgErrors.NewValidationError("missing document id").WriteJSON(w)
		return
	}

	collaborators, err := h.docService.GetCollaborators(r.Context(), id, userID)
	if err != nil {
		if strings.Contains(err.Error(), "forbidden") {
			pkgErrors.NewForbiddenError("forbidden: insufficient permission").WriteJSON(w)
			return
		}
		if strings.Contains(err.Error(), "not found") {
			pkgErrors.NewNotFoundError("document not found").WriteJSON(w)
			return
		}
		pkgErrors.NewInternalError(err.Error()).WriteJSON(w)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(collaborators)
}

// SharePublic configures public link sharing.
func (h *Handler) SharePublic(w http.ResponseWriter, r *http.Request) {
	userID, ok := auth.GetUserIDFromContext(r.Context())
	if !ok {
		pkgErrors.NewUnauthorizedError("unauthorized").WriteJSON(w)
		return
	}

	id := chi.URLParam(r, "id")
	if id == "" {
		pkgErrors.NewValidationError("missing document id").WriteJSON(w)
		return
	}

	var req sharePublicRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		pkgErrors.NewValidationError("invalid request body").WriteJSON(w)
		return
	}

	err := h.docService.UpdatePublicSharing(r.Context(), id, req.Enabled, req.Role, userID)
	if err != nil {
		if strings.Contains(err.Error(), "forbidden") {
			pkgErrors.NewForbiddenError("forbidden: only the owner can configure public sharing").WriteJSON(w)
			return
		}
		if strings.Contains(err.Error(), "invalid public sharing role") {
			pkgErrors.NewValidationError(err.Error()).WriteJSON(w)
			return
		}
		pkgErrors.NewInternalError(err.Error()).WriteJSON(w)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]string{"message": "document public sharing updated successfully"})
}

// History retrieves the chronological operation log for a document.
func (h *Handler) History(w http.ResponseWriter, r *http.Request) {
	userID, _ := auth.GetUserIDFromContext(r.Context())

	id := chi.URLParam(r, "id")
	if id == "" {
		pkgErrors.NewValidationError("missing document id").WriteJSON(w)
		return
	}

	// 1. Read pagination query parameters with safe defaults
	from := 0
	limit := 50

	if fromStr := r.URL.Query().Get("from"); fromStr != "" {
		if val, err := strconv.Atoi(fromStr); err == nil && val >= 0 {
			from = val
		}
	}
	if limitStr := r.URL.Query().Get("limit"); limitStr != "" {
		if val, err := strconv.Atoi(limitStr); err == nil && val > 0 {
			if val > 500 {
				val = 500
			}
			limit = val
		}
	}

	// 2. Fetch replayed operation history
	history, err := h.docService.History(r.Context(), id, userID, from, limit)
	if err != nil {
		if strings.Contains(err.Error(), "forbidden") {
			pkgErrors.NewForbiddenError(err.Error()).WriteJSON(w)
			return
		}
		pkgErrors.NewInternalError(err.Error()).WriteJSON(w)
		return
	}

	// 3. Respond with JSON payload
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(history)
}

// ReconstructVersion reconstructs the full document state at a given operation ID.
func (h *Handler) ReconstructVersion(w http.ResponseWriter, r *http.Request) {
	userID, _ := auth.GetUserIDFromContext(r.Context())

	id := chi.URLParam(r, "id")
	opID := strings.TrimSpace(r.URL.Query().Get("op_id"))
	if id == "" || opID == "" {
		pkgErrors.NewValidationError("missing document id or op_id").WriteJSON(w)
		return
	}

	content, err := h.docService.ReconstructAt(r.Context(), id, userID, opID)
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

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]string{"content": content})
}
