package app

import (
	"bytes"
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
	submissionsPublicPath    = "/api/v1/submissions"
	submissionsWorkspacePath = "/api/v1/workspace/submissions"
)

type submissionEntry struct {
	ID        int64     `json:"id"`
	Title     string    `json:"title"`
	Body      string    `json:"body"`
	Author    string    `json:"author"`
	Email     string    `json:"email"`
	Status    string    `json:"status"`
	NoteCode  string    `json:"noteCode"`
	NoteState string    `json:"noteState"`
	Revision  int64     `json:"revision"`
	CreatedAt time.Time `json:"createdAt"`
}

func (s submissionEntry) path() string {
	return submissionsWorkspacePath + "/" + strconv.FormatInt(s.ID, 10)
}

type submissionPage struct {
	Items      []submissionEntry `json:"items"`
	NextBefore int64             `json:"nextBefore"`
}

func listSubs(w *workspaceTest, owner map[string]string, status string) submissionPage {
	w.t.Helper()
	page := noteRequest[submissionPage](w, "GET", submissionsWorkspacePath+"?status="+status, nil, owner, 200)
	if page.Items == nil {
		w.t.Fatal("missing submission items")
	}
	return page
}

func TestNoteSubmissionsLifecycleAndSecurity(t *testing.T) {
	w := workspaceServer(t)

	// Validation & unknown member rejection.
	w.request("POST", submissionsPublicPath, map[string]any{"body": "   "}, nil, 400)
	w.request("POST", submissionsPublicPath, map[string]any{"body": strings.Repeat("a", 10001)}, nil, 400)
	w.request("POST", submissionsPublicPath, map[string]any{"body": "ok", "email": "bad email@example.com"}, nil, 400)
	w.request("POST", submissionsPublicPath, map[string]any{"body": "ok", "extra": true}, nil, 400)

	// Unauthenticated workspace read/write denied.
	w.request("GET", submissionsWorkspacePath+"?status=pending", nil, nil, 401)
	w.request("POST", submissionsWorkspacePath+"/1/accept", map[string]any{"revision": 1, "publish": true}, nil, 401)

	// Visitor submits an untitled anonymous quote with contact email.
	quote := "慢慢来，比较快。\n重要的是别停。"
	quoteEmail := "reader-quote@example.test"
	w.request("POST", submissionsPublicPath, map[string]any{
		"body":  quote,
		"email": quoteEmail,
	}, nil, 202)

	// Before review, nothing appears publicly.
	expectEmptyFeed(w, nil)

	owner := w.unlock()
	// Cross-origin GET to owner inbox is rejected because it returns emails.
	cross := map[string]string{"Cookie": owner["Cookie"], "Sec-Fetch-Site": "cross-site"}
	w.request("GET", submissionsWorkspacePath+"?status=pending", nil, cross, 403)

	pending := listSubs(w, owner, "pending")
	if len(pending.Items) != 1 {
		t.Fatalf("expected 1 pending submission, got %d", len(pending.Items))
	}
	sub1 := pending.Items[0]
	if sub1.Email != quoteEmail || sub1.Author != "" || sub1.Title != "" {
		t.Fatalf("unexpected pending submission: %#v", sub1)
	}

	// One-click publish with stale revision fails with 409.
	w.request("POST", sub1.path()+"/accept", map[string]any{"revision": 99, "publish": true}, owner, 409)
	// One-click publish succeeds and attributes anonymous submission as "匿名".
	published := noteRequest[draftResponse](w, "POST", sub1.path()+"/accept", map[string]any{"revision": sub1.Revision, "publish": true}, owner, 200)
	if published.State != "published" || published.Author != "匿名" || published.Font != "default" {
		t.Fatalf("expected published anonymous note, got %#v", published)
	}
	// Double accept fails with 409.
	w.request("POST", sub1.path()+"/accept", map[string]any{"revision": sub1.Revision + 1, "publish": true}, owner, 409)

	// Public feed and permalink include attribution and never leak email.
	feed := noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if feed.Featured != nil || feed.Truncated || len(feed.Archive) != 1 || feed.Archive[0].Code != published.Code || feed.Archive[0].Author != "匿名" {
		t.Fatalf("accepting a submission must only add it to the archive: %#v", feed)
	}
	selectHomeNote(w, owner, published)
	_, feedRaw := w.request("GET", notesPath, nil, nil, 200)
	if strings.Contains(string(feedRaw), quoteEmail) || strings.Contains(string(feedRaw), "email") {
		t.Fatalf("email leaked in public feed: %s", string(feedRaw))
	}
	pub := noteRequest[publicResponse](w, "GET", notesPath+"/"+published.Code, nil, nil, 200)
	if pub.Author != "匿名" || pub.Font != "default" || !strings.Contains(pub.Body, "慢慢来") {
		t.Fatalf("unexpected published quote: %#v", pub)
	}

	// Visitor submits a titled Markdown article with unsafe HTML/link.
	articleEmail := "writer@example.test"
	articleBody := "**你好**\n\n> 一段引用\n\n<script>alert(1)</script> [bad](javascript:alert(1)) [ok](https://example.com)"
	w.request("POST", submissionsPublicPath, map[string]any{
		"title":  "夜行散记",
		"body":   articleBody,
		"author": "青岚",
		"email":  articleEmail,
	}, nil, 202)
	sub2 := listSubs(w, owner, "pending").Items[0]

	// Import to draft: must NOT appear publicly yet.
	draft := noteRequest[draftResponse](w, "POST", sub2.path()+"/accept", map[string]any{"revision": sub2.Revision, "publish": false}, owner, 200)
	if draft.State != "draft" || draft.Author != "青岚" || draft.Font != "default" {
		t.Fatalf("expected draft attributed to 青岚, got %#v", draft)
	}
	w.request("GET", notesPath+"/"+draft.Code, nil, nil, 404)

	// Editing author in draft updates author without touching public feed.
	updatedDraft := noteRequest[draftResponse](w, "PUT", draftsPath+"/"+draft.Code, map[string]any{
		"revision": draft.Revision,
		"title":    draft.Title,
		"author":   "青岚子",
		"document": *draft.Document,
	}, owner, 200)
	if updatedDraft.Author != "青岚子" {
		t.Fatalf("expected updated author, got %#v", updatedDraft)
	}
	// Saving without author preserves existing author.
	preserved := noteRequest[draftResponse](w, "PUT", draftsPath+"/"+draft.Code, map[string]any{
		"revision": updatedDraft.Revision,
		"title":    updatedDraft.Title,
		"document": *updatedDraft.Document,
	}, owner, 200)
	if preserved.Author != "青岚子" {
		t.Fatalf("omitting author must preserve existing author, got %#v", preserved)
	}

	// Verify unsafe link / script neutralization in document JSON.
	docStr := string(*preserved.Document)
	if strings.Contains(docStr, `"href":"javascript:`) {
		t.Fatalf("expected javascript: link removed from marks, got %s", docStr)
	}
	if !strings.Contains(docStr, `"href":"https://example.com"`) {
		t.Fatalf("expected safe link preserved, got %s", docStr)
	}

	// Publishing an edited submission leaves the selected anonymous quote in place.
	changePublication(w, owner, preserved, "publish")
	feed = noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if feed.Featured == nil || feed.Featured.Code != published.Code || feed.Featured.Author != "匿名" || len(feed.Archive) != 1 || feed.Archive[0].Code != draft.Code || feed.Archive[0].Author != "青岚子" {
		t.Fatalf("unexpected mixed feed: %#v", feed)
	}

	// Archive and accept an archived submission.
	w.request("POST", submissionsPublicPath, map[string]any{"body": "先存着的一句话。"}, nil, 202)
	sub3 := listSubs(w, owner, "pending").Items[0]
	w.request("PUT", sub3.path(), map[string]any{"status": "archived", "revision": sub3.Revision}, owner, 204)
	archived := listSubs(w, owner, "archived")
	if len(archived.Items) != 1 || archived.Items[0].ID != sub3.ID {
		t.Fatalf("expected archived submission, got %#v", archived)
	}
	w.request("PUT", sub3.path(), map[string]any{"status": "archived", "revision": sub3.Revision + 1}, owner, 409)
	acceptedFromArchive := noteRequest[draftResponse](w, "POST", sub3.path()+"/accept", map[string]any{"revision": sub3.Revision + 1, "publish": false}, owner, 200)
	if acceptedFromArchive.State != "draft" {
		t.Fatalf("expected draft accepted from archive, got %#v", acceptedFromArchive)
	}

	// Direct publication also leaves an existing selection alone.
	w.request("POST", submissionsPublicPath, map[string]string{"body": "又收到一封信。"}, nil, 202)
	letter := listSubs(w, owner, "pending").Items[0]
	direct := noteRequest[draftResponse](w, "POST", letter.path()+"/accept", map[string]any{"revision": letter.Revision, "publish": true}, owner, 200)
	feed = noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if feed.Featured == nil || feed.Featured.Code != published.Code || len(feed.Archive) != 2 || (feed.Archive[0].Code != direct.Code && feed.Archive[1].Code != direct.Code) {
		t.Fatalf("direct publication replaced the home note or lost the submission: %#v", feed)
	}

	// Delete accepted submission record: linked published note must remain intact.
	accepted := listSubs(w, owner, "accepted")
	var sub1Accepted submissionEntry
	for _, item := range accepted.Items {
		if item.ID == sub1.ID {
			sub1Accepted = item
		}
	}
	if sub1Accepted.ID == 0 || sub1Accepted.NoteState != "published" {
		t.Fatalf("expected sub1 in accepted list as published, got %#v", accepted.Items)
	}
	w.request("DELETE", sub1Accepted.path(), map[string]any{"revision": sub1Accepted.Revision}, owner, 204)
	stillPublished := noteRequest[publicResponse](w, "GET", notesPath+"/"+published.Code, nil, nil, 200)
	if stillPublished.Author != "匿名" {
		t.Fatalf("deleting submission record must not delete published note: %#v", stillPublished)
	}

	// Withdrawing clears published author publicly.
	noteRequest[draftResponse](w, "POST", draftsPath+"/"+published.Code+"/withdraw", map[string]any{"revision": published.Revision}, owner, 200)
	w.request("GET", notesPath+"/"+published.Code, nil, nil, 404)

	// Missing ID returns 404.
	w.request("DELETE", submissionsWorkspacePath+"/99999", map[string]any{"revision": 1}, owner, 404)

	// Pagination check.
	for i := range 22 {
		w.request("POST", submissionsPublicPath, map[string]any{"body": "投稿 " + strconv.Itoa(i)}, nil, 202)
	}
	firstPage := listSubs(w, owner, "pending")
	if len(firstPage.Items) != 20 || firstPage.NextBefore == 0 {
		t.Fatalf("expected 20 items and nextBefore, got len=%d next=%d", len(firstPage.Items), firstPage.NextBefore)
	}
	secondPage := noteRequest[submissionPage](w, "GET", submissionsWorkspacePath+"?status=pending&before="+strconv.FormatInt(firstPage.NextBefore, 10), nil, owner, 200)
	if len(secondPage.Items) != 2 || secondPage.NextBefore != 0 {
		t.Fatalf("expected 2 items on second page, got len=%d next=%d", len(secondPage.Items), secondPage.NextBefore)
	}
}

