package collab

import (
	"context"
	"encoding/json"
	"log/slog"
	"strings"
	"sync"

	"docstream/internal/auth"
	"docstream/internal/crdt"
	"docstream/internal/document"
	"docstream/internal/user"
	"docstream/internal/version"
	"docstream/internal/ws"

	"nhooyr.io/websocket"
)

// bind a Client source with its raw ws.Message envelope.
type hubMessage struct {
	client  *Client
	message ws.Message
	ctx     context.Context
}

// Hub manages active document sessions and routes real-time communications.
type Hub struct {
	sessions     map[string]*Session
	register     chan *Client
	unregister   chan *Client
	operation    chan hubMessage
	loadFailed   chan *Session
	sessionEmpty chan *Session
	quit         chan struct{}
	mu           sync.RWMutex
	vService     version.Service
	pubSub       *RedisPubSub
	docService   document.Service
	userRepo     user.Repository
	tokenManager *auth.TokenManager
}

// SetUserRepository configures user lookup for resolving display names/emails in presence and cursors.
func (h *Hub) SetUserRepository(repo user.Repository) {
	h.userRepo = repo
}

// ResolveUserName looks up a user's email/display name by ID, falling back to userID if unavailable.
func (h *Hub) ResolveUserName(ctx context.Context, userID string) string {
	if userID == "" {
		return "Guest"
	}
	if len(userID) >= 6 && userID[:6] == "guest-" {
		return "Guest"
	}
	if h.userRepo == nil {
		return userID
	}
	u, err := h.userRepo.GetByID(ctx, userID)
	if err != nil {
		slog.Warn("failed to resolve user display name", "userID", userID, "error", err)
		return userID
	}
	if u.Email != "" {
		return u.Email
	}
	return userID
}

// NewHub initializes a websocket Hub with required dependencies.
func NewHub(vService version.Service, pubSub *RedisPubSub, docService document.Service, tokenManager *auth.TokenManager) *Hub {
	return &Hub{
		sessions:     make(map[string]*Session),
		register:     make(chan *Client),
		unregister:   make(chan *Client),
		operation:    make(chan hubMessage),
		loadFailed:   make(chan *Session, 16),
		sessionEmpty: make(chan *Session, 16),
		quit:         make(chan struct{}),
		vService:     vService,
		pubSub:       pubSub,
		docService:   docService,
		tokenManager: tokenManager,
	}
}

// Run starts the central Hub event loop.
func (h *Hub) Run() {
	slog.Info("websocket hub running")
	for {
		select {
		case <-h.quit:
			h.mu.Lock()
			for docID, session := range h.sessions {
				session.Close()
				session.CloseOps()
				delete(h.sessions, docID)
			}
			h.mu.Unlock()
			slog.Info("websocket hub stopped")
			return

		case client := <-h.register:
			// Ensure session is created synchronously in the main loop to avoid race conditions
			session := h.GetOrCreateSession(client.docID)
			if session.HasLoadError() {
				close(client.send)
				_ = client.conn.Close(websocket.StatusInternalError, "failed to load document state")
				continue
			}
			session.EnqueueJoin(client)

		case session := <-h.loadFailed:
			h.mu.Lock()
			if current, ok := h.sessions[session.docID]; ok && current == session {
				session.Close()
				session.CloseOps()
				delete(h.sessions, session.docID)
			}
			h.mu.Unlock()
			for _, c := range session.DrainClients() {
				_ = c.conn.Close(websocket.StatusInternalError, "failed to load document state")
			}
			slog.Warn("failed session evicted from hub", "docID", session.docID)

		case client := <-h.unregister:
			h.mu.RLock()
			session, ok := h.sessions[client.docID]
			h.mu.RUnlock()
			if ok {
				session.EnqueueLeave(client)
			}

		case session := <-h.sessionEmpty:
			h.mu.Lock()
			if current, ok := h.sessions[session.docID]; ok && current == session && session.IsEmpty() {
				session.Close()
				session.CloseOps()
				delete(h.sessions, session.docID)
				slog.Info("session closed (no active clients)", "docID", session.docID)
			}
			h.mu.Unlock()

		case hm := <-h.operation:
			h.mu.RLock()
			session, ok := h.sessions[hm.client.docID]
			h.mu.RUnlock()
			if ok {
				if !session.EnqueueOp(hm) {
					slog.Warn("session ops queue full or closed; rejecting message", "docID", session.docID, "type", hm.message.Type)
					errPayload, _ := json.Marshal(ws.ErrorPayload{
						Error: "server busy, please retry",
						Code:  "QUEUE_FULL",
					})
					session.SendToClient(hm.client, ws.Message{
						Type:    ws.MsgTypeError,
						DocID:   session.docID,
						Payload: errPayload,
					})
				}
			} else {
				slog.Warn("operation discarded for non-existent session", "docID", hm.client.docID)
			}
		}
	}
}

