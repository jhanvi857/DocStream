package collab

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"docstream/internal/auth"
	"docstream/internal/document"
	"docstream/internal/crdt"
	"docstream/internal/version"
	"docstream/internal/ws"

	"github.com/go-chi/chi/v5"
	"nhooyr.io/websocket"
)

// mockVersionService implements version.Service in-memory for testing
type mockVersionService struct {
	mu       sync.Mutex
	ops      []*version.Op
	snapshot []byte
	version  int
}

func (m *mockVersionService) PersistOp(ctx context.Context, op *version.Op) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.ops = append(m.ops, op)
	return false, nil
}

func (m *mockVersionService) PersistOpsBatch(ctx context.Context, ops []*version.Op) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.ops = append(m.ops, ops...)
	return false, nil
}

func (m *mockVersionService) LastOp() *version.Op {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.ops) == 0 {
		return nil
	}
	return m.ops[len(m.ops)-1]
}

func (m *mockVersionService) LoadDocumentState(ctx context.Context, docID string) (json.RawMessage, []*version.Op, int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.snapshot, m.ops, m.version, nil
}

func (m *mockVersionService) SaveSnapshot(ctx context.Context, docID string, content json.RawMessage, version int) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.snapshot = content
	m.version = version
	return nil
}

func (m *mockVersionService) GetOpsAfter(ctx context.Context, docID string, offset int) ([]*version.Op, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if offset >= len(m.ops) {
		return []*version.Op{}, nil
	}
	return m.ops[offset:], nil
}

func (m *mockVersionService) GetTotalOpsCount(ctx context.Context, docID string) (int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.ops), nil
}

func (m *mockVersionService) GetOpsWithUser(ctx context.Context, docID string) ([]*version.OpWithUser, error) {
	return []*version.OpWithUser{}, nil
}

func (m *mockVersionService) GetOpsUntilOp(ctx context.Context, docID string, opID string) ([]*version.Op, error) {
	return []*version.Op{}, nil
}

// mockDocService mocks document.Service for permission validation bypass
type mockDocService struct {
	document.Service
}

func (m *mockDocService) VerifyPermission(ctx context.Context, docID string, userID string, minRole document.Role) (bool, error) {
	return true, nil
}

func (m *mockDocService) GetRole(ctx context.Context, docID string, userID string) (document.Role, error) {
	return document.RoleEditor, nil
}

// readNextMsgOfType reads from the websocket connection until a message of targetType is found.
func readNextMsgOfType(ctx context.Context, c *websocket.Conn, targetType ws.MessageType) (ws.Message, error) {
	for {
		_, bytes, err := c.Read(ctx)
		if err != nil {
			return ws.Message{}, err
		}
		var msg ws.Message
		if err := json.Unmarshal(bytes, &msg); err != nil {
			return ws.Message{}, err
		}
		if msg.Type == targetType {
			return msg, nil
		}
	}
}

