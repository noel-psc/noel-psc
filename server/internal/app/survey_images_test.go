package app

import (
	"bytes"
	"encoding/json"
	"encoding/json/jsontext"
	"fmt"
	"image"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
)

const authorImage = "/api/v1/workspace/survey-images"
const displayedImage = "/api/v1/forms/images/"

func postIllustration(w *workspaceTest, owner map[string]string, mime string, data []byte, want int) string {
	w.t.Helper()
	req := httptest.NewRequestWithContext(w.t.Context(), "POST", siteOrigin+authorImage, bytes.NewReader(data))
	for key, value := range owner {
		req.Header.Set(key, value)
	}
	req.Header.Set("Content-Type", mime)
	rec := httptest.NewRecorder()
	w.app.Handler().ServeHTTP(rec, req)
	if rec.Code != want || !strings.Contains(rec.Header().Get("Cache-Control"), "no-store") {
		w.t.Fatalf("image upload returned %d, want %d and no-store", rec.Code, want)
	}
	if want != http.StatusCreated {
		return ""
	}
	var body struct{ ID string }
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || !regexp.MustCompile(`^[a-z2-9]{24}$`).MatchString(body.ID) {
		w.t.Fatal("missing immutable image ID")
	}
	return body.ID
}

func TestSurveyImageOwnerAndDecoding(t *testing.T) {
	w, owner, q := feedbackWorkspace(t)
	data := notePNG(t, 3)
	postIllustration(w, nil, "image/png", data, 401)
	postIllustration(w, map[string]string{"Cookie": owner["Cookie"], "Origin": "https://q.noel-psc.cn"}, "image/png", data, 403)
	postIllustration(w, owner, "image/gif", data, 400)
	postIllustration(w, owner, "image/jpeg", data, 400)
	postIllustration(w, owner, "image/png", data[:len(data)/2], 400)
	postIllustration(w, owner, "image/png", notePNG(t, 8193), 400)
	postIllustration(w, owner, "image/png", make([]byte, 8<<20+1), 413)
	id := postIllustration(w, owner, "image/png", append(data, "unrelated-private-metadata"...), 201)
	private := authorImage + "/" + id
	w.request("GET", private, nil, nil, 401)
	w.request("GET", private, nil, q, 404)
	w.request("GET", displayedImage+id, nil, q, 404)
	resp, raw := w.request("GET", private, nil, owner, 200)
	cfg, _, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil || cfg.Width != 3 || bytes.Contains(raw, []byte("unrelated-private-metadata")) || resp.Header.Get("Cross-Origin-Resource-Policy") != "same-origin" {
		t.Fatal("image was not served as private, re-encoded pixels")
	}
	body := io.MultiReader(onUploadRead(func() {
		postIllustration(w, owner, "image/png", data, 429)
		w.request("DELETE", ownerPath, nil, owner, 204)
	}), bytes.NewReader(data))
	req := httptest.NewRequestWithContext(t.Context(), "POST", siteOrigin+authorImage, body)
	req.Header.Set("Cookie", owner["Cookie"])
	req.Header.Set("Content-Type", "image/png")
	rec := httptest.NewRecorder()
	w.app.Handler().ServeHTTP(rec, req)
	if rec.Code != 401 {
		t.Fatal("upload completed despite the workspace lock")
	}
}

func illustratedStudy(first, a, b string) jsontext.Value {
	return jsontext.Value(fmt.Sprintf(`{"format":"noel-survey/3","title":"导览","pages":[
		{"title":"起点","questions":[{"type":"single","id":"via","title":"出发方式","required":false,
		 "image":{"id":"%[1]s","alt":"起点"},"options":[{"id":"one","title":"步行","image":{"id":"%[1]s","alt":"门口"}},{"id":"two","title":"骑行"}]}]},
		{"title":"阅读","questions":[{"type":"material","id":"guide","title":"导览图","required":false,
		 "body":"山上","image":{"id":"%[2]s","alt":"山图"},"bodyMarks":[{"style":"bold","start":0,"end":1}],
		 "alternative":"海边","alternativeImage":{"id":"%[3]s","alt":"海图"},"alternativeMarks":[{"style":"italic","start":0,"end":1}]}]}]}`, first, a, b))
}

