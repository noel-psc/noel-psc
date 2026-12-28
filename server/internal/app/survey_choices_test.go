package app

import (
	"encoding/json/jsontext"
	"maps"
	"slices"
	"strings"
	"testing"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
)

const (
	surveyAttend = `{"id":"attend","type":"single","title":"怎么参加？","required":false,"options":[{"id":"room","title":"现场"},{"id":"web","title":"线上"},{"id":"other","title":"其他"}]}`
	surveyScore  = `{"id":"score","type":"rating","title":"场地评分","required":false,"when":{"question":"attend","op":"eq","value":"room"}}`
	surveyDetail = `{"id":"detail","type":"short","title":"主要问题","required":true,"when":{"question":"score","op":"lte","value":2}}`
	surveyTopics = `{"id":"topics","type":"multiple","title":"还想听什么？","required":false,"options":[{"id":"z","title":"自然"},{"id":"a","title":"艺术"},{"id":"other","title":"其他"}],"when":{"question":"attend","op":"eq","value":"room"}}`
	surveyNote   = `{"id":"note","type":"long","title":"其他意见","required":false}`
)

func surveyQuestions(items ...string) jsontext.Value {
	return jsontext.Value(`{"format":"noel-survey/1","title":"工作坊反馈","pages":[{"title":"活动体验","questions":[` + strings.Join(items, ",") + `]}]}`)
}

func TestSurveyChoiceDraftAndPublication(t *testing.T) {
	w, owner, _ := feedbackWorkspace(t)
	for _, invalid := range []jsontext.Value{
		surveyQuestions(surveyScore, surveyAttend),
		surveyQuestions(surveyAttend, strings.Replace(surveyScore, `"room"`, `"removed"`, 1)),
		surveyQuestions(surveyAttend, strings.Replace(surveyScore, `"room"`, `1`, 1)),
		surveyQuestions(surveyAttend, surveyTopics, strings.Replace(surveyScore, `"attend"`, `"topics"`, 1)),
		surveyQuestions(surveyAttend, surveyScore, strings.Replace(surveyDetail, `"value":2`, `"value":"2"`, 1)),
		surveyQuestions(surveyAttend, surveyScore, strings.Replace(surveyDetail, `"value":2`, `"value":1.5`, 1)),
		surveyQuestions(`{"id":"q","type":"multiple","required":false,"title":"问题"}`),
		surveyQuestions(`{"id":"q","type":"short","required":false,"title":"问题","options":[]}`),
		surveyQuestions(`{"id":"q","type":"long","required":false,"title":"问题","when":null}`),
		surveyQuestions(strings.Replace(surveyAttend, `"web"`, `"room"`, 1)),
		surveyQuestions(strings.Replace(surveyAttend, `"web"`, `"bad,id"`, 1)),
		surveyQuestions(strings.Replace(surveyAttend, `"线上"`, `null`, 1)),
		surveyQuestions(strings.Replace(surveyAttend, `"线上"`, `"线上","extra":1`, 1)),
	} {
		w.request("PUT", feedbackPath, map[string]any{"revision": 1, "definition": invalid}, owner, 400)
	}
	for i, draft := range []jsontext.Value{
		surveyQuestions(),
		surveyQuestions(strings.Replace(surveyAttend, `"怎么参加？"`, `""`, 1)),
		surveyQuestions(strings.Replace(surveyAttend, `"现场"`, `"  "`, 1)),
		surveyQuestions(strings.Replace(surveyAttend, `"现场"`, `" 线上　"`, 1)),
	} {
		w.request("PUT", feedbackPath, map[string]any{"revision": i + 1, "definition": draft}, owner, 200)
		w.request("POST", feedbackBatches, feedbackPublication(i+2, i+1), owner, 400)
	}
}

