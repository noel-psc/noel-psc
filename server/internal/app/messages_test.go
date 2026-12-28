package app

import (
	"bytes"
	"encoding/json/jsontext"
	"io"
	"log/slog"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/config"
)

const (
	guestbookPath = "/api/v1/guestbook"
	inboxPath     = "/api/v1/workspace/messages"
)

type publicEntry struct {
	ID        int64     `json:"id"`
	Nickname  string    `json:"nickname"`
	Body      string    `json:"body"`
	Reply     string    `json:"reply"`
	CreatedAt time.Time `json:"createdAt"`
}

type inboxEntry struct {
	publicEntry
	Status    string  `json:"status"`
	Email     string  `json:"email"`
	Private   bool    `json:"private"`
	Revision  int64   `json:"revision"`
	NoteCode  string  `json:"noteCode"`
	NoteTitle *string `json:"noteTitle"`
	NoteOpen  *bool   `json:"noteOpen"`
}

func (e inboxEntry) path() string { return inboxPath + "/" + strconv.FormatInt(e.ID, 10) }

type inboxPage struct {
	Items      []inboxEntry `json:"items"`
	NextBefore int64        `json:"nextBefore"`
}

type threadPage struct {
	Enabled    bool          `json:"enabled"`
	Items      []publicEntry `json:"items"`
	NextBefore int64         `json:"nextBefore"`
}

func inbox(w *workspaceTest, owner map[string]string, status string) []inboxEntry {
	w.t.Helper()
	page := noteRequest[inboxPage](w, "GET", inboxPath+"?status="+status, nil, owner, 200)
	if page.Items == nil {
		w.t.Fatal("missing inbox items")
	}
	for _, item := range page.Items {
		if item.Status != status || item.ID < 1 || item.CreatedAt.IsZero() {
			w.t.Fatal("invalid entry or wrong moderation queue")
		}
	}
	return page.Items
}

func checkThread(w *workspaceTest, path string, enabled bool, want ...publicEntry) {
	w.t.Helper()
	page := noteRequest[threadPage](w, "GET", path, nil, nil, 200)
	if page.Enabled != enabled || page.Items == nil || len(page.Items) != len(want) || page.NextBefore != 0 {
		w.t.Fatalf("unexpected thread at %s: enabled=%t, entries=%d", path, page.Enabled, len(page.Items))
	}
	for i, item := range page.Items {
		if item != want[i] {
			w.t.Fatalf("unexpected public entry at position %d", i)
		}
	}
}

func moderate(w *workspaceTest, owner map[string]string, item inboxEntry, status, reply string, want int) {
	w.t.Helper()
	w.request("PUT", item.path(), map[string]any{"revision": item.Revision, "status": status, "reply": reply}, owner, want)
}

