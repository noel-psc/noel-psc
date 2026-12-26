package app

import (
	"bytes"
	"database/sql"
	"encoding/json/v2"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/config"
	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/sql/migrations"
	"github.com/pressly/goose/v3"
)

const (
	notesPath  = "/api/v1/notes"
	draftsPath = "/api/v1/workspace/notes"
)

type draftResponse struct {
	Code        string    `json:"code"`
	Title       string    `json:"title"`
	Body        string    `json:"body"`
	Revision    int64     `json:"revision"`
	State       string    `json:"state"`
	UpdatedAt   time.Time `json:"updatedAt"`
	PublishedAt time.Time `json:"publishedAt"`
}

type publicResponse struct {
	Code        string    `json:"code"`
	Title       string    `json:"title"`
	Body        string    `json:"body"`
	PublishedAt time.Time `json:"publishedAt"`
}

type feedResponse struct {
	Latest    *publicResponse `json:"latest"`
	Truncated bool            `json:"truncated"`
	Earlier   []struct {
		Code        string    `json:"code"`
		Label       string    `json:"label"`
		PublishedAt time.Time `json:"publishedAt"`
	} `json:"earlier"`
}

type noteListing struct {
	Code      string    `json:"code"`
	Label     string    `json:"label"`
	State     string    `json:"state"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// Strict decoding catches private fields accidentally added to public responses.
func noteRequest[T any](w *workspaceTest, method, path string, body any, headers map[string]string, status int) T {
	w.t.Helper()
	_, raw := w.request(method, path, body, headers, status)
	var value T
	if err := json.Unmarshal(raw, &value, json.RejectUnknownMembers(true)); err != nil {
		w.t.Fatalf("%s %s: %v", method, path, err)
	}
	return value
}

func createDraft(w *workspaceTest, owner map[string]string, title, body string) draftResponse {
	w.t.Helper()
	d := noteRequest[draftResponse](w, "POST", draftsPath, map[string]string{"title": title, "body": body}, owner, 201)
	if len(d.Code) != 12 || strings.Trim(d.Code, "abcdefghijklmnopqrstuvwxyz0123456789") != "" || d.Revision != 1 || d.UpdatedAt.IsZero() || d.State != "draft" || !d.PublishedAt.IsZero() || d.Title != title || d.Body != body {
		w.t.Fatal("invalid initial draft")
	}
	return d
}

func expectEmptyFeed(w *workspaceTest, headers map[string]string) {
	w.t.Helper()
	feed := noteRequest[feedResponse](w, "GET", notesPath, nil, headers, 200)
	if feed.Latest != nil || feed.Earlier == nil || len(feed.Earlier) != 0 || feed.Truncated {
		w.t.Fatal("expected an empty public feed with an empty index")
	}
}

func noteTestRoom(w *workspaceTest, headers map[string]string, settings map[string]any) (string, string) {
	w.t.Helper()
	_, raw := w.request("POST", drawPath, map[string]any{"title": "独立抽签", "allowSelfJoin": true, "access": settings}, headers, 201)
	var created struct {
		Room struct {
			Code string `json:"code"`
		} `json:"room"`
		ManageToken string `json:"manageToken"`
	}
	if json.Unmarshal(raw, &created) != nil || created.Room.Code == "" {
		w.t.Fatal("missing project for isolation check")
	}
	return drawPath + "/" + created.Room.Code, created.ManageToken
}

func TestNotesRequireCurrentOwnerSession(t *testing.T) {
	srv, _ := newTestServer(t, 0, 0)
	unconfigured := &workspaceTest{t: t, server: srv, secret: "未配置的虚构口令"}
	expectEmptyFeed(unconfigured, nil)
	unconfigured.request("GET", draftsPath, nil, nil, 401)
	unconfigured.request("POST", draftsPath, map[string]string{"title": "", "body": "未解锁"}, nil, 401)

	w := workspaceServer(t)
	laptop, phone := w.unlock(), w.unlock()
	d := createDraft(w, laptop, "", "初稿第一行\n第二行\n\n另一个段落")
	path := draftsPath + "/" + d.Code
	if got := noteRequest[draftResponse](w, "GET", path, nil, phone, 200); got != d {
		t.Fatal("another owner session could not resume the draft")
	}
	items := noteRequest[[]noteListing](w, "GET", draftsPath, nil, phone, 200)
	if len(items) != 1 || items[0] != (noteListing{d.Code, "初稿第一行", "draft", d.UpdatedAt}) {
		t.Fatal("incorrect private index for an untitled draft")
	}
	if _, raw := w.request("GET", itemsPath, nil, laptop, 200); string(bytes.TrimSpace(raw)) != "[]" {
		t.Fatal("a draft appeared in the project catalog")
	}
	for _, headers := range []map[string]string{nil, phone} {
		expectEmptyFeed(w, headers)
		w.request("GET", notesPath+"/"+d.Code, nil, headers, 404)
	}

	projectURL, token := noteTestRoom(w, nil, map[string]any{"mode": "password", "passphrase": testPassphrase})
	resp, _ := w.request("POST", projectURL+"/session", map[string]string{"passphrase": testPassphrase}, nil, 200)
	member := map[string]string{"Cookie": requestCookie(t, resp)}
	manager := map[string]string{"X-Manage-Token": token}
	w.request("GET", projectURL, nil, member, 200)
	w.request("GET", projectURL, nil, manager, 200)
	for _, headers := range []map[string]string{nil, member, manager} {
		w.request("GET", draftsPath, nil, headers, 401)
		w.request("GET", path, nil, headers, 401)
		w.request("GET", draftsPath+"/missing00000", nil, headers, 401)
		w.request("POST", draftsPath, map[string]string{"title": "", "body": "无权保存"}, headers, 401)
		w.request("PUT", path, map[string]any{"revision": 1, "title": "无权修改", "body": ""}, headers, 401)
		for _, op := range []string{"/publish", "/withdraw"} {
			w.request("POST", path+op, map[string]int{"revision": 1}, headers, 401)
		}
		w.request("DELETE", path, map[string]int{"revision": 1}, headers, 401)
	}
	w.request("POST", path+"/publish", map[string]int{"revision": 1}, map[string]string{"Cookie": phone["Cookie"], "Origin": "https://other.example"}, 403)
	w.request("DELETE", ownerPath, nil, laptop, 204)
	w.request("GET", path, nil, laptop, 401)
	w.request("POST", path+"/publish", map[string]int{"revision": 1}, laptop, 401)
	w.request("GET", path, nil, phone, 200)
	if _, err := w.app.db.Exec("UPDATE workspace_sessions SET expires_at = 0"); err != nil {
		t.Fatal(err)
	}
	w.request("GET", path, nil, phone, 401)
	w.request("DELETE", path, map[string]int{"revision": 1}, phone, 401)
	if got := noteRequest[draftResponse](w, "GET", path, nil, w.unlock(), 200); got != d {
		t.Fatal("draft changed during lock or expiry")
	}
}

func updateDraft(w *workspaceTest, owner map[string]string, d draftResponse, title, body string) draftResponse {
	w.t.Helper()
	return noteRequest[draftResponse](w, "PUT", draftsPath+"/"+d.Code, map[string]any{"revision": d.Revision, "title": title, "body": body}, owner, 200)
}

func changePublication(w *workspaceTest, owner map[string]string, d draftResponse, action string) draftResponse {
	w.t.Helper()
	got := noteRequest[draftResponse](w, "POST", draftsPath+"/"+d.Code+"/"+action, map[string]int64{"revision": d.Revision}, owner, 200)
	if got.Code != d.Code || got.Title != d.Title || got.Body != d.Body || got.Revision != d.Revision+1 || got.UpdatedAt.Before(d.UpdatedAt) {
		w.t.Fatalf("%s unexpectedly changed the draft or lost its revision", action)
	}
	return got
}

func TestNotesPublicationLifecycle(t *testing.T) {
	w := workspaceServer(t)
	phone, desktop := w.unlock(), w.unlock()
	d := createDraft(w, phone, "两片树叶", "  第一次的正文\r\n\r\n保留换行和空格。\n")
	path, public := draftsPath+"/"+d.Code, notesPath+"/"+d.Code
	w.request("POST", path+"/withdraw", map[string]int{"revision": 1}, desktop, 409)
	published := changePublication(w, desktop, d, "publish")
	if published.State != "published" || published.PublishedAt.IsZero() {
		t.Fatal("missing first publication date or state")
	}
	w.request("POST", path+"/publish", map[string]int{"revision": 2}, desktop, 409)
	w.request("DELETE", path, map[string]int{"revision": 2}, phone, 409)
	revised := updateDraft(w, phone, published, "三片树叶", "仅限草稿的第二版")
	if revised.Revision != 3 || revised.State != "revised" || revised.PublishedAt != published.PublishedAt {
		t.Fatal("saving lost the revision or the public date")
	}
	if got := noteRequest[draftResponse](w, "GET", path, nil, desktop, 200); got != revised {
		t.Fatal("saved revision missing on second device")
	}
	for _, op := range []string{"publish", "withdraw"} {
		w.request("POST", path+"/"+op, map[string]int{"revision": 2}, desktop, 409)
	}
	w.request("DELETE", path, map[string]int{"revision": 3}, desktop, 409)
	original := publicResponse{d.Code, d.Title, d.Body, published.PublishedAt}
	for _, headers := range []map[string]string{nil, phone} {
		got := noteRequest[publicResponse](w, "GET", public, nil, headers, 200)
		feed := noteRequest[feedResponse](w, "GET", notesPath, nil, headers, 200)
		if got != original || feed.Latest == nil || *feed.Latest != original || feed.Truncated || feed.Earlier == nil || len(feed.Earlier) != 0 {
			t.Fatal("private changes leaked into public text")
		}
	}
	updated := changePublication(w, desktop, revised, "publish")
	got := noteRequest[publicResponse](w, "GET", public, nil, nil, 200)
	if updated.State != "published" || updated.PublishedAt != published.PublishedAt || got != (publicResponse{d.Code, "三片树叶", "仅限草稿的第二版", published.PublishedAt}) {
		t.Fatal("updating a publication lost its URL, date or text")
	}
	pending := updateDraft(w, phone, updated, "四片树叶", "在撤回时仍要保留的第三版")
	withdrawn := changePublication(w, desktop, pending, "withdraw")
	if withdrawn.State != "draft" || !withdrawn.PublishedAt.IsZero() || noteRequest[draftResponse](w, "GET", path, nil, phone, 200) != withdrawn {
		t.Fatal("withdrawal lost the edited draft or left it public")
	}
	expectEmptyFeed(w, desktop)
	w.request("GET", public, nil, nil, 404)
	w.request("DELETE", path, map[string]int64{"revision": pending.Revision}, phone, 409)
	_, raw := w.request("DELETE", path, map[string]int64{"revision": withdrawn.Revision}, desktop, 204)
	if len(raw) != 0 {
		t.Fatal("delete returned a response body")
	}
	w.request("GET", path, nil, phone, 404)
	w.request("GET", public, nil, phone, 404)
	w.request("PUT", path, map[string]any{"revision": 1, "title": "", "body": "找不到"}, phone, 404)
	w.request("POST", path+"/publish", map[string]int{"revision": 1}, phone, 404)
	w.request("POST", path+"/withdraw", map[string]int{"revision": 1}, phone, 404)
	w.request("DELETE", path, map[string]int{"revision": 1}, phone, 404)
	if list := noteRequest[[]noteListing](w, "GET", draftsPath, nil, phone, 200); list == nil || len(list) != 0 {
		t.Fatal("deleted draft still in workspace")
	}
}

func TestNotesConcurrentSave(t *testing.T) {
	w := workspaceServer(t)
	owners := []map[string]string{w.unlock(), w.unlock()}
	d := createDraft(w, owners[0], "", "两台设备读取同一稿件")
	path := draftsPath + "/" + d.Code
	type result struct {
		text   string
		status int
		err    error
	}
	results := make(chan result, len(owners))
	start := make(chan struct{})
	for i, text := range []string{"设备甲的正文", "设备乙的正文"} {
		body := `{"title":"","revision":1,"body":"` + text + `"}`
		req, err := http.NewRequestWithContext(t.Context(), "PUT", w.server.URL+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Cookie", owners[i]["Cookie"])
		go func() {
			<-start
			resp, err := w.server.Client().Do(req)
			if err != nil {
				results <- result{err: err}
				return
			}
			_, err = io.Copy(io.Discard, resp.Body)
			resp.Body.Close()
			results <- result{text, resp.StatusCode, err}
		}()
	}
	close(start)
	a, b := <-results, <-results
	if a.status == 409 {
		a, b = b, a
	}
	if a.err != nil || b.err != nil || a.status != 200 || b.status != 409 {
		t.Fatalf("expected exactly one save and one conflict: %+v %+v", a, b)
	}
	current := noteRequest[draftResponse](w, "GET", path, nil, owners[1], 200)
	if current.Revision != 2 || current.Body != a.text {
		t.Fatal("a stale write overwrote the successful edit")
	}
	w.request("POST", path+"/publish", map[string]int{"revision": 1}, owners[0], 409)
	expectEmptyFeed(w, nil)
}

func TestNotesValidateTextAndRevisions(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	title := strings.Repeat("题", 120)
	body := strings.Repeat("𠮷", 50000)
	for _, text := range []any{
		map[string]string{"body": "缺少标题字段"},
		map[string]string{"title": "缺少正文字段"},
		map[string]any{"title": nil, "body": "没有标题"},
		map[string]any{"title": "没有正文", "body": nil},
		map[string]any{"title": "", "body": "多余字段", "revision": nil},
		map[string]any{"title": "", "body": "多余字段", "publishedAt": "2020-01-01T00:00:00Z"},
		map[string]string{"title": "　", "body": "\n\t "},
		map[string]string{"title": "题\n", "body": "有正文"},
		map[string]string{"title": "\r题", "body": ""},
		map[string]string{"title": "换\u2028行", "body": ""},
		map[string]string{"title": "空\x00字符", "body": ""},
		map[string]string{"title": "", "body": "文字\x00未结束"},
		map[string]string{"title": title + "多", "body": ""},
		map[string]string{"title": "", "body": body + "多"},
	} {
		w.request("POST", draftsPath, text, owner, 400)
	}
	d := createDraft(w, owner, title, body)
	path := draftsPath + "/" + d.Code
	for _, text := range []map[string]any{
		{"revision": 1, "title": "漏传正文"},
		{"revision": 1, "body": "漏传标题"},
		{"revision": 1, "title": "漏传正文", "body": nil},
		{"revision": 1, "title": title + "多", "body": ""},
		{"revision": 1, "title": "", "body": "\t"},
		{"revision": 1, "title": "", "body": "正文", "state": "published"},
		{"title": "", "body": "漏传版本"},
	} {
		w.request("PUT", path, text, owner, 400)
	}
	for _, payload := range []map[string]any{
		{}, {"revision": nil}, {"revision": 0}, {"revision": -1}, {"revision": 1.5}, {"revision": "1"},
		{"Revision": 1}, {"revision": 1, "title": "额外标题"}, {"revision": 1, "body": nil},
	} {
		w.request("POST", path+"/publish", payload, owner, 400)
		w.request("POST", path+"/withdraw", payload, owner, 400)
		w.request("DELETE", path, payload, owner, 400)
	}
	if got := noteRequest[draftResponse](w, "GET", path, nil, owner, 200); got != d {
		t.Fatal("rejected requests should leave the draft intact")
	}
	titleOnly := updateDraft(w, owner, d, "只有标题", " \n\t")
	w.request("POST", path+"/publish", map[string]int64{"revision": titleOnly.Revision}, owner, 400)
	expectEmptyFeed(w, nil)
	const malicious = "<script>alert('x')</script>\n\n<img src=x onerror='alert(1)'>\n'; DROP TABLE notes; --"
	edited := updateDraft(w, owner, titleOnly, "<b>只是文字</b>", malicious)
	changePublication(w, owner, edited, "publish")
	resp, raw := w.request("GET", notesPath+"/"+d.Code, nil, nil, 200)
	var public publicResponse
	if json.Unmarshal(raw, &public) != nil || public.Body != malicious || public.Title != "<b>只是文字</b>" || !strings.HasPrefix(resp.Header.Get("Content-Type"), "application/json") {
		t.Fatal("plain text was interpreted as markup or corrupted")
	}
}

func TestNotesFeedUnicodeBoundaries(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	d := createDraft(w, owner, "正文节选", "")
	full := strings.Repeat("𠮷", 360)
	paragraph := strings.Repeat("松", 320)
	sentence := paragraph + "。\n她说：“明天再来吧！”"
	for _, tc := range []struct {
		body      string
		want      string
		truncated bool
	}{
		{full, full, false},
		{full + "多一字", full, true},
		{paragraph + "\r\n\r\n" + full, paragraph, true},
		{sentence + full, sentence, true},
		{sentence + "过了 1.5 小时" + full, sentence, true},
		{paragraph + "「『真的吗？』」" + full, paragraph + "「『真的吗？』」", true},
		{paragraph + "。" + strings.Repeat("风", 38) + "？”" + full, paragraph + "。", true},
		{strings.Repeat("声", 358) + "。”" + full, strings.Repeat("声", 358) + "。”", true},
	} {
		d = updateDraft(w, owner, d, d.Title, tc.body)
		d = changePublication(w, owner, d, "publish")
		feed := noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
		if feed.Latest == nil || feed.Latest.Body != tc.want || feed.Truncated != tc.truncated {
			t.Fatalf("wrong excerpt at revision %d", d.Revision)
		}
		if got := noteRequest[publicResponse](w, "GET", notesPath+"/"+d.Code, nil, nil, 200); got.Body != tc.body {
			t.Fatal("excerpt replaced the full text")
		}
	}
}

func TestNotesOrderAcrossRevisionsAndRepublication(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	// Put three publications on distinct days without relying on clock resolution.
	publishOn := func(day int, title, body string) draftResponse {
		t.Helper()
		d := changePublication(w, owner, createDraft(w, owner, title, body), "publish")
		stamp := time.Date(2020, time.May, day, 12, 0, 0, 0, time.UTC).UnixMilli()
		if _, err := w.app.db.Exec("UPDATE notes SET published_at = ?, updated_at = ? WHERE code = ?", stamp, stamp, d.Code); err != nil {
			t.Fatal(err)
		}
		return noteRequest[draftResponse](w, "GET", draftsPath+"/"+d.Code, nil, owner, 200)
	}
	old := publishOn(1, "", strings.Repeat("潮", 70)+"\n不进索引的第二行")
	middle := publishOn(2, "", "一辆蓝色的车\n\n另起一段")
	latest := publishOn(3, "湖边的船", "一条小船")
	edited := updateDraft(w, owner, old, "私下改过的标题", "尚未确认的正文")
	items := noteRequest[[]noteListing](w, "GET", draftsPath, nil, owner, 200)
	if len(items) != 3 || items[0].Code != old.Code || items[0].Label != edited.Title || items[0].State != "revised" || items[1].Code != latest.Code || items[2].Code != middle.Code {
		t.Fatal("workspace did not sort by last edit")
	}
	feed := noteRequest[feedResponse](w, "GET", notesPath, nil, owner, 200)
	if feed.Latest == nil || feed.Latest.Code != latest.Code || len(feed.Earlier) != 2 || feed.Earlier[0].Code != middle.Code || feed.Earlier[0].Label != "一辆蓝色的车" || feed.Earlier[1].Code != old.Code || feed.Earlier[1].PublishedAt != old.PublishedAt {
		t.Fatal("public index lost order or exposed a private label")
	}
	opening, clipped := strings.CutSuffix(feed.Earlier[1].Label, "…")
	if !clipped || opening == "" || !strings.HasPrefix(old.Body, opening) || len(opening) >= len(strings.Repeat("潮", 70)) {
		t.Fatal("untitled index entry did not abbreviate the public first line")
	}
	updated := changePublication(w, owner, edited, "publish")
	feed = noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if feed.Latest == nil || feed.Latest.Code != latest.Code || len(feed.Earlier) != 2 || feed.Earlier[1].Label != edited.Title || feed.Earlier[1].PublishedAt != old.PublishedAt {
		t.Fatal("republishing a revision should keep the original position")
	}
	withdrawn := changePublication(w, owner, updated, "withdraw")
	w.request("GET", notesPath+"/"+old.Code, nil, nil, 404)
	again := changePublication(w, owner, withdrawn, "publish")
	feed = noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if !again.PublishedAt.After(latest.PublishedAt) || feed.Latest == nil || feed.Latest.Code != old.Code || feed.Latest.PublishedAt != again.PublishedAt || len(feed.Earlier) != 2 || feed.Earlier[0].Label != latest.Title || feed.Earlier[1].Code != middle.Code {
		t.Fatal("publishing after withdrawal should reuse the URL with a new date")
	}
}

func TestNotesMigrationAndProjectCleanup(t *testing.T) {
	database, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	database.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = database.Close() })
	if _, err := database.Exec("PRAGMA foreign_keys = ON"); err != nil {
		t.Fatal(err)
	}
	provider, err := goose.NewProvider(goose.DialectSQLite3, database, migrations.FS)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := provider.UpTo(t.Context(), 3); err != nil {
		t.Fatal(err)
	}
	pass, err := httpx.GenerateToken()
	if err != nil {
		t.Fatal(err)
	}
	hash, err := access.HashWorkspacePassphrase(pass)
	if err != nil {
		t.Fatal(err)
	}
	a, err := New(database, config.Config{WorkspacePassphraseHash: hash}, slog.New(slog.NewJSONHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(a.Handler())
	t.Cleanup(srv.Close)
	w := &workspaceTest{t, srv, a, pass}
	owner := w.unlock()
	project, _ := noteTestRoom(w, owner, map[string]any{"mode": "private", "workspace": true})
	w.request("PATCH", project, map[string]bool{"archived": true}, owner, 200)
	if _, err := provider.Up(t.Context()); err != nil {
		t.Fatal(err)
	}
	w.request("GET", project, nil, nil, 403)
	w.request("GET", project, nil, owner, 200)
	if _, raw := w.request("GET", itemsPath, nil, owner, 200); !bytes.Contains(raw, []byte(`"archived":true`)) || !bytes.Contains(raw, []byte("独立抽签")) {
		t.Fatal("journal migration lost existing project data or session")
	}
	expectEmptyFeed(w, nil)
	if items := noteRequest[[]noteListing](w, "GET", draftsPath, nil, owner, 200); items == nil || len(items) != 0 {
		t.Fatal("migration created drafts from existing project data")
	}
	d := createDraft(w, owner, "私人", "不随活动清除")
	p := changePublication(w, owner, createDraft(w, owner, "公开", "已经发表"), "publish")
	if _, err := database.Exec("UPDATE draw_rooms SET expires_at = ?", time.Now().Add(-time.Hour).UTC().Format(time.RFC3339)); err != nil {
		t.Fatal(err)
	}
	if _, err := database.Exec("UPDATE notes SET updated_at = 1"); err != nil {
		t.Fatal(err)
	}
	if err := a.RunCleanupOnce(t.Context()); err != nil {
		t.Fatal(err)
	}
	w.request("GET", project, nil, owner, 404)
	if got := noteRequest[draftResponse](w, "GET", draftsPath+"/"+d.Code, nil, owner, 200); got.Body != d.Body || got.State != "draft" {
		t.Fatal("archived project cleanup lost a private draft")
	}
	if got := noteRequest[publicResponse](w, "GET", notesPath+"/"+p.Code, nil, nil, 200); got.Body != p.Body || got.PublishedAt != p.PublishedAt {
		t.Fatal("archived project cleanup lost a publication")
	}
}
