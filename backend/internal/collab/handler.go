package collab

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"

	"docstream/internal/auth"
	"docstream/internal/document"
	pkgErrors "docstream/pkg/errors"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"nhooyr.io/websocket"
)

// Handler serves websocket upgrade requests.
type Handler struct {
	hub           *Hub
	docService    document.Service
	tokenManager  *auth.TokenManager
	allowedOrigin string
}

// NewHandler instantiates a WS Handler.
func NewHandler(hub *Hub, docService document.Service, tokenManager *auth.TokenManager, allowedOrigin string) *Handler {
	return &Handler{
		hub:           hub,
		docService:    docService,
		tokenManager:  tokenManager,
		allowedOrigin: allowedOrigin,
	}
}

// IssueTicket mints a short-lived, single-use WebSocket ticket for an authenticated user.
func (h *Handler) IssueTicket(w http.ResponseWriter, r *http.Request) {
	userID, ok := auth.GetUserIDFromContext(r.Context())
	if !ok || userID == "" {
		pkgErrors.NewUnauthorizedError("unauthorized").WriteJSON(w)
		return
	}

	docID := chi.URLParam(r, "id")
	if docID == "" {
		pkgErrors.NewValidationError("missing document id").WriteJSON(w)
		return
	}

	hasAccess, err := h.docService.VerifyPermission(r.Context(), docID, userID, document.RoleViewer)
	if err != nil {
		pkgErrors.NewInternalError(err.Error()).WriteJSON(w)
		return
	}
	if !hasAccess {
		pkgErrors.NewForbiddenError("insufficient permissions").WriteJSON(w)
		return
	}

	ticket, err := h.hub.pubSub.IssueWSTicket(r.Context(), userID, docID)
	if err != nil {
		pkgErrors.NewInternalError("failed to issue websocket ticket").WriteJSON(w)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]string{"ticket": ticket})
}

// ServeWS authenticates ticket parameters, validates document membership, upgrades to websocket, and registers client to Hub.
func (h *Handler) ServeWS(w http.ResponseWriter, r *http.Request) {
	docID := chi.URLParam(r, "id")
	if docID == "" {
		pkgErrors.NewValidationError("missing document id").WriteJSON(w)
		return
	}

	// 1. Authenticate single-use ticket parameter (omitted for public document guests)
	var userID string
	ticketStr := r.URL.Query().Get("ticket")
	if ticketStr != "" {
		uid, err := h.hub.pubSub.ConsumeWSTicket(r.Context(), ticketStr, docID)
		if err != nil {
			pkgErrors.NewUnauthorizedError("invalid or expired websocket ticket").WriteJSON(w)
			return
		}
		userID = uid
	}

	// 2. Validate document access permissions (must be viewer or above)
	hasAccess, err := h.docService.VerifyPermission(r.Context(), docID, userID, document.RoleViewer)
	if err != nil {
		pkgErrors.NewInternalError(err.Error()).WriteJSON(w)
		return
	}
	if !hasAccess {
		pkgErrors.NewForbiddenError("insufficient permissions to join document session").WriteJSON(w)
		return
	}

	// Retrieve client's role on the document
	role, err := h.docService.GetRole(r.Context(), docID, userID)
	if err != nil {
		pkgErrors.NewForbiddenError(err.Error()).WriteJSON(w)
		return
	}

	// If guest, assign a random guest ID and set isPendingAuth if ticket was omitted from handshake
	isPendingAuth := false
	userName := ""
	if userID == "" {
		isPendingAuth = (ticketStr == "")
		userID = "guest-" + uuid.New().String()[:8]
		userName = "Guest"
	} else {
		userName = h.hub.ResolveUserName(r.Context(), userID)
	}

	// 3. Upgrade HTTP connection
	var originPatterns []string
	if h.allowedOrigin == "*" {
		originPatterns = []string{"*"}
	} else if h.allowedOrigin != "" {
		cleaned := h.allowedOrigin
		cleaned = strings.TrimPrefix(cleaned, "http://")
		cleaned = strings.TrimPrefix(cleaned, "https://")
		originPatterns = []string{cleaned}
	}

	opts := &websocket.AcceptOptions{
		OriginPatterns: originPatterns,
	}

	conn, err := websocket.Accept(w, r, opts)
	if err != nil {
		slog.Error("websocket upgrade accept failed", "error", err, "docID", docID, "userID", userID)
		return
	}

	// 4. Instantiate and register the Client
	client := NewClient(userID, userName, docID, role, isPendingAuth, conn, h.hub)
	h.hub.register <- client

	// 5. Spin up reader/writer routines
	ctx := r.Context()
	go client.WritePump(ctx)
	client.ReadPump(ctx)
}
