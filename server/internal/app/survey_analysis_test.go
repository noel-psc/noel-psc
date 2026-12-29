package app

import (
	"encoding/json/jsontext"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"testing"
	"time"
)

const lanternSurvey = `{"format":"noel-survey/3","title":"花灯路线","pages":[
	{"title":"出发","questions":[
		{"id":"gate","title":"入口在哪边","type":"single","required":true,"correct":"left","options":[{"id":"left","title":"左"},{"id":"unknown","title":"不确定","code":96}]}
	]},
	{"title":"灯会","questions":[
		{"id":"guide","title":"说明","type":"material","required":false,"body":"先看太阳灯。","alternative":"先看月亮灯。"},
		{"id":"sign","title":"哪个图案代表白天","type":"single","required":true,"correct":"sun","options":[{"id":"sun","title":"太阳"},{"id":"moon","title":"月亮"}]},
		{"id":"light","title":"入口亮度","type":"rating","required":false,"when":{"question":"gate","op":"eq","value":"left"}},
		{"id":"sound","title":"声音","type":"scale","required":false,"options":[{"id":"low","title":"轻"},{"id":"high","title":"响"}],"rows":[{"id":"bell","title":"风铃","special":{"id":"unsure","title":"无法判断","code":97}}]},
		{"id":"note","title":"感想","type":"long","required":false,"quote":true},
		{"id":"memo","title":"分类","type":"short","required":false}
	]}
],"english":{"title":"Lanterns","pages":[{"title":"Lights","questions":[
	{"id":"gate","title":"Which entrance?","type":"single","required":true,"correct":"right","options":[{"id":"right","title":"Right"},{"id":"left","title":"Left"}]},
	{"id":"note","title":"Category","type":"short","required":false},
	{"id":"memo","title":"Impressions","type":"long","required":false,"quote":true}
]}]}}`

type reportBatch struct {
	feedbackBatch
	EnglishID     string `json:"englishId"`
	EnglishNotice string `json:"englishNotice"`
	Purpose       string `json:"purpose"`
}

type reportResults struct {
	feedbackResults
	Study struct {
		Started       int                        `json:"started"`
		ClientCounts  map[string]int             `json:"clientCounts"`
		CorrectCounts map[string]int             `json:"correctCounts"`
		ScoreTotal    int                        `json:"scoreTotal"`
		QuoteCounts   map[string]int             `json:"quoteCounts"`
		Dimensions    map[string]dimensionReport `json:"dimensions"`
		Variants      []struct {
			Variant   string `json:"variant"`
			Assigned  int    `json:"assigned"`
			Shown     int    `json:"shown"`
			Submitted int    `json:"submitted"`
		} `json:"variants"`
	} `json:"study"`
}

type reportComments struct {
	feedbackComments
	Permitted []bool `json:"permitted"`
}

type reportPage struct {
	AsOf       time.Time `json:"asOf"`
	NextBefore int64     `json:"nextBefore"`
	Items      []struct {
		ID         string                   `json:"id"`
		Language   string                   `json:"language"`
		Client     string                   `json:"client"`
		DurationMs *int64                   `json:"durationMs"`
		Variant    string                   `json:"variant"`
		AssignedMs *int64                   `json:"assignedMs"`
		ShownMs    *int64                   `json:"shownMs"`
		Quote      string                   `json:"quote"`
		Scores     map[string]int           `json:"scores"`
		Score      int                      `json:"score"`
		Order      *reportOrder             `json:"order"`
		Dimensions map[string]dimensionFact `json:"dimensions"`
		Fields     map[string]struct {
			Status    string         `json:"status"`
			Code      int            `json:"code"`
			Value     jsontext.Value `json:"value"`
			RawScore  *int           `json:"rawScore"`
			ItemScore *int           `json:"itemScore"`
		} `json:"fields"`
	} `json:"items"`
}

