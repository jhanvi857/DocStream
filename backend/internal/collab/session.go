package collab

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"docstream/internal/crdt"
	"docstream/internal/document"
	"docstream/internal/version"
	"docstream/internal/ws"
	"docstream/pkg/trie"

	"github.com/google/uuid"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"
	"nhooyr.io/websocket"
)

const maxSessionOpsQueue = 50000

type lifecycleKind int

const (
	lifecycleJoin lifecycleKind = iota
	lifecycleLeave
)

type lifecycleEvent struct {
	kind   lifecycleKind
	client *Client
}

// coordinate real-time sync and presence for a single active document.
type Session struct {
	docID           string
	clients         map[*Client]bool
	crdtDoc         *crdt.CRDTDoc
	mu              sync.RWMutex
	vService        version.Service
	docService      document.Service
	snapshotVersion int
	loadedChan      chan struct{}
	loadErr         error
	loadFailed      atomic.Bool
	pubSub          *RedisPubSub
	subMu           sync.Mutex
	cancelSub       context.CancelFunc
	opsMu           sync.Mutex
	opsQueue        []hubMessage
	opsNotify       chan struct{}
	opsClosed       bool
	lifecycleMu     sync.Mutex
	lifecycleQueue  []lifecycleEvent
	lifecycleNotify chan struct{}
	clientCount     atomic.Int64
	pendingJoins    atomic.Int64

	// Presence + Cursor tracking (in-memory only)
	cursors map[string]int // client.id -> cursor index

	// Words trie for local text autocomplete suggestions (Copilot-like)
	dirty     bool
	wordsTrie *trie.Trie
}

// NewSession initializes a document Session with its dependencies.
func NewSession(docID string, vService version.Service, pubSub *RedisPubSub) *Session {
	return &Session{
		docID:           docID,
		clients:         make(map[*Client]bool),
		crdtDoc:         crdt.NewCRDTDoc(),
		vService:        vService,
		pubSub:          pubSub,
		snapshotVersion: 0,
		loadedChan:      make(chan struct{}),
		cursors:         make(map[string]int),
		opsNotify:       make(chan struct{}, 1),
		lifecycleNotify: make(chan struct{}, 1),
		dirty:           true,
		wordsTrie:       trie.NewTrie(10000),
	}
}

// EnqueueJoin queues a client join on the session's dedicated lifecycle queue without blocking Hub.Run.
func (s *Session) EnqueueJoin(client *Client) {
	s.pendingJoins.Add(1)
	s.enqueueLifecycle(lifecycleEvent{kind: lifecycleJoin, client: client})
}

// EnqueueLeave queues a client leave on the session's dedicated lifecycle queue without blocking Hub.Run.
func (s *Session) EnqueueLeave(client *Client) {
	s.enqueueLifecycle(lifecycleEvent{kind: lifecycleLeave, client: client})
}

func (s *Session) enqueueLifecycle(ev lifecycleEvent) {
	s.lifecycleMu.Lock()
	s.lifecycleQueue = append(s.lifecycleQueue, ev)
	s.lifecycleMu.Unlock()
	select {
	case s.lifecycleNotify <- struct{}{}:
	default:
	}
}

func (s *Session) drainLifecycle(h *Hub) {
	for {
		s.lifecycleMu.Lock()
		if len(s.lifecycleQueue) == 0 {
			s.lifecycleMu.Unlock()
			return
		}
		events := s.lifecycleQueue
		s.lifecycleQueue = nil
		s.lifecycleMu.Unlock()

		for _, ev := range events {
			switch ev.kind {
			case lifecycleJoin:
				s.Join(ev.client)
			case lifecycleLeave:
				s.Leave(ev.client)
				if s.IsEmpty() {
					select {
					case h.sessionEmpty <- s:
					case <-h.quit:
					}
				}
			}
		}
	}
}

// EnqueueOp appends an incoming client message to the session's queue without blocking Hub.Run.
// Returns false if the session is closed or exceeds maxSessionOpsQueue.
func (s *Session) EnqueueOp(hm hubMessage) bool {
	s.opsMu.Lock()
	if s.opsClosed || len(s.opsQueue) >= maxSessionOpsQueue {
		s.opsMu.Unlock()
		return false
	}
	s.opsQueue = append(s.opsQueue, hm)
	s.opsMu.Unlock()
	select {
	case s.opsNotify <- struct{}{}:
	default:
	}
	return true
}

// CloseOps marks the session's operation queue closed and wakes the worker to exit.
func (s *Session) CloseOps() {
	s.opsMu.Lock()
	s.opsClosed = true
	s.opsMu.Unlock()
	select {
	case s.opsNotify <- struct{}{}:
	default:
	}
}

