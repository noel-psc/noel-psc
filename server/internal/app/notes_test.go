package app

import (
	"bytes"
	"database/sql"
	"encoding/json/jsontext"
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
	Code         string          `json:"code"`
	Title        string          `json:"title"`
	Author       string          `json:"author"`
	Body         string          `json:"body"`
	Font         string          `json:"font"`
	ExcerptAfter int             `json:"excerptAfter"`
	Revision     int64           `json:"revision"`
	State        string          `json:"state"`
	UpdatedAt    time.Time       `json:"updatedAt"`
	PublishedAt  time.Time       `json:"publishedAt"`
	Document     *jsontext.Value `json:"document"`
}

type excerptResponse struct {
	Code        string          `json:"code"`
	Title       string          `json:"title"`
	Author      string          `json:"author"`
	Body        string          `json:"body"`
	Font        string          `json:"font"`
	PublishedAt time.Time       `json:"publishedAt"`
	Document    *jsontext.Value `json:"document"`
}

type publicResponse struct {
	excerptResponse
	Older *publicNoteLink `json:"older"`
	Newer *publicNoteLink `json:"newer"`
}

type feedResponse struct {
	Featured  *excerptResponse `json:"featured"`
	Truncated bool             `json:"truncated"`
	Archive   []struct {
		Code        string    `json:"code"`
		Label       string    `json:"label"`
		Author      string    `json:"author"`
		PublishedAt time.Time `json:"publishedAt"`
	} `json:"archive"`
}

type noteListing struct {
	Code      string    `json:"code"`
	Label     string    `json:"label"`
	Author    string    `json:"author"`
	State     string    `json:"state"`
	Revision  int64     `json:"revision"`
	Home      bool      `json:"home"`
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
	if len(d.Code) != 12 || strings.Trim(d.Code, "abcdefghijklmnopqrstuvwxyz0123456789") != "" || d.Revision != 1 || d.UpdatedAt.IsZero() || d.State != "draft" || !d.PublishedAt.IsZero() || d.Title != title || d.Body != body || d.Font != "default" || d.ExcerptAfter != 0 {
		w.t.Fatal("invalid initial draft")
	}
	return d
}

