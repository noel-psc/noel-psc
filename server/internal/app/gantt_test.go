package app

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
)

const (
	boardsPath     = "/api/v1/gantt/boards"
	testPassphrase = "虚构看板测试口令"
)

type ganttFixture struct {
	Board struct {
		Code      string
		CanManage bool
		Revision  int
		ExpiresAt time.Time
	}
	ManageToken string
	url         string
}

func (f ganttFixture) manager() map[string]string {
	return map[string]string{"X-Manage-Token": f.ManageToken}
}

func ganttData(title string) map[string]any {
	return map[string]any{"title": title, "note": "测试备注", "tasks": []any{}}
}

func ganttRequest(t *testing.T, client *http.Client, method, url string, body any, headers map[string]string, want int) (*http.Response, []byte) {
	t.Helper()
	resp, data := doJSON(t, client, method, url, body, headers)
	if resp.StatusCode != want {
		t.Fatalf("%s %s: got %d, want %d", method, url, resp.StatusCode, want)
	}
	if !strings.Contains(resp.Header.Get("Cache-Control"), "no-store") {
		t.Fatal("private response may be cached")
	}
	if want >= 400 {
		var result map[string]json.RawMessage
		if json.Unmarshal(data, &result) != nil || result["error"] == nil || result["requestId"] == nil || len(result) != 2 || bytes.Contains(data, []byte("测试备注")) {
			t.Fatal("expected only a structured error and request ID")
		}
	}
	if bytes.Contains(data, []byte(testPassphrase)) || bytes.Contains(data, []byte("passphrase")) || (want != 201 && bytes.Contains(data, []byte("manageToken"))) {
		t.Fatal("credentials disclosed in response")
	}
	return resp, data
}

func createGantt(t *testing.T, srv *httptest.Server) ganttFixture {
	t.Helper()
	return createGanttWithAccess(t, srv, map[string]string{"mode": "password", "passphrase": testPassphrase})
}

func createGanttWithAccess(t *testing.T, srv *httptest.Server, policy map[string]string) ganttFixture {
	t.Helper()
	srv.Client().Timeout = 10 * time.Second
	start := time.Now().Unix()
	_, raw := ganttRequest(t, srv.Client(), "POST", srv.URL+boardsPath, map[string]any{
		"data": ganttData("虚构计划"), "access": policy,
	}, nil, 201)
	var f ganttFixture
	if err := json.Unmarshal(raw, &f); err != nil || len(f.Board.Code) != 10 || !f.Board.CanManage || f.ManageToken == "" || f.Board.Revision != 1 {
		t.Fatalf("invalid created board: %v", err)
	}
	if created := f.Board.ExpiresAt.Add(-30 * 24 * time.Hour).Unix(); created < start || created > time.Now().Unix() {
		t.Fatal("expected 30 days from creation")
	}
	f.url = srv.URL + boardsPath + "/" + f.Board.Code
	return f
}

func (f ganttFixture) viewer(t *testing.T, resp *http.Response) map[string]string {
	t.Helper()
	cookies := resp.Cookies()
	if len(cookies) != 1 {
		t.Fatalf("expected one viewer cookie, got %d", len(cookies))
	}
	c := cookies[0]
	if c.Name != "gantt_view" || c.Path != boardsPath+"/"+f.Board.Code || c.Value == "" || c.Value == f.ManageToken || c.MaxAge != 86400 || !c.HttpOnly || c.SameSite != http.SameSiteStrictMode || c.Secure || c.Domain != "" {
		t.Fatal("invalid loopback viewer cookie")
	}
	return map[string]string{"Cookie": c.Name + "=" + c.Value}
}