// Stop before a nil page to leave an unfinished attempt in the same batch.
func reportAttempt(w *workspaceTest, respondent map[string]string, invitation string, n int, quote string, pages ...map[string]any) map[string]any {
	w.t.Helper()
	path := "/api/v1/forms/" + invitation + "/progress"
	session := fmt.Sprintf("739f1863-2257-4157-a791-%012d", n)
	step := noteRequest[map[string]any](w, "POST", path, map[string]any{"sessionId": session, "action": "start", "consented": true}, respondent, 200)
	for i, answers := range pages {
		if answers == nil {
			break
		}
		if step["confirmDisplay"] == true {
			w.request("POST", path, map[string]any{"sessionId": session, "action": "shown", "revision": step["revision"]}, respondent, 200)
		}
		body := map[string]any{
			"sessionId": session, "action": "next", "revision": step["revision"], "answers": answers,
			"requestId": fmt.Sprintf("ad671109-4142-491c-af00-%012d", n*100+i),
		}
		if i == len(pages)-1 {
			body["action"] = "submit"
			if quote != "" {
				body["quote"] = quote
			}
		}
		step = noteRequest[map[string]any](w, "POST", path, body, respondent, 200)
	}
	return step
}

func TestSurveyClientAttribution(t *testing.T) {
	w, owner, web := feedbackWorkspace(t)
	w.request("PUT", feedbackPath, map[string]any{"revision": 1, "definition": jsontext.Value(lanternSurvey)}, owner, 200)
	publish := feedbackPublication(2, 1)
	publish["purpose"], publish["englishNotice"] = "demo", "Follow the lanterns."
	b := noteRequest[reportBatch](w, "POST", feedbackBatches, publish, owner, 200)
	path := "/api/v1/forms/" + b.EnglishID + "/progress"
	private := feedbackBatches + "/" + b.ID
	// A native POST has neither a workspace cookie nor a browser Origin.
	native := map[string]string{"Host": "q.localhost", "Referer": "https://servicewechat.com/test/page-frame.html"}
	start := progressInput(81, "start")
	for _, bad := range []any{"other", "unknown", "", nil} {
		start["client"] = bad
		w.request("POST", path, start, native, 400)
	}
	start["client"] = "wechat"
	w.request("POST", path, start, map[string]string{"Host": "q.localhost", "Origin": "https://other.invalid"}, 403)
	w.request("POST", path, start, native, 200)
	start["client"] = "web"
	w.request("POST", path, start, web, 200)
	modify := progressMove(81, "submit", 1, 91, map[string]any{"gate": "left"})
	modify["client"] = "web"
	w.request("POST", path, modify, native, 400)
	delete(modify, "client")
	w.request("POST", path, modify, native, 200)
	w.request("POST", path, modify, native, 200)
	second := progressInput(82, "start")
	second["client"] = "web"
	w.request("POST", path, second, web, 200)
	w.request("POST", path, progressMove(82, "submit", 1, 92, map[string]any{"gate": "right"}), web, 200)
	w.request("POST", path, progressInput(83, "start"), web, 200)
	stats := noteRequest[reportResults](w, "GET", private+"/results?language=en", nil, owner, 200)
	if stats.Total != 2 || stats.Study.Started != 3 || !maps.Equal(stats.Study.ClientCounts, map[string]int{"wechat": 1, "web": 1, "unknown": 0}) {
		t.Fatalf("replay, language or unfinished response changed client counts: %+v", stats.Study)
	}
	page := noteRequest[reportPage](w, "GET", private+"/analysis", nil, owner, 200)
	if len(page.Items) != 2 || page.Items[0].Client != "web" || page.Items[0].Score != 1 || page.Items[1].Client != "wechat" || page.Items[1].Score != 0 {
		t.Fatalf("client substituted on retry or joined to the wrong answer: %+v", page)
	}
}

