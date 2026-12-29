package app

import (
	"encoding/json"
	"encoding/json/jsontext"
	"fmt"
	"maps"
	"slices"
	"strings"
	"testing"
	"time"
)

const coastStudy = `{"format":"noel-survey/3","title":"岸边观察","pages":[
	{"title":"出发","lockAfter":true,"questions":[
		{"id":"direction","type":"single","title":"船头方向","required":true,"correct":"north","options":[{"id":"north","title":"北"},{"id":"south","title":"南"},{"id":"unknown","title":"不确定","code":96}]},
		{"id":"memo","type":"short","title":"起点印象","required":false,"quote":true}]},
	{"title":"行程","questions":[{"id":"route","type":"multiple","title":"到过哪里","required":true,"options":[{"id":"park","title":"公园"},{"id":"bay","title":"海湾"}]}]},
	{"title":"阅读","questions":[
		{"id":"passage","type":"material","title":"日志","required":false,"body":"灯塔","alternative":"石桥"},
		{"id":"seen","type":"matrix","title":"看到什么","required":true,"options":[{"id":"yes","title":"有"},{"id":"no","title":"没有"}],"rows":[{"id":"bird","title":"飞鸟","when":{"question":"route","op":"in","value":["park"]}}]},
		{"id":"time","type":"single","title":"出发时间","required":true,"correct":"day","options":[{"id":"day","title":"白天"},{"id":"night","title":"夜晚"},{"id":"unsure","title":"记不清","code":96}]}]},
	{"title":"回顾","questions":[{"id":"reason","type":"long","title":"鸟的样子","required":false,"quote":true,"when":{"question":"seen.bird","op":"eq","value":"yes"}}]}
],"english":{"title":"Along the coast","pages":[
	{"title":"Departure","questions":[{"id":"home","type":"short","title":"Place","required":false}]},
	{"title":"Reading","questions":[{"id":"passage","type":"material","title":"Diary","required":false,"body":"Lighthouse","alternative":"Bridge"}]}
]}}`

type progressTestPage struct {
	Revision  int `json:"revision"`
	PageIndex int `json:"pageIndex"`
	Page      struct {
		Title     string `json:"title"`
		LockAfter bool   `json:"lockAfter"`
		Questions []struct {
			ID       string           `json:"id"`
			Type     string           `json:"type"`
			Title    string           `json:"title"`
			Required bool             `json:"required"`
			Body     string           `json:"body"`
			Rows     []jsontext.Value `json:"rows"`
			Options  []struct {
				ID        string `json:"id"`
				Title     string `json:"title"`
				Exclusive bool   `json:"exclusive"`
			} `json:"options"`
		} `json:"questions"`
	} `json:"page"`
	Answers        map[string]any `json:"answers"`
	CanBack        bool           `json:"canBack"`
	ConfirmDisplay bool           `json:"confirmDisplay"`
	QuoteTitles    []string       `json:"quoteTitles"`
}

func progressInput(session int, action string) map[string]any {
	body := map[string]any{"sessionId": fmt.Sprintf("a9dacef3-4a15-42bb-8900-%012d", session), "action": action}
	if action == "start" {
		body["consented"] = true
	}
	return body
}

func progressMove(session int, action string, revision, request int, answers map[string]any) map[string]any {
	body := progressInput(session, action)
	body["revision"] = revision
	body["requestId"] = fmt.Sprintf("e417be82-5271-4938-9201-%012d", request)
	body["answers"] = answers
	return body
}