func TestMessagesGuestbookPrivacy(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	checkThread(w, guestbookPath, true)
	const text = "<b>第一行</b>\n[第二行](https://example.org)"
	const email = "reader+notes@example.org"
	resp, raw := w.request("POST", guestbookPath, map[string]any{"body": text, "nickname": "　小林 ", "email": email}, nil, 202)
	if len(raw) != 0 || resp.Header.Get("Location") != "" || len(resp.Cookies()) != 0 {
		t.Fatal("submission echoed data, redirected or created a reader identity")
	}
	w.request("POST", guestbookPath, map[string]any{"body": "仅站长可见", "private": true}, nil, 202)
	checkThread(w, guestbookPath, true)
	pending := inbox(w, owner, "pending")
	if len(pending) != 2 {
		t.Fatal("expected both submissions in the queue")
	}
	private, entry := pending[0], pending[1]
	if !private.Private || private.Nickname != "" || private.Email != "" || private.Body != "仅站长可见" || private.Revision != 1 {
		t.Fatal("private anonymous submission changed")
	}
	if entry.Private || entry.Nickname != "小林" || entry.Body != text || entry.Email != email || entry.Revision != 1 || entry.NoteCode != "" || entry.NoteOpen != nil || entry.NoteTitle != nil {
		t.Fatal("guestbook identity, contact, text or attribution changed")
	}
	moderate(w, owner, private, "published", "", 400)
	moderate(w, owner, private, "hidden", "站内回复", 400)
	moderate(w, owner, private, "hidden", "", 204)
	private = inbox(w, owner, "hidden")[0]
	moderate(w, owner, private, "published", "", 400)
	moderate(w, owner, entry, "published", "第一版回复", 204)
	entry.Reply = "第一版回复"
	checkThread(w, guestbookPath, true, entry.publicEntry)
	if len(inbox(w, owner, "pending")) != 0 {
		t.Fatal("moderated entries still pending")
	}
	moderate(w, owner, entry, "hidden", "", 409)
	w.request("DELETE", entry.path(), map[string]int64{"revision": entry.Revision}, owner, 409)
	entry = inbox(w, owner, "published")[0]
	if entry.Revision != 2 || entry.Email != email || entry.Reply != "第一版回复" {
		t.Fatal("stale update changed the published entry")
	}
	moderate(w, owner, entry, "published", "改过的回复", 204)
	entry.Reply = "改过的回复"
	entry.Revision++
	checkThread(w, guestbookPath, true, entry.publicEntry)
	moderate(w, owner, entry, "hidden", entry.Reply, 204)
	checkThread(w, guestbookPath, true)
	entry.Revision++
	moderate(w, owner, entry, "published", "", 204)
	entry.Reply = ""
	entry.Revision++
	checkThread(w, guestbookPath, true, entry.publicEntry)
	for _, item := range []inboxEntry{entry, private} {
		w.request("DELETE", item.path(), map[string]int64{"revision": item.Revision}, owner, 204)
		w.request("DELETE", item.path(), map[string]int64{"revision": item.Revision}, owner, 404)
		moderate(w, owner, item, "hidden", "", 404)
	}
	checkThread(w, guestbookPath, true)
	if len(inbox(w, owner, "published"))+len(inbox(w, owner, "hidden")) != 0 {
		t.Fatal("deleted message remained in inbox")
	}
}

type commentSettings struct {
	Enabled  bool  `json:"enabled"`
	Revision int64 `json:"revision"`
}

