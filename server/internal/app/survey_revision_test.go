package app

import (
	"bytes"
	"encoding/json"
	"encoding/json/jsontext"
	"strings"
	"testing"
)

const feedbackPreview = feedbackChecks + "/preview"

func TestSurveyRevisionPreviewAndApply(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	batch := noteRequest[feedbackBatch](w, "POST", feedbackBatches, feedbackPublication(1, 1), owner, 200)
	submit := "/api/v1/forms/" + batch.ID + "/responses"
	const comment = "参与者的私密原话"
	w.request("POST", submit, feedbackSubmission(1, map[string]string{"satisfaction": "2", "reason": comment}), respondent, 200)
	w.request("POST", feedbackChecks, feedbackCheck(3, "3"), owner, 204)
	_, before := w.request("GET", feedbackPath, nil, owner, 200)

	candidate := feedbackSave(1, 3)
	_, raw := w.request("POST", feedbackPreview, candidate, owner, 200)
	if bytes.Contains(raw, []byte(comment)) || bytes.Contains(raw, []byte(`"answers"`)) || bytes.Contains(raw, []byte("satisfaction")) {
		t.Fatal("preview disclosed a respondent's comment or the trial selection")
	}
	var preview surveyCheckReport
	if err := json.Unmarshal(raw, &preview); err != nil {
		t.Fatal(err)
	}
	if preview.Revision != 1 || len(preview.Items) != 1 || preview.Items[0].ID != feedbackCheckID(3) || preview.Items[0].Issue != "" || len(preview.Items[0].Changes) != 1 {
		t.Fatalf("missing three-point trial at the reviewed revision: %+v", preview)
	}
	change := preview.Items[0].Changes[0]
	if change.Field != "reason" || !strings.Contains(change.Message, "未触发") || !strings.Contains(change.Message, "留空") {
		t.Fatalf("three points should now trigger the follow-up: %+v", change)
	}
	after := noteRequest[jsontext.Value](w, "GET", feedbackPath, nil, owner, 200)
	expectDocument(t, &after, before)
	original := noteRequest[surveyCheckReport](w, "GET", feedbackChecks, nil, owner, 200)
	if original.Revision != 1 || len(original.Items) != 1 || original.Items[0].Issue != "" || len(original.Items[0].Changes) != 0 {
		t.Fatalf("preview replaced the original trial expectation: %+v", original)
	}

	w.request("PUT", feedbackPath, candidate, owner, 200)
	w.request("POST", feedbackPreview, candidate, owner, 409)
	applied := noteRequest[surveyCheckReport](w, "GET", feedbackChecks, nil, owner, 200)
	if applied.Revision != 2 || len(applied.Items) != 1 || applied.Items[0].Revision != 1 || len(applied.Items[0].Changes) != 1 || applied.Items[0].Changes[0] != change {
		t.Fatalf("saved revision disagrees with preview: %+v", applied)
	}
	w.request("POST", submit, feedbackSubmission(2, map[string]string{"satisfaction": "3", "reason": "旧版不应收下这条追问"}), respondent, 200)
	results := noteRequest[feedbackResults](w, "GET", feedbackBatches+"/"+batch.ID+"/results", nil, owner, 200)
	expectDocument(t, results.Definition, feedbackDefinition(2))
	if results.Total != 2 || len(results.Questions) != 2 || results.Questions[1].Eligible != 1 || results.Questions[1].Answered != 1 {
		t.Fatalf("published batch no longer uses the two-point threshold: %+v", results)
	}
}

func TestSurveyRevisionPreviewRequiresCompleteCandidateEvenWithoutChecks(t *testing.T) {
	w, owner, _ := feedbackWorkspace(t)
	for _, body := range []any{
		feedbackSave(0, 3), feedbackSave(-1, 3),
		map[string]any{"definition": feedbackDefinition(3)},
		map[string]any{"revision": 1},
		map[string]any{"revision": 1, "definition": feedbackDefinition(3), "answers": map[string]string{}},
		map[string]any{"revision": 1, "definition": jsontext.Value(strings.Replace(coastStudy, "Place", "", 1))},
	} {
		w.request("POST", feedbackPreview, body, owner, 400)
	}
	missing := strings.Repeat("z", 24)
	candidate := map[string]any{"revision": 1, "definition": illustratedStudy(missing, missing, missing)}
	report := noteRequest[surveyCheckReport](w, "POST", feedbackPreview, candidate, owner, 200)
	if report.Revision != 1 || report.Items == nil || len(report.Items) != 0 {
		t.Fatalf("expected an empty report for the current revision: %+v", report)
	}
	// Image references are resolved only when applying the revision.
	w.request("PUT", feedbackPath, candidate, owner, 400)
	w.request("POST", feedbackPreview, feedbackSave(1, 3), owner, 200)
}

func TestSurveyRevisionPreviewPreservesEditionAndMaterial(t *testing.T) {
	w, owner, _ := feedbackWorkspace(t)
	w.request("PUT", feedbackPath, map[string]any{"revision": 1, "definition": jsontext.Value(coastStudy)}, owner, 200)
	trial := map[string]any{"id": feedbackCheckID(1), "name": "英文材料", "revision": 2, "language": "en", "variant": "B", "answers": map[string]bool{"home": true}}
	w.request("POST", feedbackChecks, trial, owner, 204)
	preview := func(definition jsontext.Value) surveyCheckReport {
		t.Helper()
		body := map[string]any{"revision": 2, "definition": definition}
		report := noteRequest[surveyCheckReport](w, "POST", feedbackPreview, body, owner, 200)
		if report.Revision != 2 || len(report.Items) != 1 || report.Items[0].Language != "en" || report.Items[0].Variant != "B" || report.Items[0].Changes == nil {
			t.Fatalf("lost the English B trial: %+v", report)
		}
		return report
	}
	absent := preview(feedbackDefinition(3)).Items[0]
	if absent.Issue == "" || len(absent.Changes) != 0 {
		t.Fatalf("missing English edition fell back to another language: %+v", absent)
	}
	fixed := preview(jsontext.Value(strings.Replace(coastStudy, `,"alternative":"Bridge"`, "", 1))).Items[0]
	if fixed.Issue != "" || len(fixed.Changes) == 0 || fixed.Changes[0].Field != "passage" || !strings.Contains(fixed.Changes[0].Message, "固定正文") {
		t.Fatalf("removed material B was not reported: %+v", fixed)
	}
	other := preview(jsontext.Value(strings.Replace(coastStudy, "Lighthouse", "Cliff", 1))).Items[0]
	if other.Issue != "" || len(other.Changes) != 0 {
		t.Fatalf("a change to material A affected the B trial: %+v", other)
	}
}

func TestSurveyRevisionPreviewOwnerOnly(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	candidate := feedbackSave(1, 3)
	w.request("POST", feedbackPreview, candidate, nil, 401)
	w.request("POST", feedbackPreview, candidate, map[string]string{"Cookie": owner["Cookie"], "Origin": "http://q.localhost"}, 403)
	respondent["Cookie"] = owner["Cookie"]
	w.request("POST", feedbackPreview, candidate, respondent, 404)
	w.request("DELETE", feedbackPath, map[string]int{"revision": 1}, owner, 204)
	w.request("POST", feedbackPreview, candidate, owner, 404)
}
