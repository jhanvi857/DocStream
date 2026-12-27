package document

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"docstream/internal/crdt"
	"docstream/internal/user"
	"docstream/internal/version"

	"github.com/google/uuid"
)

// Service defines document business logic and permission enforcement.
type Service interface {
	Create(ctx context.Context, title string, ownerID string) (*Document, error)
	GetByID(ctx context.Context, id string, userID string) (*Document, error)
	List(ctx context.Context, userID string) ([]*Document, error)
	UpdateTitle(ctx context.Context, id string, title string, userID string) error
	UpdateStyle(ctx context.Context, id string, style json.RawMessage, userID string) error
	Delete(ctx context.Context, id string, userID string) error
	Share(ctx context.Context, id string, colEmail string, role Role, userID string) error
	GetCollaborators(ctx context.Context, docID string, userID string) ([]*Collaborator, error)
	VerifyPermission(ctx context.Context, docID string, userID string, minRole Role) (bool, error)
	GetRole(ctx context.Context, docID string, userID string) (Role, error)
	UpdatePublicSharing(ctx context.Context, id string, enabled bool, role Role, userID string) error
	SetOnPermissionChange(fn func(ctx context.Context, docID string, userID string))
	SetOnCommentChange(fn func(ctx context.Context, docID string, action string, comment *Comment, commentID string))
	ListComments(ctx context.Context, docID string, userID string) ([]*Comment, error)
	CreateComment(ctx context.Context, docID string, userID string, text string, rangeText string) (*Comment, error)
	ToggleResolveComment(ctx context.Context, docID string, commentID string, resolved bool, userID string) (*Comment, error)
	AddCommentReply(ctx context.Context, docID string, commentID string, userID string, text string) (*Comment, error)
	DeleteComment(ctx context.Context, docID string, commentID string, userID string) error
	History(ctx context.Context, docID string, userID string, from int, limit int) ([]*HistoryOp, error)
	ReconstructAt(ctx context.Context, docID string, userID string, opID string) (string, error)
	HasAccessToDocs(ctx context.Context, userID string, docIDs []string) (map[string]bool, error)
}

type service struct {
	docRepo            Repository
	userRepo           user.Repository
	vService           version.Service
	onCreate           func(docID string, title string)
	onShare            func(ctx context.Context, docID string, email string)
	onPermissionChange func(ctx context.Context, docID string, userID string)
	onCommentChange    func(ctx context.Context, docID string, action string, comment *Comment, commentID string)
}

func (s *service) SetOnPermissionChange(fn func(ctx context.Context, docID string, userID string)) {
	s.onPermissionChange = fn
}

func (s *service) SetOnCommentChange(fn func(ctx context.Context, docID string, action string, comment *Comment, commentID string)) {
	s.onCommentChange = fn
}

// NewService instantiates a new document service.
func NewService(
	docRepo Repository,
	userRepo user.Repository,
	vService version.Service,
	onCreate func(docID string, title string),
	onShare func(ctx context.Context, docID string, email string),
) Service {
	return &service{
		docRepo:  docRepo,
		userRepo: userRepo,
		vService: vService,
		onCreate: onCreate,
		onShare:  onShare,
	}
}

func (s *service) Create(ctx context.Context, title string, ownerID string) (*Document, error) {
	if title == "" {
		return nil, errors.New("document title cannot be empty")
	}

	doc := &Document{
		ID:                   uuid.New().String(),
		Title:                title,
		Content:              []byte("[]"),
		OwnerID:              ownerID,
		SnapshotVersion:      0,
		PublicSharingEnabled: false,
		PublicSharingRole:    "viewer",
		CreatedAt:            time.Now(),
		UpdatedAt:            time.Now(),
	}

	if err := s.docRepo.Create(ctx, doc); err != nil {
		return nil, err
	}

	if s.onCreate != nil {
		s.onCreate(doc.ID, title)
	}

	return doc, nil
}

func (s *service) GetByID(ctx context.Context, id string, userID string) (*Document, error) {
	role, err := s.GetRole(ctx, id, userID)
	if err != nil {
		return nil, errors.New("forbidden: insufficient permission")
	}

	doc, err := s.docRepo.GetByID(ctx, id)
	if err != nil {
		return nil, err
	}
	doc.UserRole = string(role)

	// Reconstruct the latest document content by loading the snapshot and replaying ops
	content, ops, versionNum, err := s.vService.LoadDocumentState(ctx, id)
	if err == nil {
		crdtDoc, err := crdt.FromJSON(content)
		if err == nil {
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
				_ = crdtDoc.Apply(collabOp)
			}
			reconstructedBytes, err := crdtDoc.ToJSON()
			if err == nil {
				doc.Content = reconstructedBytes
				doc.SnapshotVersion = versionNum
			}
		}
	}

	return doc, nil
}

