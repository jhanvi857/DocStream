package version

import (
	"context"
	"encoding/json"
	"testing"
	"time"
)

type mockVersionRepo struct {
	ops       []*Op
	snapshot  json.RawMessage
	version   int
	snapTime  time.Time
}

func (m *mockVersionRepo) SaveOp(ctx context.Context, op *Op) error {
	m.ops = append(m.ops, op)
	return nil
}
func (m *mockVersionRepo) SaveOpsBatch(ctx context.Context, ops []*Op) error {
	m.ops = append(m.ops, ops...)
	return nil
}
func (m *mockVersionRepo) GetOpsSince(ctx context.Context, docID string, since time.Time) ([]*Op, error) {
	return m.ops, nil
}
func (m *mockVersionRepo) GetOpsCountSince(ctx context.Context, docID string, since time.Time) (int, error) {
	return len(m.ops), nil
}
func (m *mockVersionRepo) GetLatestSnapshot(ctx context.Context, docID string) (json.RawMessage, int, time.Time, error) {
	return m.snapshot, m.version, m.snapTime, nil
}
func (m *mockVersionRepo) SaveSnapshot(ctx context.Context, docID string, content json.RawMessage, version int) error {
	m.snapshot = content
	m.version = version
	return nil
}
func (m *mockVersionRepo) GetOpsAfter(ctx context.Context, docID string, offset int) ([]*Op, error) {
	return nil, nil
}
func (m *mockVersionRepo) GetTotalOpsCount(ctx context.Context, docID string) (int, error) {
	return len(m.ops), nil
}
func (m *mockVersionRepo) GetOpsWithUser(ctx context.Context, docID string) ([]*OpWithUser, error) {
	return nil, nil
}
func (m *mockVersionRepo) GetOpsUntilOp(ctx context.Context, docID string, opID string) ([]*Op, error) {
	return nil, nil
}

func TestPersistOp_SnapshotThreshold(t *testing.T) {
	repo := &mockVersionRepo{snapshot: []byte("[]")}
	svc := NewService(repo)

	for i := 0; i < 99; i++ {
		shouldSnap, err := svc.PersistOp(context.Background(), &Op{DocID: "doc-1"})
		if err != nil {
			t.Fatalf("PersistOp failed: %v", err)
		}
		if shouldSnap {
			t.Fatalf("expected shouldSnap=false at op %d", i+1)
		}
	}

	shouldSnap, err := svc.PersistOp(context.Background(), &Op{DocID: "doc-1"})
	if err != nil {
		t.Fatalf("PersistOp failed at 100: %v", err)
	}
	if !shouldSnap {
		t.Fatal("expected shouldSnap=true at 100 ops")
	}
}