func expectGanttAccess(t *testing.T, raw []byte, role string, version int) {
	t.Helper()
	var info struct {
		Mode, Role               string
		Owned, HasManagementLink *bool
		Version                  int
	}
	if err := json.Unmarshal(raw, &info); err != nil || info.Mode != "password" || info.Role != role || info.Version != version {
		t.Fatalf("expected password access for %s at version %d: %v", role, version, err)
	}
	if info.Owned == nil || *info.Owned || info.HasManagementLink == nil || (role == "manager" && !*info.HasManagementLink) {
		t.Fatal("invalid ownership or management link status for guest-created board")
	}
	if bytes.Contains(raw, []byte(`"data"`)) || bytes.Contains(raw, []byte("测试备注")) {
		t.Fatal("access response disclosed a snapshot")
	}
}

func (f ganttFixture) managerView(t *testing.T, client *http.Client) map[string]string {
	t.Helper()
	resp, raw := ganttRequest(t, client, "GET", f.url+"/access", nil, f.manager(), 200)
	expectGanttAccess(t, raw, "manager", 1)
	return f.viewer(t, resp)
}

func TestGanttPrivateAccess(t *testing.T) {
	srv, a := newTestServer(t, 0, 0)
	client := srv.Client()
	first, second := createGantt(t, srv), createGantt(t, srv)
	for _, path := range []string{"", "/access", "/events"} {
		ganttRequest(t, client, "GET", first.url+path, nil, nil, 401)
		forged := &http.Cookie{Name: "gantt_view", Value: first.ManageToken}
		ganttRequest(t, client, "GET", first.url+path, nil, map[string]string{"Cookie": forged.String()}, 403)
	}
	ganttRequest(t, client, "GET", first.url+"/events", nil, first.manager(), 401)
	ganttRequest(t, client, "GET", first.url+"/events", nil, second.manager(), 403)
	ganttRequest(t, client, "POST", first.url+"/session", map[string]string{"passphrase": "虚构看板错误口令"}, nil, 403)
	resp, raw := ganttRequest(t, client, "POST", first.url+"/session", map[string]string{"passphrase": testPassphrase}, nil, 200)
	viewer := first.viewer(t, resp)
	expectGanttAccess(t, raw, "member", 1)
	var stored string
	if err := a.db.QueryRow(`SELECT token_hash FROM item_sessions WHERE tool = 'gantt' AND code = ?`, first.Board.Code).Scan(&stored); err != nil || !httpx.VerifyToken(resp.Cookies()[0].Value, stored) {
		t.Fatal("session credential was not stored as a digest")
	}
	resp, raw = ganttRequest(t, client, "GET", first.url, nil, viewer, 200)
	if !bytes.Contains(raw, []byte(`"canManage":false`)) || !bytes.Contains(raw, []byte("测试备注")) {
		t.Fatal("expected a read-only snapshot for the unlocked member")
	}
	if len(resp.Cookies()) != 0 {
		t.Fatal("reading extended a viewer session")
	}
	for _, path := range []string{"", "/access", "/events"} {
		ganttRequest(t, client, "GET", second.url+path, nil, viewer, 403)
	}
	archive := map[string]any{"revision": 1, "archived": true}
	ganttRequest(t, client, "PATCH", first.url, archive, viewer, 401)
	wrong := second.manager()
	wrong["Cookie"] = viewer["Cookie"]
	_, raw = ganttRequest(t, client, "GET", first.url, nil, wrong, 403)
	if !bytes.Contains(raw, []byte(`"INVALID_MANAGER"`)) {
		t.Fatal("invalid management header was mistaken for a member credential")
	}
	ganttRequest(t, client, "GET", first.url+"/access", nil, wrong, 403)
	ganttRequest(t, client, "PATCH", first.url, archive, wrong, 403)
	ganttRequest(t, client, "GET", first.url+"/events", nil, wrong, 403)
	wrong["X-Manage-Token"] = ""
	ganttRequest(t, client, "GET", first.url, nil, wrong, 403)
	resp, raw = ganttRequest(t, client, "GET", first.url, nil, first.manager(), 200)
	if !bytes.Contains(raw, []byte(`"canManage":true`)) {
		t.Fatal("manager lost write access")
	}
	if len(resp.Cookies()) != 0 {
		t.Fatal("reading a board issued a session cookie")
	}
	managerView := first.managerView(t, client)
	ganttRequest(t, client, "PATCH", first.url, archive, managerView, 401)
	both := first.manager()
	both["Cookie"] = managerView["Cookie"]
	for _, path := range []string{"", "/access"} {
		resp, _ = ganttRequest(t, client, "GET", first.url+path, nil, both, 200)
		if len(resp.Cookies()) != 0 {
			t.Fatal("manager GET reissued an active session")
		}
	}
	ganttRequest(t, client, "DELETE", second.url+"/session", nil, viewer, 204)
	ganttRequest(t, client, "GET", first.url, nil, viewer, 200)
	resp, _ = ganttRequest(t, client, "DELETE", first.url+"/session", nil, viewer, 204)
	if cookies := resp.Cookies(); len(cookies) != 1 || cookies[0].MaxAge >= 0 || cookies[0].Path != boardsPath+"/"+first.Board.Code {
		t.Fatal("session cookie was not cleared at the board path")
	}
	ganttRequest(t, client, "GET", first.url, nil, viewer, 403)
	ganttRequest(t, client, "GET", first.url, nil, managerView, 200)
}