func TestWebSocket_Collaboration(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	// 1. Initialize authentication and services
	tokenManager := auth.NewTokenManager("access_secret_keys_test_only_mock_keys_1", "refresh_secret_keys_test_only_mock_keys_2")
	tokens, err := tokenManager.GeneratePair("user-c1", "c1@test.com")
	if err != nil {
		t.Fatalf("failed to generate access token: %v", err)
	}

	mockVService := &mockVersionService{
		ops:      make([]*version.Op, 0),
		snapshot: []byte("[]"),
		version:  0,
	}

	docService := &mockDocService{}
	hub := NewHub(mockVService, nil, docService, tokenManager)
	go hub.Run()

	wsHandler := NewHandler(hub, docService, tokenManager, "*")

	// 2. Setup http test server
	r := chi.NewRouter()
	r.Get("/ws/document/{id}", wsHandler.ServeWS)
	server := httptest.NewServer(r)
	defer server.Close()

	// Convert http:// to ws:// (auth happens via post-handshake auth message)
	wsURL := strings.Replace(server.URL, "http://", "ws://", 1) + "/ws/document/doc1"

	// 3. Connect Client 1 and authenticate
	c1, _, err := websocket.Dial(ctx, wsURL, nil)
	if err != nil {
		t.Fatalf("Client 1 dial failed: %v", err)
	}
	defer c1.Close(websocket.StatusGoingAway, "")

	authPayload, _ := json.Marshal(ws.AuthPayload{Token: tokens.AccessToken})
	authBytes, _ := json.Marshal(ws.Message{Type: ws.MsgTypeAuth, DocID: "doc1", Payload: authPayload})
	if err := c1.Write(ctx, websocket.MessageText, authBytes); err != nil {
		t.Fatalf("Client 1 auth write failed: %v", err)
	}

	// 4. Connect Client 2 and authenticate
	c2, _, err := websocket.Dial(ctx, wsURL, nil)
	if err != nil {
		t.Fatalf("Client 2 dial failed: %v", err)
	}
	defer c2.Close(websocket.StatusGoingAway, "")
	if err := c2.Write(ctx, websocket.MessageText, authBytes); err != nil {
		t.Fatalf("Client 2 auth write failed: %v", err)
	}

	// 5. Send Sync on Client 1
	syncReq1 := ws.Message{
		Type:    ws.MsgTypeSync,
		DocID:   "doc1",
		Payload: json.RawMessage(`{"lastSeenClock":0}`),
	}
	reqBytes1, _ := json.Marshal(syncReq1)
	err = c1.Write(ctx, websocket.MessageText, reqBytes1)
	if err != nil {
		t.Fatalf("Client 1 sync write failed: %v", err)
	}

	// Read Client 1 sync response (wait for sync)
	syncResp1, err := readNextMsgOfType(ctx, c1, ws.MsgTypeSync)
	if err != nil {
		t.Fatalf("Client 1 sync read failed: %v", err)
	}
	if syncResp1.Type != ws.MsgTypeSync {
		t.Errorf("Client 1 expected message type %s, got %s", ws.MsgTypeSync, syncResp1.Type)
	}

	// Read Client 1 sync complete response
	completeResp1, err := readNextMsgOfType(ctx, c1, ws.MsgTypeSyncComplete)
	if err != nil {
		t.Fatalf("Client 1 complete read failed: %v", err)
	}
	if completeResp1.Type != ws.MsgTypeSyncComplete {
		t.Errorf("Client 1 expected sync complete message type, got %s", completeResp1.Type)
	}

	// Send Sync on Client 2
	syncReq2 := ws.Message{
		Type:    ws.MsgTypeSync,
		DocID:   "doc1",
		Payload: json.RawMessage(`{"lastSeenClock":0}`),
	}
	reqBytes2, _ := json.Marshal(syncReq2)
	err = c2.Write(ctx, websocket.MessageText, reqBytes2)
	if err != nil {
		t.Fatalf("Client 2 sync write failed: %v", err)
	}

	// Read Client 2 sync response
	syncResp2, err := readNextMsgOfType(ctx, c2, ws.MsgTypeSync)
	if err != nil {
		t.Fatalf("Client 2 sync read failed: %v", err)
	}
	if syncResp2.Type != ws.MsgTypeSync {
		t.Errorf("Client 2 expected message type %s, got %s", ws.MsgTypeSync, syncResp2.Type)
	}

	// Read Client 2 sync complete response
	completeResp2, err := readNextMsgOfType(ctx, c2, ws.MsgTypeSyncComplete)
	if err != nil {
		t.Fatalf("Client 2 complete read failed: %v", err)
	}
	if completeResp2.Type != ws.MsgTypeSyncComplete {
		t.Errorf("Client 2 expected sync complete message type, got %s", completeResp2.Type)
	}

	// 6. Client 1 inserts character "a"
	insertOp1 := crdt.Op{
		ID:        "op1",
		DocID:     "doc1",
		UserID:    "user-c1",
		OpType:    "insert",
		CharID:    "user-c1:1",
		Char:      "a",
		AfterID:   "",
		CreatedAt: time.Now(),
	}
	opBytes1, _ := json.Marshal(insertOp1)
	opMsg1 := ws.Message{
		Type:    ws.MsgTypeOp,
		DocID:   "doc1",
		Payload: opBytes1,
	}
	writeOpBytes1, _ := json.Marshal(opMsg1)
	err = c1.Write(ctx, websocket.MessageText, writeOpBytes1)
	if err != nil {
		t.Fatalf("Client 1 op write failed: %v", err)
	}

	// Client 2 reads the propagated operation
	propagatedMsg, err := readNextMsgOfType(ctx, c2, ws.MsgTypeOp)
	if err != nil {
		t.Fatalf("Client 2 read failed to receive c1's op: %v", err)
	}
	if propagatedMsg.Type != ws.MsgTypeOp {
		t.Errorf("Client 2 expected Op propagation, got %s", propagatedMsg.Type)
	}

	// Verify the session text from the Hub's perspective
	time.Sleep(100 * time.Millisecond) // Give the async session handler a moment to save
	session := hub.GetOrCreateSession("doc1")
	session.mu.RLock()
	gotText := session.crdtDoc.ToText()
	session.mu.RUnlock()

	if gotText != "a" {
		t.Errorf("expected session text %q, got %q", "a", gotText)
	}

	// Verify op.UserID cannot be spoofed by client
	spoofedOp := crdt.Op{
		ID:      "op-spoof",
		DocID:   "doc1",
		UserID:  "victim-user-id",
		OpType:  "insert",
		CharID:  "user-c1:2",
		Char:    "b",
		AfterID: "user-c1:1",
	}
	spoofBytes, _ := json.Marshal(spoofedOp)
	spoofMsg, _ := json.Marshal(ws.Message{
		Type:    ws.MsgTypeOp,
		DocID:   "doc1",
		Payload: spoofBytes,
	})
	if err := c1.Write(ctx, websocket.MessageText, spoofMsg); err != nil {
		t.Fatalf("Client 1 spoofed op write failed: %v", err)
	}
	time.Sleep(100 * time.Millisecond)
	lastOp := mockVService.LastOp()
	if lastOp == nil || lastOp.UserID != "user-c1" {
		t.Errorf("expected server to overwrite spoofed UserID with user-c1, got %+v", lastOp)
	}
}