func (s *service) List(ctx context.Context, userID string) ([]*Document, error) {
	return s.docRepo.ListByUserID(ctx, userID)
}

func (s *service) UpdateTitle(ctx context.Context, id string, title string, userID string) error {
	if title == "" {
		return errors.New("title cannot be empty")
	}

	hasAccess, err := s.VerifyPermission(ctx, id, userID, RoleEditor)
	if err != nil {
		return err
	}
	if !hasAccess {
		return errors.New("forbidden: insufficient permission")
	}

	return s.docRepo.UpdateTitle(ctx, id, title)
}

func (s *service) UpdateStyle(ctx context.Context, id string, style json.RawMessage, userID string) error {
	hasAccess, err := s.VerifyPermission(ctx, id, userID, RoleEditor)
	if err != nil {
		return err
	}
	if !hasAccess {
		return errors.New("forbidden: insufficient permission")
	}

	sanitized, err := validateStylePayload(style)
	if err != nil {
		return err
	}

	return s.docRepo.UpdateStyle(ctx, id, sanitized)
}

type documentStylePayload struct {
	Theme string `json:"theme,omitempty"`
	Font  string `json:"font,omitempty"`
	Width string `json:"width,omitempty"`
}

func validateStylePayload(raw json.RawMessage) (json.RawMessage, error) {
	if len(raw) == 0 {
		return nil, errors.New("invalid style: empty payload")
	}
	var p documentStylePayload
	dec := json.NewDecoder(strings.NewReader(string(raw)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&p); err != nil {
		return nil, fmt.Errorf("invalid style payload: %w", err)
	}

	if p.Theme != "" {
		switch p.Theme {
		case "paper", "midnight", "sepia", "sage", "terracotta", "mono":
		default:
			return nil, fmt.Errorf("invalid style theme: %s", p.Theme)
		}
	}
	if p.Font != "" {
		switch p.Font {
		case "serif", "sans", "mono", "display":
		default:
			return nil, fmt.Errorf("invalid style font: %s", p.Font)
		}
	}
	if p.Width != "" {
		switch p.Width {
		case "narrow", "normal", "wide":
		default:
			return nil, fmt.Errorf("invalid style width: %s", p.Width)
		}
	}

	out, err := json.Marshal(p)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal validated style: %w", err)
	}
	return out, nil
}

func (s *service) Delete(ctx context.Context, id string, userID string) error {
	hasAccess, err := s.VerifyPermission(ctx, id, userID, RoleOwner)
	if err != nil {
		return err
	}
	if !hasAccess {
		return errors.New("forbidden: insufficient permission")
	}

	return s.docRepo.Delete(ctx, id)
}

func (s *service) Share(ctx context.Context, id string, colEmail string, role Role, userID string) error {
	hasAccess, err := s.VerifyPermission(ctx, id, userID, RoleOwner)
	if err != nil {
		return err
	}
	if !hasAccess {
		return errors.New("forbidden: insufficient permission")
	}

	if role == RoleOwner {
		return errors.New("cannot assign owner role via sharing")
	}

	doc, err := s.docRepo.GetByID(ctx, id)
	if err != nil {
		return err
	}

	targetUser, err := s.userRepo.GetByEmail(ctx, colEmail)
	if err != nil {
		if err.Error() == "user not found" {
			return errors.New("user not found: collaborator must register first")
		}
		return fmt.Errorf("user lookup failed: %w", err)
	}

	if targetUser.ID == doc.OwnerID {
		return errors.New("cannot modify owner permissions")
	}

	if err := s.docRepo.AddPermission(ctx, id, targetUser.ID, role); err != nil {
		return err
	}

	if s.onShare != nil {
		s.onShare(ctx, id, colEmail)
	}
	if s.onPermissionChange != nil {
		s.onPermissionChange(ctx, id, targetUser.ID)
	}

	return nil
}

func (s *service) GetCollaborators(ctx context.Context, docID string, userID string) ([]*Collaborator, error) {
	hasAccess, err := s.VerifyPermission(ctx, docID, userID, RoleViewer)
	if err != nil {
		return nil, err
	}
	if !hasAccess {
		return nil, errors.New("forbidden: insufficient permission")
	}

	return s.docRepo.GetCollaborators(ctx, docID)
}

func (s *service) HasAccessToDocs(ctx context.Context, userID string, docIDs []string) (map[string]bool, error) {
	return s.docRepo.HasAccessToDocs(ctx, userID, docIDs)
}