func expectEmptyFeed(w *workspaceTest, headers map[string]string) {
	w.t.Helper()
	feed := noteRequest[feedResponse](w, "GET", notesPath, nil, headers, 200)
	if feed.Featured != nil || feed.Archive == nil || len(feed.Archive) != 0 || feed.Truncated {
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
	if len(items) != 1 || items[0] != (noteListing{Code: d.Code, Label: "初稿第一行", State: "draft", Revision: d.Revision, UpdatedAt: d.UpdatedAt}) {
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
		w.request("POST", draftsPath+"/preview", map[string]string{"title": "", "body": "无权预览"}, headers, 401)
		w.request("PUT", path+"/home", map[string]any{"revision": d.Revision, "selected": true}, headers, 401)
		w.request("PUT", path, map[string]any{"revision": 1, "title": "无权修改", "body": ""}, headers, 401)
		for _, op := range []string{"/publish", "/withdraw"} {
			w.request("POST", path+op, map[string]int{"revision": 1}, headers, 401)
		}
		w.request("DELETE", path, map[string]int{"revision": 1}, headers, 401)
	}
	cross := map[string]string{"Cookie": phone["Cookie"], "Origin": "https://other.example"}
	w.request("POST", path+"/publish", map[string]int{"revision": 1}, cross, 403)
	w.request("POST", draftsPath+"/preview", map[string]string{"title": "", "body": "无权预览"}, cross, 403)
	w.request("PUT", path+"/home", map[string]any{"revision": d.Revision, "selected": true}, cross, 403)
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
	if got.Code != d.Code || got.Title != d.Title || got.Body != d.Body || got.Font != d.Font || got.ExcerptAfter != d.ExcerptAfter || got.Revision != d.Revision+1 || got.UpdatedAt.Before(d.UpdatedAt) {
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
	selectHomeNote(w, desktop, revised)
	original := excerptResponse{Code: d.Code, Title: d.Title, Body: d.Body, Font: d.Font, PublishedAt: published.PublishedAt}
	for _, headers := range []map[string]string{nil, phone} {
		got := noteRequest[publicResponse](w, "GET", public, nil, headers, 200)
		feed := noteRequest[feedResponse](w, "GET", notesPath, nil, headers, 200)
		if got != (publicResponse{excerptResponse: original}) || feed.Featured == nil || *feed.Featured != original || feed.Truncated || feed.Archive == nil || len(feed.Archive) != 0 {
			t.Fatal("private changes leaked into public text")
		}
	}
	updated := changePublication(w, desktop, revised, "publish")
	got := noteRequest[publicResponse](w, "GET", public, nil, nil, 200)
	original.Title, original.Body = revised.Title, revised.Body
	if updated.State != "published" || updated.PublishedAt != published.PublishedAt || got != (publicResponse{excerptResponse: original}) {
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
	for _, font := range []any{nil, "", "WenKai", "serif", 1} {
		text := map[string]any{"title": "", "body": "正文", "font": font}
		w.request("POST", draftsPath, text, owner, 400)
		text["revision"] = d.Revision
		w.request("PUT", path, text, owner, 400)
	}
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
	for i, tc := range []struct {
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
		if i == 0 {
			selectHomeNote(w, owner, d)
		}
		feed := noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
		if feed.Featured == nil || feed.Featured.Body != tc.want || feed.Truncated != tc.truncated {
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
	selectHomeNote(w, owner, latest)
	edited := updateDraft(w, owner, old, "私下改过的标题", "尚未确认的正文")
	items := noteRequest[[]noteListing](w, "GET", draftsPath, nil, owner, 200)
	if len(items) != 3 || items[0].Code != old.Code || items[0].Label != edited.Title || items[0].State != "revised" || items[1].Code != latest.Code || items[2].Code != middle.Code {
		t.Fatal("workspace did not sort by last edit")
	}
	feed := noteRequest[feedResponse](w, "GET", notesPath, nil, owner, 200)
	if feed.Featured == nil || feed.Featured.Code != latest.Code || len(feed.Archive) != 2 || feed.Archive[0].Code != middle.Code || feed.Archive[0].Label != "一辆蓝色的车" || feed.Archive[1].Code != old.Code || feed.Archive[1].PublishedAt != old.PublishedAt {
		t.Fatal("public index lost order or exposed a private label")
	}
	opening, clipped := strings.CutSuffix(feed.Archive[1].Label, "…")
	if !clipped || opening == "" || !strings.HasPrefix(old.Body, opening) || len(opening) >= len(strings.Repeat("潮", 70)) {
		t.Fatal("untitled index entry did not abbreviate the public first line")
	}
	updated := changePublication(w, owner, edited, "publish")
	feed = noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if feed.Featured == nil || feed.Featured.Code != latest.Code || len(feed.Archive) != 2 || feed.Archive[1].Label != edited.Title || feed.Archive[1].PublishedAt != old.PublishedAt {
		t.Fatal("republishing a revision should keep the original position")
	}
	withdrawn := changePublication(w, owner, updated, "withdraw")
	w.request("GET", notesPath+"/"+old.Code, nil, nil, 404)
	again := changePublication(w, owner, withdrawn, "publish")
	feed = noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if !again.PublishedAt.After(latest.PublishedAt) || feed.Featured == nil || feed.Featured.Code != latest.Code || feed.Featured.PublishedAt != latest.PublishedAt || len(feed.Archive) != 2 || feed.Archive[0].Code != old.Code || feed.Archive[0].PublishedAt != again.PublishedAt || feed.Archive[1].Code != middle.Code {
		t.Fatal("republishing after withdrawal must move the same URL to the front of the archive without replacing the home note")
	}
}

func expectDocument(t *testing.T, got *jsontext.Value, want jsontext.Value) {
	t.Helper()
	want = want.Clone()
	if got == nil || got.Canonicalize() != nil || want.Canonicalize() != nil || !bytes.Equal(*got, want) {
		t.Fatalf("lost or changed document: got %s, want %s", got, want)
	}
}

func TestNotesDocumentPublication(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	doc := jsontext.Value(`{"type":"doc","content":[
		{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"纸船"}]},
		{"type":"paragraph"},
		{"type":"paragraph","content":[
			{"type":"text","text":"沿着","marks":[{"type":"bold"},{"type":"italic"},{"type":"underline"},{"type":"highlight"}]},
			{"type":"text","text":"小河","marks":[{"type":"link","attrs":{"href":"https://example.test/river","target":"_blank","rel":"noopener noreferrer nofollow","class":null,"title":null}}]},
			{"type":"hardBreak"},{"type":"text","text":"漂流","marks":[{"type":"strike"}]},{"type":"inlineMath","attrs":{"latex":"x^2"}}
		]},
		{"type":"blockquote","content":[{"type":"paragraph","content":[{"type":"text","text":"晚风","marks":[{"type":"code"}]}]}]},
		{"type":"horizontalRule"},
		{"type":"orderedList","attrs":{"start":2,"type":null},"content":[{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"起航"}]}]}]},
		{"type":"taskList","content":[{"type":"taskItem","attrs":{"checked":false},"content":[{"type":"paragraph","content":[{"type":"text","text":"靠岸"}]}]}]},
		{"type":"table","content":[{"type":"tableRow","content":[{"type":"tableHeader","attrs":{"colspan":1,"rowspan":1,"colwidth":null,"align":null},"content":[{"type":"paragraph","content":[{"type":"text","text":"港口"}]}]},{"type":"tableCell","attrs":{"colspan":1,"rowspan":1,"colwidth":null,"align":"center"},"content":[{"type":"paragraph","content":[{"type":"text","text":"码头"}]}]}]}]},
		{"type":"codeBlock","attrs":{"language":null},"content":[{"type":"text","text":"a\nb"}]},
		{"type":"blockMath","attrs":{"latex":"y=2"}}
	]}`)
	d := noteRequest[draftResponse](w, "POST", draftsPath, map[string]any{"title": "", "document": doc, "font": "huiwen"}, owner, 201)
	if d.Font != "huiwen" {
		t.Fatalf("new document font = %q, want huiwen", d.Font)
	}
	expectDocument(t, d.Document, doc)
	if d.Body != "纸船\n\n\n\n沿着小河\n漂流x^2\n\n晚风\n\n起航\n\n靠岸\n\n港口\n\n码头\n\na\nb\n\ny=2" {
		t.Fatalf("lost block boundaries or inline content: %q", d.Body)
	}
	if list := noteRequest[[]noteListing](w, "GET", draftsPath, nil, owner, 200); len(list) != 1 || list[0].Label != "纸船" {
		t.Fatal("untitled document lost its opening line")
	}
	d = changePublication(w, owner, d, "publish")
	selectHomeNote(w, owner, d)
	opening := strings.Repeat("潮", 360)
	marked := func(text string) jsontext.Value {
		return jsontext.Value(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"` + text + `"}]}]}`)
	}
	second := marked(opening + "只在单篇出现")
	d = noteRequest[draftResponse](w, "PUT", draftsPath+"/"+d.Code, map[string]any{"revision": d.Revision, "title": "", "document": second}, owner, 200)
	short := noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if short.Featured == nil || short.Truncated || short.Featured.Font != "huiwen" {
		t.Fatal("short publication unexpectedly missing, truncated or missing its font")
	}
	expectDocument(t, short.Featured.Document, doc)
	expectDocument(t, noteRequest[publicResponse](w, "GET", notesPath+"/"+d.Code, nil, owner, 200).Document, doc)
	saved := noteRequest[draftResponse](w, "GET", draftsPath+"/"+d.Code, nil, owner, 200)
	if d.Font != "huiwen" || saved.Font != "huiwen" {
		t.Fatal("saving a document without font lost the selected font")
	}
	expectDocument(t, saved.Document, second)
	preview := noteRequest[previewResponse](w, "POST", draftsPath+"/preview", map[string]any{"title": "", "document": second}, owner, 200)
	if !preview.Truncated || preview.Body != opening {
		t.Fatal("automatic preview did not cut the first long paragraph")
	}
	expectDocument(t, preview.Document, marked(opening))
	changePublication(w, owner, d, "publish")
	feed := noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if feed.Featured == nil || feed.Truncated != preview.Truncated || feed.Featured.Body != preview.Body {
		t.Fatal("published automatic excerpt differs from preview")
	}
	expectDocument(t, feed.Featured.Document, *preview.Document)
	expectDocument(t, noteRequest[publicResponse](w, "GET", notesPath+"/"+d.Code, nil, nil, 200).Document, second)
}

func TestNotesDocumentValidation(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	formula := jsontext.Value(`{"type":"doc","content":[{"type":"blockMath","attrs":{"latex":"s=vt"}}]}`)
	for _, body := range []map[string]any{
		{"title": "", "body": "另一个正文", "document": formula},
		{"title": "", "body": nil, "document": formula},
		{"title": "", "body": "正文", "document": nil},
		{"title": "题", "document": nil},
		{"title": "题", "document": map[string]any{"type": "doc", "content": []any{}}},
		{"title": "题", "document": map[string]any{"type": "doc", "content": nil}},
	} {
		w.request("POST", draftsPath, body, owner, 400)
	}
	empty := jsontext.Value(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"hardBreak"}]},{"type":"horizontalRule"},{"type":"paragraph"}]}`)
	w.request("POST", draftsPath, map[string]any{"title": "", "document": empty}, owner, 400)
	d := noteRequest[draftResponse](w, "POST", draftsPath, map[string]any{"title": "只有标题", "document": empty}, owner, 201)
	path := draftsPath + "/" + d.Code
	w.request("POST", path+"/publish", map[string]int{"revision": 1}, owner, 400)
	deep := strings.Repeat(`{"type":"blockquote","content":[`, 40) + `{"type":"paragraph"}` + strings.Repeat(`]}`, 40)
	for _, block := range []string{
		`null`, `{"type":"doc"}`, `{"type":"script"}`, `{"type":"text","text":"脱离段落"}`,
		`{"type":"paragraph","attrs":null}`, `{"type":"paragraph","content":null}`, `{"type":"paragraph","text":null}`,
		`{"type":"paragraph","unknown":null}`, `{"type":"paragraph","marks":[]}`, `{"type":"paragraph","attrs":{"onclick":"x"}}`,
		`{"type":"heading","attrs":{"level":1}}`, `{"type":"heading","attrs":{"level":2,"style":"color:red"}}`,
		`{"type":"paragraph","content":[{"type":"paragraph"}]}`, `{"type":"paragraph","content":[{"type":"text","text":""}]}`,
		`{"type":"paragraph","content":[{"type":"text","text":"\u0000"}]}`, `{"type":"paragraph","content":[{"type":"text","text":"` + strings.Repeat("风", 50001) + `"}]}`,
		`{"type":"blockquote"}`, `{"type":"orderedList","attrs":{"start":1.5},"content":[{"type":"listItem","content":[{"type":"paragraph"}]}]}`,
		`{"type":"bulletList","content":[{"type":"paragraph"}]}`, `{"type":"taskList","content":[{"type":"taskItem","attrs":{"checked":null},"content":[{"type":"paragraph"}]}]}`,
		`{"type":"table","content":[{"type":"tableRow","content":[{"type":"tableCell","attrs":{"colwidth":[400]},"content":[{"type":"paragraph"}]}]}]}`,
		`{"type":"table","content":[{"type":"tableRow","content":[{"type":"tableCell","attrs":{"rowspan":2},"content":[{"type":"paragraph"}]}]}]}`,
		`{"type":"codeBlock","attrs":{"language":"html class=bad"}}`, `{"type":"codeBlock","content":[{"type":"hardBreak"}]}`,
		`{"type":"blockMath","attrs":{"latex":" "}}`, `{"type":"image","attrs":{"src":"https://example.test/photo.jpg"}}`,
		`{"type":"image","attrs":{"src":"data:image/png;base64,AAAA"}}`, deep,
	} {
		doc := jsontext.Value(`{"type":"doc","content":[` + block + `]}`)
		w.request("PUT", path, map[string]any{"revision": 1, "title": "题", "document": doc}, owner, 400)
	}
	for _, marks := range []string{
		`null`, `[null]`, `[{"type":"unknown"}]`, `[{"type":"bold","attrs":null}]`, `[{"type":"bold"},{"type":"bold"}]`,
		`[{"type":"highlight","attrs":{"color":"red"}}]`, `[{"type":"code"},{"type":"italic"}]`,
		`[{"type":"link","attrs":{"href":"javascript:alert(1)"}}]`, `[{"type":"link","attrs":{"href":"//example.test"}}]`,
		`[{"type":"link","attrs":{"href":"https://example.test","target":"frame"}}]`, `[{"type":"link","attrs":{"href":"https://example.test","class":"overlay"}}]`,
		`[{"type":"link","attrs":{"href":"https://example.test","rel":"opener"}}]`, `[{"type":"link","attrs":{"href":"mailto:demo@example.test","onload":null}}]`,
	} {
		doc := jsontext.Value(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"文字","marks":` + marks + `}]}]}`)
		w.request("PUT", path, map[string]any{"revision": 1, "title": "题", "document": doc}, owner, 400)
	}
	d = noteRequest[draftResponse](w, "PUT", path, map[string]any{"revision": 1, "title": "", "document": formula}, owner, 200)
	if d.Body != "s=vt" {
		t.Fatal("formula alone must provide a publishable body")
	}
	changePublication(w, owner, d, "publish")
}

func TestNotesNestedListsAndMergedTable(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	doc := jsontext.Value(`{"type":"doc","content":[
		{"type":"heading","attrs":{"level":3},"content":[{"type":"text","text":"工作安排"}]},
		{"type":"bulletList","content":[{"type":"listItem","content":[
			{"type":"paragraph","content":[{"type":"text","text":"联系","marks":[{"type":"link","attrs":{"href":"mailto:demo@example.test","title":"收件人"}}]}]},
			{"type":"taskList","content":[{"type":"taskItem","attrs":{"checked":true},"content":[
				{"type":"paragraph","content":[{"type":"text","text":"发信"}]},
				{"type":"taskList","content":[{"type":"taskItem","attrs":{"checked":false},"content":[{"type":"paragraph","content":[{"type":"text","text":"收信"}]}]}]}
			]}]}
		]}]},
		{"type":"table","content":[
			{"type":"tableRow","content":[
				{"type":"tableHeader","attrs":{"rowspan":2,"align":"left"},"content":[{"type":"paragraph"}]},
				{"type":"tableCell","attrs":{"colspan":2,"align":"right"},"content":[{"type":"paragraph"}]}
			]},
			{"type":"tableRow","content":[{"type":"tableCell","content":[{"type":"paragraph"}]},{"type":"tableCell","content":[{"type":"paragraph"}]}]}
		]}
	]}`)
	d := noteRequest[draftResponse](w, "POST", draftsPath, map[string]any{"title": "", "document": doc}, owner, 201)
	changePublication(w, owner, d, "publish")
	p := noteRequest[publicResponse](w, "GET", notesPath+"/"+d.Code, nil, nil, 200)
	if !strings.HasPrefix(p.Body, "工作安排\n\n联系\n\n发信\n\n收信") {
		t.Fatalf("lost nested text: %q", p.Body)
	}
	expectDocument(t, p.Document, doc)
}

func TestNotesMigrateVersionFive(t *testing.T) {
	database, provider := migrationDatabase(t, 5)
	const code = "oldnote12345"
	const privateText = "**尚未公开**\r\n\r\n# 这是原文\n保留换行"
	const publicText = "[链接](https://example.test)\n\n<em>旧稿</em>"
	if _, err := database.Exec(`INSERT INTO notes(code,title,body,revision,updated_at,published_title,published_body,published_at,published_revision)
		VALUES(?, '旧草稿', ?, 9, 2000, '旧公开稿', ?, 1000, 6)`, code, privateText, publicText); err != nil {
		t.Fatal(err)
	}
	w := migrateWorkspace(t, database, provider)
	owner := w.unlock()
	path, public := draftsPath+"/"+code, notesPath+"/"+code
	d := noteRequest[draftResponse](w, "GET", path, nil, owner, 200)
	if d.Body != privateText || d.Document != nil || d.Font != "default" || d.ExcerptAfter != 0 || d.Title != "旧草稿" || d.State != "revised" || d.Revision != 9 || d.PublishedAt.UnixMilli() != 1000 {
		t.Fatal("migration changed the legacy draft or revision")
	}
	selectHomeNote(w, owner, d)
	for _, url := range []string{path, public, notesPath} {
		if _, raw := w.request("GET", url, nil, owner, 200); bytes.Contains(raw, []byte(`"document"`)) {
			t.Fatal("legacy text unexpectedly acquired a document field")
		}
	}
	doc := jsontext.Value(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"第一行"},{"type":"hardBreak"},{"type":"text","text":"第二行"}]},{"type":"paragraph","content":[{"type":"text","text":"另起一段"}]}]}`)
	w.request("PUT", path, map[string]any{"revision": 6, "title": "", "document": doc}, owner, 409)
	d = noteRequest[draftResponse](w, "PUT", path, map[string]any{"revision": 9, "title": "", "document": doc}, owner, 200)
	if d.Revision != 10 || d.Body != "第一行\n第二行\n\n另起一段" {
		t.Fatalf("lost revision or paragraph boundaries after the first edit: %q", d.Body)
	}
	if p := noteRequest[publicResponse](w, "GET", public, nil, nil, 200); p.Body != publicText || p.Title != "旧公开稿" || p.Font != "default" || p.Document != nil {
		t.Fatal("editing a migrated draft changed its original publication")
	}
	changePublication(w, owner, d, "publish")
	p := noteRequest[publicResponse](w, "GET", public, nil, nil, 200)
	if p.PublishedAt.UnixMilli() != 1000 || p.Body != d.Body {
		t.Fatal("editing lost the original publication date or the new text")
	}
	expectDocument(t, p.Document, doc)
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