// StartWorker spins up the worker goroutine to process lifecycle and operation events sequentially.
func (s *Session) StartWorker(h *Hub) {
	go func() {
		<-s.loadedChan
		if s.loadFailed.Load() {
			return
		}
		for {
			s.drainLifecycle(h)

			s.opsMu.Lock()
			if len(s.opsQueue) > 0 {
				batch := s.opsQueue
				s.opsQueue = nil
				s.opsMu.Unlock()
				for i := 0; i < len(batch); {
					s.drainLifecycle(h)
					if batch[i].message.Type == ws.MsgTypeOp {
						j := i + 1
						for j < len(batch) && batch[j].message.Type == ws.MsgTypeOp && j-i < 250 {
							j++
						}
						if j-i > 1 {
							h.handleSessionOpBatch(s, batch[i:j])
							i = j
							continue
						}
					}
					h.handleSessionMessage(s, batch[i])
					i++
				}
				continue
			}
			closed := s.opsClosed
			s.opsMu.Unlock()
			if closed {
				return
			}

			select {
			case <-s.lifecycleNotify:
				s.drainLifecycle(h)
			case <-s.opsNotify:
			}
		}
	}()
}

// subscribe to the Redis pub/sub channel for this document.
func (s *Session) StartSubscriber(ctx context.Context, rps *RedisPubSub) {
	s.subMu.Lock()
	s.pubSub = rps
	// Store cancel function to tear down subscription later
	subCtx, cancel := context.WithCancel(ctx)
	s.cancelSub = cancel
	s.subMu.Unlock()

	channel := fmt.Sprintf("doc:%s", s.docID)
	pubsub := rps.client.Subscribe(subCtx, channel)

	go func() {
		defer pubsub.Close()
		ch := pubsub.Channel()
		slog.Info("redis pubsub subscriber loop started", "docID", s.docID)

		for {
			select {
			case <-subCtx.Done():
				slog.Info("redis pubsub subscriber context cancelled; exiting loop", "docID", s.docID)
				return
			case msg, ok := <-ch:
				if !ok {
					slog.Info("redis pubsub channel closed; exiting loop", "docID", s.docID)
					return
				}

				var rmsg RedisMessage
				if err := json.Unmarshal([]byte(msg.Payload), &rmsg); err != nil {
					slog.Error("failed to unmarshal redis message", "error", err, "docID", s.docID)
					continue
				}
				if rmsg.Type == "permission_revoked" {
					s.HandlePermissionRevoked(subCtx, rmsg.UserID)
					continue
				}
				if rmsg.SenderInstanceID == rps.instanceID {
					continue
				}

				if rmsg.Type == "style_update" {
					s.broadcastLocalStyle(rmsg.StylePayload, nil)
					continue
				}

				if rmsg.Type == "comment_update" {
					s.broadcastLocalComment(rmsg.CommentPayload)
					continue
				}

				// Apply operations received from other server instances
				if err := s.ApplyRemoteOp(subCtx, rmsg.Op); err != nil {
					slog.Error("failed to apply remote operation", "error", err, "docID", s.docID)
				}
			}
		}
	}()
}

// BroadcastStyle relays a style_update to other local clients and publishes it to Redis.
func (s *Session) BroadcastStyle(ctx context.Context, stylePayload json.RawMessage, sender *Client) {
	s.broadcastLocalStyle(stylePayload, sender)
	if s.pubSub != nil {
		if err := s.pubSub.PublishStyle(ctx, s.docID, stylePayload); err != nil {
			slog.Error("failed to publish style update to redis", "error", err, "docID", s.docID)
		}
	}
}

// BroadcastComment relays a comment_update to all local clients and publishes it to Redis.
func (s *Session) BroadcastComment(ctx context.Context, commentPayload json.RawMessage) {
	s.broadcastLocalComment(commentPayload)
	if s.pubSub != nil {
		if err := s.pubSub.PublishCommentUpdate(ctx, s.docID, commentPayload); err != nil {
			slog.Error("failed to publish comment update to redis", "error", err, "docID", s.docID)
		}
	}
}

func (s *Session) broadcastLocalComment(commentPayload json.RawMessage) {
	wsMsg := ws.Message{
		Type:    ws.MsgTypeCommentUpdate,
		DocID:   s.docID,
		Payload: commentPayload,
	}

	var slowClients []*Client
	s.mu.RLock()
	for c := range s.clients {
		select {
		case c.send <- wsMsg:
		default:
			slog.Warn("client send channel full during comment broadcast; closing slow client", "userID", c.userID, "docID", s.docID)
			slowClients = append(slowClients, c)
		}
	}
	s.mu.RUnlock()

	for _, c := range slowClients {
		_ = c.conn.Close(websocket.StatusPolicyViolation, "slow client")
	}
}

