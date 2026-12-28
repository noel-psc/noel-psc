package app

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/config"
	"github.com/noel-psc/noel-psc/server/internal/db"
	"github.com/noel-psc/noel-psc/server/internal/httpx"
)

const (
	ownerPath = "/api/v1/workspace/session"
	itemsPath = "/api/v1/workspace/items"
	drawPath  = "/api/v1/draw/rooms"
	pollPath  = "/api/v1/schedule/polls"
)

type workspaceTest struct {
	t      *testing.T
	server *httptest.Server
	app    *App
	secret string
}

func workspaceServer(t *testing.T) *workspaceTest {
	t.Helper()
	database, err := db.Open(t.Context(), ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = database.Close() })
	secret, err := httpx.GenerateToken()
	if err != nil {
		t.Fatal(err)
	}
	hash, err := access.HashWorkspacePassphrase(secret)
	if err != nil {
		t.Fatal(err)
	}
	a, err := New(database, config.Config{WorkspacePassphraseHash: hash}, slog.New(slog.NewJSONHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(a.Handler())
	srv.Client().Timeout = 10 * time.Second
	t.Cleanup(srv.Close)
	return &workspaceTest{t, srv, a, secret}
}

func (w *workspaceTest) request(method, path string, body any, headers map[string]string, want int) (*http.Response, []byte) {
	w.t.Helper()
	resp, raw := doJSON(w.t, w.server.Client(), method, w.server.URL+path, body, headers)
	if resp.StatusCode != want {
		w.t.Fatalf("%s %s got %d want %d", method, path, resp.StatusCode, want)
	}
	isPublicCacheable := method == http.MethodGet && want == http.StatusOK && (
		path == notesPath ||
			strings.HasPrefix(path, notesPath+"/") ||
			strings.HasPrefix(path, "/api/v1/note-images/"))
	cc := resp.Header.Get("Cache-Control")
	if isPublicCacheable {
		if !bytes.Contains([]byte(cc), []byte("no-store")) && !bytes.Contains([]byte(cc), []byte("no-cache")) {
			w.t.Fatalf("cacheable route %s missing revalidation Cache-Control: %q", path, cc)
		}
	} else if !bytes.Contains([]byte(cc), []byte("no-store")) {
		w.t.Fatal("private response is cacheable")
	}
	if bytes.Contains(raw, []byte(w.secret)) {
		w.t.Fatal("workspace passphrase in response")
	}
	if want >= 400 {
		var e map[string]json.RawMessage
		if json.Unmarshal(raw, &e) != nil || len(e) != 2 || e["error"] == nil || e["requestId"] == nil {
			w.t.Fatal("expected a structured error without project data")
		}
	}
	return resp, raw
}

func (w *workspaceTest) unlock() map[string]string {
	w.t.Helper()
	resp, raw := w.request("POST", ownerPath, map[string]string{"passphrase": w.secret}, nil, 200)
	cookies := resp.Cookies()
	if len(cookies) != 1 || !bytes.Contains(raw, []byte(`"unlocked":true`)) {
		w.t.Fatal("did not start an owner session")
	}
	c := cookies[0]
	if c.Name != "workspace_session" || c.Path != "/api/v1" || !c.HttpOnly || c.MaxAge != 43200 || c.SameSite != http.SameSiteStrictMode || c.Secure {
		w.t.Fatal("invalid loopback owner cookie")
	}
	return map[string]string{"Cookie": c.Name + "=" + c.Value}
}

func TestWorkspaceUnconfiguredAndLockout(t *testing.T) {
	srv, _ := newTestServer(t, 0, 0)
	w := &workspaceTest{t: t, server: srv, secret: "虚构关闭时的工作台口令测试"}
	_, raw := w.request("GET", ownerPath, nil, nil, 200)
	if !bytes.Contains(raw, []byte(`"configured":false`)) {
		t.Fatal("expected unconfigured workspace")
	}
	w.request("POST", ownerPath, map[string]string{"passphrase": w.secret}, nil, 503)
	w.request("GET", itemsPath, nil, nil, 401)
	w.request("POST", drawPath, map[string]any{"title": "访客仍能使用", "allowSelfJoin": true}, nil, 201)
	w = workspaceServer(t)
	w.request("POST", ownerPath, map[string]string{"passphrase": w.secret}, map[string]string{"Origin": "https://other.example"}, 403)
	for range 5 {
		w.request("POST", ownerPath, map[string]string{"passphrase": "虚构工作台口令错误输入测试"}, nil, 403)
	}
	w.request("POST", ownerPath, map[string]string{"passphrase": w.secret}, nil, 429)
}

func TestWorkspaceIsolationAcrossDevices(t *testing.T) {
	w := workspaceServer(t)
	laptop, phone := w.unlock(), w.unlock()
	guest := map[string]any{"title": "访客的名单", "allowSelfJoin": true}
	_, raw := w.request("POST", drawPath, guest, nil, 201)
	var created struct {
		Room        struct{ Code string }
		ManageToken string
	}
	if json.Unmarshal(raw, &created) != nil || created.ManageToken == "" {
		t.Fatal("missing guest capability")
	}
	guestURL := drawPath + "/" + created.Room.Code
	w.request("PATCH", guestURL, map[string]bool{"archived": true}, laptop, 401)
	w.request("POST", guestURL+"/claim", map[string]int{"version": 1}, laptop, 403)
	header := map[string]string{"X-Manage-Token": created.ManageToken}
	w.request("POST", guestURL+"/claim", map[string]int{"version": 1}, header, 401)
	for _, mode := range []string{"private", "link", "password"} {
		settings := map[string]any{"mode": mode, "workspace": true}
		if mode == "password" {
			settings["passphrase"] = testPassphrase
		}
		guest["access"] = settings
		w.request("POST", drawPath, guest, nil, 401)
	}
	private := map[string]any{"data": ganttData("个人排期"), "access": map[string]any{"mode": "private", "workspace": true}}
	_, raw = w.request("POST", boardsPath, private, laptop, 201)
	var board ganttFixture
	if json.Unmarshal(raw, &board) != nil || board.ManageToken != "" || !board.Board.CanManage {
		t.Fatal("owner creation must not leave a capability on device")
	}
	url := boardsPath + "/" + board.Board.Code
	_, raw = w.request("GET", itemsPath, nil, phone, 200)
	var items []struct{ Title, Ownership string }
	if json.Unmarshal(raw, &items) != nil || len(items) != 1 || items[0].Title != "个人排期" || items[0].Ownership != "created" {
		t.Fatal("wrong cross-device index or guest item included")
	}
	w.request("GET", url, nil, nil, 403)
	w.request("GET", url+"/events", nil, nil, 403)
	w.request("POST", url+"/session", map[string]string{"passphrase": testPassphrase}, nil, 403)
	w.request("PATCH", url, map[string]any{"revision": 1, "data": ganttData("第二台设备")}, phone, 200)
	w.request("DELETE", ownerPath, nil, laptop, 204)
	w.request("GET", url, nil, laptop, 403)
	w.request("GET", itemsPath, nil, laptop, 401)
	w.request("GET", url, nil, phone, 200)
	header["Cookie"] = phone["Cookie"]
	w.request("POST", guestURL+"/claim", map[string]int{"version": 1}, header, 200)
	delete(header, "Cookie")
	w.request("GET", guestURL, nil, header, 403)
	w.request("PATCH", guestURL, map[string]bool{"archived": true}, phone, 200)
	_, raw = w.request("GET", itemsPath, nil, phone, 200)
	if !bytes.Contains(raw, []byte(`"ownership":"claimed"`)) || !bytes.Contains(raw, []byte(`"archived":true`)) || !bytes.Contains(raw, []byte("第二台设备")) || bytes.Contains(raw, []byte(created.ManageToken)) {
		t.Fatal("index lost ownership, current title or archive state")
	}
	if _, err := w.app.db.Exec("UPDATE workspace_sessions SET expires_at = 0"); err != nil {
		t.Fatal(err)
	}
	w.request("GET", itemsPath, nil, phone, 401)
	w.request("GET", url, nil, phone, 403)
}
