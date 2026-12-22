package crdt

import (
	"fmt"
	"math/rand"
	"testing"
	"time"
)

func TestCRDTDoc_BasicInsert(t *testing.T) {
	doc := NewCRDTDoc()

	// Insert 'a' at start
	doc.Insert(Op{
		CharID:    "user1:1",
		Char:      "a",
		AfterID:   "",
		OpType:    "insert",
		CreatedAt: time.Now(),
	})

	// Insert 'b' after 'a'
	doc.Insert(Op{
		CharID:    "user1:2",
		Char:      "b",
		AfterID:   "user1:1",
		OpType:    "insert",
		CreatedAt: time.Now(),
	})

	// Insert 'c' after 'b'
	doc.Insert(Op{
		CharID:    "user1:3",
		Char:      "c",
		AfterID:   "user1:2",
		OpType:    "insert",
		CreatedAt: time.Now(),
	})

	got := doc.ToText()
	want := "abc"
	if got != want {
		t.Errorf("expected text %q, got %q", want, got)
	}
}

func TestCRDTDoc_BasicDelete(t *testing.T) {
	doc := NewCRDTDoc()

	// Build "abc"
	doc.Insert(Op{CharID: "user1:1", Char: "a", AfterID: "", OpType: "insert"})
	doc.Insert(Op{CharID: "user1:2", Char: "b", AfterID: "user1:1", OpType: "insert"})
	doc.Insert(Op{CharID: "user1:3", Char: "c", AfterID: "user1:2", OpType: "insert"})

	// Delete 'b'
	doc.Delete(Op{CharID: "user1:2", OpType: "delete"})

	got := doc.ToText()
	want := "ac"
	if got != want {
		t.Errorf("expected text %q, got %q", want, got)
	}

	// Verify that character count in array remains 3 (tombstones are preserved)
	if len(doc.Chars) != 3 {
		t.Errorf("expected 3 characters including tombstones, got %d", len(doc.Chars))
	}
}

func TestCRDTDoc_ConcurrentInsertTiebreaking(t *testing.T) {
	// Concurrent insertions after the same character must resolve identically
	// regardless of the arrival order.

	opX := Op{
		CharID:  "userA:1",
		Char:    "x",
		AfterID: "root:1",
		OpType:  "insert",
	}

	opY := Op{
		CharID:  "userB:1",
		Char:    "y",
		AfterID: "root:1",
		OpType:  "insert",
	}

	// Case 1: X arrives before Y
	doc1 := NewCRDTDoc()
	doc1.Insert(Op{CharID: "root:1", Char: "o", AfterID: "", OpType: "insert"})
	doc1.Insert(opX)
	doc1.Insert(opY)

	// Case 2: Y arrives before X
	doc2 := NewCRDTDoc()
	doc2.Insert(Op{CharID: "root:1", Char: "o", AfterID: "", OpType: "insert"})
	doc2.Insert(opY)
	doc2.Insert(opX)

	// In RGA conflict resolution, userB:1 > userA:1 lexicographically.
	// So 'y' must be placed immediately after the parent, and 'x' after 'y'.
	// Therefore, both must converge to "oyx".
	want := "oyx"

	if doc1.ToText() != want {
		t.Errorf("doc1 (X then Y) failed tiebreak, got %q, want %q", doc1.ToText(), want)
	}
	if doc2.ToText() != want {
		t.Errorf("doc2 (Y then X) failed tiebreak, got %q, want %q", doc2.ToText(), want)
	}
}

func TestCRDTDoc_ConcurrentDescendantTree(t *testing.T) {
	// Root state: "o"
	// User A inserts "x" after "o".
	// User B inserts "y" after "o", then userB:2 inserts "z" after "y".
	// Since userB:1 > userA:1, user B's branch (y, z) should precede user A's branch (x).
	// Therefore, final text must converge to "oyzx".

	opX := Op{CharID: "userA:1", Char: "x", AfterID: "root:1", OpType: "insert"}
	opY := Op{CharID: "userB:1", Char: "y", AfterID: "root:1", OpType: "insert"}
	opZ := Op{CharID: "userB:2", Char: "z", AfterID: "userB:1", OpType: "insert"}

	doc1 := NewCRDTDoc()
	doc1.Insert(Op{CharID: "root:1", Char: "o", AfterID: "", OpType: "insert"})
	doc1.Insert(opX)
	doc1.Insert(opY)
	doc1.Insert(opZ)

	doc2 := NewCRDTDoc()
	doc2.Insert(Op{CharID: "root:1", Char: "o", AfterID: "", OpType: "insert"})
	doc2.Insert(opY)
	doc2.Insert(opZ)
	doc2.Insert(opX)

	want := "oyzx"
	if doc1.ToText() != want {
		t.Errorf("doc1 failed tree convergence, got %q, want %q", doc1.ToText(), want)
	}
	if doc2.ToText() != want {
		t.Errorf("doc2 failed tree convergence, got %q, want %q", doc2.ToText(), want)
	}
}