func (s *Session) broadcastLocalStyle(stylePayload json.RawMessage, exclude *Client) {
	wsMsg := ws.Message{
		Type:    ws.MsgTypeStyleUpdate,
		DocID:   s.docID,
		Payload: stylePayload,
	}

	var slowClients []*Client
	s.mu.RLock()
	for c := range s.clients {
		if c == exclude {
			continue
		}
		select {
		case c.send <- wsMsg:
		default:
			slog.Warn("client send channel full during style broadcast; closing slow client", "userID", c.userID, "docID", s.docID)
			slowClients = append(slowClients, c)
		}
	}
	s.mu.RUnlock()

	for _, c := range slowClients {
		_ = c.conn.Close(websocket.StatusPolicyViolation, "slow client")
	}
}

// HandlePermissionRevoked re-verifies connected clients and closes or updates any whose access changed.
func (s *Session) HandlePermissionRevoked(ctx context.Context, targetUserID string) {
	if s.docService == nil {
		return
	}

	s.mu.RLock()
	clients := make([]*Client, 0, len(s.clients))
	for c := range s.clients {
		if targetUserID == "" || c.UserID() == targetUserID {
			clients = append(clients, c)
		}
	}
	s.mu.RUnlock()

	for _, c := range clients {
		uid := c.UserID()
		// Guests use a non-UUID prefix; pass empty userID to GetRole for public-access check.
		lookupUID := uid
		if strings.HasPrefix(uid, "guest-") {
			lookupUID = ""
		}
		newRole, err := s.docService.GetRole(ctx, s.docID, lookupUID)
		if err != nil {
			slog.Info("disconnecting client after permission revocation", "userID", uid, "docID", s.docID)
			_ = c.conn.Close(websocket.StatusPolicyViolation, "access revoked")
			continue
		}
		c.mu.Lock()
		c.role = newRole
		c.mu.Unlock()
	}
}

// retrieve the document snapshot from Postgres and replay newer operations.
func (s *Session) LoadState(ctx context.Context) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	content, ops, versionNum, err := s.vService.LoadDocumentState(ctx, s.docID)
	if err != nil {
		s.loadErr = err
		s.loadFailed.Store(true)
		return err
	}

	// 1. Initialize CRDT sequence from snapshot bytes
	doc, err := crdt.FromJSON(content)
	if err != nil {
		s.loadErr = err
		s.loadFailed.Store(true)
		return err
	}
	s.crdtDoc = doc
	s.snapshotVersion = versionNum

	// 2. Replay all incremental logs on top of the snapshot
	for _, op := range ops {
		collabOp := crdt.Op{
			ID:        op.ID,
			DocID:     op.DocID,
			UserID:    op.UserID,
			OpType:    op.OpType,
			CharID:    op.CharID,
			Char:      op.Char,
			AfterID:   op.AfterID,
			IsDeleted: op.IsDeleted,
			CreatedAt: op.CreatedAt,
		}

		if len(op.VectorClock) > 0 && string(op.VectorClock) != "null" {
			_ = json.Unmarshal(op.VectorClock, &collabOp.VectorClock)
		}

		if err := s.crdtDoc.Apply(collabOp); err != nil {
			slog.Error("failed to replay operation during session load", "error", err, "docID", s.docID)
		}
	}

	slog.Info("session state loaded successfully", "docID", s.docID, "snapshotVersion", s.snapshotVersion, "replayedOps", len(ops))
	return nil
}

// register a client to the session and broadcast a join presence event (if auth is confirmed).
func (s *Session) Join(client *Client) {
	s.mu.Lock()
	if !s.clients[client] {
		s.clients[client] = true
		s.clientCount.Add(1)
	}
	s.pendingJoins.Add(-1)
	s.cursors[client.id] = 0 // Initialize cursor position
	slog.Info("client joined session", "userID", client.userID, "docID", s.docID, "isPendingAuth", client.isPendingAuth)

	// Send presence of all existing authenticated clients to the joining client
	for existingClient := range s.clients {
		existingUID := existingClient.UserID()
		existingName := existingClient.UserName()
		if existingUID != client.UserID() && !existingClient.IsPendingAuth() {
			color := GetDeterministicColor(existingUID)
			payload, _ := json.Marshal(ws.PresencePayload{
				UserID:   existingUID,
				UserName: existingName,
				Color:    color,
				Action:   "join",
			})
			s.trySend(client, ws.Message{
				Type:    ws.MsgTypePresence,
				DocID:   s.docID,
				Payload: payload,
			})
		}
	}
	isPending := client.IsPendingAuth()
	userID := client.UserID()
	userName := client.UserName()
	s.mu.Unlock()

	// Only publish/broadcast JOIN presence if authentication is resolved
	if !isPending {
		color := GetDeterministicColor(userID)
		if s.pubSub != nil {
			_ = s.pubSub.SetPresence(context.Background(), s.docID, client.id, userID, userName, color)
		}

		payload, _ := json.Marshal(ws.PresencePayload{
			UserID:   userID,
			UserName: userName,
			Color:    color,
			Action:   "join",
		})

		s.Broadcast(ws.Message{
			Type:    ws.MsgTypePresence,
			DocID:   s.docID,
			Payload: payload,
		}, client)
	}
}

