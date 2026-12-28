package app

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestEditorialEndpointsAndCaching(t *testing.T) {
	w := workspaceServer(t)

	// Security headers include strict CSP and Permissions-Policy.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, siteOrigin+"/", nil)
	w.app.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET / status=%d", rec.Code)
	}
	if csp := rec.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "script-src 'self'") {
		t.Fatalf("expected strict CSP, got %q", csp)
	}
	if pp := rec.Header().Get("Permissions-Policy"); pp == "" {
		t.Fatal("expected Permissions-Policy header")
	}
	indexETag := rec.Header().Get("ETag")
	if indexETag == "" {
		t.Fatal("expected ETag on /")
	}
	rec304 := httptest.NewRecorder()
	req304 := httptest.NewRequest(http.MethodGet, siteOrigin+"/", nil)
	req304.Header.Set("If-None-Match", indexETag)
	w.app.Handler().ServeHTTP(rec304, req304)
	if rec304.Code != http.StatusNotModified {
		t.Fatalf("expected 304 for matching index ETag, got %d", rec304.Code)
	}

	// Missing asset and dotfile return 404 instead of SPA fallback.
	for _, p := range []string{"/assets/does-not-exist.js", "/.gitkeep"} {
		r404 := httptest.NewRecorder()
		w.app.Handler().ServeHTTP(r404, httptest.NewRequest(http.MethodGet, siteOrigin+p, nil))
		if r404.Code != http.StatusNotFound {
			t.Fatalf("expected 404 for %s, got %d", p, r404.Code)
		}
	}

	// Workspace counts requires owner session.
	w.request("GET", "/api/v1/workspace/counts", nil, nil, 401)
	w.request("POST", "/api/v1/guestbook", map[string]any{"body": "你好世界"}, nil, 202)
	w.request("POST", submissionsPublicPath, map[string]any{"body": "一句好话"}, nil, 202)

	owner := w.unlock()
	counts := noteRequest[struct {
		PendingMessages    int `json:"pendingMessages"`
		PendingSubmissions int `json:"pendingSubmissions"`
	}](w, "GET", "/api/v1/workspace/counts", nil, owner, 200)
	if counts.PendingMessages != 1 || counts.PendingSubmissions != 1 {
		t.Fatalf("expected 1/1 pending counts, got %+v", counts)
	}

	// Publish a note and verify RSS, sitemap, robots, feed ETag, and OG meta injection.
	created := noteRequest[draftResponse](w, "POST", draftsPath, map[string]any{
		"title": "秋夜读<书>",
		"body":  "窗外有雨，灯下翻页。",
	}, owner, 201)
	published := noteRequest[draftResponse](w, "POST", draftsPath+"/"+created.Code+"/publish", map[string]any{
		"revision": created.Revision,
	}, owner, 200)

	// Feed ETag returns 304 on repeat request.
	feedRec := httptest.NewRecorder()
	w.app.Handler().ServeHTTP(feedRec, httptest.NewRequest(http.MethodGet, siteOrigin+notesPath, nil))
	if feedRec.Code != http.StatusOK || feedRec.Header().Get("ETag") == "" {
		t.Fatalf("expected 200 with ETag for /api/v1/notes, got %d %q", feedRec.Code, feedRec.Header().Get("ETag"))
	}
	feedReq304 := httptest.NewRequest(http.MethodGet, siteOrigin+notesPath, nil)
	feedReq304.Header.Set("If-None-Match", feedRec.Header().Get("ETag"))
	feedRec304 := httptest.NewRecorder()
	w.app.Handler().ServeHTTP(feedRec304, feedReq304)
	if feedRec304.Code != http.StatusNotModified {
		t.Fatalf("expected 304 for /api/v1/notes, got %d", feedRec304.Code)
	}

	// RSS feed escapes title and includes note URL.
	rssRec := httptest.NewRecorder()
	w.app.Handler().ServeHTTP(rssRec, httptest.NewRequest(http.MethodGet, siteOrigin+"/rss.xml", nil))
	rssBody, _ := io.ReadAll(rssRec.Result().Body)
	if rssRec.Code != http.StatusOK || !strings.Contains(rssRec.Header().Get("Content-Type"), "application/rss+xml") {
		t.Fatalf("unexpected RSS response: %d %q", rssRec.Code, rssRec.Header().Get("Content-Type"))
	}
	if !strings.Contains(string(rssBody), "/notes/"+published.Code) || !strings.Contains(string(rssBody), "秋夜读&lt;书&gt;") {
		t.Fatalf("unexpected RSS body: %s", string(rssBody))
	}

	// robots.txt & sitemap.xml.
	robotsRec := httptest.NewRecorder()
	w.app.Handler().ServeHTTP(robotsRec, httptest.NewRequest(http.MethodGet, siteOrigin+"/robots.txt", nil))
	if robotsRec.Code != http.StatusOK || !strings.Contains(robotsRec.Body.String(), "Disallow: /workspace") {
		t.Fatalf("unexpected robots.txt: %d %s", robotsRec.Code, robotsRec.Body.String())
	}
	mapRec := httptest.NewRecorder()
	w.app.Handler().ServeHTTP(mapRec, httptest.NewRequest(http.MethodGet, siteOrigin+"/sitemap.xml", nil))
	if mapRec.Code != http.StatusOK || !strings.Contains(mapRec.Body.String(), "/notes/"+published.Code) {
		t.Fatalf("unexpected sitemap.xml: %d %s", mapRec.Code, mapRec.Body.String())
	}

	// OG meta injection escapes HTML properly.
	ogRec := httptest.NewRecorder()
	w.app.Handler().ServeHTTP(ogRec, httptest.NewRequest(http.MethodGet, siteOrigin+"/notes/"+published.Code, nil))
	ogBody := ogRec.Body.String()
	if !strings.Contains(ogBody, "<title>秋夜读&lt;书&gt; · Noel</title>") || !strings.Contains(ogBody, `property="og:type" content="article"`) ||
		!strings.Contains(ogBody, `rel="canonical" href="`+siteOrigin+`/notes/`+published.Code+`"`) ||
		!strings.Contains(ogBody, `<p>窗外有雨，灯下翻页。</p>`) {
		t.Fatalf("unexpected OG HTML: %s", ogBody)
	}
}
