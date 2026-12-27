package app

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"io"
	"log/slog"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/config"
	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/sql/migrations"
	"github.com/pressly/goose/v3"
)

func migrationDatabase(t *testing.T, version int64) (*sql.DB, *goose.Provider) {
	t.Helper()
	database, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	database.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = database.Close() })
	if _, err = database.Exec("PRAGMA foreign_keys = ON"); err != nil {
		t.Fatal(err)
	}
	provider, err := goose.NewProvider(goose.DialectSQLite3, database, migrations.FS)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = provider.UpTo(t.Context(), version); err != nil {
		t.Fatal(err)
	}
	return database, provider
}

func migrateWorkspace(t *testing.T, database *sql.DB, provider *goose.Provider) *workspaceTest {
	t.Helper()
	if _, err := provider.Up(t.Context()); err != nil {
		t.Fatal(err)
	}
	owner, err := httpx.GenerateToken()
	if err != nil {
		t.Fatal(err)
	}
	hash, err := access.HashWorkspacePassphrase(owner)
	if err != nil {
		t.Fatal(err)
	}
	a, err := New(database, config.Config{WorkspacePassphraseHash: hash}, slog.New(slog.NewJSONHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(a.Handler())
	t.Cleanup(srv.Close)
	return &workspaceTest{t, srv, a, owner}
}

func TestExistingItemsRemainSeparateAfterMigration(t *testing.T) {
	database, provider := migrationDatabase(t, 2)
	// Identical codes deliberately exercise the tool namespace as well as the migration.
	const code = "abcdefg234"
	token := func() string {
		v, err := httpx.GenerateToken()
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	drawManager, pollManager, boardManager, viewer, pass := token(), token(), token(), token(), token()
	expires := time.Now().UTC().Add(24 * time.Hour)
	date := expires.Format(time.RFC3339)
	passHash, err := access.HashWorkspacePassphrase(pass)
	if err != nil {
		t.Fatal(err)
	}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := database.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO draw_rooms(code,title,manage_token_hash,created_at,updated_at,expires_at) VALUES(?, '旧抽签', ?, ?, ?, ?)`, code, httpx.HashToken(drawManager), date, date, date)
	exec(`INSERT INTO schedule_polls(code,title,manage_token_hash,date_mode,dates_json,start_minute,end_minute,slot_minutes,timezone,created_at,updated_at,expires_at)
		VALUES(?,'旧活动',?,'weekdays','["mon"]',540,600,30,'Asia/Shanghai',?,?,?)`, code, httpx.HashToken(pollManager), date, date, date)
	exec(`INSERT INTO gantt_boards(code,data_json,manage_token_hash,passphrase_hash,expires_at) VALUES(?, '{"title":"原排期","tasks":[],"note":""}', ?, ?, ?)`, code, httpx.HashToken(boardManager), passHash, expires.Unix())
	exec(`INSERT INTO gantt_sessions(token_hash,code,expires_at) VALUES (?,?,?)`, httpx.HashToken(viewer), code, expires.Unix())
	w := migrateWorkspace(t, database, provider)
	for path, manager := range map[string]string{drawPath: drawManager, pollPath: pollManager, boardsPath: boardManager} {
		_, raw := w.request("GET", path+"/"+code, nil, map[string]string{"X-Manage-Token": manager}, 200)
		if !bytes.Contains(raw, []byte(`"canManage":true`)) {
			t.Fatal("previous management link lost")
		}
	}
	w.request("GET", drawPath+"/"+code, nil, nil, 200)
	w.request("GET", pollPath+"/"+code, nil, nil, 200)
	w.request("GET", boardsPath+"/"+code, nil, nil, 401)
	w.request("GET", boardsPath+"/"+code, nil, map[string]string{"X-Manage-Token": drawManager}, 403)
	w.request("GET", boardsPath+"/"+code, nil, map[string]string{"Cookie": "gantt_view=" + viewer}, 200)
	w.request("POST", boardsPath+"/"+code+"/session", map[string]string{"passphrase": pass}, nil, 200)
	_, raw := w.request("GET", itemsPath, nil, w.unlock(), 200)
	if string(bytes.TrimSpace(raw)) != "[]" {
		t.Fatal("previous projects were silently assigned to site owner")
	}
}

func TestGanttMigrationPreservesWorkspaceHistory(t *testing.T) {
	database, provider := migrationDatabase(t, 4)
	const data = `{"title":"旧计划","note":"历史备注","tasks":[]}`
	past, future := time.Now().Add(-time.Hour).Unix(), time.Now().Add(time.Hour).Unix()
	for _, row := range []struct {
		code, ownership            string
		revision, archived, opened int
		expiry                     int64
	}{
		{"aaaaaaaaaa", "created", 3, 0, 10, future},
		{"bbbbbbbbbb", "created", 6, 1, 30, past},
		{"cccccccccc", "claimed", 8, 0, 20, past},
		{"dddddddddd", "guest", 4, 0, 0, past},
	} {
		if _, err := database.Exec(`INSERT INTO gantt_boards(code,data_json,revision,archived,expires_at) VALUES(?,?,?,?,?)`,
			row.code, data, row.revision, row.archived, row.expiry); err != nil {
			t.Fatal(err)
		}
		var hash string
		if row.ownership == "guest" {
			hash = httpx.HashToken("虚构历史管理凭证")
		}
		if _, err := database.Exec(`INSERT INTO item_access(tool,code,ownership,mode,manage_token_hash,passphrase_hash,version,opened_at)
			VALUES('gantt',?,?,'link',?,'',5,?)`, row.code, row.ownership, hash, row.opened); err != nil {
			t.Fatal(err)
		}
	}
	w := migrateWorkspace(t, database, provider)
	if err := w.app.RunCleanupOnce(t.Context()); err != nil {
		t.Fatal(err)
	}
	owner := w.unlock()
	w.expectGanttList(owner,
		ganttSummary{Code: "bbbbbbbbbb", Title: "旧计划", Archived: true, Mode: "link", Revision: 6},
		ganttSummary{Code: "cccccccccc", Title: "旧计划", Mode: "link", Revision: 8},
		ganttSummary{Code: "aaaaaaaaaa", Title: "旧计划", Mode: "link", Revision: 3},
	)
	_, raw := w.request("GET", itemsPath, nil, owner, 200)
	var items []struct{ Code, Ownership string }
	if json.Unmarshal(raw, &items) != nil || len(items) != 3 || items[1].Code != "cccccccccc" || items[1].Ownership != "claimed" || bytes.Contains(raw, []byte(`"expiresAt"`)) {
		t.Fatal("migrated workspace ownership or retention changed")
	}
	_, raw = w.request("GET", boardsPath+"/bbbbbbbbbb", nil, owner, 200)
	if !bytes.Contains(raw, []byte("历史备注")) || bytes.Contains(raw, []byte(`"expiresAt"`)) {
		t.Fatal("archived board content or retention lost")
	}
	_, raw = w.request("GET", boardsPath+"/cccccccccc/access", nil, owner, 200)
	if !bytes.Contains(raw, []byte(`"version":5`)) || !bytes.Contains(raw, []byte(`"role":"owner"`)) {
		t.Fatal("claimed board policy changed during migration")
	}
	var remaining int
	if err := database.QueryRow(`SELECT count(*) FROM gantt_boards WHERE expires_at IS NOT NULL`).Scan(&remaining); err != nil || remaining != 0 {
		t.Fatalf("expected only permanent boards after guest cleanup: %v", err)
	}
}