// AuthenticateClient resolves pending/guest client identity post-handshake, reconciles guest presence, and announces the authenticated identity.
func (s *Session) AuthenticateClient(ctx context.Context, client *Client, newUserID string, newUserName string, role document.Role) {
	if newUserName == "" {
		newUserName = newUserID
	}
	client.mu.Lock()
	oldUserID := client.userID
	oldUserName := client.userName
	wasPending := client.isPendingAuth
	client.userID = newUserID
	client.userName = newUserName
	client.role = role
	client.isPendingAuth = false
	client.isGuest = false
	client.mu.Unlock()

	// Server-side Reconciliation Step:
	// If a guest-prefixed identity was previously recorded in Redis presence set for this connection ID, delete it
	if s.pubSub != nil {
		staleGuestID, _ := s.pubSub.ReconcileGuestPresence(ctx, s.docID, client.id)
		if staleGuestID != "" || strings.HasPrefix(oldUserID, "guest-") {
			ghostID := staleGuestID
			if ghostID == "" {
				ghostID = oldUserID
			}
			ghostName := oldUserName
			if ghostName == "" {
				ghostName = "Guest"
			}
			// Broadcast LEAVE for the stale guest entry before the next presence snapshot is sent to other clients
			leavePayload, _ := json.Marshal(ws.PresencePayload{
				UserID:   ghostID,
				UserName: ghostName,
				Color:    GetDeterministicColor(ghostID),
				Action:   "leave",
			})
			s.Broadcast(ws.Message{
				Type:    ws.MsgTypePresence,
				DocID:   s.docID,
				Payload: leavePayload,
			}, nil)
		}

		color := GetDeterministicColor(newUserID)
		_ = s.pubSub.SetPresence(ctx, s.docID, client.id, newUserID, newUserName, color)
	}

	// Broadcast JOIN Presence for the authenticated identity
	color := GetDeterministicColor(newUserID)
	payload, _ := json.Marshal(ws.PresencePayload{
		UserID:   newUserID,
		UserName: newUserName,
		Color:    color,
		Action:   "join",
	})

	var exclude *Client
	if !wasPending {
		exclude = client
	}

	s.Broadcast(ws.Message{
		Type:    ws.MsgTypePresence,
		DocID:   s.docID,
		Payload: payload,
	}, exclude)
}

// ConfirmGuest finalizes a guest identity for clients joining public documents without a token.
func (s *Session) ConfirmGuest(ctx context.Context, client *Client) {
	client.mu.Lock()
	if !client.isPendingAuth {
		client.mu.Unlock()
		return
	}
	client.isPendingAuth = false
	userID := client.userID
	userName := client.userName
	if userName == "" {
		userName = "Guest"
	}
	client.mu.Unlock()

	color := GetDeterministicColor(userID)
	if s.pubSub != nil {
		_ = s.pubSub.SetPresence(ctx, s.docID, client.id, userID, userName, color)
	}

	payload, _ := json.Marshal(ws.PresencePayload{
		UserID:   userID,
		UserName: userName,
		Color:    color,
		Action:   "join",
	})

	s.Broadcast(ws.Message{
		Type:    ws.MsgTypePresence,
		DocID:   s.docID,
		Payload: payload,
	}, client)
}

// removes a client, purges in-memory cursor, and broadcasts a leave presence event.
func (s *Session) Leave(client *Client) {
	s.mu.Lock()
	wasPending := client.IsPendingAuth()
	userID := client.UserID()
	userName := client.UserName()
	if _, ok := s.clients[client]; ok {
		delete(s.clients, client)
		delete(s.cursors, client.id)
		s.clientCount.Add(-1)
		close(client.send)
		slog.Info("client left session", "userID", userID, "docID", s.docID)
	}
	s.mu.Unlock()

	if s.pubSub != nil {
		_ = s.pubSub.RemovePresence(context.Background(), s.docID, client.id)
	}

	if !wasPending {
		// Broadcast Leave Presence
		color := GetDeterministicColor(userID)
		payload, _ := json.Marshal(ws.PresencePayload{
			UserID:   userID,
			UserName: userName,
			Color:    color,
			Action:   "leave",
		})

		s.Broadcast(ws.Message{
			Type:    ws.MsgTypePresence,
			DocID:   s.docID,
			Payload: payload,
		}, client)
	}
}