// handleSessionMessage processes a message sequentially for a specific session worker.
func (h *Hub) handleSessionMessage(session *Session, hm hubMessage) {
	switch hm.message.Type {
	case ws.MsgTypeAuth:
		var payload ws.AuthPayload
		if err := json.Unmarshal(hm.message.Payload, &payload); err != nil {
			slog.Error("failed to unmarshal auth payload", "error", err)
			return
		}
		if payload.Token != "" && h.tokenManager != nil && h.docService != nil {
			claims, err := h.tokenManager.ValidateAccessToken(payload.Token)
			if err == nil && claims.UserID != "" {
				role, err := h.docService.GetRole(hm.ctx, session.docID, claims.UserID)
				if err != nil {
					slog.Warn("post-handshake auth rejected: insufficient permissions", "userID", claims.UserID, "docID", session.docID)
					return
				}
				userName := h.ResolveUserName(hm.ctx, claims.UserID)
				session.AuthenticateClient(hm.ctx, hm.client, claims.UserID, userName, role)
				slog.Info("client authenticated post-handshake", "userID", claims.UserID, "userName", userName, "docID", session.docID)
				return
			}
		}

	case ws.MsgTypeOp:
		if hm.client.IsPendingAuth() {
			session.ConfirmGuest(hm.ctx, hm.client)
		}
		var op crdt.Op
		if err := json.Unmarshal(hm.message.Payload, &op); err != nil {
			slog.Error("failed to unmarshal op payload", "error", err)
			return
		}

		clientRole := hm.client.Role()
		clientUserID := hm.client.UserID()
		if clientRole != document.RoleEditor && clientRole != document.RoleOwner {
			slog.Warn("discarding operation from read-only client", "userID", clientUserID, "docID", session.docID, "role", clientRole)
			errPayload, _ := json.Marshal(ws.ErrorPayload{
				Error: "insufficient permissions to edit document",
				OpID:  op.ID,
				Code:  "FORBIDDEN",
			})
			session.SendToClient(hm.client, ws.Message{
				Type:    ws.MsgTypeError,
				DocID:   session.docID,
				Payload: errPayload,
			})
			return
		}

		// Enforce authenticated identity and session document ID server-side.
		op.UserID = clientUserID
		op.DocID = session.docID

		if err := session.ApplyOp(hm.ctx, op, hm.client); err != nil {
			slog.Error("failed to apply CRDT operation", "error", err, "docID", session.docID, "opID", op.ID)
			code := "APPLY_FAILED"
			if strings.Contains(err.Error(), "23503") || strings.Contains(err.Error(), "ops_log_doc_id_fkey") {
				code = "NOT_FOUND"
			}
			errPayload, _ := json.Marshal(ws.ErrorPayload{
				Error: err.Error(),
				OpID:  op.ID,
				Code:  code,
			})
			session.SendToClient(hm.client, ws.Message{
				Type:    ws.MsgTypeError,
				DocID:   session.docID,
				Payload: errPayload,
			})
		}

	case ws.MsgTypeCursor:
		if hm.client.IsPendingAuth() {
			session.ConfirmGuest(hm.ctx, hm.client)
		}
		var payload ws.CursorPayload
		if err := json.Unmarshal(hm.message.Payload, &payload); err != nil {
			slog.Error("failed to unmarshal cursor payload", "error", err)
			return
		}
		session.HandleCursor(hm.ctx, hm.client, payload.Position)

	case ws.MsgTypeSync:
		if hm.client.IsPendingAuth() {
			session.ConfirmGuest(hm.ctx, hm.client)
		}
		var payload ws.SyncPayload
		if err := json.Unmarshal(hm.message.Payload, &payload); err != nil {
			slog.Error("failed to unmarshal sync payload", "error", err)
			return
		}
		session.HandleSync(hm.ctx, hm.client, payload.LastSeenClock)

	case ws.MsgTypeStyleUpdate:
		if hm.client.IsPendingAuth() {
			session.ConfirmGuest(hm.ctx, hm.client)
		}
		clientRole := hm.client.Role()
		clientUserID := hm.client.UserID()
		if clientRole != document.RoleEditor && clientRole != document.RoleOwner {
			slog.Warn("discarding style_update from read-only client", "userID", clientUserID, "docID", session.docID, "role", clientRole)
			return
		}
		if h.docService == nil {
			return
		}
		if err := h.docService.UpdateStyle(hm.ctx, session.docID, hm.message.Payload, clientUserID); err != nil {
			slog.Error("failed to persist document style", "error", err, "docID", session.docID)
			return
		}
		session.BroadcastStyle(hm.ctx, hm.message.Payload, hm.client)
	}
}

