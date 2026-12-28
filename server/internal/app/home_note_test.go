package app

import (
	"bytes"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"net/http/httptest"
	"strings"
	"testing"
)

type previewResponse struct {
	Body      string          `json:"body"`
	Document  *jsontext.Value `json:"document"`
	Truncated bool            `json:"truncated"`
}

func selectHomeNote(w *workspaceTest, owner map[string]string, d draftResponse) {
	w.t.Helper()
	w.request("PUT", draftsPath+"/"+d.Code+"/home", map[string]any{"revision": d.Revision, "selected": true}, owner, 204)
}

func TestHomeNoteMigrateVersionEleven(t *testing.T) {
	database, provider := migrationDatabase(t, 11)
	const code = "oldhome00001"
	if _, err := database.Exec(`INSERT INTO notes(code, title, body, font, revision, updated_at,
		published_title, published_body, published_font, published_revision, published_at)
		VALUES (?, '改题', '私人修订', 'marker', 3, 2000, '旧题', '公开原文', 'wenkai', 2, 1000)`, code); err != nil {
		t.Fatal(err)
	}
	w := migrateWorkspace(t, database, provider)
	owner := w.unlock()
	feed := noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if feed.Featured != nil || feed.Truncated || len(feed.Archive) != 1 || feed.Archive[0].Code != code || feed.Archive[0].Label != "旧题" {
		t.Fatal("upgrade must leave the old publication in the archive without selecting it")
	}
	items := noteRequest[[]noteListing](w, "GET", draftsPath, nil, owner, 200)
	if len(items) != 1 || items[0].Home || items[0].Revision != 3 || items[0].State != "revised" {
		t.Fatal("upgrade changed the selection or lost the private revision")
	}
	d := noteRequest[draftResponse](w, "GET", draftsPath+"/"+code, nil, owner, 200)
	if d.ExcerptAfter != 0 || d.Font != "marker" || d.Body != "私人修订" {
		t.Fatal("legacy draft must retain its content and default to automatic excerpting")
	}
	selectHomeNote(w, owner, d)
	feed = noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if feed.Featured == nil || feed.Featured.Body != "公开原文" || feed.Featured.Font != "wenkai" || feed.Featured.PublishedAt.UnixMilli() != 1000 {
		t.Fatal("selecting a migrated note changed its public snapshot")
	}
}

func TestHomeNoteSelection(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	first := changePublication(w, owner, createDraft(w, owner, "山", strings.Repeat("石", 361)), "publish")
	feed := noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if feed.Featured != nil || feed.Truncated || len(feed.Archive) != 1 || feed.Archive[0].Code != first.Code {
		t.Fatal("publishing the first note must leave the home page archive-only")
	}
	selectHomeNote(w, owner, first)
	second := changePublication(w, owner, createDraft(w, owner, "海", "浪花"), "publish")
	feed = noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if feed.Featured == nil || feed.Featured.Code != first.Code || !feed.Truncated || len(feed.Archive) != 1 || feed.Archive[0].Code != second.Code {
		t.Fatal("a new publication replaced the selected excerpt or disappeared from the archive")
	}

	firstPath, secondPath := draftsPath+"/"+first.Code+"/home", draftsPath+"/"+second.Code+"/home"
	w.request("PUT", secondPath, map[string]any{"revision": second.Revision, "selected": true}, owner, 409)
	w.request("PUT", secondPath, map[string]any{"revision": second.Revision, "selected": false}, owner, 409)
	revised := updateDraft(w, owner, second, "新标题", "私人正文")
	w.request("PUT", secondPath, map[string]any{"revision": second.Revision, "selected": true, "previous": first.Code}, owner, 409)
	w.request("PUT", secondPath, map[string]any{"revision": revised.Revision, "selected": true, "previous": first.Code}, owner, 204)
	w.request("PUT", firstPath, map[string]any{"revision": first.Revision, "selected": false}, owner, 409)
	w.request("PUT", secondPath, map[string]any{"revision": second.Revision, "selected": false}, owner, 409)
	feed = noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if feed.Featured == nil || feed.Featured.Code != second.Code || feed.Featured.Body != second.Body || feed.Truncated || len(feed.Archive) != 1 || feed.Archive[0].Code != first.Code {
		t.Fatal("replacement must show the last published text and return the old selection to the archive")
	}
	items := noteRequest[[]noteListing](w, "GET", draftsPath, nil, owner, 200)
	if len(items) != 2 {
		t.Fatalf("workspace has %d notes after replacement, want 2", len(items))
	}
	for _, item := range items {
		want := first
		if item.Code == second.Code {
			want = revised
		}
		if item.Code != want.Code || item.Home != (item.Code == second.Code) || item.Revision != want.Revision || item.UpdatedAt != want.UpdatedAt || item.State != want.State {
			t.Fatalf("selection changed the draft or left the wrong home flag: %+v", item)
		}
	}
	checkArchiveOnly := func() {
		t.Helper()
		feed := noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
		if feed.Featured != nil || feed.Truncated || len(feed.Archive) != 2 {
			t.Fatal("expected both publications in the archive with no selection")
		}
		for _, item := range noteRequest[[]noteListing](w, "GET", draftsPath, nil, owner, 200) {
			if item.Home {
				t.Fatalf("workspace still marks %s as selected", item.Code)
			}
		}
	}
	w.request("PUT", secondPath, map[string]any{"revision": revised.Revision, "selected": false}, owner, 204)
	w.request("PUT", firstPath, map[string]any{"revision": first.Revision, "selected": true, "previous": second.Code}, owner, 409)
	checkArchiveOnly()
	selectHomeNote(w, owner, first)
	withdrawn := changePublication(w, owner, first, "withdraw")
	feed = noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if feed.Featured != nil || feed.Truncated || len(feed.Archive) != 1 || feed.Archive[0].Code != second.Code || feed.Archive[0].Label != second.Title {
		t.Fatal("withdrawal must clear the selection without promoting another publication or exposing its private title")
	}
	changePublication(w, owner, withdrawn, "publish")
	checkArchiveOnly()
}

