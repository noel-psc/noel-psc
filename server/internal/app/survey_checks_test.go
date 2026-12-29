package app

import (
	"encoding/json"
	"encoding/json/jsontext"
	"fmt"
	"strings"
	"testing"
)

const feedbackChecks = feedbackPath + "/checks"

type surveyCheckReport struct {
	Revision int `json:"revision"`
	Items    []struct {
		ID       string `json:"id"`
		Name     string `json:"name"`
		Revision int    `json:"revision"`
		Language string `json:"language"`
		Variant  string `json:"variant"`
		Issue    string `json:"issue"`
		Changes  []struct {
			Field   string `json:"field"`
			Message string `json:"message"`
		} `json:"changes"`
	} `json:"items"`
}

func feedbackCheckID(n int) string {
	return fmt.Sprintf("59e342a9-4892-463c-9282-%012d", n)
}

func feedbackCheck(n int, score string) map[string]any {
	return map[string]any{"id": feedbackCheckID(n), "name": fmt.Sprintf("试填 %d", n), "revision": 1, "language": "zh", "answers": map[string]string{"satisfaction": score}}
}

func TestSurveyCheckReplaysOriginalPath(t *testing.T) {
	w, owner, _ := feedbackWorkspace(t)
	low, middle := feedbackCheck(2, "2"), feedbackCheck(3, "3")
	low["answers"] = map[string]any{"satisfaction": "2", "reason": true}
	w.request("POST", feedbackChecks, low, owner, 204)
	w.request("POST", feedbackChecks, middle, owner, 204)
	w.request("POST", feedbackChecks, feedbackCheck(3, "4"), owner, 409)
	w.request("PUT", feedbackPath, feedbackSave(1, 3), owner, 200)
	w.request("POST", feedbackChecks, feedbackCheck(4, "3"), owner, 409)
	w.request("POST", feedbackChecks, middle, owner, 204)

	report := noteRequest[surveyCheckReport](w, "GET", feedbackChecks, nil, owner, 200)
	if report.Revision != 2 || len(report.Items) != 2 {
		t.Fatalf("late save or retry changed the checks: %+v", report)
	}
	for _, item := range report.Items {
		if item.Revision != 1 || item.Language != "zh" || item.Issue != "" || item.Changes == nil {
			t.Fatalf("lost the original trial: %+v", item)
		}
	}
	two, three := report.Items[0], report.Items[1]
	if two.ID != feedbackCheckID(2) {
		two, three = three, two
	}
	if two.ID != feedbackCheckID(2) || len(two.Changes) != 0 {
		t.Fatalf("two points still triggers the follow-up: %+v", two)
	}
	if three.ID != feedbackCheckID(3) || three.Name != middle["name"] || len(three.Changes) != 1 {
		t.Fatalf("missing change for three points: %+v", three)
	}
	change := three.Changes[0]
	if change.Field != "reason" || !strings.Contains(change.Message, "未触发") || !strings.Contains(change.Message, "留空") {
		t.Fatalf("three points should now leave a blank follow-up: %+v", change)
	}
	_, raw := w.request("GET", feedbackPath, nil, owner, 200)
	var draft struct {
		Revision int
		Batches  []feedbackBatch
	}
	if json.Unmarshal(raw, &draft) != nil || draft.Revision != 2 || len(draft.Batches) != 0 {
		t.Fatalf("trial created a revision or batch: %+v", draft)
	}
}

func TestSurveyCheckOwnerOnly(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	respondent["Cookie"] = owner["Cookie"]
	foreign := map[string]string{"Cookie": owner["Cookie"], "Origin": "http://q.localhost"}
	for _, req := range []struct {
		method, path string
		body         any
	}{
		{"GET", feedbackChecks, nil},
		{"POST", feedbackChecks, feedbackCheck(1, "2")},
		{"DELETE", feedbackChecks + "/" + feedbackCheckID(1), nil},
	} {
		w.request(req.method, req.path, req.body, nil, 401)
		w.request(req.method, req.path, req.body, foreign, 403)
		w.request(req.method, req.path, req.body, respondent, 404)
	}
}

func TestSurveyCheckRejectsProseAndInactiveAnswers(t *testing.T) {
	w, owner, _ := feedbackWorkspace(t)
	for i, answers := range []map[string]any{
		{"satisfaction": "2", "reason": "不保存这段原话"},
		{"satisfaction": "2", "reason": "private"},
		{"satisfaction": "2", "reason": false},
		{"satisfaction": "3", "reason": true},
		{"satisfaction": "2", "extra": true},
		{"satisfaction": "6"}, {},
	} {
		body := feedbackCheck(i, "2")
		body["answers"] = answers
		w.request("POST", feedbackChecks, body, owner, 400)
	}
	body := feedbackCheck(10, "2")
	body["variant"] = "A"
	w.request("POST", feedbackChecks, body, owner, 400)
	if report := noteRequest[surveyCheckReport](w, "GET", feedbackChecks, nil, owner, 200); report.Items == nil || len(report.Items) != 0 {
		t.Fatalf("rejected trials left private data: %+v", report)
	}
}