func TestMessagesNoteLifecycle(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	d := createDraft(w, owner, "公开标题", "正文")
	other := changePublication(w, owner, createDraft(w, owner, "", "另一篇"), "publish")
	settings := draftsPath + "/" + d.Code + "/comments"
	comments := notesPath + "/" + d.Code + "/comments"
	otherComments := notesPath + "/" + other.Code + "/comments"
	post := map[string]string{"body": "文章留言", "email": "note@example.org"}
	set := func(enabled bool, revision int64) {
		t.Helper()
		got := noteRequest[commentSettings](w, "PUT", settings, commentSettings{enabled, revision}, owner, 200)
		if got != (commentSettings{enabled, revision + 1}) {
			t.Fatal("wrong comment settings or revision")
		}
	}
	if got := noteRequest[commentSettings](w, "GET", settings, nil, owner, 200); got != (commentSettings{false, 1}) {
		t.Fatal("a new draft accepted comments by default")
	}
	set(true, 1)
	w.request("PUT", settings, commentSettings{false, 1}, owner, 409)
	for _, path := range []string{comments, notesPath + "/missing00000/comments"} {
		w.request("GET", path, nil, owner, 404)
		w.request("POST", path, post, nil, 404)
	}
	w.request("GET", draftsPath+"/missing00000/comments", nil, owner, 404)
	w.request("PUT", draftsPath+"/missing00000/comments", commentSettings{true, 1}, owner, 404)
	d = changePublication(w, owner, d, "publish")
	checkThread(w, comments, true)
	checkThread(w, otherComments, false)
	w.request("POST", otherComments, post, nil, 404)
	d = updateDraft(w, owner, d, "未发布标题", "未发布修改")
	w.request("POST", comments, post, nil, 202)
	w.request("POST", guestbookPath, map[string]string{"body": "全站留言"}, nil, 202)
	pending := inbox(w, owner, "pending")
	if len(pending) != 2 {
		t.Fatal("closed, missing or unpublished article received comments")
	}
	board, article := pending[0], pending[1]
	if article.NoteCode != d.Code || article.NoteTitle == nil || *article.NoteTitle != "公开标题" || article.NoteOpen == nil || !*article.NoteOpen || article.Email != post["email"] {
		t.Fatal("comment attributed to a draft instead of the publication")
	}
	moderate(w, owner, board, "published", "", 204)
	moderate(w, owner, article, "published", "文章回复", 204)
	article.Reply = "文章回复"
	checkThread(w, guestbookPath, true, board.publicEntry)
	checkThread(w, comments, true, article.publicEntry)
	w.request("PUT", draftsPath+"/"+other.Code+"/comments", commentSettings{true, 1}, owner, 200)
	checkThread(w, otherComments, true)
	set(false, 2)
	w.request("POST", comments, post, nil, 404)
	checkThread(w, comments, false)
	checkThread(w, guestbookPath, true, board.publicEntry)
	if closed := inbox(w, owner, "published")[1]; closed.NoteOpen == nil || *closed.NoteOpen || closed.Reply != article.Reply {
		t.Fatal("closing comments lost the reply or left the article open")
	}
	set(true, 3)
	checkThread(w, comments, true, article.publicEntry)
	if current := noteRequest[draftResponse](w, "GET", draftsPath+"/"+d.Code, nil, owner, 200); current != d {
		t.Fatal("comment changes modified the draft or publication")
	}
	d = changePublication(w, owner, d, "withdraw")
	w.request("GET", comments, nil, nil, 404)
	w.request("POST", comments, post, nil, 404)
	if withdrawn := inbox(w, owner, "published")[1]; withdrawn.NoteOpen == nil || *withdrawn.NoteOpen || withdrawn.NoteTitle == nil || *withdrawn.NoteTitle != "" {
		t.Fatal("withdrawn article appeared published in the inbox")
	}
	d = changePublication(w, owner, d, "publish")
	checkThread(w, comments, true, article.publicEntry)
	w.request("POST", comments, map[string]any{"body": "私密留言", "private": true}, nil, 202)
	d = changePublication(w, owner, d, "withdraw")
	w.request("DELETE", draftsPath+"/"+d.Code, map[string]int64{"revision": d.Revision}, owner, 204)
	w.request("GET", settings, nil, owner, 404)
	if remaining := inbox(w, owner, "published"); len(remaining) != 1 || remaining[0].ID != board.ID || len(inbox(w, owner, "pending")) != 0 {
		t.Fatal("deleting the draft failed to remove only its own messages")
	}
	checkThread(w, guestbookPath, true, board.publicEntry)
}