func TestSurveyProgress(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	legacy := noteRequest[feedbackBatch](w, "POST", feedbackBatches, feedbackPublication(1, 1), owner, 200)
	w.request("POST", "/api/v1/forms/"+legacy.ID+"/progress", progressInput(1, "start"), respondent, 400)
	w.request("PUT", feedbackPath, map[string]any{"revision": 1, "definition": jsontext.Value(coastStudy)}, owner, 200)
	publish := func(id int) (string, string) {
		t.Helper()
		body := feedbackPublication(2, id)
		body["purpose"], body["englishNotice"] = "pilot", "For a fictional walking tour."
		b := noteRequest[struct {
			feedbackBatch
			EnglishID     string `json:"englishId"`
			EnglishNotice string `json:"englishNotice"`
			Purpose       string `json:"purpose"`
		}](w, "POST", feedbackBatches, body, owner, 200)
		return b.ID, b.EnglishID
	}
	id, englishID := publish(2)
	otherID, _ := publish(3)
	batch := feedbackBatches + "/" + id
	zh, en := "/api/v1/forms/"+id, "/api/v1/forms/"+englishID
	for _, tc := range []struct {
		path, language, title, notice string
		pages                         int
	}{
		{zh, "zh", "岸边观察", feedbackNotice, 4},
		{en, "en", "Along the coast", "For a fictional walking tour.", 2},
	} {
		got := noteRequest[struct {
			Title     string    `json:"title"`
			Language  string    `json:"language"`
			PageCount int       `json:"pageCount"`
			Notice    string    `json:"notice"`
			ExpiresAt time.Time `json:"expiresAt"`
		}](w, "GET", tc.path+"?language=en", nil, respondent, 200)
		if got.Title != tc.title || got.Language != tc.language || got.PageCount != tc.pages || got.Notice != tc.notice || got.ExpiresAt.IsZero() {
			t.Fatalf("wrong invitation: %+v", got)
		}
		w.request("POST", tc.path+"/responses", feedbackSubmission(1, map[string]string{}), respondent, 400)
	}
	counts := func(language string, started, assigned, shown, submitted int) {
		t.Helper()
		_, raw := w.request("GET", batch+"/results?language="+language, nil, owner, 200)
		var result struct {
			Total int
			Study struct {
				Started  int
				Variants []struct{ Assigned, Shown int }
			}
		}
		if err := json.Unmarshal(raw, &result); err != nil {
			t.Fatal(err)
		}
		var allocations, displays int
		for _, v := range result.Study.Variants {
			allocations += v.Assigned
			displays += v.Shown
		}
		if result.Study.Started != started || allocations != assigned || displays != shown || result.Total != submitted {
			t.Fatalf("unexpected %s attempt counts: %+v", language, result)
		}
	}
	counts("zh", 0, 0, 0, 0)
	counts("en", 0, 0, 0, 0)
	step := func(path string, input map[string]any, index, revision int) progressTestPage {
		t.Helper()
		got := noteRequest[progressTestPage](w, "POST", path+"/progress", input, respondent, 200)
		if got.PageIndex != index || got.Revision != revision || got.Answers == nil || got.Page.Questions == nil {
			t.Fatalf("%v expected page %d at revision %d, got %+v", input["action"], index, revision, got)
		}
		return got
	}
	reject := func(path string, body map[string]any, status int) {
		t.Helper()
		w.request("POST", path+"/progress", body, respondent, status)
	}
	shown := func(session, revision int) map[string]any {
		body := progressInput(session, "shown")
		body["revision"] = revision
		return body
	}
	empty := map[string]any{}
	start := progressInput(1, "start")
	resume := progressInput(1, "resume")
	w.request("POST", zh+"/progress", start, owner, 404)
	w.request("POST", zh+"/progress", start, map[string]string{"Host": "q.localhost", "Origin": w.server.URL}, 403)
	for _, tc := range []struct {
		action, extra string
		value         any
	}{
		{"start", "consented", false}, {"start", "answers", empty}, {"start", "language", "en"},
		{"start", "sessionId", "bad"}, {"start", "revision", nil}, {"resume", "requestId", ""},
		{"resume", "consented", false}, {"resume", "quote", "deny"}, {"shown", "revision", 0},
	} {
		body := progressInput(1, tc.action)
		body[tc.extra] = tc.value
		reject(zh, body, 400)
	}
	reject(zh, resume, 404)
	first := step(zh, start, 0, 1)
	if first.CanBack || !first.Page.LockAfter || first.Page.Title != "出发" || len(first.Page.Questions) != 2 || len(first.QuoteTitles) != 0 {
		t.Fatalf("unexpected initial step: %+v", first)
	}
	for _, path := range []string{en, "/api/v1/forms/" + otherID} {
		reject(path, resume, 404)
		reject(path, start, 404)
	}
	reject(zh, shown(1, 1), 400)
	early := map[string]any{"direction": "north", "memo": "微风"}
	reject(zh, progressMove(1, "submit", 1, 1, early), 400)
	reject(zh, progressMove(1, "next", 1, 1, empty), 400)
	reject(zh, progressMove(1, "next", 1, 1, map[string]any{"direction": "north", "time": "day"}), 400)
	lock := progressMove(1, "next", 1, 1, early)
	second := step(zh, lock, 1, 2)
	if second.CanBack || second.ConfirmDisplay || len(second.Answers) != 0 || len(second.Page.Questions) != 1 || second.Page.Questions[0].ID != "route" {
		t.Fatalf("locking unexpectedly allocated or disclosed other pages: %+v", second)
	}
	step(zh, start, 1, 2)
	counts("zh", 1, 0, 0, 0)
	reject(zh, progressMove(1, "back", 2, 2, empty), 400)
	reject(zh, progressMove(1, "next", 1, 1, map[string]any{"direction": "south"}), 409)
	reject(zh, progressMove(1, "next", 1, 2, early), 409)
	reject(zh, progressMove(1, "next", 2, 2, map[string]any{"route": []string{"park"}, "direction": "south"}), 400)
	park := map[string]any{"route": []string{"park"}}
	bay := map[string]any{"route": []string{"bay"}}
	enter := progressMove(1, "next", 2, 2, park)
	reading := step(zh, enter, 2, 3)
	if !reading.ConfirmDisplay || !reading.CanBack || len(reading.Page.Questions) != 3 || len(reading.Answers) != 0 {
		t.Fatalf("expected material with pending display: %+v", reading)
	}
	material := reading.Page.Questions[0].Body
	if material != "灯塔" && material != "石桥" {
		t.Fatalf("unknown assigned material %q", material)
	}
	for _, retry := range []map[string]any{enter, lock, resume, start} {
		if page := step(zh, retry, 2, 3); !page.ConfirmDisplay || page.Page.Questions[0].Body != material {
			t.Fatalf("a replay exposed an old page or reassigned the material: %+v", page)
		}
	}
	reject(zh, progressMove(1, "back", 3, 3, empty), 400)
	reject(zh, progressMove(1, "next", 3, 3, map[string]any{"seen.bird": "yes", "time": "day"}), 400)
	reject(zh, shown(1, 2), 409)

	// Alternate invitations while the first attempt is still unconfirmed.
	// A pair per language must contain both texts, including abandoned attempts.
	step(en, progressInput(3, "start"), 0, 1)
	enFirst := step(en, progressMove(3, "next", 1, 1, empty), 1, 2)
	step(zh, progressInput(2, "start"), 0, 1)
	step(zh, progressMove(2, "next", 1, 1, early), 1, 2)
	zhOther := step(zh, progressMove(2, "next", 2, 2, bay), 2, 3)
	step(en, progressInput(4, "start"), 0, 1)
	enOther := step(en, progressMove(4, "next", 1, 1, empty), 1, 2)
	if got := zhOther.Page.Questions[0].Body; got == material || got != "灯塔" && got != "石桥" || len(zhOther.Page.Questions) != 2 {
		t.Fatalf("second Chinese assignment or hidden matrix incorrect: %+v", zhOther)
	}
	texts := []string{enFirst.Page.Questions[0].Body, enOther.Page.Questions[0].Body}
	if !slices.Contains(texts, "Bridge") || !slices.Contains(texts, "Lighthouse") || !enFirst.ConfirmDisplay {
		t.Fatalf("wrong English assignments: %v", texts)
	}
	counts("zh", 2, 2, 0, 0)
	counts("en", 2, 2, 0, 0)
	reject(en, progressMove(3, "submit", 2, 2, empty), 400)
	step(en, shown(3, 2), 1, 2)
	enSubmit := progressMove(3, "submit", 2, 2, empty)
	enSubmit["quote"] = "deny"
	reject(en, enSubmit, 400)
	delete(enSubmit, "quote")
	noteRequest[feedbackReceipt](w, "POST", en+"/progress", enSubmit, respondent, 200)
	step(zh, shown(2, 3), 2, 3)
	reject(zh, progressMove(2, "next", 3, 3, map[string]any{"seen.bird": "no", "time": "day"}), 400)
	blank := step(zh, progressMove(2, "next", 3, 3, map[string]any{"time": "day"}), 3, 4)
	if len(blank.Page.Questions) != 0 {
		t.Fatalf("fully hidden page leaked follow-up questions: %+v", blank)
	}
	decline := progressMove(2, "submit", 4, 4, empty)
	decline["quote"] = "deny"
	noteRequest[feedbackReceipt](w, "POST", zh+"/progress", decline, respondent, 200)

	for range 2 {
		if step(zh, shown(1, 3), 2, 3).ConfirmDisplay {
			t.Fatal("display confirmation was not idempotent")
		}
	}
	partial := map[string]any{"seen.bird": "yes"}
	back := step(zh, progressMove(1, "back", 3, 3, partial), 1, 4)
	if back.CanBack || len(back.Answers) != 1 || !slices.Equal(back.Answers["route"].([]any), []any{"park"}) {
		t.Fatalf("back lost the saved multi-select or bypassed the lock: %+v", back)
	}
	retained := step(zh, progressMove(1, "next", 4, 4, park), 2, 5)
	if retained.ConfirmDisplay || retained.Page.Questions[0].Body != material || !maps.Equal(retained.Answers, partial) {
		t.Fatalf("re-entry changed the assignment or cleared applicable answers: %+v", retained)
	}
	step(zh, progressMove(1, "back", 5, 5, partial), 1, 6)
	step(zh, progressMove(1, "next", 6, 6, bay), 2, 7)
	step(zh, progressMove(1, "back", 7, 7, empty), 1, 8)
	if page := step(zh, progressMove(1, "next", 8, 8, park), 2, 9); len(page.Answers) != 0 || page.Page.Questions[0].Body != material {
		t.Fatalf("revived a hidden answer or redrew the material: %+v", page)
	}
	reject(zh, progressMove(1, "next", 9, 9, map[string]any{"time": "unsure"}), 400)
	last := step(zh, progressMove(1, "next", 9, 9, map[string]any{"time": "unsure", "seen.bird": "yes"}), 3, 10)
	if len(last.Page.Questions) != 1 || !slices.Equal(last.QuoteTitles, []string{"起点印象", "鸟的样子"}) || len(last.Answers) != 0 {
		t.Fatalf("wrong quote scope or leaked earlier answers: %+v", last)
	}
	changed := strings.Replace(coastStudy, `"correct":"north"`, `"correct":"south"`, 1)
	w.request("PUT", feedbackPath, map[string]any{"revision": 2, "definition": jsontext.Value(changed)}, owner, 200)
	reject(zh, progressMove(1, "next", 10, 10, empty), 400)
	reject(zh, progressMove(1, "submit", 10, 10, early), 400)
	submit := progressMove(1, "submit", 10, 10, map[string]any{"reason": "白色翅膀"})
	submit["quote"] = "allow"
	receipt := noteRequest[feedbackReceipt](w, "POST", zh+"/progress", submit, respondent, 200)
	if receipt.Receipt == "" || receipt.SubmittedAt.IsZero() {
		t.Fatal("missing receipt")
	}
	altered := maps.Clone(submit)
	altered["quote"] = "deny"
	reject(zh, altered, 409)
	reject(en, resume, 404)
	w.request("POST", batch+"/close", nil, owner, 204)
	for _, form := range []string{zh, en} {
		w.request("GET", form, nil, respondent, 410)
		reject(form, progressInput(8, "start"), 410)
	}
	reject(en, progressInput(4, "resume"), 410)
	reject(en, shown(4, 2), 410)
	for _, retry := range []map[string]any{submit, resume, lock, start} {
		if got := noteRequest[feedbackReceipt](w, "POST", zh+"/progress", retry, respondent, 200); got != receipt {
			t.Fatalf("lost the original receipt after closure: %+v", got)
		}
	}
	counts("zh", 2, 2, 2, 2)
	counts("en", 2, 2, 1, 1)
	_, raw := w.request("GET", batch+"/analysis?quotes=true", nil, owner, 200)
	var analysis struct {
		Items []struct {
			ID       string
			Language string
			Scores   map[string]int
			Quote    string
			Fields   map[string]struct{ Value any }
		}
	}
	if err := json.Unmarshal(raw, &analysis); err != nil || len(analysis.Items) != 3 {
		t.Fatalf("wrong completed response count: %s, %v", raw, err)
	}
	got := analysis.Items[0]
	if got.ID == "" || got.ID == receipt.Receipt || got.ID == start["sessionId"] || !maps.Equal(got.Scores, map[string]int{"direction": 1, "time": 0}) || got.Quote != "allow" || got.Fields["memo"].Value != "微风" || got.Fields["reason"].Value != "白色翅膀" {
		t.Fatalf("submission did not use the frozen key or explicit quote scope: %+v", got)
	}
	if analysis.Items[1].Quote != "deny" || analysis.Items[1].Fields["memo"].Value != nil || analysis.Items[2].Language != "en" || analysis.Items[2].Quote != "unset" {
		t.Fatalf("changed omitted or declined permission: %s", raw)
	}
	if _, err := w.app.db.Exec(`UPDATE survey_batches SET created_at = 1, expires_at = 2 WHERE id = ?`, id); err != nil {
		t.Fatal(err)
	}
	w.request("GET", en, nil, respondent, 404)
	reject(zh, submit, 404)
	reject(zh, resume, 404)
	reject(en, progressInput(4, "resume"), 404)
}