// update a client's cursor position and broadcasts it to session peers.
func (s *Session) HandleCursor(ctx context.Context, client *Client, position int) {
	ctx, span := otel.Tracer("session").Start(ctx, "session.HandleCursor",
		trace.WithAttributes(
			attribute.String("userID", client.userID),
			attribute.Int("position", position),
		),
	)
	defer span.End()

	s.mu.Lock()
	s.cursors[client.id] = position
	s.mu.Unlock()

	userID := client.UserID()
	userName := client.UserName()
	color := GetDeterministicColor(userID)
	payload, _ := json.Marshal(ws.CursorPayload{
		Position: position,
		UserID:   userID,
		UserName: userName,
		Color:    color,
	})

	s.Broadcast(ws.Message{
		Type:    ws.MsgTypeCursor,
		DocID:   s.docID,
		Payload: payload,
	}, client)
}

// execute the synchronization protocol for connecting and reconnecting clients.
func (s *Session) HandleSync(ctx context.Context, client *Client, lastSeenClock int) {
	ctx, span := otel.Tracer("session").Start(ctx, "session.HandleSync",
		trace.WithAttributes(
			attribute.String("userID", client.userID),
			attribute.Int("lastSeenClock", lastSeenClock),
		),
	)
	defer span.End()

	s.mu.Lock()
	defer s.mu.Unlock()

	// 1. Retrieve total operation count for this document
	totalOps, err := s.vService.GetTotalOpsCount(ctx, s.docID)
	if err != nil {
		slog.Error("failed to retrieve operations count during sync", "error", err, "docID", s.docID)
		s.sendSyncError(client, "failed to process document sync")
		return
	}

	if lastSeenClock == 0 {
		// Fresh Connection: Send the entire document structure means sequence of nodes + tombstones
		charsBytes, err := s.crdtDoc.ToJSON()
		if err != nil {
			slog.Error("failed to serialize CRDT state for sync", "error", err, "docID", s.docID)
			s.sendSyncError(client, "failed to process document state")
			return
		}

		s.trySend(client, ws.Message{
			Type:    ws.MsgTypeSync,
			DocID:   s.docID,
			Payload: charsBytes,
		})
	} else {
		// Reconnect: Query and push only operations logged after the client's offset
		ops, err := s.vService.GetOpsAfter(ctx, s.docID, lastSeenClock)
		if err != nil {
			slog.Error("failed to query operations drift for sync", "error", err, "offset", lastSeenClock, "docID", s.docID)
			s.sendSyncError(client, "failed to process operations sync")
			return
		}

		for _, op := range ops {
		collabOp := crdt.Op{
				ID:        op.ID,
				DocID:     op.DocID,
				UserID:    op.UserID,
				OpType:    op.OpType,
				CharID:    op.CharID,
				Char:      op.Char,
				AfterID:   op.AfterID,
				IsDeleted: op.IsDeleted,
				CreatedAt: op.CreatedAt,
			}
			if len(op.VectorClock) > 0 && string(op.VectorClock) != "null" {
				_ = json.Unmarshal(op.VectorClock, &collabOp.VectorClock)
			}

			payload, _ := json.Marshal(collabOp)
			s.trySend(client, ws.Message{
				Type:    ws.MsgTypeOp,
				DocID:   s.docID,
				Payload: payload,
			})
		}
	}

	// 2. Transmit sync completion marker with server sequence version
	completePayload, _ := json.Marshal(ws.SyncCompletePayload{
		ServerClock: totalOps,
		UserID:      client.userID,
	})
	s.trySend(client, ws.Message{
		Type:    ws.MsgTypeSyncComplete,
		DocID:   s.docID,
		Payload: completePayload,
	})
}

func (s *Session) sendSyncError(client *Client, msg string) {
	payload, _ := json.Marshal(map[string]string{"error": msg})
	s.trySend(client, ws.Message{
		Type:    ws.MsgTypeError,
		DocID:   s.docID,
		Payload: payload,
	})
}

// trySend sends a message to client. Caller must hold s.mu.
func (s *Session) trySend(client *Client, msg ws.Message) {
	if _, ok := s.clients[client]; !ok {
		return
	}
	select {
	case client.send <- msg:
	default:
		slog.Warn("client send channel full; closing slow client", "userID", client.userID, "docID", s.docID, "type", msg.Type)
		go func(c *Client) {
			_ = c.conn.Close(websocket.StatusPolicyViolation, "slow client")
		}(client)
	}
}

// SendToClient safely sends a message to a single client if still in the session.
func (s *Session) SendToClient(client *Client, msg ws.Message) {
	s.mu.RLock()
	_, ok := s.clients[client]
	if !ok {
		s.mu.RUnlock()
		return
	}
	var slow bool
	select {
	case client.send <- msg:
	default:
		slow = true
	}
	s.mu.RUnlock()

	if slow {
		slog.Warn("client send channel full; closing slow client", "userID", client.userID, "docID", s.docID, "type", msg.Type)
		_ = client.conn.Close(websocket.StatusPolicyViolation, "slow client")
	}
}

