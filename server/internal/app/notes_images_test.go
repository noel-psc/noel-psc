package app

import (
	"bytes"
	"encoding/base64"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"image"
	"image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
)

const imageUpload = "/api/v1/workspace/note-images"

func uploadNoteImage(w *workspaceTest, headers map[string]string, contentType string, data []byte, status int) string {
	w.t.Helper()
	req, err := http.NewRequestWithContext(w.t.Context(), "POST", w.server.URL+imageUpload, bytes.NewReader(data))
	if err != nil {
		w.t.Fatal(err)
	}
	req.Header.Set("Content-Type", contentType)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := w.server.Client().Do(req)
	if err != nil {
		w.t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != status || !strings.Contains(resp.Header.Get("Cache-Control"), "no-store") {
		w.t.Fatalf("image upload returned %d, want %d and no-store", resp.StatusCode, status)
	}
	if status != http.StatusCreated {
		var failure httpx.ErrorResponse
		if json.UnmarshalRead(resp.Body, &failure) != nil || failure.Error.Code == "" {
			w.t.Fatal("missing image upload error")
		}
		return ""
	}
	var result struct {
		Src string `json:"src"`
	}
	if err := json.UnmarshalRead(resp.Body, &result, json.RejectUnknownMembers(true)); err != nil || !regexp.MustCompile(`^/api/v1/note-images/[a-z0-9]{24}$`).MatchString(result.Src) {
		w.t.Fatalf("unexpected image source %q (%v)", result.Src, err)
	}
	return result.Src
}

func notePNG(t *testing.T, width int) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewGray(image.Rect(0, 0, width, 1))); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestNotesImageUpload(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	data := notePNG(t, 1)
	uploadNoteImage(w, nil, "image/png", data, 401)
	uploadNoteImage(w, map[string]string{"Cookie": owner["Cookie"], "Origin": "https://other.example"}, "image/png", data, 403)
	uploadNoteImage(w, owner, "image/png", make([]byte, (8<<20)+1), 413)
	uploadNoteImage(w, owner, "image/png", notePNG(t, 65535), 400)
	uploadNoteImage(w, owner, "image/png", data[:len(data)-12], 400)
	uploadNoteImage(w, owner, "image/jpeg", data, 400)
	uploadNoteImage(w, owner, "image/png; invalid", data, 400)
	for _, mime := range []string{"image/svg+xml", "image/png", "text/html"} {
		uploadNoteImage(w, owner, mime, []byte(`<svg xmlns="http://www.w3.org/2000/svg"/>`), 400)
	}
	pixel := image.NewGray(image.Rect(0, 0, 1, 1))
	var jpg, animation bytes.Buffer
	if err := jpeg.Encode(&jpg, pixel, nil); err != nil {
		t.Fatal(err)
	}
	if err := gif.Encode(&animation, pixel, nil); err != nil {
		t.Fatal(err)
	}
	// A single lossless WebP pixel.
	webp, err := base64.StdEncoding.DecodeString("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==")
	if err != nil {
		t.Fatal(err)
	}
	for mime, input := range map[string][]byte{"image/png": data, "image/gif": animation.Bytes(), "image/jpeg": jpg.Bytes(), "image/webp": webp} {
		src := uploadNoteImage(w, owner, mime, input, 201)
		w.request("GET", src, nil, nil, 404)
		resp, got := w.request("GET", src, nil, owner, 200)
		if !bytes.Equal(input, got) || resp.Header.Get("Content-Type") != mime || resp.Header.Get("Cross-Origin-Resource-Policy") != "same-origin" || resp.Header.Get("X-Content-Type-Options") != "nosniff" {
			t.Fatalf("invalid image data or security headers for %s", mime)
		}
	}
	src := uploadNoteImage(w, owner, "image/png", data, 201)
	w.request("DELETE", ownerPath, nil, owner, 204)
	w.request("GET", src, nil, owner, 404)
	uploadNoteImage(w, owner, "image/png", data, 401)
}

// Trigger the second request when the first has authenticated and starts
// reading its body, without relying on network scheduling or sleep durations.
type onUploadRead func()

func (f onUploadRead) Read([]byte) (int, error) {
	f()
	return 0, io.EOF
}

func TestNotesImageUploadLock(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	data := notePNG(t, 1)
	body := io.MultiReader(onUploadRead(func() {
		uploadNoteImage(w, owner, "image/png", data, 429)
		w.request("DELETE", ownerPath, nil, owner, 204)
	}), bytes.NewReader(data))
	req := httptest.NewRequestWithContext(t.Context(), "POST", siteOrigin+imageUpload, body)
	req.Header.Set("Cookie", owner["Cookie"])
	req.Header.Set("Content-Type", "image/png")
	rec := httptest.NewRecorder()
	w.app.Handler().ServeHTTP(rec, req)
	if rec.Code != 401 {
		t.Fatalf("upload finished after the owner locked the workspace: %d", rec.Code)
	}
	uploadNoteImage(w, w.unlock(), "image/png", data, 201)
}

func imageDocument(src string) jsontext.Value {
	return jsontext.Value(`{"type":"doc","content":[{"type":"image","attrs":{"src":"` + src + `","title":null,"alt":"","width":50}}]}`)
}