func (s *service) GetRole(ctx context.Context, docID string, userID string) (Role, error) {
	doc, err := s.docRepo.GetByID(ctx, docID)
	if err != nil {
		return "", err
	}

	// 1. Check if user is owner
	if userID != "" && doc.OwnerID == userID {
		return RoleOwner, nil
	}

	// 2. Check explicit permission
	if userID != "" {
		role, err := s.docRepo.GetPermission(ctx, docID, userID)
		if err == nil {
			return role, nil
		}
	}

	// 3. Check public sharing
	if doc.PublicSharingEnabled {
		return Role(doc.PublicSharingRole), nil
	}

	return "", errors.New("forbidden: no access to document")
}

func (s *service) VerifyPermission(ctx context.Context, docID string, userID string, minRole Role) (bool, error) {
	role, err := s.GetRole(ctx, docID, userID)
	if err != nil {
		return false, nil
	}

	roleWeight := func(r Role) int {
		switch r {
		case RoleOwner:
			return 3
		case RoleEditor:
			return 2
		case RoleViewer:
			return 1
		default:
			return 0
		}
	}

	return roleWeight(role) >= roleWeight(minRole), nil
}

func (s *service) UpdatePublicSharing(ctx context.Context, id string, enabled bool, role Role, userID string) error {
	// Only the owner can change public sharing settings
	isOwner, err := s.VerifyPermission(ctx, id, userID, RoleOwner)
	if err != nil {
		return err
	}
	if !isOwner {
		return errors.New("forbidden: only the owner can configure public sharing")
	}

	if role != RoleEditor && role != RoleViewer {
		return errors.New("invalid public sharing role: must be 'editor' or 'viewer'")
	}

	if err := s.docRepo.UpdatePublicSharing(ctx, id, enabled, role); err != nil {
		return err
	}
	if s.onPermissionChange != nil {
		s.onPermissionChange(ctx, id, "")
	}
	return nil
}

const rgaChunkMax = 256

type virtualChar struct {
	id        string
	afterID   string
	isDeleted bool
	chunk     *rgaChunk
}

type rgaChunk struct {
	nodes       []*virtualChar
	activeCount int
}

type rgaSequence struct {
	chunks  []*rgaChunk
	nodeMap map[string]*virtualChar
}

func newRGASequence() *rgaSequence {
	return &rgaSequence{
		chunks:  []*rgaChunk{{nodes: make([]*virtualChar, 0, 64)}},
		nodeMap: make(map[string]*virtualChar),
	}
}

func (s *rgaSequence) findPos(node *virtualChar) (int, int) {
	c := node.chunk
	for ci, ch := range s.chunks {
		if ch == c {
			for ni, n := range ch.nodes {
				if n == node {
					return ci, ni
				}
			}
		}
	}
	return -1, -1
}

func (s *rgaSequence) countActiveBefore(ci, ni int) int {
	pos := 0
	for i := 0; i < ci; i++ {
		pos += s.chunks[i].activeCount
	}
	ch := s.chunks[ci]
	for j := 0; j < ni; j++ {
		if !ch.nodes[j].isDeleted {
			pos++
		}
	}
	return pos
}

func (s *rgaSequence) insertAfter(ci, ni int, node *virtualChar) {
	ch := s.chunks[ci]
	insertAt := ni + 1
	ch.nodes = append(ch.nodes, nil)
	copy(ch.nodes[insertAt+1:], ch.nodes[insertAt:])
	ch.nodes[insertAt] = node
	node.chunk = ch
	if !node.isDeleted {
		ch.activeCount++
	}
	s.nodeMap[node.id] = node

	if len(ch.nodes) >= rgaChunkMax*2 {
		mid := len(ch.nodes) / 2
		rightNodes := make([]*virtualChar, len(ch.nodes)-mid, rgaChunkMax*2)
		copy(rightNodes, ch.nodes[mid:])
		right := &rgaChunk{nodes: rightNodes}
		for _, n := range right.nodes {
			n.chunk = right
			if !n.isDeleted {
				right.activeCount++
			}
		}
		ch.nodes = ch.nodes[:mid]
		ch.activeCount -= right.activeCount

		s.chunks = append(s.chunks, nil)
		copy(s.chunks[ci+2:], s.chunks[ci+1:])
		s.chunks[ci+1] = right
	}
}

