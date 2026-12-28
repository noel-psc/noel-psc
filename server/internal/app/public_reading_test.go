package app

import (
	"bytes"
	"encoding/xml"
	"strings"
	"testing"
	"time"
)

type publicNoteLink struct {
	Code  string `json:"code"`
	Label string `json:"label"`
}

func expectPublicLinks(w *workspaceTest, code string, older, newer *publicNoteLink) {
	w.t.Helper()
	got := noteRequest[publicResponse](w, "GET", notesPath+"/"+code, nil, nil, 200)
	matches := func(link, want *publicNoteLink) bool {
		if link == nil || want == nil {
			return link == want
		}
		return *link == *want
	}
	if got.Code != code || !matches(got.Older, older) || !matches(got.Newer, newer) {
		w.t.Fatalf("%s links: got older=%+v newer=%+v, want older=%+v newer=%+v", code, got.Older, got.Newer, older, newer)
	}
}

func TestPublicReadingMigrateVersionNine(t *testing.T) {
	database, provider := migrationDatabase(t, 9)
	// The two newest publications share a millisecond. The oldest sorts first by code alone.
	old := &publicNoteLink{"oldest000001", "旧桥"}
	middle := &publicNoteLink{"middle000001", "小船靠岸"}
	latest := &publicNoteLink{"newest000001", "远山"}
	if _, err := database.Exec(`INSERT INTO notes(code, title, body, revision, updated_at,
		published_title, published_body, published_author, published_at, published_revision) VALUES
		(?, '远山', '山间有雾', 2, 2000, '远山', '山间有雾', '', 2000, 2),
		(?, '旧桥', '桥下有水', 4, unixepoch('2020-04-08 12:34:56') * 1000 + 789, '旧桥', '桥下有水', '', 1000, 4),
		(?, '私下改题', '私人修订', 3, unixepoch('2020-04-09') * 1000, '', ?, '摆渡人', 2000, 2),
		('draft0000001', '未发布', '草稿', 1, 3000, '', '', '', 0, 0)`, latest.Code, old.Code, middle.Code, "小船靠岸\n第二行不进标签"); err != nil {
		t.Fatal(err)
	}
	w := migrateWorkspace(t, database, provider)
	expectPublicLinks(w, old.Code, nil, middle)
	expectPublicLinks(w, middle.Code, old, latest)
	expectPublicLinks(w, latest.Code, middle, nil)
	feed := noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
	if feed.Featured != nil || feed.Truncated || len(feed.Archive) != 3 || feed.Archive[0].Code != latest.Code ||
		feed.Archive[1].Code != middle.Code || feed.Archive[1].Label != middle.Label || feed.Archive[1].Author != "摆渡人" || feed.Archive[2].Code != old.Code {
		t.Fatal("migrated publications must all be in the archive, in public order with their published labels")
	}

	_, raw := doJSON(t, w.server.Client(), "GET", w.server.URL+"/sitemap.xml", nil, nil)
	var sitemap struct {
		URLs []struct {
			Loc     string  `xml:"loc"`
			LastMod *string `xml:"lastmod"`
		} `xml:"url"`
	}
	if err := xml.Unmarshal(raw, &sitemap); err != nil {
		t.Fatal(err)
	}
	dates := make(map[string]*string)
	for _, entry := range sitemap.URLs {
		dates[entry.Loc] = entry.LastMod
	}
	if date := dates[siteOrigin+"/notes/"+old.Code]; date == nil || *date != "2020-04-08T12:34:56.789Z" {
		t.Fatal("migration lost the confirmed update date of a published revision")
	}
	if date, ok := dates[siteOrigin+"/notes/"+middle.Code]; !ok || date != nil {
		t.Fatal("a publication with a private revision must remain in the sitemap without lastmod")
	}
}