func TestGanttConcurrentEdits(t *testing.T) {
	srv, a := newTestServer(t, 0, 0)
	f := createGantt(t, srv)
	nearExpiry := time.Now().Add(time.Hour).Unix()
	if _, err := a.db.Exec(`UPDATE gantt_boards SET expires_at = ?`, nearExpiry); err != nil {
		t.Fatal(err)
	}
	viewer := f.managerView(t, srv.Client())
	_, before := ganttRequest(t, srv.Client(), "GET", f.url, nil, viewer, 200)
	var current struct{ ExpiresAt time.Time }
	if err := json.Unmarshal(before, &current); err != nil || current.ExpiresAt.Unix() != nearExpiry {
		t.Fatal("reads must not renew the board")
	}
	start := make(chan struct{})
	var wg sync.WaitGroup
	var statuses [2]int
	for i, title := range []string{"虚构甲", "虚构乙"} {
		raw, err := json.Marshal(map[string]any{"revision": 1, "data": ganttData(title)})
		if err != nil {
			t.Fatal(err)
		}
		req, err := http.NewRequest("PATCH", f.url, bytes.NewReader(raw))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Manage-Token", f.ManageToken)
		wg.Go(func() {
			<-start
			res, err := srv.Client().Do(req)
			if err != nil {
				t.Error(err)
				return
			}
			defer res.Body.Close()
			statuses[i] = res.StatusCode
		})
	}
	writeStart := time.Now().Unix()
	close(start)
	wg.Wait()
	winner := "虚构甲"
	switch statuses {
	case [2]int{200, 409}:
	case [2]int{409, 200}:
		winner = "虚构乙"
	default:
		t.Fatalf("concurrent updates returned %v", statuses)
	}
	_, raw := ganttRequest(t, srv.Client(), "GET", f.url, nil, viewer, 200)
	if err := json.Unmarshal(raw, &current); err != nil || current.ExpiresAt.Add(-30*24*time.Hour).Unix() < writeStart {
		t.Fatal("successful update must renew the board for 30 days")
	}
	if !bytes.Contains(raw, []byte(winner)) || !bytes.Contains(raw, []byte(`"revision":2`)) {
		t.Fatal("the losing write changed the board")
	}
}