// distribute a message to all clients in the session, optionally skipping a target client.
func (s *Session) Broadcast(msg ws.Message, excludeClient *Client) {
	var slowClients []*Client
	s.mu.RLock()
	for client := range s.clients {
		if excludeClient != nil && client.id == excludeClient.id {
			continue
		}
		select {
		case client.send <- msg:
		default:
			slog.Warn("client send channel full; closing slow client", "userID", client.userID, "docID", s.docID)
			slowClients = append(slowClients, client)
		}
	}
	s.mu.RUnlock()

	for _, c := range slowClients {
		_ = c.conn.Close(websocket.StatusPolicyViolation, "slow client")
	}
}

// update the document CRDT structure, persists the change, publishes to Redis Pub/Sub, and broadcasts.
func (s *Session) ApplyOp(ctx context.Context, op crdt.Op, excludeClient *Client) error {
	ctx, span := otel.Tracer("session").Start(ctx, "session.ApplyOp",
		trace.WithAttributes(
			attribute.String("userID", op.UserID),
			attribute.String("opType", op.OpType),
			attribute.String("charID", op.CharID),
		),
	)
	defer span.End()

	var slowClients []*Client

	s.mu.Lock()

	// Always override with server-side time to eliminate client clock-drift / timezone bugs
	// Doing this under the lock ensures strict monotonic ordering and prevents a gap between
	// the snapshot timestamp and subsequent queued operation timestamps.
	op.CreatedAt = time.Now()

	// 1. Validate operation type before persisting
	if op.OpType != "insert" && op.OpType != "delete" {
		s.mu.Unlock()
		err := fmt.Errorf("unknown operation type: %s", op.OpType)
		span.RecordError(err)
		return err
	}

	// 2. Persist the operation to PostgreSQL before mutating in-memory / broadcasting
	vcJSON, _ := json.Marshal(op.VectorClock)

	opID := op.ID
	if _, err := uuid.Parse(opID); err != nil {
		opID = uuid.New().String()
	}
	createdAt := op.CreatedAt
	if createdAt.IsZero() {
		createdAt = time.Now()
	}

	dbOp := &version.Op{
		ID:          opID,
		DocID:       op.DocID,
		UserID:      op.UserID,
		OpType:      op.OpType,
		CharID:      op.CharID,
		Char:        op.Char,
		AfterID:     op.AfterID,
		IsDeleted:   op.IsDeleted,
		VectorClock: vcJSON,
		CreatedAt:   createdAt,
	}

	persistCtx, cancelPersist := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelPersist()

	shouldSnapshot, err := s.vService.PersistOp(persistCtx, dbOp)
	if err != nil {
		s.mu.Unlock()
		span.RecordError(err)
		slog.Error("failed to persist operation in DB", "error", err, "docID", s.docID)
		return err
	}

	// 3. Apply operational changes locally
	if err := s.crdtDoc.Apply(op); err != nil {
		s.mu.Unlock()
		span.RecordError(err)
		return err
	}
	s.dirty = true

	// 4. Publish operation to Redis Pub/Sub channel synchronously to preserve per-session ordering
	if s.pubSub != nil {
		pubCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		if err := s.pubSub.PublishOp(pubCtx, s.docID, op); err != nil {
			slog.Error("failed to publish operation to Redis Pub/Sub", "error", err, "docID", s.docID)
		}
		cancel()
	}

	// 4. Take a snapshot every 100 operations to optimize replay load times
	if shouldSnapshot {
		slog.Info("triggering document snapshotting", "docID", s.docID)
		snapshotBytes, err := s.crdtDoc.ToJSON()
		if err == nil {
			nextVersion := s.snapshotVersion + 1
			err = s.vService.SaveSnapshot(persistCtx, s.docID, snapshotBytes, nextVersion)
			if err != nil {
				slog.Error("failed to save snapshot in DB", "error", err, "docID", s.docID)
			} else {
				s.snapshotVersion = nextVersion
				slog.Info("document snapshot saved", "docID", s.docID, "version", nextVersion)
			}
		} else {
			slog.Error("failed to serialize CRDT state for snapshotting", "error", err, "docID", s.docID)
		}
	}

	// 5. Format operation message for fan-out
	payload, err := json.Marshal(op)
	if err != nil {
		s.mu.Unlock()
		return err
	}

	msg := ws.Message{
		Type:    ws.MsgTypeOp,
		DocID:   s.docID,
		Payload: payload,
	}

	// 6. Send ACK to originating client and broadcast to sibling connections
	if excludeClient != nil && s.clients[excludeClient] {
		ackPayload, _ := json.Marshal(ws.AckPayload{
			OpID:   op.ID,
			CharID: op.CharID,
		})
		ackMsg := ws.Message{
			Type:    ws.MsgTypeAck,
			DocID:   s.docID,
			Payload: ackPayload,
		}
		select {
		case excludeClient.send <- ackMsg:
		default:
			slog.Warn("client send channel full during ack; closing slow client", "userID", excludeClient.userID)
			slowClients = append(slowClients, excludeClient)
		}
	}

	for client := range s.clients {
		if excludeClient != nil && client.id == excludeClient.id {
			continue
		}
		select {
		case client.send <- msg:
		default:
			slog.Warn("client send channel full during op broadcast; closing slow client", "userID", client.userID)
			slowClients = append(slowClients, client)
		}
	}
	s.mu.Unlock()

	for _, c := range slowClients {
		_ = c.conn.Close(websocket.StatusPolicyViolation, "slow client")
	}

	return nil
}