func TestHomeNoteConcurrentReplacement(t *testing.T) {
	w := workspaceServer(t)
	owners := []map[string]string{w.unlock(), w.unlock()}
	original := changePublication(w, owners[0], createDraft(w, owners[0], "原选文", "晴"), "publish")
	selectHomeNote(w, owners[0], original)
	type result struct {
		code   string
		status int
	}
	start := make(chan struct{})
	results := make(chan result, len(owners))
	for i, text := range []string{"风", "雨"} {
		d := changePublication(w, owners[i], createDraft(w, owners[i], "", text), "publish")
		body, err := json.Marshal(map[string]any{"revision": d.Revision, "selected": true, "previous": original.Code})
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequestWithContext(t.Context(), "PUT", siteOrigin+draftsPath+"/"+d.Code+"/home", bytes.NewReader(body))
		req.Header.Set("Cookie", owners[i]["Cookie"])
		req.Header.Set("Content-Type", "application/json")
		go func() {
			<-start
			rec := httptest.NewRecorder()
			w.app.Handler().ServeHTTP(rec, req)
			results <- result{d.Code, rec.Code}
		}()
	}
	close(start)
	a, b := <-results, <-results
	if a.status == 409 {
		a, b = b, a
	}
	if a.status != 204 || b.status != 409 {
		t.Fatalf("replacing the same selection must yield one success and one conflict: %+v %+v", a, b)
	}
	feed := noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if feed.Featured == nil || feed.Featured.Code != a.code || len(feed.Archive) != 2 || feed.Archive[0].Code == a.code || feed.Archive[1].Code == a.code {
		t.Fatal("the successful replacement must be the only selected note")
	}
}

func TestHomeNoteValidation(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	d := createDraft(w, owner, "", "待发表")
	path := draftsPath + "/" + d.Code + "/home"
	selectDraft := map[string]any{"revision": d.Revision, "selected": true}
	w.request("PUT", draftsPath+"/missing00000/home", selectDraft, owner, 404)
	w.request("PUT", path, selectDraft, owner, 409)
	d = changePublication(w, owner, d, "publish")
	for _, body := range []map[string]any{
		{"selected": true}, {"revision": 0, "selected": true}, {"revision": d.Revision},
		{"revision": d.Revision, "selected": nil}, {"revision": d.Revision, "selected": "true"},
		{"revision": d.Revision, "selected": true, "previous": "bad"},
		{"revision": d.Revision, "selected": true, "previous": nil},
		{"revision": d.Revision, "selected": false, "previous": d.Code},
		{"revision": d.Revision, "selected": true, "home": true},
	} {
		w.request("PUT", path, body, owner, 400)
	}
	if feed := noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200); feed.Featured != nil || len(feed.Archive) != 1 {
		t.Fatal("a rejected request changed the selection")
	}
}