func TestNoteSubmissionsUnconfiguredAndRateLimited(t *testing.T) {
	w := workspaceServer(t)
	unconfigured, err := New(w.app.db, config.Config{}, slog.New(slog.NewJSONHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(unconfigured.Handler())
	t.Cleanup(srv.Close)
	resp, err := srv.Client().Post(srv.URL+submissionsPublicPath, "application/json", bytes.NewBufferString(`{"body":"hi"}`))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 403 {
		t.Fatalf("expected 403 when unconfigured, got %d", resp.StatusCode)
	}

	hash, err := access.HashWorkspacePassphrase(w.secret)
	if err != nil {
		t.Fatal(err)
	}
	limited, err := New(w.app.db, config.Config{WorkspacePassphraseHash: hash, RateLimitRPM: 60, RateLimitBurst: 60}, slog.New(slog.NewJSONHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	srv2 := httptest.NewServer(limited.Handler())
	t.Cleanup(srv2.Close)
	var lastStatus int
	for range 4 {
		r, err := srv2.Client().Post(srv2.URL+submissionsPublicPath, "application/json", bytes.NewBufferString(`{"body":"hi"}`))
		if err != nil {
			t.Fatal(err)
		}
		lastStatus = r.StatusCode
		r.Body.Close()
	}
	if lastStatus != 429 {
		t.Fatalf("expected 429 after submission burst, got %d", lastStatus)
	}
}