type pendingBatchOp struct {
	op     crdt.Op
	client *Client
}

// ApplyOpsBatch persists a batch of CRDT operations in a single DB round-trip before applying locally and broadcasting.
func (s *Session) ApplyOpsBatch(ctx context.Context, items []pendingBatchOp) error {
	if len(items) == 0 {
		return nil
	}

	s.mu.Lock()
	now := time.Now()
	dbOps := make([]*version.Op, 0, len(items))
	validItems := make([]pendingBatchOp, 0, len(items))

	for _, item := range items {
		op := item.op
		op.CreatedAt = now
		if op.OpType != "insert" && op.OpType != "delete" {
			continue
		}
		vcJSON, _ := json.Marshal(op.VectorClock)
		opID := op.ID
		if _, err := uuid.Parse(opID); err != nil {
			opID = uuid.New().String()
		}
		dbOps = append(dbOps, &version.Op{
			ID:          opID,
			DocID:       op.DocID,
			UserID:      op.UserID,
			OpType:      op.OpType,
			CharID:      op.CharID,
			Char:        op.Char,
			AfterID:     op.AfterID,
			IsDeleted:   op.IsDeleted,
			VectorClock: vcJSON,
			CreatedAt:   now,
		})
		validItems = append(validItems, pendingBatchOp{op: op, client: item.client})
	}

	if len(dbOps) == 0 {
		s.mu.Unlock()
		return nil
	}

	persistCtx, cancelPersist := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancelPersist()

	shouldSnapshot, err := s.vService.PersistOpsBatch(persistCtx, dbOps)
	if err != nil {
		s.mu.Unlock()
		slog.Error("failed to persist operation batch in DB", "error", err, "docID", s.docID, "count", len(dbOps))
		return err
	}

	var slowClients []*Client
	for _, item := range validItems {
		op := item.op
		if err := s.crdtDoc.Apply(op); err != nil {
			slog.Error("failed to apply op in batch", "error", err, "docID", s.docID, "opID", op.ID)
			continue
		}
		s.dirty = true

		if s.pubSub != nil {
			pubCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			if err := s.pubSub.PublishOp(pubCtx, s.docID, op); err != nil {
				slog.Error("failed to publish operation to Redis Pub/Sub", "error", err, "docID", s.docID)
			}
			cancel()
		}

		payload, err := json.Marshal(op)
		if err != nil {
			continue
		}
		msg := ws.Message{
			Type:    ws.MsgTypeOp,
			DocID:   s.docID,
			Payload: payload,
		}

		if item.client != nil && s.clients[item.client] {
			ackPayload, _ := json.Marshal(ws.AckPayload{
				OpID:   op.ID,
				CharID: op.CharID,
			})
			select {
			case item.client.send <- ws.Message{Type: ws.MsgTypeAck, DocID: s.docID, Payload: ackPayload}:
			default:
				slowClients = append(slowClients, item.client)
			}
		}

		for client := range s.clients {
			if item.client != nil && client.id == item.client.id {
				continue
			}
			select {
			case client.send <- msg:
			default:
				slowClients = append(slowClients, client)
			}
		}
	}

	if shouldSnapshot {
		snapshotBytes, err := s.crdtDoc.ToJSON()
		if err == nil {
			nextVersion := s.snapshotVersion + 1
			if err := s.vService.SaveSnapshot(persistCtx, s.docID, snapshotBytes, nextVersion); err != nil {
				slog.Error("failed to save snapshot in DB", "error", err, "docID", s.docID)
			} else {
				s.snapshotVersion = nextVersion
				slog.Info("document snapshot saved", "docID", s.docID, "version", nextVersion)
			}
		}
	}
	s.mu.Unlock()

	for _, c := range slowClients {
		_ = c.conn.Close(websocket.StatusPolicyViolation, "slow client")
	}
	return nil
}