func TestPublicReadingFont(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	excerpt := strings.Repeat("潮", 360)
	d := changePublication(w, owner, createDraft(w, owner, "海边", excerpt+"又起"), "publish")
	selectHomeNote(w, owner, d)
	path, api, page := draftsPath+"/"+d.Code, notesPath+"/"+d.Code, "/notes/"+d.Code
	tags := make(map[string]string)
	checkText := func(font string) {
		t.Helper()
		feed := noteRequest[feedResponse](w, "GET", notesPath, nil, nil, 200)
		note := noteRequest[publicResponse](w, "GET", api, nil, nil, 200)
		if feed.Featured == nil || !feed.Truncated || feed.Featured.Body != excerpt || feed.Featured.Font != font || note.Body != excerpt+"又起" || note.Font != font {
			t.Fatalf("expected %s on both the excerpt and the unchanged full text", font)
		}
	}
	checkPublication := func(font string) {
		t.Helper()
		for _, url := range []string{notesPath, api, "/", page} {
			resp, raw := doJSON(t, w.server.Client(), "GET", w.server.URL+url, nil, nil)
			tag := resp.Header.Get("ETag")
			if resp.StatusCode != 200 || tag == "" || tag == tags[url] {
				t.Fatalf("%s: expected a new ETag after publishing %s", url, font)
			}
			tags[url] = tag
			if url != "/" && url != page {
				continue
			}
			_, rest, _ := bytes.Cut(raw, []byte("<article "))
			article, _, _ := bytes.Cut(rest, []byte(">"))
			if !bytes.Contains(article, []byte(`data-font="`+font+`"`)) {
				t.Fatalf("%s: wrong article font: %s", url, article)
			}
			for _, face := range []string{"wenkai", "huiwen", "marker"} {
				if bytes.Contains(raw, []byte(`href="/fonts/`+face+`.css"`)) != (face == font) {
					t.Fatalf("%s: unexpected stylesheet selection for %s", url, font)
				}
			}
		}
	}
	checkPublication("default")
	for _, font := range []string{"wenkai", "marker"} {
		revised := noteRequest[draftResponse](w, "PUT", path, map[string]any{"revision": d.Revision, "title": d.Title, "body": d.Body, "font": font}, owner, 200)
		if revised.Font != font || revised.State != "revised" || revised.Revision != d.Revision+1 || noteRequest[draftResponse](w, "GET", path, nil, owner, 200) != revised {
			t.Fatalf("font-only edit to %s was not saved as a private revision", font)
		}
		checkText(d.Font)
		for url, tag := range tags {
			resp, _ := doJSON(t, w.server.Client(), "GET", w.server.URL+url, nil, map[string]string{"If-None-Match": tag})
			if resp.StatusCode != 304 || resp.Header.Get("ETag") != tag {
				t.Fatalf("%s: draft font changed the public ETag", url)
			}
		}
		if font == "marker" {
			revised = changePublication(w, owner, revised, "withdraw")
			expectEmptyFeed(w, nil)
			w.request("GET", api, nil, nil, 404)
		}
		d = changePublication(w, owner, revised, "publish")
		if font == "marker" {
			selectHomeNote(w, owner, d)
		}
		checkPublication(font)
		resp, rss := doJSON(t, w.server.Client(), "GET", w.server.URL+"/rss.xml", nil, nil)
		if resp.StatusCode != 200 || !bytes.Contains(rss, []byte(d.Code)) || bytes.Contains(rss, []byte(font)) {
			t.Fatal("expected the published note without its font in RSS")
		}
	}
	checkText("marker")
}