func TestGanttSecureCookieBehindProxy(t *testing.T) {
	srv, _ := newTestServer(t, 0, 0)
	f := createGantt(t, srv)
	req, err := http.NewRequest("GET", f.url+"/access", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Host = "board.example.test"
	req.Header.Set("X-Manage-Token", f.ManageToken)
	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if cookies := resp.Cookies(); len(cookies) != 1 || !cookies[0].Secure {
		t.Fatal("non-loopback Host requires Secure even over the proxy's HTTP connection")
	}
}

func TestGanttArchiveAndExpiry(t *testing.T) {
	srv, a := newTestServer(t, 0, 0)
	f := createGanttWithAccess(t, srv, map[string]string{"mode": "link"})
	client := srv.Client()
	archive := map[string]any{"revision": 1, "archived": true}
	ganttRequest(t, client, "PATCH", f.url, archive, nil, 401)
	before := time.Now().Unix()
	_, raw := ganttRequest(t, client, "PATCH", f.url, archive, f.manager(), 200)
	var archived, current struct {
		Archived  bool
		Revision  int
		ExpiresAt time.Time
	}
	if err := json.Unmarshal(raw, &archived); err != nil || !archived.Archived || archived.Revision != 2 {
		t.Fatalf("invalid archive: %v", err)
	}
	if at := archived.ExpiresAt.Add(-90 * 24 * time.Hour).Unix(); at < before || at > time.Now().Unix() {
		t.Fatal("archived board must expire after 90 days")
	}
	for key, value := range map[string]any{"data": ganttData("改写"), "archived": true} {
		ganttRequest(t, client, "PATCH", f.url, map[string]any{"revision": 2, key: value}, f.manager(), 409)
	}
	_, raw = ganttRequest(t, client, "GET", f.url, nil, nil, 200)
	if !bytes.Contains(raw, []byte(`"canManage":false`)) {
		t.Fatal("a member link granted write access")
	}
	_, raw = ganttRequest(t, client, "PATCH", f.url+"/access", map[string]any{"mode": "password", "version": 1, "passphrase": testPassphrase}, f.manager(), 200)
	expectGanttAccess(t, raw, "manager", 2)
	ganttRequest(t, client, "GET", f.url, nil, nil, 401)
	resp, raw := ganttRequest(t, client, "POST", f.url+"/session", map[string]string{"passphrase": testPassphrase}, nil, 200)
	expectGanttAccess(t, raw, "member", 2)
	viewer := f.viewer(t, resp)
	_, raw = ganttRequest(t, client, "GET", f.url, nil, viewer, 200)
	if err := json.Unmarshal(raw, &current); err != nil || current != archived {
		t.Fatal("access change modified the archived board or its expiry")
	}
	if _, err := a.db.Exec(`UPDATE item_sessions SET expires_at = ? WHERE tool = 'gantt' AND code = ?`, time.Now().Unix(), f.Board.Code); err != nil {
		t.Fatal(err)
	}
	ganttRequest(t, client, "GET", f.url, nil, viewer, 403)
	ganttRequest(t, client, "GET", f.url+"/events", nil, viewer, 403)
	if err := a.RunCleanupOnce(t.Context()); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := a.db.QueryRow(`SELECT count(*) FROM item_sessions WHERE tool = 'gantt'`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("expired viewer sessions remained: %v", err)
	}
	resp, _ = ganttRequest(t, client, "POST", f.url+"/session", map[string]string{"passphrase": testPassphrase}, nil, 200)
	viewer = f.viewer(t, resp)
	if _, err := a.db.Exec(`UPDATE gantt_boards SET expires_at = ?`, time.Now().Unix()); err != nil {
		t.Fatal(err)
	}
	ganttRequest(t, client, "GET", f.url, nil, f.manager(), 404)
	ganttRequest(t, client, "GET", f.url, nil, nil, 404)
	ganttRequest(t, client, "GET", f.url+"/access", nil, f.manager(), 404)
	ganttRequest(t, client, "GET", f.url+"/events", nil, viewer, 404)
	ganttRequest(t, client, "GET", f.url+"/summary", nil, f.manager(), 404)
	ganttRequest(t, client, "DELETE", f.url, map[string]int{"revision": 2}, f.manager(), 404)
	ganttRequest(t, client, "PATCH", f.url, archive, f.manager(), 404)
	ganttRequest(t, client, "POST", f.url+"/session", map[string]string{"passphrase": testPassphrase}, nil, 404)
	if err := a.RunCleanupOnce(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := a.db.QueryRow(`SELECT (SELECT count(*) FROM gantt_boards)
		+ (SELECT count(*) FROM item_access WHERE tool = 'gantt')
		+ (SELECT count(*) FROM item_sessions WHERE tool = 'gantt')`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("expired board, access policy or sessions remained: %v", err)
	}
}

func (f ganttFixture) stream(t *testing.T, client *http.Client, viewer map[string]string) *bufio.Reader {
	t.Helper()
	req, err := http.NewRequest("GET", f.url+"/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Cookie", viewer["Cookie"])
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = resp.Body.Close() })
	if resp.StatusCode != 200 || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") || !strings.Contains(resp.Header.Get("Cache-Control"), "no-store") {
		t.Fatalf("expected private SSE stream, status %d", resp.StatusCode)
	}
	r := bufio.NewReader(resp.Body)
	expectGanttEvent(t, r, "presence")
	return r
}