func TestPresence_NoGuestOnAuth(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	tokenManager := auth.NewTokenManager("access_secret_keys_test_only_mock_keys_1", "refresh_secret_keys_test_only_mock_keys_2")
	tokens1, err := tokenManager.GeneratePair("user-auth-1", "user1@test.com")
	if err != nil {
		t.Fatalf("failed to generate access token 1: %v", err)
	}
	tokens2, err := tokenManager.GeneratePair("user-auth-2", "user2@test.com")
	if err != nil {
		t.Fatalf("failed to generate access token 2: %v", err)
	}

	mockVService := &mockVersionService{
		ops:      make([]*version.Op, 0),
		snapshot: []byte("[]"),
		version:  0,
	}
	docService := &mockDocService{}
	hub := NewHub(mockVService, nil, docService, tokenManager)
	go hub.Run()

	wsHandler := NewHandler(hub, docService, tokenManager, "*")
	r := chi.NewRouter()
	r.Get("/ws/document/{id}", wsHandler.ServeWS)
	server := httptest.NewServer(r)
	defer server.Close()

	wsURL := strings.Replace(server.URL, "http://", "ws://", 1) + "/ws/document/doc-presence-1"

	// Connect Client 1 and authenticate
	c1, _, err := websocket.Dial(ctx, wsURL, nil)
	if err != nil {
		t.Fatalf("Client 1 dial failed: %v", err)
	}
	defer c1.Close(websocket.StatusGoingAway, "")
	authP1, _ := json.Marshal(ws.AuthPayload{Token: tokens1.AccessToken})
	authB1, _ := json.Marshal(ws.Message{Type: ws.MsgTypeAuth, DocID: "doc-presence-1", Payload: authP1})
	if err := c1.Write(ctx, websocket.MessageText, authB1); err != nil {
		t.Fatalf("Client 1 auth write failed: %v", err)
	}

	// Connect Client 2 and authenticate
	c2, _, err := websocket.Dial(ctx, wsURL, nil)
	if err != nil {
		t.Fatalf("Client 2 dial failed: %v", err)
	}
	defer c2.Close(websocket.StatusGoingAway, "")
	authP2, _ := json.Marshal(ws.AuthPayload{Token: tokens2.AccessToken})
	authB2, _ := json.Marshal(ws.Message{Type: ws.MsgTypeAuth, DocID: "doc-presence-1", Payload: authP2})
	if err := c2.Write(ctx, websocket.MessageText, authB2); err != nil {
		t.Fatalf("Client 2 auth write failed: %v", err)
	}

	// Read presence on Client 2 for Client 1's connection
	pMsg, err := readNextMsgOfType(ctx, c2, ws.MsgTypePresence)
	if err != nil {
		t.Fatalf("Client 2 failed to receive presence message: %v", err)
	}

	var pPayload ws.PresencePayload
	if err := json.Unmarshal(pMsg.Payload, &pPayload); err != nil {
		t.Fatalf("failed to unmarshal presence payload: %v", err)
	}

	if strings.HasPrefix(pPayload.UserID, "guest-") {
		t.Errorf("expected authenticated user presence, but got guest entry: %s", pPayload.UserID)
	}
	if pPayload.UserID != "user-auth-1" {
		t.Errorf("expected UserID user-auth-1, got %s", pPayload.UserID)
	}
}

