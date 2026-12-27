package document

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"docstream/internal/auth"
	pkgErrors "docstream/pkg/errors"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// CommentReply represents a reply within a document comment thread.
type CommentReply struct {
	ID        string    `json:"id"`
	UserID    string    `json:"user_id"`
	Author    string    `json:"author"`
	Avatar    string    `json:"avatar"`
	Text      string    `json:"text"`
	CreatedAt time.Time `json:"createdAt"`
}

// Comment represents a persistent document comment thread.
type Comment struct {
	ID          string         `json:"id"`
	DocID       string         `json:"doc_id"`
	UserID      string         `json:"user_id"`
	Author      string         `json:"author"`
	AuthorEmail string         `json:"author_email"`
	Avatar      string         `json:"avatar"`
	Text        string         `json:"text"`
	RangeText   string         `json:"rangeText,omitempty"`
	Resolved    bool           `json:"resolved"`
	Replies     []CommentReply `json:"replies"`
	CreatedAt   time.Time      `json:"createdAt"`
	UpdatedAt   time.Time      `json:"updatedAt"`
}

func authorDisplayFromEmail(email string) (string, string) {
	trimmed := strings.TrimSpace(email)
	author := trimmed
	if idx := strings.Index(trimmed, "@"); idx > 0 {
		author = trimmed[:idx]
	}
	if author == "" {
		author = "Collaborator"
	}
	runes := []rune(author)
	avatar := "CO"
	if len(runes) >= 2 {
		avatar = strings.ToUpper(string(runes[:2]))
	} else if len(runes) == 1 {
		avatar = strings.ToUpper(string(runes[:1]))
	}
	return author, avatar
}

func (r *postgresRepository) ListComments(ctx context.Context, docID string) ([]*Comment, error) {
	query := `
		SELECT id, doc_id, user_id, author_email, text, range_text, resolved, replies, created_at, updated_at
		FROM document_comments
		WHERE doc_id = $1
		ORDER BY created_at DESC`
	rows, err := r.pool.Query(ctx, query, docID)
	if err != nil {
		return nil, fmt.Errorf("failed to list comments: %w", err)
	}
	defer rows.Close()

	comments := make([]*Comment, 0)
	for rows.Next() {
		var c Comment
		var repliesRaw []byte
		if err := rows.Scan(&c.ID, &c.DocID, &c.UserID, &c.AuthorEmail, &c.Text, &c.RangeText, &c.Resolved, &repliesRaw, &c.CreatedAt, &c.UpdatedAt); err != nil {
			return nil, fmt.Errorf("failed to scan comment: %w", err)
		}
		c.Author, c.Avatar = authorDisplayFromEmail(c.AuthorEmail)
		if len(repliesRaw) > 0 && string(repliesRaw) != "null" {
			if err := json.Unmarshal(repliesRaw, &c.Replies); err != nil {
				return nil, fmt.Errorf("failed to unmarshal comment replies: %w", err)
			}
		}
		if c.Replies == nil {
			c.Replies = []CommentReply{}
		}
		comments = append(comments, &c)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed iterating comments: %w", err)
	}
	return comments, nil
}

func (r *postgresRepository) CreateComment(ctx context.Context, c *Comment) error {
	repliesJSON, err := json.Marshal(c.Replies)
	if err != nil {
		return fmt.Errorf("failed to marshal replies: %w", err)
	}
	query := `
		INSERT INTO document_comments (id, doc_id, user_id, author_email, text, range_text, resolved, replies, created_at, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`
	_, err = r.pool.Exec(ctx, query, c.ID, c.DocID, c.UserID, c.AuthorEmail, c.Text, c.RangeText, c.Resolved, repliesJSON, c.CreatedAt, c.UpdatedAt)
	if err != nil {
		return fmt.Errorf("failed to create comment: %w", err)
	}
	return nil
}

