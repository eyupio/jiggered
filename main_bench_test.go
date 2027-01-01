package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"
)

func BenchmarkServiceWorker(b *testing.B) {
	st := newStatic(fstest.MapFS{"app.js": {Data: []byte("x")}})
	sw := []byte(`const CACHE = "jiggered-app-v1";
const SHELL = ["/", "/app.js", "/style.css", "/tokens.css", "/login.js", "/tools.css"];
`)
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		st.serviceWorker(sw)
	}
}

func BenchmarkSnapshotTag(b *testing.B) {
	db, err := openDB(filepath.Join(b.TempDir(), "jiggered.db"), nil)
	if err != nil {
		b.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec("INSERT INTO users (id, username, password_hash, role, created_at) VALUES (1, 'u', 'x', 'user', 0)"); err != nil {
		b.Fatal(err)
	}
	seed, err := db.Begin()
	if err != nil {
		b.Fatal(err)
	}
	for i := 0; i < 1500; i++ {
		if _, err := seed.Exec("INSERT INTO docs (user_id, id, body, rev, size, updated_at) VALUES (1, ?, '{}', 3, 2, 1700000000)", fmt.Sprintf("d-2026-01-%04d", i)); err != nil {
			b.Fatal(err)
		}
	}
	if err := seed.Commit(); err != nil {
		b.Fatal(err)
	}
	tx, err := db.Begin()
	if err != nil {
		b.Fatal(err)
	}
	defer tx.Rollback()
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		if _, err := snapshotTag(context.Background(), tx, 1); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkValidateDayDoc(b *testing.B) {
	raw := []byte(`{"date":"2026-01-05","status":"amber","notes":"slept badly, short walk","before":["late night","screen"],"symptoms":["fog","aching"],"activities":[{"name":"walk","minutes":20},{"name":"shopping","minutes":40}]}`)
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		if err := validateDoc("d-2026-01-05", raw); err != nil {
			b.Fatal(err)
		}
	}
}

// BenchmarkSaveDocChecks is what putDoc does to a body before it touches the database.
func BenchmarkSaveDocChecks(b *testing.B) {
	raw := []byte(`{"date":"2026-01-05","status":"amber","notes":"slept badly, short walk","before":["late night","screen"],"symptoms":["fog","aching"],"activities":[{"name":"walk","minutes":20},{"name":"shopping","minutes":40}]}`)
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		var obj map[string]any
		if err := json.Unmarshal(raw, &obj); err != nil {
			b.Fatal(err)
		}
		if err := validateDecodedDoc("d-2026-01-05", raw, obj); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkVersionPage(b *testing.B) {
	page, err := os.ReadFile("web/index.html")
	if err != nil {
		b.Fatal(err)
	}
	st := newStatic(fstest.MapFS{"app.js": {Data: []byte("x")}})
	b.SetBytes(int64(len(page)))
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		st.versionPage(page)
	}
}

// BenchmarkStoreDocUpdate saves over a day that is already there, in an account with four years of records.
func BenchmarkStoreDocUpdate(b *testing.B) {
	db, err := openDB(filepath.Join(b.TempDir(), "jiggered.db"), nil)
	if err != nil {
		b.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec("INSERT INTO users (id, username, password_hash, role, created_at) VALUES (1, 'u', 'x', 'user', 0)"); err != nil {
		b.Fatal(err)
	}
	seed, err := db.Begin()
	if err != nil {
		b.Fatal(err)
	}
	for i := 0; i < 1500; i++ {
		if _, err := seed.Exec("INSERT INTO docs (user_id, id, body, rev, size, updated_at) VALUES (1, ?, '{}', 3, 2, 1700000000)", fmt.Sprintf("d-2026-01-%04d", i)); err != nil {
			b.Fatal(err)
		}
	}
	if err := seed.Commit(); err != nil {
		b.Fatal(err)
	}
	s := &server{db: db}
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		if _, conflict, err := s.storeDoc(context.Background(), 1, "d-2026-01-0700", []byte(`{}`), precondition{}); err != nil || conflict != nil {
			b.Fatal(err, conflict)
		}
	}
}