func TestCRDT_ConcurrentInterleavedEditing(t *testing.T) {
	// Root state: "Hello World"
	rootOps := []Op{
		{CharID: "r:1", Char: "H", AfterID: "", OpType: "insert"},
		{CharID: "r:2", Char: "e", AfterID: "r:1", OpType: "insert"},
		{CharID: "r:3", Char: "l", AfterID: "r:2", OpType: "insert"},
		{CharID: "r:4", Char: "l", AfterID: "r:3", OpType: "insert"},
		{CharID: "r:5", Char: "o", AfterID: "r:4", OpType: "insert"},
		{CharID: "r:6", Char: " ", AfterID: "r:5", OpType: "insert"},
		{CharID: "r:7", Char: "W", AfterID: "r:6", OpType: "insert"},
		{CharID: "r:8", Char: "o", AfterID: "r:7", OpType: "insert"},
		{CharID: "r:9", Char: "r", AfterID: "r:8", OpType: "insert"},
		{CharID: "r:10", Char: "l", AfterID: "r:9", OpType: "insert"},
		{CharID: "r:11", Char: "d", AfterID: "r:10", OpType: "insert"},
	}

	// Client A inserts " Beautiful" after "Hello"
	opsA := []Op{
		{CharID: "userA:1", Char: " ", AfterID: "r:5", OpType: "insert"},
		{CharID: "userA:2", Char: "B", AfterID: "userA:1", OpType: "insert"},
		{CharID: "userA:3", Char: "e", AfterID: "userA:2", OpType: "insert"},
		{CharID: "userA:4", Char: "a", AfterID: "userA:3", OpType: "insert"},
		{CharID: "userA:5", Char: "u", AfterID: "userA:4", OpType: "insert"},
		{CharID: "userA:6", Char: "t", AfterID: "userA:5", OpType: "insert"},
		{CharID: "userA:7", Char: "i", AfterID: "userA:6", OpType: "insert"},
		{CharID: "userA:8", Char: "f", AfterID: "userA:7", OpType: "insert"},
		{CharID: "userA:9", Char: "u", AfterID: "userA:8", OpType: "insert"},
		{CharID: "userA:10", Char: "l", AfterID: "userA:9", OpType: "insert"},
	}

	// Client B inserts "!" after "World" and deletes "r:6" (the space)
	opsB := []Op{
		{CharID: "userB:1", Char: "!", AfterID: "r:11", OpType: "insert"},
		{CharID: "r:6", OpType: "delete"},
	}

	// Document 1 receives Ops A then Ops B
	doc1 := NewCRDTDoc()
	for _, op := range rootOps {
		_ = doc1.Apply(op)
	}
	for _, op := range opsA {
		_ = doc1.Apply(op)
	}
	for _, op := range opsB {
		_ = doc1.Apply(op)
	}

	// Document 2 receives Ops B then Ops A (out of order arrival)
	doc2 := NewCRDTDoc()
	for _, op := range rootOps {
		_ = doc2.Apply(op)
	}
	for _, op := range opsB {
		_ = doc2.Apply(op)
	}
	for _, op := range opsA {
		_ = doc2.Apply(op)
	}

	text1 := doc1.ToText()
	text2 := doc2.ToText()

	if text1 != text2 {
		t.Errorf("CRDT documents failed convergence!\ndoc1: %q\ndoc2: %q", text1, text2)
	}
	if text1 != "Hello BeautifulWorld!" {
		t.Errorf("unexpected merged text: %q", text1)
	}
}