func (r *postgresRepository) GetCommentByID(ctx context.Context, docID string, commentID string) (*Comment, error) {
	query := `
		SELECT id, doc_id, user_id, author_email, text, range_text, resolved, replies, created_at, updated_at
		FROM document_comments
		WHERE doc_id = $1 AND id = $2`
	var c Comment
	var repliesRaw []byte
	err := r.pool.QueryRow(ctx, query, docID, commentID).Scan(&c.ID, &c.DocID, &c.UserID, &c.AuthorEmail, &c.Text, &c.RangeText, &c.Resolved, &repliesRaw, &c.CreatedAt, &c.UpdatedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, errors.New("comment not found")
		}
		return nil, fmt.Errorf("failed to get comment: %w", err)
	}
	c.Author, c.Avatar = authorDisplayFromEmail(c.AuthorEmail)
	if len(repliesRaw) > 0 && string(repliesRaw) != "null" {
		if err := json.Unmarshal(repliesRaw, &c.Replies); err != nil {
			return nil, fmt.Errorf("failed to unmarshal comment replies: %w", err)
		}
	}
	if c.Replies == nil {
		c.Replies = []CommentReply{}
	}
	return &c, nil
}

func (r *postgresRepository) UpdateCommentResolved(ctx context.Context, docID string, commentID string, resolved bool) (*Comment, error) {
	query := `
		UPDATE document_comments
		SET resolved = $1, updated_at = $2
		WHERE doc_id = $3 AND id = $4
		RETURNING id, doc_id, user_id, author_email, text, range_text, resolved, replies, created_at, updated_at`
	var c Comment
	var repliesRaw []byte
	err := r.pool.QueryRow(ctx, query, resolved, time.Now(), docID, commentID).Scan(&c.ID, &c.DocID, &c.UserID, &c.AuthorEmail, &c.Text, &c.RangeText, &c.Resolved, &repliesRaw, &c.CreatedAt, &c.UpdatedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, errors.New("comment not found")
		}
		return nil, fmt.Errorf("failed to update comment: %w", err)
	}
	c.Author, c.Avatar = authorDisplayFromEmail(c.AuthorEmail)
	if len(repliesRaw) > 0 && string(repliesRaw) != "null" {
		if err := json.Unmarshal(repliesRaw, &c.Replies); err != nil {
			return nil, fmt.Errorf("failed to unmarshal comment replies: %w", err)
		}
	}
	if c.Replies == nil {
		c.Replies = []CommentReply{}
	}
	return &c, nil
}

func (r *postgresRepository) AddCommentReply(ctx context.Context, docID string, commentID string, reply CommentReply) (*Comment, error) {
	replyJSON, err := json.Marshal([]CommentReply{reply})
	if err != nil {
		return nil, fmt.Errorf("failed to marshal reply: %w", err)
	}
	query := `
		UPDATE document_comments
		SET replies = COALESCE(replies, '[]'::jsonb) || $1::jsonb, updated_at = $2
		WHERE doc_id = $3 AND id = $4
		RETURNING id, doc_id, user_id, author_email, text, range_text, resolved, replies, created_at, updated_at`
	var c Comment
	var repliesRaw []byte
	err = r.pool.QueryRow(ctx, query, replyJSON, time.Now(), docID, commentID).Scan(&c.ID, &c.DocID, &c.UserID, &c.AuthorEmail, &c.Text, &c.RangeText, &c.Resolved, &repliesRaw, &c.CreatedAt, &c.UpdatedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, errors.New("comment not found")
		}
		return nil, fmt.Errorf("failed to add comment reply: %w", err)
	}
	c.Author, c.Avatar = authorDisplayFromEmail(c.AuthorEmail)
	if len(repliesRaw) > 0 && string(repliesRaw) != "null" {
		if err := json.Unmarshal(repliesRaw, &c.Replies); err != nil {
			return nil, fmt.Errorf("failed to unmarshal comment replies: %w", err)
		}
	}
	if c.Replies == nil {
		c.Replies = []CommentReply{}
	}
	return &c, nil
}