func expectGanttEvent(t *testing.T, r *bufio.Reader, want string) {
	t.Helper()
	if line, err := r.ReadString('\n'); err != nil || line != "event: "+want+"\n" {
		t.Fatalf("expected %s as the next event: %v", want, err)
	}
	data, err := r.ReadString('\n')
	if err != nil || !strings.HasPrefix(data, "data: ") {
		t.Fatalf("missing %s data: %v", want, err)
	}
	for _, secret := range []string{"测试备注", "虚构计划", "manageToken", "passphrase", testPassphrase, "新新新"} {
		if strings.Contains(data, secret) {
			t.Fatal("SSE leaked board data or credentials")
		}
	}
	if line, err := r.ReadString('\n'); err != nil || line != "\n" {
		t.Fatalf("unexpected %s frame: %v", want, err)
	}
}

func expectGanttRevocation(t *testing.T, r *bufio.Reader) {
	t.Helper()
	expectGanttEvent(t, r, "access_changed")
	if _, err := r.ReadByte(); err != io.EOF {
		t.Fatalf("expected revoked stream to terminate: %v", err)
	}
}

func TestGanttLiveRevocation(t *testing.T) {
	srv, _ := newTestServer(t, 0, 0)
	f := createGantt(t, srv)
	client := srv.Client()
	managerView := f.managerView(t, client)
	resp, _ := ganttRequest(t, client, "POST", f.url+"/session", map[string]string{"passphrase": testPassphrase}, nil, 200)
	viewer := f.viewer(t, resp)
	stream := f.stream(t, client, viewer)
	ganttRequest(t, client, "PATCH", f.url, map[string]any{"revision": 1, "data": ganttData("虚构计划二")}, f.manager(), 200)
	expectGanttEvent(t, stream, "board_updated")
	newPassphrase := strings.Repeat("新", 64)
	change := map[string]any{"mode": "password", "version": 2, "passphrase": newPassphrase}
	ganttRequest(t, client, "PATCH", f.url+"/access", change, f.manager(), 409)
	ganttRequest(t, client, "GET", f.url, nil, viewer, 200)
	change["version"] = 1
	_, raw := ganttRequest(t, client, "PATCH", f.url+"/access", change, f.manager(), 200)
	expectGanttAccess(t, raw, "manager", 2)
	expectGanttRevocation(t, stream)
	for _, old := range []map[string]string{viewer, managerView} {
		ganttRequest(t, client, "GET", f.url, nil, old, 403)
		ganttRequest(t, client, "GET", f.url+"/events", nil, old, 403)
	}
	managerView["X-Manage-Token"] = f.ManageToken
	resp, raw = ganttRequest(t, client, "GET", f.url, nil, managerView, 200)
	if len(resp.Cookies()) != 0 || !bytes.Contains(raw, []byte(`"revision":2`)) || !bytes.Contains(raw, []byte("虚构计划二")) {
		t.Fatal("rotating access changed the board or reading it refreshed the revoked session")
	}
	resp, raw = ganttRequest(t, client, "GET", f.url+"/access", nil, managerView, 200)
	expectGanttAccess(t, raw, "manager", 2)
	renewed := f.viewer(t, resp)
	ganttRequest(t, client, "POST", f.url+"/session", map[string]string{"passphrase": testPassphrase}, nil, 403)
	resp, raw = ganttRequest(t, client, "POST", f.url+"/session", map[string]string{"passphrase": newPassphrase}, nil, 200)
	expectGanttAccess(t, raw, "member", 2)
	viewer = f.viewer(t, resp)
	stream = f.stream(t, client, viewer)
	ganttRequest(t, client, "DELETE", f.url+"/session", nil, viewer, 204)
	expectGanttRevocation(t, stream)
	ganttRequest(t, client, "GET", f.url+"/events", nil, viewer, 403)
	ganttRequest(t, client, "GET", f.url, nil, renewed, 200)
}

