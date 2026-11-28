package main

import (
	"encoding/json"
	"net/http"
	"testing"
)

func TestPlanMoveWritesBothPlansOrNeither(t *testing.T) {
	env := newTestServer(t)
	client := env.signedInAdmin()
	const from, to = "p-2026-11-19", "p-2026-11-20"
	const shop = `{"entries":[{"id":"shop","a":"Food shop","c":3}]}`
	if status, _ := client.putDoc(from, shop); status != 200 {
		t.Fatalf("seed plan: %d", status)
	}
	move := map[string]any{
		"plans": map[string]docOut{
			from: {Rev: 1, Body: json.RawMessage(`{"entries":[]}`)},
			to:   {Rev: 0, Body: json.RawMessage(shop)},
		},
		"days": map[string]int64{"d-2026-11-19": 0, "d-2026-11-20": 0},
	}
	_, err := env.s.db.ExecContext(t.Context(), `CREATE TRIGGER reject_destination BEFORE INSERT ON docs
		WHEN NEW.id = 'p-2026-11-20' BEGIN SELECT RAISE(ABORT, 'interrupted move'); END`)
	if err != nil {
		t.Fatal(err)
	}
	if got := client.do("POST", "/api/docs/plan-move", move); got != http.StatusInternalServerError {
		t.Fatalf("interrupted move: %d", got)
	}
	assertOriginal := func() {
		t.Helper()
		_, body := client.req("GET", "/api/export", nil)
		var docs map[string]json.RawMessage
		if err := json.Unmarshal(body, &docs); err != nil {
			t.Fatal(err)
		}
		if string(docs[from]) != shop || docs[to] != nil {
			t.Fatalf("partial move after failure: %s", body)
		}
	}
	assertOriginal()
	if _, err := env.s.db.ExecContext(t.Context(), "DROP TRIGGER reject_destination"); err != nil {
		t.Fatal(err)
	}
	if status, _ := client.putDoc("d-2026-11-19", `{"entries":[{"id":"planned:2026-11-19:shop","a":"Food shop","c":3}]}`); status != 200 {
		t.Fatalf("seed completed activity: %d", status)
	}
	if got := client.do("POST", "/api/docs/plan-move", move); got != http.StatusConflict {
		t.Fatalf("move based on stale actual usage: %d", got)
	}
	assertOriginal()
}

func TestPlanMoveChecksQuotaAfterReleasingSourceBytes(t *testing.T) {
	env := newTestServer(t)
	client := env.signedInAdmin()
	const early, late = "p-2026-11-19", "p-2026-11-20"
	const shop = `{"entries":[{"id":"shop","a":"Food shop","c":3}]}`
	const empty = `{"entries":[]}`
	for id, body := range map[string]string{early: empty, late: shop} {
		if status, _ := client.putDoc(id, body); status != http.StatusOK {
			t.Fatalf("seed %s: %d", id, status)
		}
	}

	oldLimit := maxBytesPerUser
	t.Cleanup(func() { maxBytesPerUser = oldLimit })
	maxBytesPerUser = int64(len(empty) + len(shop))
	plans := map[string]docOut{
		early: {Rev: 1, Body: json.RawMessage(shop)},
		late:  {Rev: 1, Body: json.RawMessage(empty)},
	}
	move := map[string]any{
		"plans": plans,
		"days":  map[string]int64{"d-2026-11-19": 0, "d-2026-11-20": 0},
	}
	if got := client.do("POST", "/api/docs/plan-move", move); got != http.StatusOK {
		t.Fatalf("move to the earlier date at the byte limit: %d", got)
	}

	maxBytesPerUser--
	plans[early] = docOut{Rev: 2, Body: json.RawMessage(empty)}
	plans[late] = docOut{Rev: 2, Body: json.RawMessage(shop)}
	if got := client.do("POST", "/api/docs/plan-move", move); got != http.StatusRequestEntityTooLarge {
		t.Fatalf("move genuinely exceeding the byte limit: %d", got)
	}
	maxBytesPerUser++
	if got := client.do("POST", "/api/docs/plan-move", move); got != http.StatusOK {
		t.Fatalf("retry should undo the move without a partial write: %d", got)
	}
}