func TestHomeNotePreviewAndPublishedBoundary(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	const quote = `{"type":"blockquote","content":[
		{"type":"paragraph","content":[{"type":"text","text":"江边","marks":[{"type":"italic"}]}]},
		{"type":"paragraph","content":[{"type":"text","text":"夜色"}]}]}`
	opening := jsontext.Value(`{"type":"doc","content":[` + quote + `]}`)
	doc := jsontext.Value(`{"type":"doc","content":[` + quote + `,
		{"type":"paragraph","content":[{"type":"text","text":"远处的渔火"}]},
		{"type":"paragraph","content":[{"type":"text","text":"` + strings.Repeat("水", 370) + `"}]}]}`)
	input := map[string]any{"title": "暮江", "document": doc, "excerptAfter": 1}
	preview := noteRequest[previewResponse](w, "POST", draftsPath+"/preview", input, owner, 200)
	if !preview.Truncated || preview.Body != "江边\n\n夜色" {
		t.Fatalf("the first top-level block should contain both quoted paragraphs: %+v", preview)
	}
	expectDocument(t, preview.Document, opening)
	if list := noteRequest[[]noteListing](w, "GET", draftsPath, nil, owner, 200); len(list) != 0 {
		t.Fatal("preview created a draft")
	}
	expectEmptyFeed(w, nil)
	d := noteRequest[draftResponse](w, "POST", draftsPath, input, owner, 201)
	if d.ExcerptAfter != 1 {
		t.Fatal("creating a draft lost the home boundary")
	}
	d = changePublication(w, owner, d, "publish")
	selectHomeNote(w, owner, d)
	feed := noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if feed.Featured == nil || feed.Featured.Body != preview.Body || feed.Truncated != preview.Truncated {
		t.Fatal("published manual excerpt differs from the unsaved preview")
	}
	expectDocument(t, feed.Featured.Document, *preview.Document)
	full := noteRequest[publicResponse](w, "GET", notesPath+"/"+d.Code, nil, nil, 200)
	expectDocument(t, full.Document, doc)
	tags := make(map[string]string)
	for _, path := range []string{notesPath, "/"} {
		resp, raw := doJSON(t, w.server.Client(), "GET", w.server.URL+path, nil, nil)
		tags[path] = resp.Header.Get("ETag")
		if resp.StatusCode != 200 || tags[path] == "" || !bytes.Contains(raw, []byte("江边")) || bytes.Contains(raw, []byte("远处的渔火")) {
			t.Fatalf("%s missed the excerpt or sent content beyond the boundary", path)
		}
	}

	input["excerptAfter"] = 3
	whole := noteRequest[previewResponse](w, "POST", draftsPath+"/preview", input, owner, 200)
	if whole.Truncated || whole.Body != full.Body || !strings.Contains(whole.Body, "远处的渔火") {
		t.Fatal("a boundary at the final block must show the whole document even beyond the automatic limit")
	}
	expectDocument(t, whole.Document, doc)
	path := draftsPath + "/" + d.Code
	input["revision"] = d.Revision
	revised := noteRequest[draftResponse](w, "PUT", path, input, owner, 200)
	saved := noteRequest[draftResponse](w, "GET", path, nil, owner, 200)
	if revised.State != "revised" || revised.ExcerptAfter != 3 || saved.ExcerptAfter != 3 || saved.Revision != d.Revision+1 {
		t.Fatal("a boundary-only edit was not saved as a private revision")
	}
	for url, tag := range tags {
		resp, _ := doJSON(t, w.server.Client(), "GET", w.server.URL+url, nil, map[string]string{"If-None-Match": tag})
		if resp.StatusCode != 304 || resp.Header.Get("ETag") != tag {
			t.Fatalf("%s ETag disclosed a private boundary edit", url)
		}
	}
	d = changePublication(w, owner, revised, "publish")
	feed = noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if feed.Featured == nil || feed.Truncated || feed.Featured.Body != whole.Body {
		t.Fatal("publishing a moved boundary did not update the selected excerpt")
	}
	expectDocument(t, feed.Featured.Document, doc)
	for url, tag := range tags {
		resp, raw := doJSON(t, w.server.Client(), "GET", w.server.URL+url, nil, map[string]string{"If-None-Match": tag})
		if resp.StatusCode != 200 || resp.Header.Get("ETag") == tag || !bytes.Contains(raw, []byte("远处的渔火")) {
			t.Fatalf("%s still serves the earlier excerpt after publication", url)
		}
	}
	delete(input, "excerptAfter")
	input["revision"] = d.Revision
	if reset := noteRequest[draftResponse](w, "PUT", path, input, owner, 200); reset.ExcerptAfter != 0 {
		t.Fatal("omitting the boundary must restore automatic excerpting")
	}
}

func TestHomeNoteBoundaryValidation(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	d := createDraft(w, owner, "", "现有稿件")
	path := draftsPath + "/" + d.Code
	doc := jsontext.Value(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"首段"}]}]}`)
	for _, input := range []map[string]any{
		{"title": "", "body": "纯文字", "excerptAfter": 1},
		{"title": "", "document": doc, "excerptAfter": -1},
		{"title": "", "document": doc, "excerptAfter": 2},
		{"title": "", "document": doc, "excerptAfter": 0.5},
		{"title": "", "document": doc, "excerptAfter": nil},
	} {
		w.request("POST", draftsPath+"/preview", input, owner, 400)
		w.request("POST", draftsPath, input, owner, 400)
		input["revision"] = d.Revision
		w.request("PUT", path, input, owner, 400)
	}
	if got := noteRequest[draftResponse](w, "GET", path, nil, owner, 200); got != d {
		t.Fatal("invalid boundary changed an existing draft")
	}
	opening := strings.Repeat("风", 360)
	plain := noteRequest[previewResponse](w, "POST", draftsPath+"/preview", map[string]any{"title": "", "body": opening + "吹起", "excerptAfter": 0}, owner, 200)
	if plain.Body != opening || !plain.Truncated || plain.Document != nil {
		t.Fatal("zero must give an automatic plain-text excerpt without a document")
	}
}
