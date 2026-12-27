package version

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type OpWithUser struct {
	ID        string    `json:"id"`
	OpType    string    `json:"op_type"`
	CharID    string    `json:"char_id"`
	Char      string    `json:"char"`
	AfterID   string    `json:"after_id"`
	IsDeleted bool      `json:"is_deleted"`
	UserID    string    `json:"user_id"`
	Email     string    `json:"email"`
	CreatedAt time.Time `json:"created_at"`
}

// manage db interaction for operations and snapshots.
type Repository interface {
	SaveOp(ctx context.Context, op *Op) error
	SaveOpsBatch(ctx context.Context, ops []*Op) error
	GetOpsSince(ctx context.Context, docID string, since time.Time) ([]*Op, error)
	GetOpsCountSince(ctx context.Context, docID string, since time.Time) (int, error)
	GetLatestSnapshot(ctx context.Context, docID string) (json.RawMessage, int, time.Time, error)
	SaveSnapshot(ctx context.Context, docID string, content json.RawMessage, version int) error
	GetOpsAfter(ctx context.Context, docID string, offset int) ([]*Op, error)
	GetTotalOpsCount(ctx context.Context, docID string) (int, error)
	GetOpsWithUser(ctx context.Context, docID string) ([]*OpWithUser, error)
	GetOpsUntilOp(ctx context.Context, docID string, opID string) ([]*Op, error)
}

type postgresRepository struct {
	pool *pgxpool.Pool
}

func NewRepository(pool *pgxpool.Pool) Repository {
	return &postgresRepository{pool: pool}
}

func (r *postgresRepository) SaveOp(ctx context.Context, op *Op) error {
	opID := op.ID
	if _, err := uuid.Parse(opID); err != nil {
		opID = uuid.New().String()
	}

	createdAt := op.CreatedAt
	if createdAt.IsZero() {
		createdAt = time.Now()
	}

	var isValidUser bool
	if op.UserID != "" {
		if _, err := uuid.Parse(op.UserID); err == nil {
			isValidUser = true
		}
	}

	if isValidUser {
		query := `
			INSERT INTO ops_log (id, doc_id, user_id, guest_label, op_type, char_id, char, after_id, is_deleted, vector_clock, created_at)
			VALUES ($1, $2, $3, NULL, $4, $5, $6, $7, $8, $9, $10)
			ON CONFLICT (id) DO NOTHING`
		_, err := r.pool.Exec(ctx, query,
			opID, op.DocID, op.UserID, op.OpType, op.CharID, op.Char, op.AfterID, op.IsDeleted, op.VectorClock, createdAt)
		if err == nil {
			return nil
		}
		return fmt.Errorf("failed to save op: %w", err)
	}

	guestLabel := op.GuestLabel
	if guestLabel == "" {
		guestLabel = op.UserID
	}
	if guestLabel == "" {
		guestLabel = "guest"
	}

	guestQuery := `
		INSERT INTO ops_log (id, doc_id, user_id, guest_label, op_type, char_id, char, after_id, is_deleted, vector_clock, created_at)
		VALUES ($1, $2, NULL, $3, $4, $5, $6, $7, $8, $9, $10)
		ON CONFLICT (id) DO NOTHING`
	if _, err := r.pool.Exec(ctx, guestQuery,
		opID, op.DocID, guestLabel, op.OpType, op.CharID, op.Char, op.AfterID, op.IsDeleted, op.VectorClock, createdAt); err != nil {
		return fmt.Errorf("failed to save guest op: %w", err)
	}
	return nil
}

