package app

import (
	"encoding/json"
	"encoding/json/jsontext"
	"maps"
	"slices"
	"strings"
	"testing"
)

const weekendSurvey = `{"format":"noel-survey/2","title":"周末观察","pages":[{"title":"沿途风景","questions":[
	{"id":"guide","type":"material","title":"先读这段话","required":false,"body":"回忆最近一个周末。\n\n按地点填写 <观察记录>。"},
	{"id":"visit","type":"matrix","title":"到访次数","required":true,"options":[{"id":"never","title":"没去过"},{"id":"once","title":"一次"},{"id":"often","title":"多次"}],"rows":[
		{"id":"park","title":"公园","special":{"id":"constructor","title":"记不清"}},
		{"id":"lake","title":"湖边","required":false}]},
	{"id":"activity","type":"matrix_multiple","title":"做了什么","required":true,"options":[{"id":"walk","title":"散步"},{"id":"photo","title":"摄影"},{"id":"bird","title":"观鸟"},{"id":"none","title":"都没有","exclusive":true}],"maxSelections":2,
		"when":{"op":"any","rules":[{"question":"visit.park","op":"in","value":["once","often"]},{"question":"visit.lake","op":"in","value":["once","often"]}]},
		"rows":[{"id":"park","title":"公园","when":{"question":"visit.park","op":"in","value":["once","often"]}},
			{"id":"lake","title":"湖边","required":false,"when":{"question":"visit.lake","op":"in","value":["once","often"]}}]},
	{"id":"view","type":"scale","title":"视野如何","required":false,"options":[{"id":"narrow","title":"狭窄"},{"id":"open","title":"开阔"}],"rows":[
		{"id":"park","title":"公园","required":true,"when":{"question":"activity.park","op":"in","value":["photo","walk"]},"special":{"id":"unsure","title":"无法判断"}},
		{"id":"lake","title":"湖边","when":{"question":"activity.lake","op":"in","value":["bird"]},"special":{"id":"closed","title":"观景台关闭"}}]},
	{"id":"detail","type":"short","title":"为什么无法判断","required":true,"when":{"op":"all","rules":[{"question":"view.park","op":"eq","value":"unsure"},{"question":"activity.park","op":"in","value":["photo"]}]}},
	{"id":"constructor","type":"multiple","title":"下次主题","required":false,"options":[{"id":"walk","title":"散步"},{"id":"photo","title":"摄影"}],"maxSelections":1}
]}]}`

func TestSurveyResearchDraft(t *testing.T) {
	w, owner, _ := feedbackWorkspace(t)
	for _, raw := range []string{
		strings.Replace(weekendSurvey, "survey/2", "survey/1", 1),
		strings.Replace(weekendSurvey, `\n\n`, `\r\n`, 1),
		strings.Replace(weekendSurvey, `"required":false,"when"`, `"required":null,"when"`, 1),
		strings.Replace(weekendSurvey, `"maxSelections":1`, `"maxSelections":null`, 1),
		strings.Replace(weekendSurvey, `"exclusive":true`, `"exclusive":false`, 1),
		strings.Replace(weekendSurvey, `"unsure"`, `"unsure","extra":1`, 1),
		strings.Replace(weekendSurvey, `"op":"any"`, `"op":"any","value":null`, 1),
		strings.Replace(weekendSurvey, `"question":"visit.park"`, `"question":"visit.park","rules":[]`, 1),
	} {
		w.request("PUT", feedbackPath, map[string]any{"revision": 1, "definition": jsontext.Value(raw)}, owner, 400)
	}
	for i, raw := range []string{
		`{"format":"noel-survey/2","title":"周末观察","pages":[{"title":"沿途风景","questions":[{"id":"guide","type":"material","title":"说明","required":false,"body":"先读这段话。"}]}]}`,
		strings.Replace(weekendSurvey, `回忆最近一个周末。\n\n按地点填写 <观察记录>。`, "", 1),
		strings.Replace(weekendSurvey, `"湖边"`, `" 公园　"`, 1),
	} {
		body := map[string]any{"revision": i + 1, "definition": jsontext.Value(raw)}
		_, saved := w.request("PUT", feedbackPath, body, owner, 200)
		var draft struct {
			Definition *jsontext.Value `json:"definition"`
		}
		if err := json.Unmarshal(saved, &draft); err != nil {
			t.Fatal(err)
		}
		expectDocument(t, draft.Definition, jsontext.Value(raw))
		w.request("POST", feedbackBatches, feedbackPublication(i+2, i+1), owner, 400)
	}
}

