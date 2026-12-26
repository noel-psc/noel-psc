package app

import (
	"bytes"
	"database/sql"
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

func TestExistingItemsRemainSeparateAfterMigration(t *testing.T) {
	ctx := t.Context()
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
	if _, err = provider.UpTo(ctx, 2); err != nil {
		t.Fatal(err)
	}
	// Identical codes deliberately exercise the tool namespace as well as the migration.
	const code = "abcdefg234"
	token := func() string {
		v, err := httpx.GenerateToken()
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	drawManager, pollManager, boardManager, viewer, pass, owner := token(), token(), token(), token(), token(), token()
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
	if _, err = provider.Up(ctx); err != nil {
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
	w := workspaceTest{t, srv, a, owner}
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
