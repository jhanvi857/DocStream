package document

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"testing"

	"docstream/internal/user"
	"docstream/internal/version"
)

type mockDocRepo struct {
	docs        map[string]*Document
	permissions map[string]map[string]Role
	comments    map[string]*Comment
	createErr   error
	listCalls   int
	getCalls    int
}

func newMockDocRepo() *mockDocRepo {
	return &mockDocRepo{
		docs:        make(map[string]*Document),
		permissions: make(map[string]map[string]Role),
		comments:    make(map[string]*Comment),
	}
}

func (m *mockDocRepo) Create(ctx context.Context, doc *Document) error {
	m.docs[doc.ID] = doc
	m.permissions[doc.ID] = map[string]Role{doc.OwnerID: RoleOwner}
	return nil
}

func (m *mockDocRepo) GetByID(ctx context.Context, id string) (*Document, error) {
	m.getCalls++
	if d, ok := m.docs[id]; ok {
		return d, nil
	}
	return nil, errors.New("document not found")
}

func (m *mockDocRepo) ListByUserID(ctx context.Context, userID string) ([]*Document, error) {
	m.listCalls++
	var out []*Document
	for _, d := range m.docs {
		if role, ok := m.permissions[d.ID][userID]; ok {
			copyDoc := *d
			copyDoc.UserRole = string(role)
			out = append(out, &copyDoc)
		}
	}
	return out, nil
}

func (m *mockDocRepo) UpdateTitle(ctx context.Context, id string, title string) error { return nil }
func (m *mockDocRepo) UpdateStyle(ctx context.Context, id string, style json.RawMessage) error { return nil }
func (m *mockDocRepo) Delete(ctx context.Context, id string) error                 { return nil }
func (m *mockDocRepo) UpdatePublicSharing(ctx context.Context, id string, enabled bool, role Role) error {
	return nil
}
func (m *mockDocRepo) AddPermission(ctx context.Context, docID string, userID string, role Role) error {
	if m.permissions[docID] == nil {
		m.permissions[docID] = make(map[string]Role)
	}
	m.permissions[docID][userID] = role
	return nil
}
func (m *mockDocRepo) GetPermission(ctx context.Context, docID string, userID string) (Role, error) {
	if perms, ok := m.permissions[docID]; ok {
		if r, ok := perms[userID]; ok {
			return r, nil
		}
	}
	return "", errors.New("permission not found")
}
func (m *mockDocRepo) GetCollaborators(ctx context.Context, docID string) ([]*Collaborator, error) {
	return nil, nil
}
func (m *mockDocRepo) HasAccessToDocs(ctx context.Context, userID string, docIDs []string) (map[string]bool, error) {
	return nil, nil
}
func (m *mockDocRepo) ListComments(ctx context.Context, docID string) ([]*Comment, error) {
	var out []*Comment
	for _, c := range m.comments {
		if c.DocID == docID {
			out = append(out, c)
		}
	}
	return out, nil
}
func (m *mockDocRepo) CreateComment(ctx context.Context, comment *Comment) error {
	if m.createErr != nil {
		return m.createErr
	}
	m.comments[comment.ID] = comment
	return nil
}
func (m *mockDocRepo) GetCommentByID(ctx context.Context, docID string, commentID string) (*Comment, error) {
	if c, ok := m.comments[commentID]; ok && c.DocID == docID {
		return c, nil
	}
	return nil, errors.New("comment not found")
}
func (m *mockDocRepo) UpdateCommentResolved(ctx context.Context, docID string, commentID string, resolved bool) (*Comment, error) {
	c, ok := m.comments[commentID]
	if !ok || c.DocID != docID {
		return nil, errors.New("comment not found")
	}
	c.Resolved = resolved
	return c, nil
}
func (m *mockDocRepo) AddCommentReply(ctx context.Context, docID string, commentID string, reply CommentReply) (*Comment, error) {
	c, ok := m.comments[commentID]
	if !ok || c.DocID != docID {
		return nil, errors.New("comment not found")
	}
	c.Replies = append(c.Replies, reply)
	return c, nil
}
func (m *mockDocRepo) DeleteComment(ctx context.Context, docID string, commentID string) error {
	c, ok := m.comments[commentID]
	if !ok || c.DocID != docID {
		return errors.New("comment not found")
	}
	delete(m.comments, commentID)
	return nil
}

type mockUserRepo struct {
	users map[string]*user.User
}