func TestMessagesOwnerIsolation(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	d := createDraft(w, owner, "", "私下整理")
	settings := draftsPath + "/" + d.Code + "/comments"
	post := map[string]string{"body": "仅待审核", "email": "contact@example.org"}
	w.request("POST", guestbookPath, post, nil, 202)
	entry := inbox(w, owner, "pending")[0]
	list := inboxPath + "?status=pending"
	_, token := noteTestRoom(w, nil, map[string]any{"mode": "link"})
	badOrigin := map[string]string{"Cookie": owner["Cookie"], "Origin": "https://other.example"}
	for _, headers := range []map[string]string{badOrigin, {"Cookie": owner["Cookie"], "Sec-Fetch-Site": "cross-site"}} {
		w.request("POST", guestbookPath, post, headers, 403)
		w.request("POST", notesPath+"/"+d.Code+"/comments", post, headers, 403)
		w.request("PUT", settings, commentSettings{true, 1}, headers, 403)
		moderate(w, headers, entry, "published", "", 403)
		w.request("DELETE", entry.path(), map[string]int{"revision": 1}, headers, 403)
		w.request("GET", list, nil, headers, 403)
		w.request("GET", settings, nil, headers, 403)
	}
	// Revoke the cookie after the request has authenticated but while the body is arriving.
	body := io.MultiReader(onUploadRead(func() {
		w.request("DELETE", ownerPath, nil, owner, 204)
	}), strings.NewReader(`{"status":"published","reply":"过期回复","revision":1}`))
	req := httptest.NewRequestWithContext(t.Context(), "PUT", siteOrigin+entry.path(), body)
	req.Header.Set("Cookie", owner["Cookie"])
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	w.app.Handler().ServeHTTP(rec, req)
	if rec.Code != 401 {
		t.Fatalf("moderation completed after lock: %d", rec.Code)
	}
	for _, headers := range []map[string]string{nil, owner, {"X-Manage-Token": token}} {
		w.request("GET", list, nil, headers, 401)
		w.request("GET", settings, nil, headers, 401)
		w.request("PUT", settings, commentSettings{true, 1}, headers, 401)
		moderate(w, headers, entry, "published", "", 401)
		w.request("DELETE", entry.path(), map[string]int{"revision": 1}, headers, 401)
	}
	checkThread(w, guestbookPath, true)
	current := w.unlock()
	if got := inbox(w, current, "pending"); len(got) != 1 || got[0] != entry {
		t.Fatal("unauthorized access changed the inbox")
	}
	if got := noteRequest[commentSettings](w, "GET", settings, nil, current, 200); got != (commentSettings{false, 1}) {
		t.Fatal("unauthorized user changed the comment policy")
	}
}

func TestMessagesConcurrentModeration(t *testing.T) {
	w := workspaceServer(t)
	owners := []map[string]string{w.unlock(), w.unlock()}
	w.request("POST", guestbookPath, map[string]string{"body": "待审核"}, nil, 202)
	entry := inbox(w, owners[0], "pending")[0]
	type result struct {
		reply  string
		status int
	}
	start := make(chan struct{})
	results := make(chan result, len(owners))
	for i, reply := range []string{"甲的回复", "乙的回复"} {
		req := httptest.NewRequestWithContext(t.Context(), "PUT", siteOrigin+entry.path(), strings.NewReader(`{"status":"published","reply":"`+reply+`","revision":1}`))
		req.Header.Set("Cookie", owners[i]["Cookie"])
		req.Header.Set("Content-Type", "application/json")
		go func() {
			<-start
			rec := httptest.NewRecorder()
			w.app.Handler().ServeHTTP(rec, req)
			results <- result{reply, rec.Code}
		}()
	}
	close(start)
	a, b := <-results, <-results
	if a.status == 409 {
		a, b = b, a
	}
	if a.status != 204 || b.status != 409 {
		t.Fatalf("expected one success and one conflict: %d %d", a.status, b.status)
	}
	entry.Reply = a.reply
	checkThread(w, guestbookPath, true, entry.publicEntry)
}

func TestMessagesCloseDuringSubmission(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	d := changePublication(w, owner, createDraft(w, owner, "", "正文"), "publish")
	settings := draftsPath + "/" + d.Code + "/comments"
	w.request("PUT", settings, commentSettings{true, 1}, owner, 200)
	body := io.MultiReader(onUploadRead(func() {
		w.request("PUT", settings, commentSettings{false, 2}, owner, 200)
	}), strings.NewReader(`{"body":"迟来的留言"}`))
	req := httptest.NewRequestWithContext(t.Context(), "POST", siteOrigin+notesPath+"/"+d.Code+"/comments", body)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	w.app.Handler().ServeHTTP(rec, req)
	if rec.Code != 404 || len(inbox(w, owner, "pending")) != 0 {
		t.Fatal("submission outlived the open article")
	}
}