func TestSurveyAnalysisEditionsAndQuotes(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	w.request("PUT", feedbackPath, map[string]any{"revision": 1, "definition": jsontext.Value(lanternSurvey)}, owner, 200)
	publish := func(n int) reportBatch {
		t.Helper()
		body := feedbackPublication(2, n)
		body["purpose"], body["englishNotice"] = "pilot", "For route planning only."
		return noteRequest[reportBatch](w, "POST", feedbackBatches, body, owner, 200)
	}
	b := publish(1)
	batch := feedbackBatches + "/" + b.ID
	left := map[string]any{"gate": "left"}
	first := reportAttempt(w, respondent, b.ID, 1, "allow", left, map[string]any{"sign": "sun", "light": "5", "sound.bell": "unsure", "note": "获准引用", "memo": "仅分类"})
	reportAttempt(w, respondent, b.ID, 2, "deny", map[string]any{"gate": "unknown"}, map[string]any{"sign": "moon", "note": "拒绝摘引"})
	reportAttempt(w, respondent, b.ID, 3, "", left, map[string]any{"sign": "moon", "note": "未选许可"})
	reportAttempt(w, respondent, b.EnglishID, 4, "allow", map[string]any{"gate": "right", "note": "private", "memo": "quote me"})
	reportAttempt(w, respondent, b.ID, 5, "")
	reportAttempt(w, respondent, b.ID, 6, "", left, nil)
	other := publish(2)
	reportAttempt(w, respondent, other.EnglishID, 7, "allow", map[string]any{"gate": "left", "memo": "different batch"})
	w.request("PUT", feedbackPath, feedbackSave(2, 1), owner, 200)
	w.request("POST", batch+"/close", nil, owner, 204)

	zh := noteRequest[reportResults](w, "GET", batch+"/results", nil, owner, 200)
	en := noteRequest[reportResults](w, "GET", batch+"/results?language=en", nil, owner, 200)
	for _, got := range []reportResults{zh, en} {
		expectDocument(t, got.Definition, jsontext.Value(lanternSurvey))
	}
	if zh.Total != 3 || zh.Study.Started != 5 || zh.Study.ClientCounts["unknown"] != 3 || len(zh.Study.Variants) != 2 || zh.Study.ScoreTotal != 3 ||
		!maps.Equal(zh.Study.CorrectCounts, map[string]int{"gate": 2, "sign": 1}) || !maps.Equal(zh.Study.QuoteCounts, map[string]int{"allow": 1, "deny": 1, "unset": 1}) {
		t.Fatalf("mixed started, assigned and completed attempts: %+v", zh)
	}
	shown := 0
	for _, g := range zh.Study.Variants {
		if g.Assigned != 2 || g.Shown != g.Submitted {
			t.Fatalf("unexpected group counts: %+v", g)
		}
		shown += g.Shown
	}
	if shown != 3 || len(zh.Questions) != 6 || !maps.Equal(zh.Questions[0].OptionCounts, map[string]int{"left": 2, "unknown": 1}) ||
		zh.Questions[2].ID != "light" || zh.Questions[2].Eligible != 2 || zh.Questions[2].Answered != 1 || !slices.Equal(zh.Questions[2].Distribution, []int{0, 0, 0, 0, 1}) ||
		zh.Questions[3].ID != "sound.bell" || zh.Questions[3].OptionCounts["unsure"] != 1 {
		t.Fatalf("wrong material or final path counts: %+v", zh)
	}
	if en.Total != 1 || en.Study.Started != 1 || en.Study.Variants == nil || len(en.Study.Variants) != 0 || en.Study.ScoreTotal != 1 ||
		!maps.Equal(en.Study.CorrectCounts, map[string]int{"gate": 1}) || !maps.Equal(en.Study.QuoteCounts, map[string]int{"allow": 1, "deny": 0, "unset": 0}) ||
		len(en.Questions) != 3 || !maps.Equal(en.Questions[0].OptionCounts, map[string]int{"right": 1, "left": 0}) {
		t.Fatalf("mixed language editions or batches: %+v", en)
	}
	for _, tc := range []struct {
		query     string
		items     []string
		permitted []bool
	}{
		{"question=note", []string{"未选许可", "拒绝摘引", "获准引用"}, []bool{false, false, true}},
		{"question=memo&language=zh", []string{"仅分类"}, []bool{false}},
		{"question=memo&language=en", []string{"quote me"}, []bool{true}},
		{"question=note&language=en", []string{"private"}, []bool{false}},
		{"question=note&before=1", []string{}, []bool{}},
	} {
		got := noteRequest[reportComments](w, "GET", batch+"/comments?"+tc.query, nil, owner, 200)
		if got.Permitted == nil || !slices.Equal(got.Items, tc.items) || !slices.Equal(got.Permitted, tc.permitted) {
			t.Errorf("%s: misaligned comments and quote permissions: %+v", tc.query, got)
		}
	}

	for _, query := range []string{"", "?quotes=false", "?quotes=true"} {
		page := noteRequest[reportPage](w, "GET", batch+"/analysis"+query, nil, owner, 200)
		if len(page.Items) != 4 || page.NextBefore != 0 {
			t.Fatalf("expected only completed records from this batch: %+v", page)
		}
		for i, record := range page.Items {
			if record.ID == "" || record.ID == first["receipt"] || record.ID == "739f1863-2257-4157-a791-000000000001" || record.DurationMs == nil || *record.DurationMs < 0 {
				t.Fatalf("invalid record identity or duration: %+v", record)
			}
			if record.Quote != []string{"allow", "unset", "deny", "allow"}[i] || record.Score != []int{1, 1, 0, 2}[i] {
				t.Fatalf("score or permission attached to the wrong submission: %+v", record)
			}
			if i == 0 {
				if record.Language != "en" || len(record.Fields) != 3 || record.Variant != "" || record.AssignedMs != nil || record.ShownMs != nil || !maps.Equal(record.Scores, map[string]int{"gate": 1}) {
					t.Fatalf("wrong English fields or allocation: %+v", record)
				}
			} else if record.Language != "zh" || len(record.Fields) != 6 || record.Variant != "A" && record.Variant != "B" || record.AssignedMs == nil || record.ShownMs == nil ||
				*record.AssignedMs < 0 || *record.AssignedMs > *record.ShownMs || *record.ShownMs > *record.DurationMs {
				t.Fatalf("expected relative assignment and display times: %+v", record)
			}
			var wantNote, wantMemo string
			if query == "?quotes=true" {
				if i == 3 {
					wantNote = `"获准引用"`
				}
				if i == 0 {
					wantMemo = `"quote me"`
				}
			}
			if record.Fields["note"].Status != "answered" || string(record.Fields["note"].Value) != wantNote || string(record.Fields["memo"].Value) != wantMemo {
				t.Fatalf("%s: text escaped its permission scope: %+v", query, record)
			}
		}
		latest, denied, allowed := page.Items[1], page.Items[2], page.Items[3]
		if !maps.Equal(latest.Scores, map[string]int{"gate": 1, "sign": 0}) || latest.Fields["light"].Code != 99 || latest.Fields["light"].Status != "blank" ||
			denied.Fields["light"].Status != "skipped" || denied.Fields["light"].Code != 98 || denied.Fields["gate"].Code != 96 || string(denied.Fields["gate"].Value) != `"unknown"` ||
			allowed.Fields["sound.bell"].Code != 97 || string(allowed.Fields["sound.bell"].Value) != `"unsure"` || string(allowed.Fields["light"].Value) != `"5"` {
			t.Fatalf("missing frozen fields or analysis codes: %+v", page)
		}
	}
}