func TestNotesImagesFollowPublications(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	first := uploadNoteImage(w, owner, "image/png", notePNG(t, 1), 201)
	second := uploadNoteImage(w, owner, "image/png", notePNG(t, 2), 201)
	create := func(doc jsontext.Value) draftResponse {
		t.Helper()
		return noteRequest[draftResponse](w, "POST", draftsPath, map[string]any{"title": "", "document": doc}, owner, 201)
	}
	d := create(imageDocument(first))
	path := draftsPath + "/" + d.Code
	w.request("GET", first, nil, nil, 404)
	draftResp, _ := w.request("GET", first, nil, owner, 200)
	if !bytes.Contains([]byte(draftResp.Header.Get("Cache-Control")), []byte("no-store")) || draftResp.Header.Get("ETag") != "" {
		t.Fatalf("private draft image must be no-store without ETag: %q %q", draftResp.Header.Get("Cache-Control"), draftResp.Header.Get("ETag"))
	}
	d = changePublication(w, owner, d, "publish")
	pubResp, _ := w.request("GET", first, nil, nil, 200)
	if pubETag := pubResp.Header.Get("ETag"); pubETag == "" {
		t.Fatal("published image should expose ETag")
	} else {
		req304 := httptest.NewRequest(http.MethodGet, siteOrigin+first, nil)
		req304.Header.Set("If-None-Match", pubETag)
		rec304 := httptest.NewRecorder()
		w.app.Handler().ServeHTTP(rec304, req304)
		if rec304.Code != http.StatusNotModified {
			t.Fatalf("expected 304 for published image ETag, got %d", rec304.Code)
		}
	}
	save := func(src string, revision int64) map[string]any {
		return map[string]any{"title": "", "document": imageDocument(src), "revision": revision}
	}
	edited := noteRequest[draftResponse](w, "PUT", path, save(second, d.Revision), owner, 200)
	w.request("PUT", path, save(first, d.Revision), owner, 409)
	w.request("PUT", path, save("/api/v1/note-images/aaaaaaaaaaaaaaaaaaaaaaaa", edited.Revision), owner, 400)
	for _, extra := range []string{`"height":80`, `"width":null`, `"width":24`, `"width":101`, `"style":"width:100%"`, `"onerror":"x"`, `"alt":{}`} {
		doc := jsontext.Value(`{"type":"doc","content":[{"type":"image","attrs":{"src":"` + first + `",` + extra + `}}]}`)
		w.request("PUT", path, map[string]any{"title": "", "document": doc, "revision": edited.Revision}, owner, 400)
	}
	for _, op := range []string{"publish", "withdraw"} {
		w.request("POST", path+"/"+op, map[string]int64{"revision": d.Revision}, owner, 409)
	}
	w.request("GET", first, nil, nil, 200)
	w.request("GET", second, nil, nil, 404)
	expectDocument(t, noteRequest[publicResponse](w, "GET", notesPath+"/"+d.Code, nil, nil, 200).Document, imageDocument(first))
	expectDocument(t, noteRequest[draftResponse](w, "GET", path, nil, owner, 200).Document, imageDocument(second))
	d = changePublication(w, owner, edited, "publish")
	w.request("GET", first, nil, nil, 404)
	w.request("GET", second, nil, nil, 200)
	// The same photo can be used twice here and by another publication.
	shared := create(jsontext.Value(`{"type":"doc","content":[{"type":"image","attrs":{"src":"` + second + `"}},{"type":"image","attrs":{"src":"` + second + `","alt":null,"title":"天空","width":100}}]}`))
	shared = changePublication(w, owner, shared, "publish")
	changePublication(w, owner, d, "withdraw")
	w.request("GET", second, nil, nil, 200)
	plain := updateDraft(w, owner, shared, "", "现在只有文字")
	if plain.Document != nil {
		t.Fatal("plain-text edit retained draft images")
	}
	w.request("GET", second, nil, nil, 200)
	changePublication(w, owner, plain, "publish")
	w.request("GET", second, nil, nil, 404)
	w.request("GET", second, nil, owner, 200)
}

func TestNotesOrphanImageCleanup(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	upload := func() string { return uploadNoteImage(w, owner, "image/png", notePNG(t, 1), 201) }
	unused, draft, published := upload(), upload(), upload()
	d := noteRequest[draftResponse](w, "POST", draftsPath, map[string]any{"title": "", "document": imageDocument(published)}, owner, 201)
	d = changePublication(w, owner, d, "publish")
	path := draftsPath + "/" + d.Code
	d = noteRequest[draftResponse](w, "PUT", path, map[string]any{"title": "", "revision": d.Revision, "document": imageDocument(draft)}, owner, 200)
	age := func() {
		t.Helper()
		if _, err := w.app.db.Exec("UPDATE note_images SET touched_at = unixepoch() - 86401"); err != nil {
			t.Fatal(err)
		}
	}
	clean := func() {
		t.Helper()
		if err := w.app.RunCleanupOnce(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	age()
	preview := noteRequest[previewResponse](w, "POST", draftsPath+"/preview", map[string]any{"title": "", "document": imageDocument(unused)}, owner, 200)
	expectDocument(t, preview.Document, imageDocument(unused))
	w.request("GET", unused, nil, nil, 404)
	fresh := upload()
	clean()
	w.request("GET", unused, nil, owner, 404)
	w.request("GET", fresh, nil, owner, 200)
	w.request("GET", draft, nil, owner, 200)
	w.request("GET", published, nil, nil, 200)
	d = changePublication(w, owner, d, "withdraw")
	w.request("GET", published, nil, nil, 404)
	w.request("DELETE", path, map[string]int64{"revision": d.Revision}, owner, 204)
	clean()
	w.request("GET", draft, nil, owner, 200)
	w.request("GET", published, nil, owner, 200)
	age()
	clean()
	w.request("GET", draft, nil, owner, 404)
	w.request("GET", published, nil, owner, 404)
}
