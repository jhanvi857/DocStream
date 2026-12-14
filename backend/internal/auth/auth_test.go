package auth

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"docstream/internal/user"
)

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

func (m *mockUserRepo) Update(ctx context.Context, u *user.User) error {
	m.users[u.Email] = u
	return nil
}

func TestRegister_CannotHijackEmptyPasswordUser(t *testing.T) {
	repo := &mockUserRepo{
		users: map[string]*user.User{
			"victim@example.com": {ID: "u1", Email: "victim@example.com", PasswordHash: ""},
		},
	}
	tm := NewTokenManager("access-secret-1234", "refresh-secret-5678")
	svc := NewService(repo, tm)

	_, _, err := svc.Register(context.Background(), "victim@example.com", "attacker-pass")
	if err == nil {
		t.Fatal("expected error when registering an already-existing email, got nil")
	}
}

func TestTokenManager_AccessVsRefreshSeparation(t *testing.T) {
	tm := NewTokenManager("access-secret-1234", "refresh-secret-5678")
	pair, err := tm.GeneratePair("u1", "u1@example.com")
	if err != nil {
		t.Fatalf("GeneratePair failed: %v", err)
	}

	if _, err := tm.ValidateAccessToken(pair.RefreshToken); err == nil {
		t.Error("expected refresh token to fail access token validation")
	}
	if _, err := tm.ValidateRefreshToken(pair.AccessToken); err == nil {
		t.Error("expected access token to fail refresh token validation")
	}
}

func TestOptionalAuthMiddleware_RejectsInvalidToken(t *testing.T) {
	tm := NewTokenManager("access-secret-1234", "refresh-secret-5678")
	mw := OptionalAuthMiddleware(tm)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	// 1. No Authorization header -> guest allowed (200)
	reqNoAuth := httptest.NewRequest(http.MethodGet, "/documents/1", nil)
	recNoAuth := httptest.NewRecorder()
	mw.ServeHTTP(recNoAuth, reqNoAuth)
	if recNoAuth.Code != http.StatusOK {
		t.Errorf("expected 200 without auth header, got %d", recNoAuth.Code)
	}

	// 2. Invalid Authorization header -> must return 401
	reqBad := httptest.NewRequest(http.MethodGet, "/documents/1", nil)
	reqBad.Header.Set("Authorization", "Bearer invalid.jwt.token")
	recBad := httptest.NewRecorder()
	mw.ServeHTTP(recBad, reqBad)
	if recBad.Code != http.StatusUnauthorized {
		t.Errorf("expected 401 for invalid Bearer token, got %d", recBad.Code)
	}
}