func TestPresence_PostHandshakeAuth(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	tokenManager := auth.NewTokenManager("access_secret_keys_test_only_mock_keys_1", "refresh_secret_keys_test_only_mock_keys_2")
	tokens, err := tokenManager.GeneratePair("user-postauth-2", "user2@test.com")
	if err != nil {
		t.Fatalf("failed to generate access token: %v", err)
	}
	observerTokens, err := tokenManager.GeneratePair("user-observer", "observer@test.com")
	if err != nil {
		t.Fatalf("failed to generate observer token: %v", err)
	}

	mockVService := &mockVersionService{
		ops:      make([]*version.Op, 0),
		snapshot: []byte("[]"),
		version:  0,
	}
	docService := &mockDocService{}
	hub := NewHub(mockVService, nil, docService, tokenManager)
	go hub.Run()

	wsHandler := NewHandler(hub, docService, tokenManager, "*")
	r := chi.NewRouter()
	r.Get("/ws/document/{id}", wsHandler.ServeWS)
	server := httptest.NewServer(r)
	defer server.Close()

	// Connect Client 1 WITHOUT token initially (simulating slow auth resolution)
	noTokenURL := strings.Replace(server.URL, "http://", "ws://", 1) + "/ws/document/doc-presence-2"
	c1, _, err := websocket.Dial(ctx, noTokenURL, nil)
	if err != nil {
		t.Fatalf("Client 1 dial without token failed: %v", err)
	}
	defer c1.Close(websocket.StatusGoingAway, "")

	// Connect Observer Client 2 WITH token to monitor presence events
	tokenURL := strings.Replace(server.URL, "http://", "ws://", 1) + "/ws/document/doc-presence-2?token=" + observerTokens.AccessToken
	c2, _, err := websocket.Dial(ctx, tokenURL, nil)
	if err != nil {
		t.Fatalf("Client 2 dial with token failed: %v", err)
	}
	defer c2.Close(websocket.StatusGoingAway, "")

	// Now Client 1 authenticates post-handshake over WebSocket
	authMsg := ws.Message{
		Type:  ws.MsgTypeAuth,
		DocID: "doc-presence-2",
		Payload: json.RawMessage(`{"token":"` + tokens.AccessToken + `"}`),
	}
	authBytes, _ := json.Marshal(authMsg)
	if err := c1.Write(ctx, websocket.MessageText, authBytes); err != nil {
		t.Fatalf("Client 1 failed to send auth message: %v", err)
	}

	// Read presence event on Client 2
	pMsg, err := readNextMsgOfType(ctx, c2, ws.MsgTypePresence)
	if err != nil {
		t.Fatalf("Client 2 failed to receive presence message: %v", err)
	}

	var pPayload ws.PresencePayload
	if err := json.Unmarshal(pMsg.Payload, &pPayload); err != nil {
		t.Fatalf("failed to unmarshal presence payload: %v", err)
	}

	// Verify that Client 1 presence is announced under authenticated user-postauth-2, never guest
	if strings.HasPrefix(pPayload.UserID, "guest-") {
		t.Errorf("received guest presence event for authenticated client: %s", pPayload.UserID)
	}
	if pPayload.UserID != "user-postauth-2" {
		t.Errorf("expected UserID user-postauth-2, got %s", pPayload.UserID)
	}
}