const lanternRating = `{"format":"noel-survey/3","title":"花灯","pages":[{"title":"灯光","questions":[{"id":"stars","title":"亮度","type":"rating","required":true}]}]}`

func TestSurveyAnalysisCursor(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	w.request("PUT", feedbackPath, map[string]any{"revision": 1, "definition": jsontext.Value(lanternRating)}, owner, 200)
	publish := feedbackPublication(2, 1)
	publish["purpose"] = "demo"
	b := noteRequest[reportBatch](w, "POST", feedbackBatches, publish, owner, 200)
	path := feedbackBatches + "/" + b.ID + "/analysis"
	get := func(query string) reportPage {
		t.Helper()
		return noteRequest[reportPage](w, "GET", path+query, nil, owner, 200)
	}
	if empty := get(""); empty.Items == nil || len(empty.Items) != 0 || empty.NextBefore != 0 {
		t.Fatalf("invalid empty export: %+v", empty)
	}
	for i := 1; i <= 50; i++ {
		reportAttempt(w, respondent, b.ID, i, "", map[string]any{"stars": strconv.Itoa((i-1)%5 + 1)})
	}
	exact := get("")
	if len(exact.Items) > 0 && (exact.Items[0].Dimensions != nil || exact.Items[0].Fields["stars"].ItemScore != nil) {
		t.Fatal("an unconfigured legacy rating acquired a research score")
	}
	w.request("GET", path+"?language=en", nil, owner, 400)
	if len(exact.Items) != 50 || exact.NextBefore != 0 || string(exact.Items[0].Fields["stars"].Value) != `"5"` || exact.Items[0].Scores == nil || len(exact.Items[0].Scores) != 0 {
		t.Fatal("incorrect cursor or scores at exactly 50 submissions")
	}
	reportAttempt(w, respondent, b.ID, 51, "", map[string]any{"stars": "2"})
	page := get("?quotes=false")
	if len(page.Items) != 50 || page.NextBefore <= 0 || string(page.Items[0].Fields["stars"].Value) != `"2"` {
		t.Fatal("missing newest submission or cursor at 51 submissions")
	}
	for i, item := range page.Items[1:] {
		if item.ID == "" || item.ID != exact.Items[i].ID || string(item.Fields["stars"].Value) != string(exact.Items[i].Fields["stars"].Value) {
			t.Fatalf("record order, answer or opaque ID changed at %d", i)
		}
	}
	tail := get("?before=" + strconv.FormatInt(page.NextBefore, 10))
	if len(tail.Items) != 1 || tail.NextBefore != 0 || tail.Items[0].ID != exact.Items[49].ID || string(tail.Items[0].Fields["stars"].Value) != `"1"` {
		t.Fatalf("lost or repeated a response across the cursor: %+v", tail)
	}
}