// apply an operation from Redis that is already persisted and broadcast to all local clients.
func (s *Session) ApplyRemoteOp(ctx context.Context, op crdt.Op) error {
	ctx, span := otel.Tracer("session").Start(ctx, "session.ApplyRemoteOp",
		trace.WithAttributes(
			attribute.String("userID", op.UserID),
			attribute.String("opType", op.OpType),
			attribute.String("charID", op.CharID),
		),
	)
	defer span.End()

	var slowClients []*Client

	s.mu.Lock()

	// 1. Apply CRDT changes locally in memory
	if err := s.crdtDoc.Apply(op); err != nil {
		s.mu.Unlock()
		span.RecordError(err)
		return err
	}
	s.dirty = true

	// 2. Format operation message for fan-out
	payload, err := json.Marshal(op)
	if err != nil {
		s.mu.Unlock()
		span.RecordError(err)
		return err
	}

	msg := ws.Message{
		Type:    ws.MsgTypeOp,
		DocID:   s.docID,
		Payload: payload,
	}

	// 3. Broadcast to all clients connected to this instance (no exclusion)
	for client := range s.clients {
		select {
		case client.send <- msg:
		default:
			slog.Warn("client send channel full during remote op broadcast; closing slow client", "userID", client.userID)
			slowClients = append(slowClients, client)
		}
	}
	s.mu.Unlock()

	for _, c := range slowClients {
		_ = c.conn.Close(websocket.StatusPolicyViolation, "slow client")
	}

	return nil
}

// map a userID string deterministically to a hexadecimal color.
func GetDeterministicColor(userID string) string {
	var hash uint32 = 5381
	for i := 0; i < len(userID); i++ {
		hash = ((hash << 5) + hash) + uint32(userID[i])
	}
	colors := []string{
		"#E02424", // Red
		"#3F83F8", // Blue
		"#0E9F6E", // Green
		"#D03801", // Orange
		"#7E3AF2", // Purple
		"#ECE513", // Yellow
		"#06B6D4", // Cyan
		"#EC4899", // Pink
	}
	return colors[hash%uint32(len(colors))]
}

// SuggestWords returns prefix-matched suggestions from the document's active text content.
func (s *Session) SuggestWords(prefix string, limit int) []trie.Suggestion {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.dirty {
		// Rebuild the words trie from the current document text content
		s.wordsTrie = trie.NewTrie(10000) // max budget of 10,000 words
		text := s.crdtDoc.ToText()
		words := extractWords(text)
		for _, w := range words {
			s.wordsTrie.Insert(w)
		}
		s.dirty = false
	}

	return s.wordsTrie.Suggest(prefix, limit)
}

func extractWords(text string) []string {
	var words []string
	var current []rune
	for _, r := range text {
		// A word consists of letters, digits, and underscores
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' {
			current = append(current, r)
		} else {
			if len(current) >= 2 {
				words = append(words, string(current))
			}
			current = current[:0]
		}
	}
	if len(current) >= 2 {
		words = append(words, string(current))
	}
	return words
}

// IsEmpty returns true if there are no active or pending-join clients in the session.
func (s *Session) IsEmpty() bool {
	return s.pendingJoins.Load() == 0 && s.clientCount.Load() == 0
}

// HasLoadError returns true if the session failed to load initial document state.
func (s *Session) HasLoadError() bool {
	return s.loadFailed.Load()
}

// DrainClients removes and closes all active and queued-join client send channels, returning
// the clients so callers can close their underlying WebSocket connections outside s.mu.
func (s *Session) DrainClients() []*Client {
	seen := make(map[*Client]bool)
	var clients []*Client

	s.lifecycleMu.Lock()
	queued := s.lifecycleQueue
	s.lifecycleQueue = nil
	s.lifecycleMu.Unlock()

	s.mu.Lock()
	for _, ev := range queued {
		if ev.kind == lifecycleJoin {
			s.pendingJoins.Add(-1)
			if !s.clients[ev.client] && !seen[ev.client] {
				seen[ev.client] = true
				close(ev.client.send)
				clients = append(clients, ev.client)
			}
		}
	}
	for c := range s.clients {
		delete(s.clients, c)
		delete(s.cursors, c.id)
		s.clientCount.Add(-1)
		if !seen[c] {
			seen[c] = true
			close(c.send)
			clients = append(clients, c)
		}
	}
	s.mu.Unlock()
	return clients
}

// Close safely cancels the Redis subscriber context if active without blocking on s.mu.
func (s *Session) Close() {
	s.subMu.Lock()
	defer s.subMu.Unlock()
	if s.cancelSub != nil {
		s.cancelSub()
		s.cancelSub = nil
	}
}