func TestSurveyChoicesAndFrozenResults(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	publish := func(rev int, doc jsontext.Value) feedbackBatch {
		t.Helper()
		w.request("PUT", feedbackPath, map[string]any{"revision": rev - 1, "definition": doc}, owner, 200)
		return noteRequest[feedbackBatch](w, "POST", feedbackBatches, feedbackPublication(rev, rev), owner, 200)
	}
	original := surveyQuestions(surveyAttend, surveyScore, surveyDetail, surveyTopics, surveyNote)
	b := publish(2, original)
	post, batch := "/api/v1/forms/"+b.ID+"/responses", feedbackBatches+"/"+b.ID
	empty := noteRequest[feedbackResults](w, "GET", batch+"/results", nil, owner, 200)
	if empty.Total != 0 || !maps.Equal(empty.Questions[3].OptionCounts, map[string]int{"z": 0, "a": 0, "other": 0}) {
		t.Fatalf("empty batch lost unselected options: %+v", empty)
	}
	short := strings.Repeat("𠮷", 200)
	for _, answers := range []map[string]any{
		{"attend": "unknown"}, {"attend": []string{"room"}}, {"attend": nil},
		{"attend": "room", "topics": "a"}, {"attend": "room", "topics": []string{}},
		{"attend": "room", "topics": []string{"z", "z"}}, {"attend": "room", "topics": []string{"z", "removed"}},
		{"attend": "room", "topics": []any{"z", 1}}, {"attend": "room", "score": 2},
		{"attend": "room", "score": "2"}, {"attend": "room", "score": "1", "detail": " \t"},
		{"attend": "room", "score": "2", "detail": "两\n行"}, {"attend": "room", "score": "2", "detail": short + "字"},
		{"note": []string{"a"}},
	} {
		w.request("POST", post, feedbackSubmission(1, answers), respondent, 400)
	}
	const comment = "a,z\n保留原文 <>&"
	first := map[string]any{"attend": "room", "score": "2", "detail": short, "topics": []string{"a", "z"}, "note": comment}
	receipt := noteRequest[feedbackReceipt](w, "POST", post, feedbackSubmission(1, first), respondent, 200)
	for i, answers := range []map[string]any{
		{"attend": "room", "score": "4", "topics": []string{"a"}},
		{"attend": "room", "topics": []string{"a"}, "detail": "已清空评分"},
		{"attend": "room"},
		{"attend": "web", "score": "1", "detail": "已改选线上", "topics": []string{"other"}},
		{"score": "1", "detail": "未选参加方式"},
	} {
		w.request("POST", post, feedbackSubmission(i+2, answers), respondent, 200)
	}

	const changedTopics = `{"id":"topics","type":"multiple","title":"下期主题","required":true,"options":[{"id":"a","title":"艺术史"},{"id":"new","title":"天文"}]}`
	revised := surveyQuestions(surveyNote, changedTopics, surveyAttend)
	newer := publish(3, revised)
	newPost := "/api/v1/forms/" + newer.ID + "/responses"
	w.request("POST", newPost, feedbackSubmission(1, map[string]any{}), respondent, 400)
	w.request("POST", newPost, feedbackSubmission(1, map[string]any{"topics": []string{"z"}}), respondent, 400)
	w.request("POST", newPost, feedbackSubmission(1, map[string]any{"topics": []string{"new"}}), respondent, 200)
	current := noteRequest[feedbackResults](w, "GET", feedbackBatches+"/"+newer.ID+"/results", nil, owner, 200)
	expectDocument(t, current.Definition, revised)
	if current.Total != 1 || current.Questions[1].ID != "topics" || !maps.Equal(current.Questions[1].OptionCounts, map[string]int{"a": 0, "new": 1}) {
		t.Fatalf("new batch inherited old choices: %+v", current)
	}
	w.request("POST", batch+"/close", nil, owner, 204)
	first["topics"] = []string{"z", "a"}
	if replay := noteRequest[feedbackReceipt](w, "POST", post, feedbackSubmission(1, first), respondent, 200); replay != receipt {
		t.Fatal("reordering the same selection lost the original receipt")
	}
	first["topics"] = []string{"z"}
	w.request("POST", post, feedbackSubmission(1, first), respondent, 409)

	old := noteRequest[feedbackResults](w, "GET", batch+"/results", nil, owner, 200)
	expectDocument(t, old.Definition, original)
	if old.Total != 6 || len(old.Questions) != 5 {
		t.Fatalf("old response count changed: %+v", old)
	}
	for i, expected := range []struct {
		id                 string
		eligible, answered int
		options            map[string]int
	}{
		{"attend", 6, 5, map[string]int{"room": 4, "web": 1, "other": 0}},
		{"score", 4, 2, nil}, {"detail", 1, 1, nil},
		{"topics", 4, 3, map[string]int{"z": 1, "a": 3, "other": 0}},
		{"note", 6, 1, nil},
	} {
		got := old.Questions[i]
		if got.ID != expected.id || got.Eligible != expected.eligible || got.Answered != expected.answered || !maps.Equal(got.OptionCounts, expected.options) || (expected.options == nil && got.OptionCounts != nil) {
			t.Fatalf("old question %d has wrong path or counts: %+v", i+1, got)
		}
	}
	if !slices.Equal(old.Questions[1].Distribution, []int{0, 1, 0, 1, 0}) {
		t.Fatal("a hidden score entered the distribution")
	}
	comments := batch + "/comments?question="
	w.request("GET", comments+"detail", nil, nil, 401)
	w.request("GET", comments+"detail", nil, respondent, 404)
	w.request("GET", comments+"topics", nil, owner, 400)
	for id, want := range map[string]string{"detail": short, "note": comment} {
		got := noteRequest[feedbackComments](w, "GET", comments+id, nil, owner, 200)
		if !slices.Equal(got.Items, []string{want}) {
			t.Fatalf("wrong retained comments for %s: %+v", id, got)
		}
	}
}

func TestSurveyLegacyReceipt(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	b := noteRequest[feedbackBatch](w, "POST", feedbackBatches, feedbackPublication(1, 1), owner, 200)
	post := "/api/v1/forms/" + b.ID + "/responses"
	input := feedbackSubmission(1, map[string]string{"satisfaction": "2", "reason": "<建议>"})
	receipt := noteRequest[feedbackReceipt](w, "POST", post, input, respondent, 200)
	// A retained pre-choice submission hashed sorted, HTML-escaped JSON strings.
	legacy := httpx.HashToken(`{"reason":"\u003c建议\u003e","satisfaction":"2"}`)
	if _, err := w.app.db.Exec(`UPDATE survey_responses SET payload_hash = ? WHERE batch_id = ?`, legacy, b.ID); err != nil {
		t.Fatal(err)
	}
	if replay := noteRequest[feedbackReceipt](w, "POST", post, input, respondent, 200); replay != receipt {
		t.Fatal("could not recover a pre-choice receipt")
	}
}