func (r *postgresRepository) SaveOpsBatch(ctx context.Context, ops []*Op) error {
	if len(ops) == 0 {
		return nil
	}
	batch := &pgx.Batch{}
	const userQuery = `
		INSERT INTO ops_log (id, doc_id, user_id, guest_label, op_type, char_id, char, after_id, is_deleted, vector_clock, created_at)
		VALUES ($1, $2, $3, NULL, $4, $5, $6, $7, $8, $9, $10)
		ON CONFLICT (id) DO NOTHING`
	const guestQuery = `
		INSERT INTO ops_log (id, doc_id, user_id, guest_label, op_type, char_id, char, after_id, is_deleted, vector_clock, created_at)
		VALUES ($1, $2, NULL, $3, $4, $5, $6, $7, $8, $9, $10)
		ON CONFLICT (id) DO NOTHING`

	for _, op := range ops {
		opID := op.ID
		if _, err := uuid.Parse(opID); err != nil {
			opID = uuid.New().String()
		}
		createdAt := op.CreatedAt
		if createdAt.IsZero() {
			createdAt = time.Now()
		}
		var isValidUser bool
		if op.UserID != "" {
			if _, err := uuid.Parse(op.UserID); err == nil {
				isValidUser = true
			}
		}
		if isValidUser {
			batch.Queue(userQuery, opID, op.DocID, op.UserID, op.OpType, op.CharID, op.Char, op.AfterID, op.IsDeleted, op.VectorClock, createdAt)
		} else {
			guestLabel := op.GuestLabel
			if guestLabel == "" {
				guestLabel = op.UserID
			}
			if guestLabel == "" {
				guestLabel = "guest"
			}
			batch.Queue(guestQuery, opID, op.DocID, guestLabel, op.OpType, op.CharID, op.Char, op.AfterID, op.IsDeleted, op.VectorClock, createdAt)
		}
	}

	br := r.pool.SendBatch(ctx, batch)
	defer br.Close()

	for range ops {
		if _, err := br.Exec(); err != nil {
			return fmt.Errorf("failed to save op in batch: %w", err)
		}
	}
	return nil
}

func (r *postgresRepository) GetOpsSince(ctx context.Context, docID string, since time.Time) ([]*Op, error) {
	// Add a safety buffer of 5 minutes to account for clock skew/drift between
	// multiple server instances and the database in deployment.
	// Since CRDT operations are idempotent, applying already-applied operations is safe.
	adjustedSince := since.Add(-5 * time.Minute)
	query := `
		SELECT id, doc_id, user_id, guest_label, op_type, char_id, char, after_id, is_deleted, vector_clock, created_at
		FROM ops_log
		WHERE doc_id = $1 AND created_at >= $2
		ORDER BY created_at ASC, id ASC`
	rows, err := r.pool.Query(ctx, query, docID, adjustedSince)
	if err != nil {
		return nil, fmt.Errorf("failed to query ops: %w", err)
	}
	defer rows.Close()

	ops := make([]*Op, 0)
	for rows.Next() {
		var op Op
		var uid, guestLabel sql.NullString
		err := rows.Scan(
			&op.ID, &op.DocID, &uid, &guestLabel, &op.OpType, &op.CharID, &op.Char, &op.AfterID, &op.IsDeleted, &op.VectorClock, &op.CreatedAt,
		)
		if err != nil {
			return nil, fmt.Errorf("failed to scan op: %w", err)
		}
		if uid.Valid {
			op.UserID = uid.String
		} else if guestLabel.Valid {
			op.UserID = guestLabel.String
			op.GuestLabel = guestLabel.String
		}
		ops = append(ops, &op)
	}
	return ops, nil
}

func (r *postgresRepository) GetOpsCountSince(ctx context.Context, docID string, since time.Time) (int, error) {
	query := `SELECT COUNT(*) FROM ops_log WHERE doc_id = $1 AND created_at >= $2`
	var count int
	err := r.pool.QueryRow(ctx, query, docID, since).Scan(&count)
	if err != nil {
		return 0, fmt.Errorf("failed to count ops: %w", err)
	}
	return count, nil
}

func (r *postgresRepository) GetLatestSnapshot(ctx context.Context, docID string) (json.RawMessage, int, time.Time, error) {
	query := `SELECT content, snapshot_version, snapshot_at FROM documents WHERE id = $1`
	var content json.RawMessage
	var version int
	var snapshotAt time.Time
	err := r.pool.QueryRow(ctx, query, docID).Scan(&content, &version, &snapshotAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, 0, time.Time{}, errors.New("document not found")
		}
		return nil, 0, time.Time{}, fmt.Errorf("failed to get snapshot: %w", err)
	}
	return content, version, snapshotAt, nil
}