func TestCRDTDoc_OutOfOrderAfterIDAndDelete(t *testing.T) {
	// Ops arrive before their parent AfterID or before the insert of a deleted char.
	op1 := Op{CharID: "u1:1", Char: "a", AfterID: "", OpType: "insert"}
	op2 := Op{CharID: "u1:2", Char: "b", AfterID: "u1:1", OpType: "insert"}
	op3 := Op{CharID: "u1:3", Char: "c", AfterID: "u1:2", OpType: "insert"}
	del2 := Op{CharID: "u1:2", OpType: "delete"}

	// Out-of-order arrival: del2, op3, op2, op1
	doc := NewCRDTDoc()
	_ = doc.Apply(del2)
	_ = doc.Apply(op3)
	_ = doc.Apply(op2)
	_ = doc.Apply(op1)

	if got := doc.ToText(); got != "ac" {
		t.Errorf("expected %q after out-of-order convergence, got %q", "ac", got)
	}

	// Duplicate insert must be idempotent
	_ = doc.Apply(op2)
	if len(doc.Chars) != 3 {
		t.Errorf("expected 3 chars after duplicate insert, got %d", len(doc.Chars))
	}

	// JSON round-trip
	raw, err := doc.ToJSON()
	if err != nil {
		t.Fatalf("ToJSON failed: %v", err)
	}
	reloaded, err := FromJSON(raw)
	if err != nil {
		t.Fatalf("FromJSON failed: %v", err)
	}
	if reloaded.ToText() != "ac" {
		t.Errorf("expected %q after JSON round-trip, got %q", "ac", reloaded.ToText())
	}
}

func TestCRDTDoc_RandomizedConvergence(t *testing.T) {
	rng := rand.New(rand.NewSource(42))
	users := []string{"u1", "u2", "u3", "u4"}
	clocks := map[string]int{"u1": 0, "u2": 0, "u3": 0, "u4": 0}
	var allCharIDs []string
	var ops []Op

	// Generate 250 random insert and delete operations forming concurrent branches.
	for i := 0; i < 200; i++ {
		u := users[rng.Intn(len(users))]
		clocks[u]++
		charID := fmt.Sprintf("%s:%d", u, clocks[u])
		afterID := ""
		if len(allCharIDs) > 0 && rng.Float64() < 0.85 {
			afterID = allCharIDs[rng.Intn(len(allCharIDs))]
		}
		ch := string(rune('a' + (i % 26)))
		ops = append(ops, Op{
			CharID:  charID,
			Char:    ch,
			AfterID: afterID,
			OpType:  "insert",
		})
		allCharIDs = append(allCharIDs, charID)

		if len(allCharIDs) > 0 && rng.Float64() < 0.25 {
			delTarget := allCharIDs[rng.Intn(len(allCharIDs))]
			ops = append(ops, Op{
				CharID: delTarget,
				OpType: "delete",
			})
		}
	}

	// Apply ops in 3 different random shuffles to 3 independent replicas.
	replicas := make([]*CRDTDoc, 3)
	for r := 0; r < 3; r++ {
		shuffled := make([]Op, len(ops))
		copy(shuffled, ops)
		rRng := rand.New(rand.NewSource(int64(100 + r)))
		rRng.Shuffle(len(shuffled), func(i, j int) {
			shuffled[i], shuffled[j] = shuffled[j], shuffled[i]
		})

		doc := NewCRDTDoc()
		for _, op := range shuffled {
			if err := doc.Apply(op); err != nil {
				t.Fatalf("replica %d failed to apply op: %v", r, err)
			}
		}
		replicas[r] = doc
	}

	baseline := replicas[0].ToText()
	for r := 1; r < len(replicas); r++ {
		if got := replicas[r].ToText(); got != baseline {
			t.Fatalf("replica %d diverged from replica 0:\nreplica 0: %q\nreplica %d: %q", r, baseline, r, got)
		}
		if len(replicas[r].Chars) != len(replicas[0].Chars) {
			t.Fatalf("replica %d char slice length %d != %d", r, len(replicas[r].Chars), len(replicas[0].Chars))
		}
	}
}