func (m *mockUserRepo) Create(ctx context.Context, u *user.User) error {
	m.users[u.Email] = u
	return nil
}
func (m *mockUserRepo) GetByEmail(ctx context.Context, email string) (*user.User, error) {
	if u, ok := m.users[email]; ok {
		return u, nil
	}
	return nil, errors.New("user not found")
}
func (m *mockUserRepo) GetByID(ctx context.Context, id string) (*user.User, error) {
	for _, u := range m.users {
		if u.ID == id {
			return u, nil
		}
	}
	return nil, errors.New("user not found")
}
func (m *mockUserRepo) Update(ctx context.Context, u *user.User) error             { return nil }

type mockVersionSvc struct{}

func (m *mockVersionSvc) PersistOp(ctx context.Context, op *version.Op) (bool, error) {
	return false, nil
}
func (m *mockVersionSvc) PersistOpsBatch(ctx context.Context, ops []*version.Op) (bool, error) {
	return false, nil
}
func (m *mockVersionSvc) LoadDocumentState(ctx context.Context, docID string) (json.RawMessage, []*version.Op, int, error) {
	return []byte("[]"), nil, 0, nil
}
func (m *mockVersionSvc) SaveSnapshot(ctx context.Context, docID string, content json.RawMessage, version int) error {
	return nil
}
func (m *mockVersionSvc) GetOpsAfter(ctx context.Context, docID string, offset int) ([]*version.Op, error) {
	return nil, nil
}
func (m *mockVersionSvc) GetTotalOpsCount(ctx context.Context, docID string) (int, error) {
	return 0, nil
}
func (m *mockVersionSvc) GetOpsWithUser(ctx context.Context, docID string) ([]*version.OpWithUser, error) {
	return nil, nil
}
func (m *mockVersionSvc) GetOpsUntilOp(ctx context.Context, docID string, opID string) ([]*version.Op, error) {
	return nil, nil
}

func TestShare_RejectsUnregisteredUser(t *testing.T) {
	docRepo := newMockDocRepo()
	userRepo := &mockUserRepo{users: make(map[string]*user.User)}
	svc := NewService(docRepo, userRepo, &mockVersionSvc{}, nil, nil)

	doc, err := svc.Create(context.Background(), "Test Doc", "owner-1")
	if err != nil {
		t.Fatalf("Create failed: %v", err)
	}

	err = svc.Share(context.Background(), doc.ID, "nonexistent@example.com", RoleEditor, "owner-1")
	if err == nil {
		t.Fatal("expected error sharing with unregistered email, got nil")
	}
	if len(userRepo.users) != 0 {
		t.Errorf("expected no stub user to be created, got %d users", len(userRepo.users))
	}
}

func TestList_NoNPlusOneQueries(t *testing.T) {
	docRepo := newMockDocRepo()
	userRepo := &mockUserRepo{users: make(map[string]*user.User)}
	svc := NewService(docRepo, userRepo, &mockVersionSvc{}, nil, nil)

	_, _ = svc.Create(context.Background(), "Doc 1", "owner-1")
	_, _ = svc.Create(context.Background(), "Doc 2", "owner-1")

	docs, err := svc.List(context.Background(), "owner-1")
	if err != nil {
		t.Fatalf("List failed: %v", err)
	}
	if len(docs) != 2 {
		t.Fatalf("expected 2 docs, got %d", len(docs))
	}
	if docRepo.getCalls != 0 {
		t.Errorf("expected 0 GetByID calls during List (no N+1), got %d", docRepo.getCalls)
	}
}

func TestValidateStylePayload(t *testing.T) {
	if _, err := validateStylePayload(json.RawMessage(`{"theme":"midnight","font":"mono","width":"wide"}`)); err != nil {
		t.Fatalf("expected valid style to pass, got %v", err)
	}
	if _, err := validateStylePayload(json.RawMessage(`{"theme":"neon"}`)); err == nil {
		t.Fatal("expected invalid theme to fail")
	}
	if _, err := validateStylePayload(json.RawMessage(`{"unknown":"field"}`)); err == nil {
		t.Fatal("expected unknown field to fail")
	}
}

type mockHistoryVersionSvc struct {
	mockVersionSvc
	opsWithUser []*version.OpWithUser
	opsUntil    []*version.Op
}

func (m *mockHistoryVersionSvc) GetOpsWithUser(ctx context.Context, docID string) ([]*version.OpWithUser, error) {
	return m.opsWithUser, nil
}

func (m *mockHistoryVersionSvc) GetOpsUntilOp(ctx context.Context, docID string, opID string) ([]*version.Op, error) {
	return m.opsUntil, nil
}