func TestMessagesValidateTextAndContact(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	text, name := strings.Repeat("𠀀", 1000), strings.Repeat("林", 32)
	for i, body := range []any{
		map[string]any{}, map[string]any{"body": nil}, map[string]any{"body": "\t　\n"},
		map[string]any{"body": "\u200b\ufeff"}, map[string]any{"body": "文\x00字"}, map[string]any{"body": text + "超"},
		map[string]any{"body": "文", "nickname": name + "超"}, map[string]any{"body": "文", "nickname": "甲\u2028乙"},
		map[string]any{"body": "文", "nickname": "甲\u0085乙"}, map[string]any{"body": "文", "nickname": "甲\x00乙"},
		map[string]any{"body": "文", "nickname": nil}, map[string]any{"body": "文", "email": nil},
		map[string]any{"body": "文", "private": nil}, map[string]any{"body": "文", "private": "true"},
		map[string]any{"body": "文", "status": "published"}, map[string]any{"body": "文", "reply": "代回复"},
		map[string]any{"body": "文", "noteCode": "abcdef123456"},
	} {
		resp, _ := doJSON(t, w.server.Client(), "POST", w.server.URL+guestbookPath, body, nil)
		if resp.StatusCode != 400 {
			t.Errorf("invalid message %d: status %d", i, resp.StatusCode)
		}
	}
	for i, email := range []string{
		"missing-at", "@example.org", "reader@", "reader@@example.org", "reader@-example.org", "reader@example.org/other",
		"Reader <reader@example.org>", "<reader@example.org>", "reader@example.org (Reader)", "reader@example.org,copy@example.org",
		"reader@example.org;copy@example.org", "reader@example.org\r\nBcc:copy@example.org", "reader@example.org\n",
		"reader@example.org\u2029Cc:copy@example.org", "reader@example.org?subject=abc", "reader%0d%0a@example.org",
		"reader@exam\u200bple.org", strings.Repeat("x", 245) + "@example.org",
	} {
		resp, raw := doJSON(t, w.server.Client(), "POST", w.server.URL+guestbookPath, map[string]string{"body": "私下回信", "email": email}, nil)
		if resp.StatusCode != 400 || bytes.Contains(raw, []byte("私下回信")) || bytes.Contains(raw, []byte("example.org")) || resp.Header.Get("Location") != "" {
			t.Errorf("invalid email %d was accepted or leaked: status %d", i, resp.StatusCode)
		}
	}
	for i, raw := range []string{
		`{"body":"读者","private":true,"private":false}`, `{"body":"读者","Private":true}`, `{"body":"读者"} {}`,
		`{"body":"\ud800"}`, "{\"body\":\"\xff\"}", strings.Repeat(" ", 17<<10) + `{"body":"读者"}`,
	} {
		req := httptest.NewRequestWithContext(t.Context(), "POST", siteOrigin+guestbookPath, strings.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		w.app.Handler().ServeHTTP(rec, req)
		want := 400
		if i == 5 {
			want = 413
		}
		if rec.Code != want {
			t.Errorf("ambiguous or oversized JSON %d returned %d (want %d)", i, rec.Code, want)
		}
	}
	w.request("POST", guestbookPath, map[string]string{"body": text, "nickname": name, "email": " "}, nil, 202)
	pending := inbox(w, owner, "pending")
	if len(pending) != 1 || pending[0].Nickname != name || pending[0].Body != text || pending[0].Email != "" {
		t.Fatal("invalid submission stored or Unicode text lost")
	}
	entry := pending[0]
	moderate(w, owner, entry, "pending", "", 400)
	moderate(w, owner, entry, "published", "甲\x00乙", 400)
	moderate(w, owner, entry, "published", text+"超", 400)
	for _, body := range []any{
		map[string]any{"status": "published", "revision": 1}, map[string]any{"status": "published", "revision": 1, "reply": nil},
		map[string]any{"status": "published", "revision": 0, "reply": ""}, map[string]any{"status": "published", "revision": 1, "reply": "", "private": false},
	} {
		w.request("PUT", entry.path(), body, owner, 400)
	}
	w.request("DELETE", entry.path(), map[string]any{"revision": 1, "reply": ""}, owner, 400)
	w.request("DELETE", entry.path(), map[string]int{"revision": 0}, owner, 400)
	w.request("DELETE", inboxPath+"/0", map[string]int{"revision": 1}, owner, 400)
	w.request("PUT", draftsPath+"/missing00000/comments", map[string]int{"revision": 1}, owner, 400)
	moderate(w, owner, entry, "published", text, 204)
	entry.Reply = text
	checkThread(w, guestbookPath, true, entry.publicEntry)
}

func TestMessagesKeysetPagination(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	for _, value := range []string{"", "0", "-1", "1.0", "9223372036854775808", "1&before=2"} {
		w.request("GET", guestbookPath+"?before="+value, nil, nil, 400)
		w.request("GET", inboxPath+"?status=pending&before="+value, nil, owner, 400)
	}
	for _, query := range []string{"", "?status=all", "?status=hidden&status=pending"} {
		w.request("GET", inboxPath+query, nil, owner, 400)
	}
	for i := range 21 {
		w.request("POST", guestbookPath, map[string]string{"body": strconv.Itoa(i)}, nil, 202)
	}
	list := inboxPath + "?status=pending"
	first := noteRequest[inboxPage](w, "GET", list, nil, owner, 200)
	if len(first.Items) != 20 || first.NextBefore != first.Items[19].ID || first.Items[0].Body != "20" || first.Items[19].Body != "1" {
		t.Fatal("wrong first inbox page")
	}
	w.request("POST", guestbookPath, map[string]any{"body": "后来的私密留言", "private": true}, nil, 202)
	second := noteRequest[inboxPage](w, "GET", list+"&before="+strconv.FormatInt(first.NextBefore, 10), nil, owner, 200)
	if len(second.Items) != 1 || second.NextBefore != 0 || second.Items[0].Body != "0" {
		t.Fatal("new entry moved the inbox cursor")
	}
	for _, entry := range append(first.Items, second.Items...) {
		moderate(w, owner, entry, "published", "", 204)
	}
	public := noteRequest[threadPage](w, "GET", guestbookPath, nil, owner, 200)
	if len(public.Items) != 20 || public.NextBefore != first.NextBefore {
		t.Fatal("incorrect public cursor or leaked pending entry")
	}
	for i, entry := range public.Items {
		if entry != first.Items[i].publicEntry {
			t.Fatal("publication changed guestbook submission order")
		}
	}
	checkThread(w, guestbookPath+"?before="+strconv.FormatInt(public.NextBefore, 10), true, second.Items[0].publicEntry)
}

func TestMessagesSubmissionLimitsAndPrivacy(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	d := changePublication(w, owner, createDraft(w, owner, "", "公开稿"), "publish")
	article := notesPath + "/" + d.Code + "/comments"
	w.request("PUT", draftsPath+"/"+d.Code+"/comments", commentSettings{true, 1}, owner, 200)
	var logs bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&logs, nil))
	unconfigured, err := New(w.app.db, config.Config{}, logger)
	if err != nil {
		t.Fatal(err)
	}
	const message = `{"email":"private@example.org","body":"仅供回信","private":true}`
	request := func(a *App, method, path, source, forwarded, body string, want int) {
		t.Helper()
		req := httptest.NewRequestWithContext(t.Context(), method, siteOrigin+path, strings.NewReader(body))
		req.RemoteAddr = source + ":1234"
		req.Header.Set("X-Forwarded-For", forwarded)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		a.Handler().ServeHTTP(rec, req)
		if rec.Code != want || rec.Header().Get("Location") != "" || strings.Contains(rec.Body.String(), "private@example.org") || strings.Contains(rec.Body.String(), "仅供回信") {
			t.Fatalf("%s %s: unexpected or sensitive response, status %d, want %d", method, path, rec.Code, want)
		}
	}
	for _, path := range []string{guestbookPath, article} {
		request(unconfigured, "POST", path, "192.0.2.1", "", message, 403)
	}
	if len(inbox(w, owner, "pending")) != 0 {
		t.Fatal("inbox accumulated submissions with no configured moderator")
	}
	hash, err := access.HashWorkspacePassphrase(w.secret)
	if err != nil {
		t.Fatal(err)
	}
	trusted, err := config.ParseTrustedProxies("127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	limited, err := New(w.app.db, config.Config{WorkspacePassphraseHash: hash, RateLimitRPM: 60, RateLimitBurst: 20, TrustedProxies: trusted}, logger)
	if err != nil {
		t.Fatal(err)
	}
	// Direct clients cannot rotate forwarded headers. A trusted proxy resolves
	// to the same source across both submission routes but isolates other readers.
	request(limited, "POST", guestbookPath, "192.0.2.1", "192.0.2.10", message, 202)
	request(limited, "POST", article, "192.0.2.1", "192.0.2.11", message, 202)
	request(limited, "POST", article, "127.0.0.1", "192.0.2.1", message, 202)
	request(limited, "POST", guestbookPath, "127.0.0.1", "192.0.2.1", message, 429)
	request(limited, "GET", guestbookPath, "192.0.2.1", "", "", 200)
	request(limited, "DELETE", ownerPath, "192.0.2.1", "", "", 204)
	request(limited, "POST", article, "127.0.0.1", "192.0.2.2", message, 202)
	request(limited, "POST", guestbookPath, "192.0.2.3", "", `{"private@example.org":"仅供回信"}`, 400)
	if len(inbox(w, owner, "pending")) != 4 {
		t.Fatal("rejected submissions reached the inbox")
	}
	if logs.Len() == 0 || strings.Contains(logs.String(), "private@example.org") || strings.Contains(logs.String(), "仅供回信") {
		t.Fatal("private contact or body disclosed to the access log")
	}
}