func TestCRDTDoc_PendingBufferBounded(t *testing.T) {
	doc := NewCRDTDoc()
	for i := 0; i < maxPendingOps; i++ {
		err := doc.Apply(Op{
			CharID:  fmt.Sprintf("attacker:%d", i),
			Char:    "x",
			AfterID: "missing:parent",
			OpType:  "insert",
		})
		if err != nil {
			t.Fatalf("unexpected error before buffer limit at %d: %v", i, err)
		}
	}
	err := doc.Apply(Op{
		CharID:  "attacker:overflow",
		Char:    "x",
		AfterID: "missing:parent",
		OpType:  "insert",
	})
	if err == nil {
		t.Fatal("expected error when pendingOps buffer is full, got nil")
	}

	for i := 0; i < maxPendingDeletes; i++ {
		if err := doc.Apply(Op{
			CharID: fmt.Sprintf("del:%d", i),
			OpType: "delete",
		}); err != nil {
			t.Fatalf("unexpected error before pendingDeletes limit at %d: %v", i, err)
		}
	}
	if err := doc.Apply(Op{CharID: "del:overflow", OpType: "delete"}); err == nil {
		t.Fatal("expected error when pendingDeletes buffer is full, got nil")
	}
}

func TestCRDTDoc_V2DigitBoundary(t *testing.T) {
	doc := NewCRDTDoc()
	_ = doc.Apply(Op{CharID: "v2:u:8", Char: "a", AfterID: "", OpType: "insert"})
	_ = doc.Apply(Op{CharID: "v2:u:9", Char: "b", AfterID: "v2:u:8", OpType: "insert"})
	// Counter 10 > 9 numerically, so 'X' must appear before 'b' -> "aXb"
	_ = doc.Apply(Op{CharID: "v2:u:10", Char: "X", AfterID: "v2:u:8", OpType: "insert"})

	if got := doc.ToText(); got != "aXb" {
		t.Fatalf("digit boundary failed: got %q, want %q", got, "aXb")
	}
}

func TestCRDTDoc_V2TwoUsersAndLegacyOrdering(t *testing.T) {
	// Two users across digit boundary: v2:u2:10 > v2:u1:9 regardless of arrival order
	opRoot := Op{CharID: "v2:u1:1", Char: "a", AfterID: "", OpType: "insert"}
	opU1 := Op{CharID: "v2:u1:9", Char: "b", AfterID: "v2:u1:1", OpType: "insert"}
	opU2 := Op{CharID: "v2:u2:10", Char: "X", AfterID: "v2:u1:1", OpType: "insert"}

	d1 := NewCRDTDoc()
	_ = d1.Apply(opRoot)
	_ = d1.Apply(opU1)
	_ = d1.Apply(opU2)

	d2 := NewCRDTDoc()
	_ = d2.Apply(opRoot)
	_ = d2.Apply(opU2)
	_ = d2.Apply(opU1)

	if d1.ToText() != "aXb" || d2.ToText() != "aXb" {
		t.Fatalf("two-user v2 ordering failed: d1=%q d2=%q want %q", d1.ToText(), d2.ToText(), "aXb")
	}

	// Legacy vs v2: v2 always ranks above legacy; legacy vs legacy keeps string order
	d3 := NewCRDTDoc()
	_ = d3.Apply(Op{CharID: "u:9", Char: "o", AfterID: "", OpType: "insert"})
	_ = d3.Apply(Op{CharID: "u:10", Char: "L", AfterID: "u:9", OpType: "insert"})
	_ = d3.Apply(Op{CharID: "v2:u:1", Char: "N", AfterID: "u:9", OpType: "insert"})
	if got := d3.ToText(); got != "oNL" {
		t.Fatalf("v2 vs legacy failed: got %q, want %q", got, "oNL")
	}
}

func TestCRDTDoc_TwoTabsSameUserDistinctSiteIDs(t *testing.T) {
	d1 := NewCRDTDoc()
	d2 := NewCRDTDoc()
	op1 := Op{CharID: "v2:tab1:1", UserID: "u1", Char: "A", AfterID: "", OpType: "insert"}
	op2 := Op{CharID: "v2:tab2:1", UserID: "u1", Char: "B", AfterID: "", OpType: "insert"}

	_ = d1.Apply(op1)
	_ = d1.Apply(op2)
	_ = d2.Apply(op2)
	_ = d2.Apply(op1)

	// Counter equal (1 == 1), siteID "tab2" > "tab1" -> "BA"
	if d1.ToText() != "BA" || d2.ToText() != "BA" {
		t.Fatalf("two tabs same user diverged: d1=%q d2=%q want %q", d1.ToText(), d2.ToText(), "BA")
	}
}