func TestSurveyImagePageScope(t *testing.T) {
	w, owner, q := feedbackWorkspace(t)
	first := postIllustration(w, owner, "image/png", notePNG(t, 1), 201)
	a := postIllustration(w, owner, "image/png", notePNG(t, 2), 201)
	b := postIllustration(w, owner, "image/png", notePNG(t, 3), 201)
	w.request("PUT", feedbackPath, map[string]any{"revision": 1, "definition": illustratedStudy(first, a, b)}, owner, 200)
	pub := feedbackPublication(2, 1)
	pub["purpose"] = "demo"
	batch := noteRequest[reportBatch](w, "POST", feedbackBatches, pub, owner, 200)
	form := "/api/v1/forms/" + batch.ID
	_, intro := w.request("GET", form, nil, q, 200)
	if bytes.Contains(intro, []byte("image")) || bytes.Contains(intro, []byte(first)) {
		t.Fatal("the invitation disclosed an illustration before consent")
	}
	w.request("PUT", feedbackPath, feedbackSave(2, 3), owner, 200)
	if _, err := w.app.db.Exec("UPDATE survey_images SET touched_at = unixepoch() - 90000"); err != nil {
		t.Fatal(err)
	}
	if err := w.app.RunCleanupOnce(t.Context()); err != nil {
		t.Fatal(err)
	}
	type question struct {
		Image     struct{ ID, Alt string }
		Body      string
		BodyMarks []struct{ Style string }
	}
	step := func(input any) question {
		t.Helper()
		_, raw := w.request("POST", form+"/progress", input, q, 200)
		for _, hidden := range []string{first, a, b, "alternative", "sessionId"} {
			if bytes.Contains(raw, []byte(hidden)) {
				t.Fatal("a private image ID, other variant or session was disclosed")
			}
		}
		var reply struct {
			Page struct{ Questions []question }
		}
		if err := json.Unmarshal(raw, &reply); err != nil || len(reply.Page.Questions) != 1 || len(reply.Page.Questions[0].Image.ID) != 24 {
			t.Fatal("step did not receive its image ticket")
		}
		return reply.Page.Questions[0]
	}
	read := func(id string, width int) {
		t.Helper()
		_, raw := w.request("GET", displayedImage+id, nil, q, 200)
		cfg, _, err := image.DecodeConfig(bytes.NewReader(raw))
		if err != nil || cfg.Width != width {
			t.Fatal("served another step's image")
		}
	}
	seen := map[string]bool{}
	for _, session := range []int{31, 32} {
		start := step(progressInput(session, "start"))
		read(start.Image.ID, 1)
		w.request("GET", displayedImage+start.Image.ID, nil, map[string]string{"Host": "q.localhost", "Referer": "https://servicewechat.com/offline/0/page-frame.html"}, 200)
		w.request("GET", displayedImage+start.Image.ID, nil, map[string]string{"Host": "q.localhost", "Origin": "https://example.invalid", "Sec-Fetch-Site": "cross-site"}, 403)
		w.request("GET", authorImage+"/"+start.Image.ID, nil, owner, 404)
		next := progressMove(session, "next", 1, 1, map[string]any{})
		passage := step(next)
		w.request("GET", displayedImage+start.Image.ID, nil, q, 404)
		seen[passage.Body] = true
		if len(passage.BodyMarks) != 1 {
			t.Fatal("missing matching style")
		}
		switch passage.Body {
		case "山上":
			if passage.Image.Alt != "山图" || passage.BodyMarks[0].Style != "bold" {
				t.Fatal("mismatched mountain passage")
			}
			read(passage.Image.ID, 2)
		case "海边":
			if passage.Image.Alt != "海图" || passage.BodyMarks[0].Style != "italic" {
				t.Fatal("mismatched coast passage")
			}
			read(passage.Image.ID, 3)
		default:
			t.Fatal("unrecognized assigned passage")
		}
		if step(next).Image.ID != passage.Image.ID || step(progressInput(session, "resume")).Image.ID != passage.Image.ID {
			t.Fatal("retry replaced a still-visible illustration")
		}
		shown := progressInput(session, "shown")
		shown["revision"] = 2
		if step(shown).Image.ID != passage.Image.ID {
			t.Fatal("display confirmation invalidated the current illustration")
		}
		if session == 31 {
			w.request("POST", form+"/progress", progressMove(session, "submit", 2, 2, map[string]any{}), q, 200)
		} else {
			w.request("POST", feedbackBatches+"/"+batch.ID+"/close", nil, owner, 204)
		}
		w.request("GET", displayedImage+passage.Image.ID, nil, q, 404)
	}
	if len(seen) != 2 {
		t.Fatal("two trials must cover both assigned images")
	}
}