func TestPublicReadingRevalidation(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	// Establish distinct publication dates, including a public update before today's draft.
	publish := func(day int, title string) draftResponse {
		t.Helper()
		d := changePublication(w, owner, createDraft(w, owner, title, "正文写在这里"), "publish")
		stamp := time.Date(2020, time.May, day, 12, 0, 0, 0, time.UTC).UnixMilli()
		if _, err := w.app.db.Exec("UPDATE notes SET published_at = ?, published_updated_at = ?, updated_at = ? WHERE code = ?", stamp, stamp, stamp, d.Code); err != nil {
			t.Fatal(err)
		}
		return d
	}
	old, target, next, latest := publish(1, "落日"), publish(2, "傍晚"), publish(3, "月出"), publish(4, "星空")
	api, page := notesPath+"/"+target.Code, "/notes/"+target.Code
	paths := []string{notesPath, "/", "/rss.xml", "/sitemap.xml", api, page,
		notesPath + "/" + old.Code, "/notes/" + old.Code, notesPath + "/" + next.Code, "/notes/" + next.Code,
		notesPath + "/" + latest.Code, "/notes/" + latest.Code}
	tags := make(map[string]string)
	read := func(method, path, condition string, want int) []byte {
		t.Helper()
		var headers map[string]string
		if condition != "" {
			headers = map[string]string{"If-None-Match": condition}
		}
		resp, raw := doJSON(t, w.server.Client(), method, w.server.URL+path, nil, headers)
		if resp.StatusCode != want || (method == "HEAD" || want == 304) && len(raw) != 0 {
			t.Fatalf("%s %s: got %d with %d bytes, want %d", method, path, resp.StatusCode, len(raw), want)
		}
		if want == 404 {
			if !strings.Contains(resp.Header.Get("Cache-Control"), "no-store") {
				t.Fatalf("%s allowed caching of a withdrawn publication's 404", path)
			}
			return raw
		}
		tag := resp.Header.Get("ETag")
		if tag == "" || !strings.Contains(resp.Header.Get("Cache-Control"), "no-cache") {
			t.Fatalf("%s %s: missing validator or revalidation directive", method, path)
		}
		if want == 304 || method == "HEAD" {
			if tag != tags[path] {
				t.Fatalf("%s %s changed ETag without changing the representation", method, path)
			}
		} else {
			if tag == condition {
				t.Fatalf("GET %s reused a stale ETag", path)
			}
			tags[path] = tag
		}
		return raw
	}
	for _, path := range paths {
		read("GET", path, "", 200)
		read("GET", path, "*", 304)
	}
	selectHomeNote(w, owner, target)
	for _, path := range paths {
		if path == notesPath || path == "/" {
			read("GET", path, tags[path], 200)
		} else {
			read("GET", path, tags[path], 304)
		}
	}
	revision := updateDraft(w, owner, target, "暮色初临", "仅新稿中的正文")
	for _, path := range paths {
		tag := tags[path]
		read("GET", path, `"unrelated", W/`+strings.TrimPrefix(tag, "W/"), 304)
		read("HEAD", path, "", 200)
		read("HEAD", path, tag, 304)
		raw := read("GET", path, "", 200)
		if tags[path] != tag || bytes.Contains(raw, []byte(revision.Title)) || bytes.Contains(raw, []byte(revision.Body)) {
			t.Fatalf("saving a draft changed the public response for %s", path)
		}
	}
	published := changePublication(w, owner, revision, "publish")
	for _, path := range paths {
		if strings.HasSuffix(path, "/"+latest.Code) {
			read("GET", path, tags[path], 304)
			continue
		}
		raw := read("GET", path, tags[path], 200)
		if path != "/sitemap.xml" && (!bytes.Contains(raw, []byte(published.Title)) || bytes.Contains(raw, []byte(target.Title))) {
			t.Fatalf("%s did not return the newly published title", path)
		}
		read("GET", path, tags[path], 304)
	}

	withdrawn := changePublication(w, owner, published, "withdraw")
	for _, path := range []string{api, page} {
		read("HEAD", path, "*", 404)
		if raw := read("GET", path, tags[path], 404); bytes.Contains(raw, []byte(published.Body)) {
			t.Fatalf("%s returned withdrawn text", path)
		}
	}
	for _, path := range []string{notesPath, "/", "/rss.xml", "/sitemap.xml", notesPath + "/" + old.Code, "/notes/" + old.Code, notesPath + "/" + next.Code, "/notes/" + next.Code} {
		if raw := read("GET", path, tags[path], 200); bytes.Contains(raw, []byte(target.Code)) {
			t.Fatalf("%s still links to a withdrawn publication", path)
		}
	}
	expectPublicLinks(w, old.Code, nil, &publicNoteLink{next.Code, next.Title})
	expectPublicLinks(w, next.Code, &publicNoteLink{old.Code, old.Title}, &publicNoteLink{latest.Code, latest.Title})
	changePublication(w, owner, withdrawn, "publish")
	for _, path := range []string{api, page, notesPath + "/" + latest.Code, "/notes/" + latest.Code} {
		read("GET", path, tags[path], 200)
	}
	expectPublicLinks(w, target.Code, &publicNoteLink{latest.Code, latest.Title}, nil)
	expectPublicLinks(w, latest.Code, &publicNoteLink{next.Code, next.Title}, &publicNoteLink{target.Code, published.Title})
}