func TestGanttIdleStreamExpires(t *testing.T) {
	srv, a := newTestServer(t, 0, 0)
	f := createGantt(t, srv)
	viewer := f.managerView(t, srv.Client())
	if _, err := a.db.Exec(`UPDATE item_sessions SET expires_at = ? WHERE tool = 'gantt' AND code = ?`, time.Now().Unix()+2, f.Board.Code); err != nil {
		t.Fatal(err)
	}
	expectGanttRevocation(t, f.stream(t, srv.Client(), viewer))
	ganttRequest(t, srv.Client(), "GET", f.url, nil, viewer, 403)
}

func TestGanttRateLimits(t *testing.T) {
	srv, _ := newTestServer(t, 0, 0)
	client := srv.Client()
	first, second := createGantt(t, srv), createGantt(t, srv)
	correct := map[string]string{"passphrase": testPassphrase}
	ganttRequest(t, client, "POST", first.url+"/session", correct, nil, 200)
	for i := range 5 {
		headers := map[string]string{"X-Real-IP": "192.0.2." + strconv.Itoa(i+1)}
		ganttRequest(t, client, "POST", first.url+"/session", map[string]string{"passphrase": "另一个错误的口令"}, headers, 403)
	}
	ganttRequest(t, client, "POST", first.url+"/session", correct, nil, 429)
	ganttRequest(t, client, "POST", second.url+"/session", correct, nil, 200)
	ganttRequest(t, client, "GET", first.url, nil, first.manager(), 200)

	limited, _ := newTestServer(t, 1, 1)
	board := createGantt(t, limited)
	ganttRequest(t, limited.Client(), "POST", board.url+"/session", correct, nil, 429)
}