func TestSurveyImageMigrationGuardsStyledDrafts(t *testing.T) {
	database, provider := migrationDatabase(t, 16)
	if _, err := provider.UpTo(t.Context(), 17); err != nil {
		t.Fatal(err)
	}
	styled := strings.Replace(coastStudy, `"title":"船头方向"`, `"title":"船头方向","marks":[{"style":"bold","start":0,"end":2}]`, 1)
	if _, err := database.Exec(`INSERT INTO surveys VALUES ('walk', ?, 1, 100, 100)`, styled); err != nil {
		t.Fatal(err)
	}
	if _, err := provider.Down(t.Context()); err == nil {
		t.Fatal("downgrade accepted a styled survey the earlier reader cannot open")
	}
	if _, err := database.Exec(`UPDATE surveys SET definition=? WHERE code='walk'`, coastStudy); err != nil {
		t.Fatal(err)
	}
	if _, err := provider.Down(t.Context()); err != nil {
		t.Fatalf("plain survey must still support downgrade: %v", err)
	}
}
func TestSurveyImageReferences(t *testing.T) {
	w, owner, _ := feedbackWorkspace(t)
	id := postIllustration(w, owner, "image/png", notePNG(t, 2), 201)
	unused := postIllustration(w, owner, "image/png", notePNG(t, 1), 201)
	definition := illustratedStudy(id, id, id)
	other := surveysPath + "/61f561ec-14f6-4627-91a3-748157fa97a4"
	w.request("PUT", feedbackPath, map[string]any{"revision": 1, "definition": definition}, owner, 200)
	w.request("PUT", other, map[string]any{"revision": 0, "definition": definition}, owner, 200)
	w.request("DELETE", feedbackPath, map[string]int{"revision": 2}, owner, 204)
	w.request("PUT", other, map[string]any{"revision": 1, "definition": illustratedStudy(id, id, strings.Repeat("z", 24))}, owner, 400)
	age := func() {
		t.Helper()
		if _, err := w.app.db.Exec("UPDATE survey_images SET touched_at = unixepoch() - 86401"); err != nil {
			t.Fatal(err)
		}
		if err := w.app.RunCleanupOnce(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	age()
	w.request("GET", authorImage+"/"+unused, nil, owner, 404)
	w.request("GET", authorImage+"/"+id, nil, owner, 200)
	w.request("DELETE", other, map[string]int{"revision": 1}, owner, 204)
	if err := w.app.RunCleanupOnce(t.Context()); err != nil {
		t.Fatal(err)
	}
	w.request("GET", authorImage+"/"+id, nil, owner, 200)
	age()
	w.request("GET", authorImage+"/"+id, nil, owner, 404)
}
