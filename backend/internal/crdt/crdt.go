package crdt

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"time"
)

const v2Prefix = "v2:"

func parseV2ID(id string) (siteID string, counter uint64, ok bool) {
	if !strings.HasPrefix(id, v2Prefix) {
		return "", 0, false
	}
	rest := id[len(v2Prefix):]
	lastColon := strings.LastIndex(rest, ":")
	if lastColon <= 0 {
		return "", 0, false
	}
	c, err := strconv.ParseUint(rest[lastColon+1:], 10, 64)
	if err != nil {
		return "", 0, false
	}
	return rest[:lastColon], c, true
}

// compareCharID compares two character IDs.
// v2:<siteID>:<counter> IDs are compared by (counter, siteID) numerically;
// legacy IDs use lexicographical string order; v2 IDs always rank above legacy IDs.
func compareCharID(a, b string) int {
	if a == b {
		return 0
	}
	aSite, aCounter, aV2 := parseV2ID(a)
	bSite, bCounter, bV2 := parseV2ID(b)
	if aV2 && bV2 {
		if aCounter != bCounter {
			if aCounter > bCounter {
				return 1
			}
			return -1
		}
		if aSite != bSite {
			if aSite > bSite {
				return 1
			}
			return -1
		}
		return 0
	}
	if aV2 != bV2 {
		if aV2 {
			return 1
		}
		return -1
	}
	if a > b {
		return 1
	}
	return -1
}

// represent a single character node in the sequence CRDT.
type CRDTChar struct {
	ID        string `json:"id"`         // Format: "userID:logicalClock"
	Char      string `json:"char"`       // The character value (string to support multi-byte emojis)
	AfterID   string `json:"after_id"`   // ID of the preceding character (empty if at start)
	IsDeleted bool   `json:"is_deleted"` // Tombstone marker
}

const (
	maxPendingOps     = 10000
	maxPendingDeletes = 10000
)

// CRDTDoc is the ordered sequence of character nodes.
type CRDTDoc struct {
	Chars          []*CRDTChar     `json:"chars"`
	pendingOps     []Op            `json:"-"`
	pendingDeletes map[string]bool `json:"-"`
}

func NewCRDTDoc() *CRDTDoc {
	return &CRDTDoc{
		Chars:          make([]*CRDTChar, 0),
		pendingDeletes: make(map[string]bool),
	}
}

// single collaborative operation to apply.
type Op struct {
	ID          string            `json:"id"`
	DocID       string            `json:"doc_id"`
	UserID      string            `json:"user_id"`
	OpType      string            `json:"op_type"` // "insert" or "delete"
	CharID      string            `json:"char_id"`
	Char        string            `json:"char"`
	AfterID     string            `json:"after_id"`
	IsDeleted   bool              `json:"is_deleted"`
	VectorClock map[string]uint64 `json:"vector_clock"`
	CreatedAt   time.Time         `json:"created_at"`
}

func (d *CRDTDoc) Apply(op Op) error {
	switch op.OpType {
	case "insert":
		return d.Insert(op)
	case "delete":
		return d.Delete(op)
	default:
		return fmt.Errorf("unknown operation type: %s", op.OpType)
	}
}

func (d *CRDTDoc) Insert(op Op) error {
	if !d.insertSingle(op) {
		// Parent AfterID has not arrived yet; buffer until dependency arrives.
		for _, p := range d.pendingOps {
			if p.CharID == op.CharID {
				return nil
			}
		}
		if len(d.pendingOps) >= maxPendingOps {
			return fmt.Errorf("pending operations buffer full (%d)", maxPendingOps)
		}
		d.pendingOps = append(d.pendingOps, op)
		return nil
	}

	// Drain any buffered ops whose AfterID is now present.
	d.drainPending()
	return nil
}

func (d *CRDTDoc) insertSingle(op Op) bool {
	// Prevent duplicate applications of the same operation ID
	for _, c := range d.Chars {
		if c.ID == op.CharID {
			return true
		}
	}

	// 1. Locate the insert baseline position
	insertIdx := -1
	if op.AfterID != "" {
		for i, c := range d.Chars {
			if c.ID == op.AfterID {
				insertIdx = i
				break
			}
		}
		// Parent not yet present: defer instead of appending at end.
		if insertIdx == -1 {
			return false
		}
	}

	isDeleted := false
	if d.pendingDeletes != nil && d.pendingDeletes[op.CharID] {
		isDeleted = true
		delete(d.pendingDeletes, op.CharID)
	}

	newChar := &CRDTChar{
		ID:        op.CharID,
		Char:      op.Char,
		AfterID:   op.AfterID,
		IsDeleted: isDeleted,
	}

	// 2. Resolve concurrent inserts (RGA scan forward)
	// We advance past any elements that were concurrent - inserted after the same parent or its descendants whose ID ranks higher than our new ID.
	skipped := make(map[string]bool)
	scanIdx := insertIdx + 1

	for scanIdx < len(d.Chars) {
		curr := d.Chars[scanIdx]
		isSibling := curr.AfterID == op.AfterID
		isDescendant := skipped[curr.AfterID]

		if isSibling || isDescendant {
			if isDescendant || compareCharID(curr.ID, op.CharID) > 0 {
				skipped[curr.ID] = true
				scanIdx++
			} else {
				break
			}
		} else {
			break
		}
	}

	// 3. Insert character node at resolved index
	d.Chars = append(d.Chars, nil)
	copy(d.Chars[scanIdx+1:], d.Chars[scanIdx:])
	d.Chars[scanIdx] = newChar
	return true
}

func (d *CRDTDoc) drainPending() {
	for len(d.pendingOps) > 0 {
		progressed := false
		remaining := d.pendingOps[:0]
		for _, op := range d.pendingOps {
			if d.insertSingle(op) {
				progressed = true
			} else {
				remaining = append(remaining, op)
			}
		}
		d.pendingOps = remaining
		if !progressed {
			break
		}
	}
}

// Delete marks a character node as a tombstone, or records a pending tombstone if the insert hasn't arrived yet.
func (d *CRDTDoc) Delete(op Op) error {
	for _, c := range d.Chars {
		if c.ID == op.CharID {
			c.IsDeleted = true
			return nil
		}
	}
	if d.pendingDeletes == nil {
		d.pendingDeletes = make(map[string]bool)
	}
	if !d.pendingDeletes[op.CharID] && len(d.pendingDeletes) >= maxPendingDeletes {
		return fmt.Errorf("pending deletes buffer full (%d)", maxPendingDeletes)
	}
	d.pendingDeletes[op.CharID] = true
	return nil
}

// construct the plain text representation of the document, skipping tombstones.
func (d *CRDTDoc) ToText() string {
	var sb strings.Builder
	for _, c := range d.Chars {
		if !c.IsDeleted {
			sb.WriteString(c.Char)
		}
	}
	return sb.String()
}

// serialize the document state including tombstones to JSON bytes.
func (d *CRDTDoc) ToJSON() ([]byte, error) {
	return json.Marshal(d.Chars)
}

// parse document state back into a CRDTDoc struct.
func FromJSON(data []byte) (*CRDTDoc, error) {
	var chars []*CRDTChar
	if len(data) > 0 && string(data) != "null" && string(data) != "[]" {
		if err := json.Unmarshal(data, &chars); err != nil {
			return nil, err
		}
	}
	return &CRDTDoc{Chars: chars}, nil
}