func TestGanttRejectsMalformedRequests(t *testing.T) {
	srv, _ := newTestServer(t, 0, 0)
	f := createGantt(t, srv)
	client := srv.Client()
	for i, body := range []string{
		`null`,
		`{"revision":1,"archived":true} {}`,
		`{"revision":1,"archived":true,"revision":1}`,
		`{"revision":1,"Archived":true}`,
		`{"revision":1,"archived":true,"passphrase":null}`,
		`{"revision":1,"data":null,"archived":true}`,
		`{"revision":1,"data":{"title":"示例","note":"","tasks":[],"extra":true}}`,
		`{"revision":1,"data":{"title":"示例","note":"\ud800","tasks":[]}}`,
		`{"revision":1,"data":{"title":"示例","note":"` + "\xff" + `","tasks":[]}}`,
		`{"revision":1,"archived":true}` + strings.Repeat(" ", 1<<20),
	} {
		req, err := http.NewRequest("PATCH", f.url, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Manage-Token", f.ManageToken)
		resp, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		want := 400
		if i == 9 {
			want = 413
		}
		if resp.StatusCode != want {
			t.Fatalf("malformed PATCH %d returned %d (want %d)", i, resp.StatusCode, want)
		}
	}
	for _, body := range []map[string]any{
		{"revision": 1}, {"archived": true}, {"revision": 0, "archived": true},
		{"revision": 1, "archived": false}, {"revision": 1, "archived": true, "data": ganttData("示例")},
		{"revision": 1, "passphrase": testPassphrase}, {"revision": 1, "access": map[string]string{"mode": "link"}},
		{"revision": 1, "data": map[string]any{"title": "示例", "tasks": []any{}}},
		{"revision": 1, "data": map[string]any{"title": "示例", "note": "", "tasks": nil}},
	} {
		ganttRequest(t, client, "PATCH", f.url, body, f.manager(), 400)
	}
	for _, body := range []map[string]any{
		{"data": ganttData("示例")},
		{"data": ganttData("示例"), "access": nil},
		{"data": ganttData("示例"), "passphrase": testPassphrase},
		{"data": ganttData("示例"), "access": map[string]string{"mode": "link", "extra": "unknown"}},
	} {
		ganttRequest(t, client, "POST", srv.URL+boardsPath, body, nil, 400)
	}
	for _, value := range []string{"", "短口令", strings.Repeat("字", 65), "        ", " " + testPassphrase, testPassphrase + "\u3000"} {
		policy := map[string]any{"mode": "password", "passphrase": value}
		ganttRequest(t, client, "POST", srv.URL+boardsPath, map[string]any{"access": policy, "data": ganttData("示例")}, nil, 400)
		policy["version"] = 1
		ganttRequest(t, client, "PATCH", f.url+"/access", policy, f.manager(), 400)
		ganttRequest(t, client, "POST", f.url+"/session", map[string]any{"passphrase": value}, nil, 400)
	}
	ganttRequest(t, client, "PATCH", f.url, map[string]any{"revision": 1, "data": ganttData("合法修改")}, f.manager(), 200)
}

func TestGanttTaskContract(t *testing.T) {
	srv, _ := newTestServer(t, 0, 0)
	f := createGantt(t, srv)
	task := func(id string, deps ...string) map[string]any {
		if deps == nil {
			deps = []string{}
		}
		return map[string]any{
			"id": id, "task": "虚构任务", "owner": "", "start": "2028-02-29", "end": "2028-02-29",
			"status": "pending", "milestone": false, "dependsOn": deps, "deliverable": "",
		}
	}
	patch := func(want int, tasks ...map[string]any) []byte {
		t.Helper()
		data := ganttData("虚构计划")
		data["tasks"] = tasks
		_, raw := ganttRequest(t, srv.Client(), "PATCH", f.url, map[string]any{"revision": 1, "data": data}, f.manager(), want)
		return raw
	}
	zeroYear := task("a")
	zeroYear["start"], zeroYear["end"] = "0000-01-01", "0000-01-01"
	patch(400, zeroYear)
	patch(400, task(" a "))
	for key := range task("a") {
		missing := task("a")
		delete(missing, key)
		patch(400, missing)
		missing[key] = nil
		patch(400, missing)
	}
	for key, value := range map[string]any{
		"status": "invalid", "start": "2028-03-01", "end": "2027-02-29", "extra": 1, "task": "   ",
		"dependsOn": make([]string, 100), "id": strings.Repeat("字", 65), "milestone": "false",
	} {
		bad := task("a")
		bad[key] = value
		patch(400, bad)
	}
	patch(400, task("a"), task("a"))
	patch(400, task("a", "a"))
	patch(400, task("a", "b"))
	patch(400, task("a", "b", "b"), task("b"))
	patch(400, task("a", "b"), task("b", "c"), task("c", "a"))
	many := make([]map[string]any, 101)
	for i := range many {
		many[i] = task(strconv.Itoa(i))
	}
	patch(400, many...)
	id := strings.Repeat("字", 64)
	result := patch(200, task("b", id), task(id))
	if !bytes.Contains(result, []byte(id)) || !bytes.Contains(result, []byte(`"milestone":false`)) || !bytes.Contains(result, []byte(`"dependsOn":[]`)) {
		t.Fatal("task data did not round-trip")
	}
}