func (r *postgresRepository) SaveSnapshot(ctx context.Context, docID string, content json.RawMessage, version int) error {
	query := `UPDATE documents SET content = $1, snapshot_version = $2, snapshot_at = $3, updated_at = $3 WHERE id = $4`
	tag, err := r.pool.Exec(ctx, query, content, version, time.Now(), docID)
	if err != nil {
		return fmt.Errorf("failed to save snapshot: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return errors.New("document not found")
	}
	return nil
}

func (r *postgresRepository) GetOpsAfter(ctx context.Context, docID string, offset int) ([]*Op, error) {
	query := `
		SELECT id, doc_id, user_id, guest_label, op_type, char_id, char, after_id, is_deleted, vector_clock, created_at
		FROM ops_log
		WHERE doc_id = $1
		ORDER BY created_at ASC, id ASC
		OFFSET $2`
	rows, err := r.pool.Query(ctx, query, docID, offset)
	if err != nil {
		return nil, fmt.Errorf("failed to query ops after offset: %w", err)
	}
	defer rows.Close()

	ops := make([]*Op, 0)
	for rows.Next() {
		var op Op
		var uid, guestLabel sql.NullString
		err := rows.Scan(
			&op.ID, &op.DocID, &uid, &guestLabel, &op.OpType, &op.CharID, &op.Char, &op.AfterID, &op.IsDeleted, &op.VectorClock, &op.CreatedAt,
		)
		if err != nil {
			return nil, fmt.Errorf("failed to scan op: %w", err)
		}
		if uid.Valid {
			op.UserID = uid.String
		} else if guestLabel.Valid {
			op.UserID = guestLabel.String
			op.GuestLabel = guestLabel.String
		}
		ops = append(ops, &op)
	}
	return ops, nil
}

func (r *postgresRepository) GetTotalOpsCount(ctx context.Context, docID string) (int, error) {
	query := `SELECT COUNT(*) FROM ops_log WHERE doc_id = $1`
	var count int
	err := r.pool.QueryRow(ctx, query, docID).Scan(&count)
	if err != nil {
		return 0, fmt.Errorf("failed to count total ops: %w", err)
	}
	return count, nil
}

func (r *postgresRepository) GetOpsWithUser(ctx context.Context, docID string) ([]*OpWithUser, error) {
	query := `
		SELECT o.id, o.op_type, o.char_id, o.char, o.after_id, o.is_deleted, COALESCE(o.user_id::text, o.guest_label, 'guest'), COALESCE(u.email, o.guest_label, 'Guest'), o.created_at
		FROM ops_log o
		LEFT JOIN users u ON o.user_id = u.id
		WHERE o.doc_id = $1
		ORDER BY o.created_at ASC, o.id ASC`
	rows, err := r.pool.Query(ctx, query, docID)
	if err != nil {
		return nil, fmt.Errorf("failed to query ops with user details: %w", err)
	}
	defer rows.Close()

	ops := make([]*OpWithUser, 0)
	for rows.Next() {
		var op OpWithUser
		err := rows.Scan(
			&op.ID, &op.OpType, &op.CharID, &op.Char, &op.AfterID, &op.IsDeleted, &op.UserID, &op.Email, &op.CreatedAt,
		)
		if err != nil {
			return nil, fmt.Errorf("failed to scan op with user: %w", err)
		}
		ops = append(ops, &op)
	}
	return ops, nil
}

func (r *postgresRepository) GetOpsUntilOp(ctx context.Context, docID string, opID string) ([]*Op, error) {
	var targetCreatedAt time.Time
	const targetQ = `SELECT created_at FROM ops_log WHERE id = $1 AND doc_id = $2`
	if err := r.pool.QueryRow(ctx, targetQ, opID, docID).Scan(&targetCreatedAt); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, errors.New("operation not found")
		}
		return nil, fmt.Errorf("failed to find target operation: %w", err)
	}

	const opsQ = `
		SELECT id, doc_id, user_id, guest_label, op_type, char_id, char, after_id, is_deleted, vector_clock, created_at
		FROM ops_log
		WHERE doc_id = $1 AND (created_at < $2 OR (created_at = $2 AND id <= $3))
		ORDER BY created_at ASC, id ASC`
	rows, err := r.pool.Query(ctx, opsQ, docID, targetCreatedAt, opID)
	if err != nil {
		return nil, fmt.Errorf("failed to query ops until target: %w", err)
	}
	defer rows.Close()

	ops := make([]*Op, 0)
	for rows.Next() {
		var op Op
		var uid, guestLabel sql.NullString
		if err := rows.Scan(
			&op.ID, &op.DocID, &uid, &guestLabel, &op.OpType, &op.CharID, &op.Char, &op.AfterID, &op.IsDeleted, &op.VectorClock, &op.CreatedAt,
		); err != nil {
			return nil, fmt.Errorf("failed to scan op: %w", err)
		}
		if uid.Valid {
			op.UserID = uid.String
		} else if guestLabel.Valid {
			op.UserID = guestLabel.String
			op.GuestLabel = guestLabel.String
		}
		ops = append(ops, &op)
	}
	return ops, rows.Err()
}