func TestHistory_ChunkedRGAPositionsAndReconstruct(t *testing.T) {
	docRepo := newMockDocRepo()
	userRepo := &mockUserRepo{users: make(map[string]*user.User)}

	var opsWithUser []*version.OpWithUser
	var ops []*version.Op
	afterID := ""
	// Insert 600 chars to exercise chunk splitting (rgaChunkMax*2 = 512)
	for i := 1; i <= 600; i++ {
		charID := fmt.Sprintf("u1:%d", i)
		opID := fmt.Sprintf("op-%d", i)
		opsWithUser = append(opsWithUser, &version.OpWithUser{
			ID:      opID,
			OpType:  "insert",
			CharID:  charID,
			Char:    "a",
			AfterID: afterID,
			UserID:  "owner-1",
			Email:   "owner@example.com",
		})
		ops = append(ops, &version.Op{
			ID:      opID,
			DocID:   "doc-1",
			UserID:  "owner-1",
			OpType:  "insert",
			CharID:  charID,
			Char:    "a",
			AfterID: afterID,
		})
		afterID = charID
	}

	vSvc := &mockHistoryVersionSvc{opsWithUser: opsWithUser, opsUntil: ops[:10]}
	svc := NewService(docRepo, userRepo, vSvc, nil, nil)
	doc, err := svc.Create(context.Background(), "History Doc", "owner-1")
	if err != nil {
		t.Fatalf("Create failed: %v", err)
	}

	hist, err := svc.History(context.Background(), doc.ID, "owner-1", 0, 5)
	if err != nil {
		t.Fatalf("History failed: %v", err)
	}
	if len(hist) != 5 {
		t.Fatalf("expected 5 history entries, got %d", len(hist))
	}
	// Most recent op (600th insert) should be at position 599
	if hist[0].Position != 599 || hist[0].ID != "op-600" {
		t.Errorf("expected top entry at pos 599 with id op-600, got pos=%d id=%s", hist[0].Position, hist[0].ID)
	}

	reconstructed, err := svc.ReconstructAt(context.Background(), doc.ID, "owner-1", "op-10")
	if err != nil {
		t.Fatalf("ReconstructAt failed: %v", err)
	}
	if reconstructed != "aaaaaaaaaa" {
		t.Errorf("expected 10 'a's, got %q", reconstructed)
	}
}

func TestComments_PersistAndBroadcastOnlyOnSuccess(t *testing.T) {
	docRepo := newMockDocRepo()
	userRepo := &mockUserRepo{
		users: map[string]*user.User{
			"owner@example.com":  {ID: "owner-1", Email: "owner@example.com"},
			"collab@example.com": {ID: "collab-1", Email: "collab@example.com"},
		},
	}
	svc := NewService(docRepo, userRepo, &mockVersionSvc{}, nil, nil)

	var broadcastEvents []string
	svc.SetOnCommentChange(func(ctx context.Context, docID string, action string, comment *Comment, commentID string) {
		broadcastEvents = append(broadcastEvents, action)
	})

	doc, err := svc.Create(context.Background(), "Comments Doc", "owner-1")
	if err != nil {
		t.Fatalf("Create failed: %v", err)
	}
	if err := svc.Share(context.Background(), doc.ID, "collab@example.com", RoleEditor, "owner-1"); err != nil {
		t.Fatalf("Share failed: %v", err)
	}

	// Collaborator creates a comment -> persisted and broadcast
	created, err := svc.CreateComment(context.Background(), doc.ID, "collab-1", "Please check this paragraph", "paragraph")
	if err != nil {
		t.Fatalf("CreateComment failed: %v", err)
	}
	if created.Author != "collab" || created.Avatar != "CO" {
		t.Errorf("unexpected author/avatar: %s / %s", created.Author, created.Avatar)
	}
	if len(broadcastEvents) != 1 || broadcastEvents[0] != "create" {
		t.Errorf("expected 1 create broadcast, got %v", broadcastEvents)
	}

	// If DB fails, do not broadcast
	docRepo.createErr = errors.New("db write failed")
	if _, err := svc.CreateComment(context.Background(), doc.ID, "collab-1", "Should fail", ""); err == nil {
		t.Fatal("expected CreateComment to fail on DB error")
	}
	if len(broadcastEvents) != 1 {
		t.Errorf("expected no broadcast on DB error, got %v", broadcastEvents)
	}
	docRepo.createErr = nil

	// Owner sees collaborator's comment
	list, err := svc.ListComments(context.Background(), doc.ID, "owner-1")
	if err != nil {
		t.Fatalf("ListComments failed: %v", err)
	}
	if len(list) != 1 || list[0].ID != created.ID {
		t.Fatalf("expected owner to see collaborator comment, got %v", list)
	}
}