// handleSessionOpBatch validates and persists a batch of consecutive op messages for a session.
func (h *Hub) handleSessionOpBatch(session *Session, batch []hubMessage) {
	items := make([]pendingBatchOp, 0, len(batch))
	for _, hm := range batch {
		if hm.client.IsPendingAuth() {
			session.ConfirmGuest(hm.ctx, hm.client)
		}
		var op crdt.Op
		if err := json.Unmarshal(hm.message.Payload, &op); err != nil {
			slog.Error("failed to unmarshal op payload in batch", "error", err)
			continue
		}
		clientRole := hm.client.Role()
		clientUserID := hm.client.UserID()
		if clientRole != document.RoleEditor && clientRole != document.RoleOwner {
			errPayload, _ := json.Marshal(ws.ErrorPayload{
				Error: "insufficient permissions to edit document",
				OpID:  op.ID,
				Code:  "FORBIDDEN",
			})
			session.SendToClient(hm.client, ws.Message{
				Type:    ws.MsgTypeError,
				DocID:   session.docID,
				Payload: errPayload,
			})
			continue
		}
		op.UserID = clientUserID
		op.DocID = session.docID
		items = append(items, pendingBatchOp{op: op, client: hm.client})
	}
	if len(items) == 0 {
		return
	}
	if err := session.ApplyOpsBatch(batch[0].ctx, items); err != nil {
		code := "APPLY_FAILED"
		if strings.Contains(err.Error(), "23503") || strings.Contains(err.Error(), "ops_log_doc_id_fkey") {
			code = "NOT_FOUND"
		}
		for _, item := range items {
			errPayload, _ := json.Marshal(ws.ErrorPayload{
				Error: err.Error(),
				OpID:  item.op.ID,
				Code:  code,
			})
			session.SendToClient(item.client, ws.Message{
				Type:    ws.MsgTypeError,
				DocID:   session.docID,
				Payload: errPayload,
			})
		}
	}
}

// retrieve an active session or instantiate a new one.
// If created, it spawns a goroutine to load document history asynchronously.
func (h *Hub) GetOrCreateSession(docID string) *Session {
	h.mu.Lock()
	defer h.mu.Unlock()

	session, ok := h.sessions[docID]
	if !ok {
		session = NewSession(docID, h.vService, h.pubSub)
		session.docService = h.docService
		h.sessions[docID] = session
		slog.Info("session created", "docID", docID)

		// Start sequential worker goroutine for the session
		session.StartWorker(h)

		// Hydrate session state from Postgres database asynchronously
		go func() {
			if err := session.LoadState(context.Background()); err != nil {
				slog.Error("failed to load session state", "error", err, "docID", docID)
				close(session.loadedChan)
				select {
				case h.loadFailed <- session:
				case <-h.quit:
				}
				return
			}
			// Start Redis subscription for real-time cluster sync
			if h.pubSub != nil {
				session.StartSubscriber(context.Background(), h.pubSub)
			}
			close(session.loadedChan) // Signal registration and operation routines to unblock
		}()
	}
	return session
}

// GetActiveSession returns a session if it is currently active, or nil.
func (h *Hub) GetActiveSession(docID string) *Session {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.sessions[docID]
}

// BroadcastCommentUpdate fans out a persisted comment change to all connected clients on the document.
func (h *Hub) BroadcastCommentUpdate(ctx context.Context, docID string, payload json.RawMessage) {
	session := h.GetActiveSession(docID)
	if session != nil {
		session.BroadcastComment(ctx, payload)
		return
	}
	if h.pubSub != nil {
		if err := h.pubSub.PublishCommentUpdate(ctx, docID, payload); err != nil {
			slog.Error("failed to publish comment update to redis", "error", err, "docID", docID)
		}
	}
}

// Shutdown signals the Hub event loop to terminate and close active sessions.
func (h *Hub) Shutdown() {
	select {
	case <-h.quit:
	default:
		close(h.quit)
	}
}
