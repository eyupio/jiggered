package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"sort"
	"strings"
)

// The browser replays a move against its current documents. Save the two plans
// together and require the actual days it checked to have the same revisions.
func (s *server) savePlanMove(w http.ResponseWriter, r *http.Request) {
	raw, ok := readBody(w, r, 2*maxBodySize+4096, "This plan move is too large.")
	if !ok {
		return
	}
	var move struct {
		Plans map[string]docOut `json:"plans"`
		Days  map[string]int64  `json:"days"`
	}
	if json.Unmarshal(raw, &move) != nil || len(move.Plans) != 2 || len(move.Days) != 2 {
		jsonError(w, 400, "A move needs two plans and their day revisions.")
		return
	}
	wanted := make(map[string]int64, 4)
	ids := make([]string, 0, 2)
	for id, plan := range move.Plans {
		day := "d-" + strings.TrimPrefix(id, "p-")
		dayRev, haveDay := move.Days[day]
		if !strings.HasPrefix(id, "p-") || !haveDay || dayRev < 0 || plan.Rev < 0 ||
			validateDoc(id, plan.Body) != nil {
			jsonError(w, 422, "A plan or day revision in this move is invalid.")
			return
		}
		wanted[id], wanted[day] = plan.Rev, dayRev
		ids = append(ids, id)
	}
	sort.Strings(ids)
	ctx := r.Context()
	userID := authOf(r).u.ID
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		serverError(w, r, err)
		return
	}
	defer tx.Rollback()

	current := make(map[string]docOut, 4)
	deltas := make(map[string]int64, 2)
	stale := false
	for id, rev := range wanted {
		doc := docOut{Body: json.RawMessage("null")}
		var body string
		var size int64
		err := tx.QueryRowContext(ctx, "SELECT rev, body, size FROM docs WHERE user_id=? AND id=?", userID, id).Scan(&doc.Rev, &body, &size)
		if err == nil {
			doc.Body = json.RawMessage(body)
		} else if !errors.Is(err, sql.ErrNoRows) {
			serverError(w, r, err)
			return
		}
		current[id] = doc
		if plan, ok := move.Plans[id]; ok {
			deltas[id] = int64(len(plan.Body)) - size
		}
		stale = stale || doc.Rev != rev
	}
	if stale {
		tx.Rollback()
		writeJSON(w, 409, current)
		return
	}
	// Apply the smaller byte change first so quota checks never see a
	// temporary increase above the size of the completed move.
	if deltas[ids[0]] > deltas[ids[1]] {
		ids[0], ids[1] = ids[1], ids[0]
	}
	revs := make(map[string]int64, 2)
	for _, id := range ids {
		plan := move.Plans[id]
		rev, conflict, err := storeDocTx(ctx, tx, userID, id, plan.Body, precondition{match: &plan.Rev})
		switch {
		case errors.Is(err, errDocLimit), errors.Is(err, errStorageLimit):
			jsonError(w, 413, "This move would exceed your saved data limit.")
			return
		case conflict != nil:
			serverError(w, r, errors.New("plan revision changed within transaction"))
			return
		case err != nil:
			serverError(w, r, err)
			return
		}
		revs[id] = rev
	}
	if err := tx.Commit(); err != nil {
		serverError(w, r, err)
		return
	}
	writeJSON(w, 200, revs)
}