// History retrieves the operation logs for a document, replaying them to assign sequence position indices.
func (s *service) History(ctx context.Context, docID string, userID string, from int, limit int) ([]*HistoryOp, error) {
	// 1. Verify user is collaborator
	hasAccess, err := s.VerifyPermission(ctx, docID, userID, RoleViewer)
	if err != nil {
		return nil, err
	}
	if !hasAccess {
		return nil, errors.New("forbidden: insufficient permission")
	}

	// 2. Fetch full DB operation logs
	dbOps, err := s.vService.GetOpsWithUser(ctx, docID)
	if err != nil {
		return nil, fmt.Errorf("failed to load ops for document history: %w", err)
	}

	// 3. Replay logs using chunked sequence + O(1) ID lookup
	seq := newRGASequence()
	history := make([]*HistoryOp, 0, len(dbOps))

	for _, op := range dbOps {
		pos := 0

		if op.OpType == "insert" {
			var ci, ni int
			if op.AfterID == "" {
				ci, ni = 0, -1
			} else if parent, ok := seq.nodeMap[op.AfterID]; ok {
				ci, ni = seq.findPos(parent)
			} else {
				ci = len(seq.chunks) - 1
				ni = len(seq.chunks[ci].nodes) - 1
			}

			// RGA forward scan across chunks from (ci, ni+1)
			skipped := make(map[string]bool)
			scanCI, scanNI := ci, ni+1
			for scanCI < len(seq.chunks) {
				ch := seq.chunks[scanCI]
				if scanNI >= len(ch.nodes) {
					scanCI++
					scanNI = 0
					continue
				}
				curr := ch.nodes[scanNI]
				isSibling := curr.afterID == op.AfterID
				isDescendant := skipped[curr.afterID]
				if isSibling || isDescendant {
					if isDescendant || curr.id > op.CharID {
						skipped[curr.id] = true
						scanNI++
						continue
					}
				}
				break
			}

			// Convert scan cursor back to insertion anchor (prevCI, prevNI)
			prevCI, prevNI := scanCI, scanNI-1
			for prevNI < 0 && prevCI > 0 {
				prevCI--
				prevNI = len(seq.chunks[prevCI].nodes) - 1
			}
			if prevCI >= len(seq.chunks) {
				prevCI = len(seq.chunks) - 1
				prevNI = len(seq.chunks[prevCI].nodes) - 1
			}

			pos = seq.countActiveBefore(prevCI, prevNI+1)
			newChar := &virtualChar{
				id:        op.CharID,
				afterID:   op.AfterID,
				isDeleted: false,
			}
			seq.insertAfter(prevCI, prevNI, newChar)

		} else if op.OpType == "delete" {
			if target, ok := seq.nodeMap[op.CharID]; ok {
				ci, ni := seq.findPos(target)
				if ci != -1 {
					pos = seq.countActiveBefore(ci, ni)
					if !target.isDeleted {
						target.isDeleted = true
						target.chunk.activeCount--
					}
				}
			}
		}

		history = append(history, &HistoryOp{
			ID:        op.ID,
			OpType:    op.OpType,
			Char:      op.Char,
			Position:  pos,
			UserID:    op.UserID,
			UserName:  op.Email, // User email acts as display name
			CreatedAt: op.CreatedAt,
		})
	}

	// Reverse history array to show the most recent changes first (descending order)
	for i, j := 0, len(history)-1; i < j; i, j = i+1, j-1 {
		history[i], history[j] = history[j], history[i]
	}

	// 4. Apply pagination slicing
	total := len(history)
	if from < 0 {
		from = 0
	}
	if from >= total {
		return []*HistoryOp{}, nil
	}

	end := from + limit
	if limit <= 0 || end > total {
		end = total
	}

	return history[from:end], nil
}

// ReconstructAt replays operations up to and including opID to reconstruct the full document content at that point in history.
func (s *service) ReconstructAt(ctx context.Context, docID string, userID string, opID string) (string, error) {
	hasAccess, err := s.VerifyPermission(ctx, docID, userID, RoleViewer)
	if err != nil {
		return "", err
	}
	if !hasAccess {
		return "", errors.New("forbidden: insufficient permission")
	}

	ops, err := s.vService.GetOpsUntilOp(ctx, docID, opID)
	if err != nil {
		return "", err
	}

	doc := crdt.NewCRDTDoc()
	for _, op := range ops {
		_ = doc.Apply(crdt.Op{
			ID:        op.ID,
			DocID:     op.DocID,
			UserID:    op.UserID,
			OpType:    op.OpType,
			CharID:    op.CharID,
			Char:      op.Char,
			AfterID:   op.AfterID,
			IsDeleted: op.IsDeleted,
			CreatedAt: op.CreatedAt,
		})
	}

	return doc.ToText(), nil
}
