package collab

import (
	"context"
	"encoding/json"
	"log/slog"
	"sync"

	"docstream/internal/auth"
	"docstream/internal/crdt"
	"docstream/internal/document"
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
	quit         chan struct{}
	mu           sync.RWMutex
	vService     version.Service
	pubSub       *RedisPubSub
	docService   document.Service
	tokenManager *auth.TokenManager
}

// NewHub initializes a websocket Hub with required dependencies.
func NewHub(vService version.Service, pubSub *RedisPubSub, docService document.Service, tokenManager *auth.TokenManager) *Hub {
	return &Hub{
		sessions:     make(map[string]*Session),
		register:     make(chan *Client),
		unregister:   make(chan *Client),
		operation:    make(chan hubMessage),
		loadFailed:   make(chan *Session, 16),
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
				close(session.opsChan)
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
			session.Join(client)

		case session := <-h.loadFailed:
			h.mu.Lock()
			if current, ok := h.sessions[session.docID]; ok && current == session {
				session.Close()
				close(session.opsChan)
				delete(h.sessions, session.docID)
			}
			h.mu.Unlock()
			for _, c := range session.DrainClients() {
				_ = c.conn.Close(websocket.StatusInternalError, "failed to load document state")
			}
			slog.Warn("failed session evicted from hub", "docID", session.docID)

		case client := <-h.unregister:
			h.mu.Lock()
			if session, ok := h.sessions[client.docID]; ok {
				session.Leave(client)
				// Clean up empty sessions and terminate Redis subscription to free memory
				if session.IsEmpty() {
					session.Close()
					delete(h.sessions, client.docID)
					close(session.opsChan)
					slog.Info("session closed (no active clients)", "docID", client.docID)
				}
			}
			h.mu.Unlock()

		case hm := <-h.operation:
			h.mu.RLock()
			session, ok := h.sessions[hm.client.docID]
			h.mu.RUnlock()
			if ok {
				select {
				case session.opsChan <- hm:
				default:
					slog.Warn("session ops channel full; dropping message", "docID", session.docID)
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
				session.AuthenticateClient(hm.ctx, hm.client, claims.UserID, role)
				slog.Info("client authenticated post-handshake", "userID", claims.UserID, "docID", session.docID)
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
			return
		}

		// Enforce authenticated identity and session document ID server-side.
		op.UserID = clientUserID
		op.DocID = session.docID

		if err := session.ApplyOp(hm.ctx, op, hm.client); err != nil {
			slog.Error("failed to apply CRDT operation, disconnecting client", "error", err, "docID", session.docID)
			_ = hm.client.conn.Close(websocket.StatusPolicyViolation, "crdt synchronization desync")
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

// retrieve an active session or instantiate a new one.
// If created, it spawns a goroutine to load document history asynchronously.
func (h *Hub) GetOrCreateSession(docID string) *Session {
	h.mu.Lock()
	defer h.mu.Unlock()

	session, ok := h.sessions[docID]
	if !ok {
		session = NewSession(docID, h.vService, h.pubSub)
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

// Shutdown signals the Hub event loop to terminate and close active sessions.
func (h *Hub) Shutdown() {
	select {
	case <-h.quit:
	default:
		close(h.quit)
	}
}