func TestSurveyResearchFrozenRows(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	publish := func(revision int) feedbackBatch {
		t.Helper()
		return noteRequest[feedbackBatch](w, "POST", feedbackBatches, feedbackPublication(revision, revision), owner, 200)
	}
	legacy := publish(1)
	legacyPost := "/api/v1/forms/" + legacy.ID + "/responses"
	legacyInput := feedbackSubmission(1, map[string]string{"satisfaction": "2", "reason": "增加示范"})
	legacyReceipt := noteRequest[feedbackReceipt](w, "POST", legacyPost, legacyInput, respondent, 200)
	save := map[string]any{"revision": 1, "definition": jsontext.Value(weekendSurvey)}
	w.request("PUT", feedbackPath, save, owner, 200)
	w.request("PUT", feedbackPath, save, owner, 200)
	b := publish(2)
	form, batch := "/api/v1/forms/"+b.ID, feedbackBatches+"/"+b.ID
	post := form + "/responses"
	empty := noteRequest[feedbackResults](w, "GET", batch+"/results", nil, owner, 200)
	if empty.Total != 0 || len(empty.Questions) != 8 || !maps.Equal(empty.Questions[4].OptionCounts, map[string]int{"narrow": 0, "open": 0, "unsure": 0}) {
		t.Fatalf("missing initial row options: %+v", empty)
	}
	for _, answers := range []map[string]any{
		{"visit.park": "never", "other": "extra"},
		{"visit.park": "never", "guide": "已读"},
		{"visit.park": "never", "visit": "once"},
		{"visit.park": "never", "activity.hill": []string{"walk"}},
		{"visit.park": "never", "visit.lake": "constructor"},
		{"visit.park": "never", "constructor": []string{"photo", "walk"}},
		{"visit.park": "once"},
		{"visit.park": "once", "activity.park": []string{"walk", "none"}, "view.park": "open"},
		{"visit.park": "once", "activity.park": []string{"walk", "photo", "bird"}, "view.park": "open"},
		{"visit.park": "once", "activity.park": []string{"walk"}},
		{"visit.park": "once", "activity.park": []string{"walk"}, "view.park": "closed"},
		{"visit.park": "once", "activity.park": []string{"walk"}, "view.park": "1"},
		{"visit.park": "once", "activity.park": []string{"photo"}, "view.park": "unsure"},
	} {
		w.request("POST", post, feedbackSubmission(1, answers), respondent, 400)
	}
	first := map[string]any{
		"visit.park": "often", "visit.lake": "once", "activity.park": []string{"photo", "walk"}, "activity.lake": []string{"bird"},
		"view.park": "unsure", "view.lake": "open", "detail": "雾太大", "constructor": []string{"walk"},
	}
	receipt := noteRequest[feedbackReceipt](w, "POST", post, feedbackSubmission(1, first), respondent, 200)
	hidden := map[string]any{"visit.park": "constructor", "activity.park": nil, "activity.lake": 1, "view.park": "unsure", "detail": "改答前的内容"}
	second := noteRequest[feedbackReceipt](w, "POST", post, feedbackSubmission(2, hidden), respondent, 200)
	if retry := noteRequest[feedbackReceipt](w, "POST", post, feedbackSubmission(2, map[string]string{"visit.park": "constructor"}), respondent, 200); retry != second {
		t.Fatal("hidden answers affected the receipt")
	}
	w.request("POST", post, feedbackSubmission(3, map[string]any{
		"visit.park": "once", "visit.lake": "once", "activity.park": []string{"none"}, "constructor": []string{"photo"},
	}), respondent, 200)

	revised := strings.ReplaceAll(weekendSurvey, `"unsure"`, `"unclear"`)
	revised = strings.Replace(revised, `"maxSelections":2`, `"maxSelections":1`, 1)
	w.request("PUT", feedbackPath, map[string]any{"revision": 2, "definition": jsontext.Value(revised)}, owner, 200)
	newer := publish(3)
	newPost := "/api/v1/forms/" + newer.ID + "/responses"
	w.request("POST", newPost, feedbackSubmission(1, first), respondent, 400)
	w.request("POST", newPost, feedbackSubmission(1, map[string]any{
		"visit.park": "never", "visit.lake": "often", "activity.lake": []string{"bird"}, "view.lake": "closed",
	}), respondent, 200)
	current := noteRequest[feedbackResults](w, "GET", feedbackBatches+"/"+newer.ID+"/results", nil, owner, 200)
	expectDocument(t, current.Definition, jsontext.Value(revised))
	if current.Total != 1 || len(current.Questions) != 8 || current.Questions[2].Eligible != 0 || current.Questions[3].Answered != 1 || current.Questions[5].OptionCounts["closed"] != 1 {
		t.Fatalf("wrong new batch counts: %+v", current)
	}
	oldForm := noteRequest[struct {
		Definition *jsontext.Value `json:"definition"`
		Notice     string          `json:"notice"`
		ExpiresAt  string          `json:"expiresAt"`
	}](w, "GET", form, nil, respondent, 200)
	expectDocument(t, oldForm.Definition, jsontext.Value(weekendSurvey))
	w.request("POST", post, feedbackSubmission(4, map[string]any{
		"visit.park": "often", "visit.lake": "never", "activity.park": []string{"photo"}, "activity.lake": []string{"bird"},
		"view.park": "narrow", "view.lake": "open", "detail": "旧追问",
	}), respondent, 200)
	w.request("POST", batch+"/close", nil, owner, 204)
	first["activity.park"] = []string{"walk", "photo"}
	if retry := noteRequest[feedbackReceipt](w, "POST", post, feedbackSubmission(1, first), respondent, 200); retry != receipt {
		t.Fatal("reordering a selection after closure lost the original receipt")
	}
	first["view.lake"] = "closed"
	w.request("POST", post, feedbackSubmission(1, first), respondent, 409)
	if replay := publish(2); replay.ID != b.ID || !replay.Closed || replay.Total != 4 {
		t.Fatalf("publication retry did not recover the closed batch: %+v", replay)
	}
	old := noteRequest[feedbackResults](w, "GET", batch+"/results", nil, owner, 200)
	expectDocument(t, old.Definition, jsontext.Value(weekendSurvey))
	if old.Total != 4 || len(old.Questions) != 8 {
		t.Fatalf("wrong number of responses or fields: %+v", old)
	}
	for i, want := range []struct {
		id                 string
		eligible, answered int
		options            map[string]int
	}{
		{"visit.park", 4, 4, map[string]int{"never": 0, "once": 1, "often": 2, "constructor": 1}},
		{"visit.lake", 4, 3, map[string]int{"never": 1, "once": 2, "often": 0}},
		{"activity.park", 3, 3, map[string]int{"walk": 1, "photo": 2, "bird": 0, "none": 1}},
		{"activity.lake", 2, 1, map[string]int{"walk": 0, "photo": 0, "bird": 1, "none": 0}},
		{"view.park", 2, 2, map[string]int{"narrow": 1, "open": 0, "unsure": 1}},
		{"view.lake", 1, 1, map[string]int{"narrow": 0, "open": 1, "closed": 0}},
		{"detail", 1, 1, nil},
		{"constructor", 4, 2, map[string]int{"walk": 1, "photo": 1}},
	} {
		got := old.Questions[i]
		if got.ID != want.id || got.Eligible != want.eligible || got.Answered != want.answered || got.Distribution != nil || !maps.Equal(got.OptionCounts, want.options) {
			t.Errorf("wrong frozen counts at %d: %+v", i, got)
		}
	}
	comments := noteRequest[feedbackComments](w, "GET", batch+"/comments?question=detail", nil, owner, 200)
	if !slices.Equal(comments.Items, []string{"雾太大"}) {
		t.Fatalf("retained stale follow-up: %+v", comments)
	}
	w.request("GET", batch+"/comments?question=view.park", nil, owner, 400)
	if replay := noteRequest[feedbackReceipt](w, "POST", legacyPost, legacyInput, respondent, 200); replay != legacyReceipt {
		t.Fatal("upgrading the draft invalidated the v1 receipt")
	}
	v1 := noteRequest[feedbackResults](w, "GET", feedbackBatches+"/"+legacy.ID+"/results", nil, owner, 200)
	expectDocument(t, v1.Definition, feedbackDefinition(2))
	if v1.Total != 1 || len(v1.Questions) != 2 || !slices.Equal(v1.Questions[0].Distribution, []int{0, 1, 0, 0, 0}) || v1.Questions[1].Answered != 1 {
		t.Fatalf("upgrade changed v1 answers: %+v", v1)
	}
}
