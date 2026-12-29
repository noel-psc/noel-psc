package app

import (
	"bytes"
	"encoding/json"
	"encoding/json/jsontext"
	"fmt"
	"image"
	"regexp"
	"strings"
	"testing"
)

const coverPath = "/api/v1/forms/covers/"

func coverStudy(zh, en, private string) jsontext.Value {
	return jsontext.Value(fmt.Sprintf(`{"format":"noel-survey/3","title":"沿岸","appearance":{
		"design":"letter","palette":"cyanotype","font":"serif","progress":"bar",
		"cover":{"id":"%s","alt":"中文封面","caption":"日落"},"englishCover":{"id":"%s","alt":"East bank"}},
		"pages":[{"title":"出游","questions":[{"id":"ride","type":"rating","title":"船票","required":true,
		"image":{"id":"%s","alt":"私有票根"}}]}],"english":{"title":"Walk","pages":[{"title":"Trip","questions":[
		{"id":"ride","type":"rating","title":"Ticket","required":true}]}]}}`, zh, en, private))
}

func TestSurveyCoverAccess(t *testing.T) {
	w, owner, reader := feedbackWorkspace(t)
	upload := func(width int) string { return postIllustration(w, owner, "image/png", notePNG(t, width), 201) }
	zh, en, private := upload(3), upload(5), upload(7)
	save := func(doc jsontext.Value, status int) {
		w.request("PUT", feedbackPath, map[string]any{"revision": 1, "definition": doc}, owner, status)
	}
	// A private illustration in either edition cannot be promoted at import,
	// including when it is reused as the OTHER language's public cover.
	save(coverStudy(zh, private, private), 400)
	save(coverStudy(private, en, private), 400)
	save(coverStudy(zh, strings.Repeat("z", 24), private), 400)
	save(coverStudy(zh, en, private), 200)
	publish := func(n int) reportBatch {
		body := feedbackPublication(2, n)
		body["purpose"], body["englishNotice"] = "demo", "A visit."
		return noteRequest[reportBatch](w, "POST", feedbackBatches, body, owner, 200)
	}
	first := publish(1)
	if again := publish(1); first.ID != again.ID || first.EnglishID != again.EnglishID {
		t.Fatal("a publication retry replaced the invitations")
	}
	later := publish(2)
	w.request("PUT", feedbackPath, feedbackSave(2, 3), owner, 200)
	if _, err := w.app.db.Exec(`UPDATE survey_images SET touched_at=unixepoch()-90000`); err != nil {
		t.Fatal(err)
	}
	if err := w.app.RunCleanupOnce(t.Context()); err != nil {
		t.Fatal(err)
	}
	invite := func(code, alt, caption string) string {
		t.Helper()
		_, raw := w.request("GET", "/api/v1/forms/"+code, nil, reader, 200)
		var v struct {
			Style struct{ Design, Palette, Font, Progress string }
			Cover struct{ ID, Alt, Caption string }
		}
		if err := json.Unmarshal(raw, &v); err != nil || v.Style.Design != "letter" || v.Style.Palette != "cyanotype" ||
			v.Style.Font != "serif" || v.Style.Progress != "bar" ||
			v.Cover.Alt != alt || v.Cover.Caption != caption || !regexp.MustCompile(`^[a-z2-9]{24}$`).MatchString(v.Cover.ID) {
			t.Fatal("invitation has the wrong cover or style")
		}
		for _, text := range []string{zh, en, private, "私有票根", "questions", "englishCover", "appearance", "sessionId"} {
			if bytes.Contains(raw, []byte(text)) {
				t.Fatal("invitation leaked content or an author image key")
			}
		}
		return v.Cover.ID
	}
	left := invite(first.ID, "中文封面", "日落")
	right := invite(first.EnglishID, "East bank", "")
	second := invite(later.ID, "中文封面", "日落")
	if left == right || left == second || left != invite(first.ID, "中文封面", "日落") {
		t.Fatal("cover read authorization must be stable and scoped to a single invitation")
	}
	check := func(ticket string, width int, headers map[string]string) {
		t.Helper()
		response, raw := w.request("GET", coverPath+ticket, nil, headers, 200)
		config, _, err := image.DecodeConfig(bytes.NewReader(raw))
		if err != nil || config.Width != width || !strings.Contains(response.Header.Get("Cache-Control"), "no-store") {
			t.Fatal("wrong cover bytes or cache policy")
		}
	}
	check(left, 3, reader)
	check(right, 5, map[string]string{"Host": "q.localhost", "Referer": "https://servicewechat.com/offline/0/page-frame.html"})
	w.request("GET", coverPath+left, nil, map[string]string{"Host": "q.localhost", "Origin": "https://other.invalid", "Sec-Fetch-Site": "cross-site"}, 403)
	for _, id := range []string{zh, en, private, first.ID} {
		w.request("GET", coverPath+id, nil, reader, 404)
	}
	w.request("GET", displayedImage+left, nil, reader, 404)
	w.request("GET", authorImage+"/"+left, nil, owner, 404)
	w.request("GET", coverPath+left, nil, owner, 404)
	w.request("GET", "/api/v1/forms/"+left, nil, reader, 404)
	var count int
	if err := w.app.db.QueryRow(`SELECT count(*) FROM survey_attempts`).Scan(&count); err != nil || count != 0 {
		t.Fatal("reading covers counted as starting a response")
	}
	_, raw := w.request("POST", "/api/v1/forms/"+first.ID+"/progress", progressInput(58, "start"), reader, 200)
	var page struct {
		Page struct {
			Questions []struct{ Image struct{ ID string } }
		}
	}
	if err := json.Unmarshal(raw, &page); err != nil || len(page.Page.Questions) != 1 || bytes.Contains(raw, []byte(left)) || bytes.Contains(raw, []byte(zh)) {
		t.Fatal("body exposed a cover ticket or author key")
	}
	step := page.Page.Questions[0].Image.ID
	w.request("GET", displayedImage+step, nil, reader, 200)
	w.request("GET", coverPath+step, nil, reader, 404)
	w.request("POST", feedbackBatches+"/"+first.ID+"/close", nil, owner, 204)
	w.request("GET", coverPath+left, nil, reader, 404)
	w.request("GET", coverPath+right, nil, reader, 404)
	check(second, 3, reader)
	if _, err := w.app.db.Exec(`UPDATE survey_batches SET created_at=1, expires_at=2 WHERE id=?`, later.ID); err != nil {
		t.Fatal(err)
	}
	w.request("GET", coverPath+second, nil, reader, 404)
	w.request("DELETE", feedbackPath, map[string]int{"revision": 3}, owner, 204)
	if err := w.app.db.QueryRow(`SELECT count(*) FROM survey_covers`).Scan(&count); err != nil || count != 0 {
		t.Fatal("deleting the last reference left a cover grant")
	}
}

func TestSurveyAppearanceRollback(t *testing.T) {
	db, provider := migrationDatabase(t, 18)
	if _, err := provider.UpTo(t.Context(), 19); err != nil {
		t.Fatal(err)
	}
	style := strings.Replace(coastStudy, `"title":"岸边观察"`, `"title":"岸边观察","appearance":{"font":"serif"}`, 1)
	if _, err := db.Exec(`INSERT INTO surveys VALUES ('walk', ?, 1, 100, 100)`, style); err != nil {
		t.Fatal(err)
	}
	if _, err := provider.Down(t.Context()); err == nil {
		t.Fatal("rollback discarded the styling contract")
	}
	if _, err := db.Exec(`UPDATE surveys SET definition=? WHERE code='walk'`, coastStudy); err != nil {
		t.Fatal(err)
	}
	if _, err := provider.Down(t.Context()); err != nil {
		t.Fatal(err)
	}
}