func (r *postgresRepository) DeleteComment(ctx context.Context, docID string, commentID string) error {
	query := `DELETE FROM document_comments WHERE doc_id = $1 AND id = $2`
	tag, err := r.pool.Exec(ctx, query, docID, commentID)
	if err != nil {
		return fmt.Errorf("failed to delete comment: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return errors.New("comment not found")
	}
	return nil
}

func (s *service) ListComments(ctx context.Context, docID string, userID string) ([]*Comment, error) {
	hasAccess, err := s.VerifyPermission(ctx, docID, userID, RoleViewer)
	if err != nil {
		return nil, err
	}
	if !hasAccess {
		return nil, errors.New("forbidden: insufficient permission")
	}
	return s.docRepo.ListComments(ctx, docID)
}

func (s *service) CreateComment(ctx context.Context, docID string, userID string, text string, rangeText string) (*Comment, error) {
	trimmedText := strings.TrimSpace(text)
	if trimmedText == "" {
		return nil, errors.New("comment text cannot be empty")
	}
	hasAccess, err := s.VerifyPermission(ctx, docID, userID, RoleViewer)
	if err != nil {
		return nil, err
	}
	if !hasAccess {
		return nil, errors.New("forbidden: insufficient permission")
	}
	u, err := s.userRepo.GetByID(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to resolve comment author: %w", err)
	}

	author, avatar := authorDisplayFromEmail(u.Email)
	now := time.Now()
	c := &Comment{
		ID:          uuid.New().String(),
		DocID:       docID,
		UserID:      userID,
		Author:      author,
		AuthorEmail: u.Email,
		Avatar:      avatar,
		Text:        trimmedText,
		RangeText:   strings.TrimSpace(rangeText),
		Resolved:    false,
		Replies:     []CommentReply{},
		CreatedAt:   now,
		UpdatedAt:   now,
	}

	if err := s.docRepo.CreateComment(ctx, c); err != nil {
		return nil, err
	}

	if s.onCommentChange != nil {
		s.onCommentChange(ctx, docID, "create", c, c.ID)
	}
	return c, nil
}

func (s *service) ToggleResolveComment(ctx context.Context, docID string, commentID string, resolved bool, userID string) (*Comment, error) {
	hasAccess, err := s.VerifyPermission(ctx, docID, userID, RoleViewer)
	if err != nil {
		return nil, err
	}
	if !hasAccess {
		return nil, errors.New("forbidden: insufficient permission")
	}

	updated, err := s.docRepo.UpdateCommentResolved(ctx, docID, commentID, resolved)
	if err != nil {
		return nil, err
	}

	if s.onCommentChange != nil {
		s.onCommentChange(ctx, docID, "update", updated, updated.ID)
	}
	return updated, nil
}

func (s *service) AddCommentReply(ctx context.Context, docID string, commentID string, userID string, text string) (*Comment, error) {
	trimmedText := strings.TrimSpace(text)
	if trimmedText == "" {
		return nil, errors.New("reply text cannot be empty")
	}
	hasAccess, err := s.VerifyPermission(ctx, docID, userID, RoleViewer)
	if err != nil {
		return nil, err
	}
	if !hasAccess {
		return nil, errors.New("forbidden: insufficient permission")
	}
	u, err := s.userRepo.GetByID(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to resolve reply author: %w", err)
	}

	author, avatar := authorDisplayFromEmail(u.Email)
	reply := CommentReply{
		ID:        uuid.New().String(),
		UserID:    userID,
		Author:    author,
		Avatar:    avatar,
		Text:      trimmedText,
		CreatedAt: time.Now(),
	}

	updated, err := s.docRepo.AddCommentReply(ctx, docID, commentID, reply)
	if err != nil {
		return nil, err
	}

	if s.onCommentChange != nil {
		s.onCommentChange(ctx, docID, "update", updated, updated.ID)
	}
	return updated, nil
}

func (s *service) DeleteComment(ctx context.Context, docID string, commentID string, userID string) error {
	role, err := s.GetRole(ctx, docID, userID)
	if err != nil {
		return errors.New("forbidden: insufficient permission")
	}
	comment, err := s.docRepo.GetCommentByID(ctx, docID, commentID)
	if err != nil {
		return err
	}
	if role != RoleOwner && comment.UserID != userID {
		return errors.New("forbidden: only the comment author or document owner can delete this comment")
	}

	if err := s.docRepo.DeleteComment(ctx, docID, commentID); err != nil {
		return err
	}

	if s.onCommentChange != nil {
		s.onCommentChange(ctx, docID, "delete", nil, commentID)
	}
	return nil
}

type createCommentRequest struct {
	Text      string `json:"text"`
	RangeText string `json:"rangeText"`
}

type updateCommentRequest struct {
	Resolved bool `json:"resolved"`
}

type createReplyRequest struct {
	Text string `json:"text"`
}

// ListComments returns all comments for a document.
func (h *Handler) ListComments(w http.ResponseWriter, r *http.Request) {
	userID, _ := auth.GetUserIDFromContext(r.Context())
	docID := chi.URLParam(r, "id")
	if docID == "" {
		pkgErrors.NewValidationError("missing document id").WriteJSON(w)
		return
	}

	comments, err := h.docService.ListComments(r.Context(), docID, userID)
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
	_ = json.NewEncoder(w).Encode(comments)
}

// CreateComment persists a new comment on a document and broadcasts it.
func (h *Handler) CreateComment(w http.ResponseWriter, r *http.Request) {
	userID, ok := auth.GetUserIDFromContext(r.Context())
	if !ok || userID == "" {
		pkgErrors.NewUnauthorizedError("authentication required to post comments").WriteJSON(w)
		return
	}
	docID := chi.URLParam(r, "id")
	if docID == "" {
		pkgErrors.NewValidationError("missing document id").WriteJSON(w)
		return
	}

	var req createCommentRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		pkgErrors.NewValidationError("invalid request body").WriteJSON(w)
		return
	}

	comment, err := h.docService.CreateComment(r.Context(), docID, userID, req.Text, req.RangeText)
	if err != nil {
		if strings.Contains(err.Error(), "forbidden") {
			pkgErrors.NewForbiddenError(err.Error()).WriteJSON(w)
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
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(comment)
}

// UpdateComment toggles the resolved state of a comment.
func (h *Handler) UpdateComment(w http.ResponseWriter, r *http.Request) {
	userID, ok := auth.GetUserIDFromContext(r.Context())
	if !ok || userID == "" {
		pkgErrors.NewUnauthorizedError("authentication required to update comments").WriteJSON(w)
		return
	}
	docID := chi.URLParam(r, "id")
	commentID := chi.URLParam(r, "commentID")
	if docID == "" || commentID == "" {
		pkgErrors.NewValidationError("missing document or comment id").WriteJSON(w)
		return
	}

	var req updateCommentRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		pkgErrors.NewValidationError("invalid request body").WriteJSON(w)
		return
	}

	comment, err := h.docService.ToggleResolveComment(r.Context(), docID, commentID, req.Resolved, userID)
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
	_ = json.NewEncoder(w).Encode(comment)
}

// AddCommentReply appends a reply to an existing comment thread.
func (h *Handler) AddCommentReply(w http.ResponseWriter, r *http.Request) {
	userID, ok := auth.GetUserIDFromContext(r.Context())
	if !ok || userID == "" {
		pkgErrors.NewUnauthorizedError("authentication required to reply to comments").WriteJSON(w)
		return
	}
	docID := chi.URLParam(r, "id")
	commentID := chi.URLParam(r, "commentID")
	if docID == "" || commentID == "" {
		pkgErrors.NewValidationError("missing document or comment id").WriteJSON(w)
		return
	}

	var req createReplyRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		pkgErrors.NewValidationError("invalid request body").WriteJSON(w)
		return
	}

	comment, err := h.docService.AddCommentReply(r.Context(), docID, commentID, userID, req.Text)
	if err != nil {
		if strings.Contains(err.Error(), "forbidden") {
			pkgErrors.NewForbiddenError(err.Error()).WriteJSON(w)
			return
		}
		if strings.Contains(err.Error(), "cannot be empty") {
			pkgErrors.NewValidationError(err.Error()).WriteJSON(w)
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
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(comment)
}

// DeleteComment removes a comment from a document.
func (h *Handler) DeleteComment(w http.ResponseWriter, r *http.Request) {
	userID, ok := auth.GetUserIDFromContext(r.Context())
	if !ok || userID == "" {
		pkgErrors.NewUnauthorizedError("authentication required to delete comments").WriteJSON(w)
		return
	}
	docID := chi.URLParam(r, "id")
	commentID := chi.URLParam(r, "commentID")
	if docID == "" || commentID == "" {
		pkgErrors.NewValidationError("missing document or comment id").WriteJSON(w)
		return
	}

	if err := h.docService.DeleteComment(r.Context(), docID, commentID, userID); err != nil {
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
	_ = json.NewEncoder(w).Encode(map[string]string{"message": "comment deleted"})
}