func TestMessagesMigrateVersionSix(t *testing.T) {
	database, provider := migrationDatabase(t, 6)
	const code = "historical01"
	const imageID = "abcdefghijklmnopqrstuvwx"
	const src = "/api/v1/note-images/" + imageID
	data := notePNG(t, 2)
	draft := jsontext.Value(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"编辑中"}]}]}`)
	published := imageDocument(src)
	if _, err := database.Exec(`INSERT INTO notes(code,title,body,document,revision,updated_at,published_title,published_body,published_document,published_revision,published_at)
		VALUES(?, '草稿', '编辑中', ?, 8, 2000, '旧文', '插图', ?, 7, 1000)`, code, string(draft), string(published)); err != nil {
		t.Fatal(err)
	}
	if _, err := database.Exec(`INSERT INTO note_images(id,mime,data,touched_at) VALUES(?, 'image/png', ?, 1)`, imageID, data); err != nil {
		t.Fatal(err)
	}
	if _, err := database.Exec(`INSERT INTO note_image_refs(code,published,image_id) VALUES(?, 1, ?)`, code, imageID); err != nil {
		t.Fatal(err)
	}
	w := migrateWorkspace(t, database, provider)
	owner := w.unlock()
	checkThread(w, notesPath+"/"+code+"/comments", false)
	w.request("PUT", draftsPath+"/"+code+"/comments", commentSettings{true, 1}, owner, 200)
	checkThread(w, notesPath+"/"+code+"/comments", true)
	if err := w.app.RunCleanupOnce(t.Context()); err != nil {
		t.Fatal(err)
	}
	current := noteRequest[draftResponse](w, "GET", draftsPath+"/"+code, nil, owner, 200)
	public := noteRequest[publicResponse](w, "GET", notesPath+"/"+code, nil, nil, 200)
	if current.Revision != 8 || current.ExcerptAfter != 0 || current.Title != "草稿" || current.UpdatedAt.UnixMilli() != 2000 || public.Title != "旧文" || public.PublishedAt.UnixMilli() != 1000 {
		t.Fatal("migration changed an existing draft or its public version")
	}
	expectDocument(t, current.Document, draft)
	expectDocument(t, public.Document, published)
	if resp, raw := w.request("GET", src, nil, nil, 200); resp.Header.Get("Content-Type") != "image/png" || !bytes.Equal(raw, data) {
		t.Fatal("migration lost a published image")
	}
}