func TestSurveyAnalysisAccessAndQueries(t *testing.T) {
	w, owner, _ := feedbackWorkspace(t)
	legacy := noteRequest[feedbackBatch](w, "POST", feedbackBatches, feedbackPublication(1, 1), owner, 200)
	old := feedbackBatches + "/" + legacy.ID
	w.request("GET", old+"/analysis", nil, owner, 400)
	w.request("GET", old+"/results?language=en", nil, owner, 400)
	w.request("GET", old+"/comments?question=reason&language=en", nil, owner, 400)
	w.request("PUT", feedbackPath, map[string]any{"revision": 1, "definition": jsontext.Value(lanternSurvey)}, owner, 200)
	publish := feedbackPublication(2, 2)
	publish["purpose"], publish["englishNotice"] = "live", "For route planning only."
	b := noteRequest[reportBatch](w, "POST", feedbackBatches, publish, owner, 200)
	batch := feedbackBatches + "/" + b.ID
	other := surveysPath + "/e8346afb-e2a7-41de-82b7-829ba75978a3"
	w.request("PUT", other, feedbackSave(0, 2), owner, 200)
	for _, suffix := range []string{"/results?language=en", "/comments?question=memo&language=en", "/analysis?quotes=true", "/analysis?language=en&quotes=false"} {
		w.request("GET", batch+suffix, nil, nil, 401)
		w.request("GET", batch+suffix, nil, map[string]string{"Host": "q.localhost", "Cookie": owner["Cookie"]}, 404)
		w.request("GET", batch+suffix, nil, map[string]string{"Origin": "http://q.localhost", "Cookie": owner["Cookie"]}, 403)
		w.request("GET", other+"/batches/"+b.ID+suffix, nil, owner, 404)
		w.request("GET", feedbackBatches+"/"+b.EnglishID+suffix, nil, owner, 404)
	}
	for _, path := range []string{
		"/results?language=", "/results?language=de", "/results?language=en&language=zh", "/results?before=1",
		"/comments", "/comments?question=gate", "/comments?question=note&question=memo", "/comments?question=memo&language=xx",
		"/comments?question=note&before=0", "/comments?question=note&before=1&before=2", "/comments?question=note&quotes=true",
		"/analysis?language=", "/analysis?language=de", "/analysis?language=en&language=zh",
		"/analysis?quotes=", "/analysis?quotes=1", "/analysis?quotes=false&quotes=true", "/analysis?quotes=true;before=2",
		"/analysis?before=-1", "/analysis?before=0", "/analysis?before=9223372036854775808", "/analysis?before=2&before=1",
	} {
		w.request("GET", batch+path, nil, owner, 400)
	}
}
