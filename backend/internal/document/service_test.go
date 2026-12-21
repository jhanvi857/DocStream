package document

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"docstream/internal/user"
	"docstream/internal/version"
)

type mockDocRepo struct {
	docs        map[string]*Document
	permissions map[string]map[string]Role
	listCalls   int
	getCalls    int
}

func newMockDocRepo() *mockDocRepo {
	return &mockDocRepo{
		docs:        make(map[string]*Document),
		permissions: make(map[string]map[string]Role),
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
func (m *mockUserRepo) GetByID(ctx context.Context, id string) (*user.User, error) { return nil, nil }
func (m *mockUserRepo) Update(ctx context.Context, u *user.User) error             { return nil }

type mockVersionSvc struct{}

func (m *mockVersionSvc) PersistOp(ctx context.Context, op *version.Op) (bool, error) {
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