func TestSurveyCheckUnavailableEdition(t *testing.T) {
	w, owner, _ := feedbackWorkspace(t)
	// Only the selected edition needs to be publishable.
	unfinished := strings.Replace(coastStudy, "船头方向", "", 1)
	w.request("PUT", feedbackPath, map[string]any{"revision": 1, "definition": jsontext.Value(unfinished)}, owner, 200)
	body := map[string]any{"id": feedbackCheckID(1), "name": "英文材料", "revision": 2, "language": "en", "answers": map[string]bool{"home": true}}
	w.request("POST", feedbackChecks, body, owner, 400)
	body["variant"] = "B"
	w.request("POST", feedbackChecks, body, owner, 204)
	check := func(revision int, unavailable bool) {
		t.Helper()
		report := noteRequest[surveyCheckReport](w, "GET", feedbackChecks, nil, owner, 200)
		if report.Revision != revision || len(report.Items) != 1 {
			t.Fatalf("lost English check: %+v", report)
		}
		item := report.Items[0]
		if item.Language != "en" || item.Variant != "B" || item.Revision != 2 || (item.Issue != "") != unavailable || len(item.Changes) != 0 {
			t.Fatalf("wrong English check outcome at revision %d: %+v", revision, item)
		}
	}
	check(2, false)
	incomplete := strings.Replace(coastStudy, "Place", "", 1)
	w.request("PUT", feedbackPath, map[string]any{"revision": 2, "definition": jsontext.Value(incomplete)}, owner, 200)
	check(3, true)
	w.request("PUT", feedbackPath, feedbackSave(3, 2), owner, 200)
	check(4, true)
}

func TestSurveyCheckCapacityAndIsolation(t *testing.T) {
	w, owner, _ := feedbackWorkspace(t)
	other := surveysPath + "/64d81796-b179-4a4e-b4d2-b786738264cc"
	w.request("PUT", other, feedbackSave(0, 2), owner, 200)
	for i := 1; i <= 32; i++ {
		w.request("POST", feedbackChecks, feedbackCheck(i, "2"), owner, 204)
	}
	w.request("POST", feedbackChecks, feedbackCheck(33, "2"), owner, 400)
	w.request("POST", feedbackChecks, feedbackCheck(1, "2"), owner, 204)
	if report := noteRequest[surveyCheckReport](w, "GET", other+"/checks", nil, owner, 200); len(report.Items) != 0 {
		t.Fatal("checks leaked into another survey")
	}
	w.request("POST", other+"/checks", feedbackCheck(1, "3"), owner, 204)
	for range 2 {
		w.request("DELETE", feedbackChecks+"/"+feedbackCheckID(1), nil, owner, 204)
	}
	w.request("POST", feedbackChecks, feedbackCheck(33, "2"), owner, 204)
	report := noteRequest[surveyCheckReport](w, "GET", feedbackChecks, nil, owner, 200)
	if len(report.Items) != 32 {
		t.Fatalf("replacing one check left %d checks", len(report.Items))
	}
	for _, item := range report.Items {
		if item.ID == feedbackCheckID(1) {
			t.Fatal("deleted check still appears in report")
		}
	}
	if report := noteRequest[surveyCheckReport](w, "GET", other+"/checks", nil, owner, 200); len(report.Items) != 1 || report.Items[0].ID != feedbackCheckID(1) {
		t.Fatal("deletion affected another survey")
	}
}

func TestSurveyCheckMigrationProtectsTrials(t *testing.T) {
	database, provider := migrationDatabase(t, 15)
	if _, err := database.Exec(`INSERT INTO surveys VALUES ('walk', ?, 1, 100, 100)`, coastStudy); err != nil {
		t.Fatal(err)
	}
	if _, err := provider.UpTo(t.Context(), 16); err != nil {
		t.Fatal(err)
	}
	if _, err := database.Exec(`INSERT INTO survey_checks (survey_code, id, request, expected, created_at) VALUES ('walk', ?, '{}', '{}', 101)`, feedbackCheckID(1)); err != nil {
		t.Fatal(err)
	}
	if _, err := provider.Down(t.Context()); err == nil {
		t.Fatal("downgrade would discard saved checks")
	}
	var id string
	if err := database.QueryRow(`SELECT id FROM survey_checks WHERE survey_code = 'walk'`).Scan(&id); err != nil || id != feedbackCheckID(1) {
		t.Fatalf("failed downgrade lost the check: %q %v", id, err)
	}
	if _, err := database.Exec(`DELETE FROM surveys WHERE code = 'walk'`); err != nil {
		t.Fatal(err)
	}
	if _, err := provider.Down(t.Context()); err != nil {
		t.Fatalf("deleting the survey should remove its checks and allow downgrade: %v", err)
	}
}
