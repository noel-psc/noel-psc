package app

import (
	"encoding/json"
	"encoding/json/jsontext"
	"maps"
	"strings"
	"testing"
)

const ferryOptions = `{"format":"noel-survey/3","title":"渡口回访","pages":[
	{"title":"行程","questions":[{"id":"visits","type":"multiple","title":"到过的渡口","required":false,
	 "options":[{"id":"east","title":"东岸"},{"id":"west","title":"西岸"}]}]},
	{"title":"建议","questions":[
		{"id":"stop","type":"single","title":"想再去的渡口","label":"行程 3.","required":true,"options":[
			{"id":"sunrise","title":"东岸码头","when":{"question":"visits","op":"in","value":["east"]}},
			{"id":"sunset","title":"西岸码头","when":{"question":"visits","op":"in","value":["west"]}}
		]},
		{"id":"note","type":"short","title":"东岸建议","required":false,"when":{"question":"stop","op":"eq","value":"sunrise"}}
	]}
],"english":{"title":"Ferry","pages":[{"title":"Trip","questions":[{"id":"trip","type":"rating","title":"Experience","required":false}]}]}}`

func TestSurveyOptionRulesCollection(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	draft := map[string]any{"revision": 1, "definition": jsontext.Value(ferryOptions)}
	w.request("PUT", feedbackPath, draft, owner, 200)
	w.request("PUT", feedbackPath, draft, owner, 200)
	publication := feedbackPublication(2, 1)
	publication["purpose"] = "pilot"
	notice := strings.Repeat("𠮷", 2000)
	publication["notice"], publication["englishNotice"] = notice, notice
	for _, key := range []string{"notice", "englishNotice"} {
		publication[key] = notice + "x"
		w.request("POST", feedbackBatches, publication, owner, 400)
		publication[key] = notice
	}
	b := noteRequest[reportBatch](w, "POST", feedbackBatches, publication, owner, 200)
	if b.Notice != notice || b.EnglishNotice != notice {
		t.Fatal("publication truncated a notice")
	}
	path := "/api/v1/forms/" + b.ID + "/progress"
	east := map[string]any{"visits": []string{"east"}}
	west := map[string]any{"visits": []string{"west"}}
	first := map[string]any{"stop": "sunrise", "note": "增设座位"}
	w.request("POST", path, progressInput(1, "start"), respondent, 200)
	w.request("POST", path, progressMove(1, "next", 1, 1, east), respondent, 200)
	w.request("POST", path, progressMove(1, "back", 2, 2, first), respondent, 200)
	_, raw := w.request("POST", path, progressMove(1, "next", 3, 3, west), respondent, 200)
	var step progressTestPage
	if err := json.Unmarshal(raw, &step); err != nil {
		t.Fatal(err)
	}
	qs := step.Page.Questions
	if len(step.Answers) != 0 || len(qs) != 1 || len(qs[0].Options) != 1 || qs[0].Options[0].ID != "sunset" {
		t.Fatalf("old answers or options after backtracking: %s", raw)
	}
	for i, bad := range []map[string]any{{}, {"stop": "sunrise"}, {"stop": "sunset", "note": "旧建议"}} {
		w.request("POST", path, progressMove(1, "submit", 4, 4+i, bad), respondent, 400)
	}
	w.request("POST", path, progressMove(1, "submit", 4, 7, map[string]any{"stop": "sunset"}), respondent, 200)
	reportAttempt(w, respondent, b.ID, 2, "", map[string]any{}, map[string]any{})
	reportAttempt(w, respondent, b.ID, 3, "", east, map[string]any{"stop": "sunrise"})

	batch := feedbackBatches + "/" + b.ID
	results := noteRequest[reportResults](w, "GET", batch+"/results", nil, owner, 200)
	expectDocument(t, results.Definition, jsontext.Value(ferryOptions))
	if results.Total != 3 || len(results.Questions) != 3 {
		t.Fatalf("unexpected results: %+v", results)
	}
	stop, note := results.Questions[1], results.Questions[2]
	if stop.Eligible != 2 || stop.Answered != 2 || !maps.Equal(stop.OptionCounts, map[string]int{"sunrise": 1, "sunset": 1}) || note.Eligible != 1 || note.Answered != 0 {
		t.Fatalf("wrong denominators or retained earlier text: %+v", results.Questions)
	}
	report := noteRequest[reportPage](w, "GET", batch+"/analysis", nil, owner, 200)
	skipped, blank := 0, 0
	for _, item := range report.Items {
		if field := item.Fields["stop"]; field.Status == "skipped" && field.Code == 98 {
			skipped++
		}
		if field := item.Fields["note"]; field.Status == "blank" && field.Code == 99 {
			blank++
		}
	}
	if skipped != 1 || blank != 1 {
		t.Fatalf("unavailable choices and unanswered fields were conflated: %+v", report.Items)
	}
}
