package app

import (
	"encoding/json/jsontext"
	"testing"
	"time"
)

func TestSurveyUpgradeRetainsPublishedFeedback(t *testing.T) {
	database, provider := migrationDatabase(t, 13)
	const batchID = "testlegacyabcd22"
	const code = "73131005-5714-4546-8418-495366cc3831"
	now := time.Now().UnixMilli()
	insert := func(query string, args ...any) {
		t.Helper()
		if _, err := database.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	insert(`INSERT INTO surveys(code,definition,revision,updated_at,opened_at) VALUES (?,?,1,?,?)`, code, string(feedbackDefinition(2)), now, now)
	insert(`INSERT INTO survey_batches(id,survey_code,revision,request_id,definition,notice,created_at,expires_at) VALUES (?,?,1,?,?,?,?,?)`, batchID, code, feedbackPublication(1, 1)["requestId"], string(feedbackDefinition(2)), feedbackNotice, now, now+3600000)
	insert(`INSERT INTO survey_responses(id,batch_id,submission_hash,payload_hash,receipt,submitted_at) VALUES (1,?,'legacy','digest','test',?)`, batchID, now)
	insert(`INSERT INTO survey_answers(response_id,question_id,answer) VALUES (1,'satisfaction','1'),(1,'reason','导览较短')`)
	w := migrateWorkspace(t, database, provider)
	client := w.server.Client()
	client.Transport = surveyTransport{client.Transport}
	owner := w.unlock()
	respondent := map[string]string{"Host": "q.localhost", "Origin": "http://q.localhost"}
	public := "/api/v1/forms/" + batchID
	w.request("GET", public, nil, respondent, 200)
	w.request("POST", public+"/responses", feedbackSubmission(2, map[string]string{"satisfaction": "5"}), respondent, 200)
	private := feedbackBatches + "/" + batchID
	results := noteRequest[feedbackResults](w, "GET", private+"/results", nil, owner, 200)
	if results.Total != 2 || len(results.Questions) != 2 || results.Questions[0].Distribution[0] != 1 || results.Questions[0].Distribution[4] != 1 {
		t.Fatalf("mixed legacy and current answers: %+v", results)
	}
	texts := noteRequest[feedbackComments](w, "GET", private+"/comments?question=reason", nil, owner, 200)
	if len(texts.Items) != 1 || texts.Items[0] != "导览较短" {
		t.Fatalf("legacy text inaccessible: %+v", texts)
	}
}

func TestSurveyUnattributedAttemptSurvivesClientMigration(t *testing.T) {
	database, provider := migrationDatabase(t, 14)
	insert := func(query string, args ...any) {
		t.Helper()
		if _, err := database.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	insert(`INSERT INTO surveys VALUES ('walk', ?, 1, 100, 100)`, coastStudy)
	insert(`INSERT INTO survey_batches (id, survey_code, revision, request_id, definition, notice, created_at, expires_at, purpose)
		VALUES ('primary', 'walk', 1, 'initial', ?, 'test', 100, 200, 'pilot')`, coastStudy)
	insert(`INSERT INTO survey_attempts (session_hash, batch_id, language, record_id, started_at, revision, page_index, variant, assigned_at)
		VALUES ('old', 'primary', 'zh', 'previous', 101, 3, 2, 'B', 140)`)
	if _, err := provider.UpTo(t.Context(), 15); err != nil {
		t.Fatal(err)
	}
	var client, variant string
	var revision int
	if err := database.QueryRow(`SELECT client, variant, revision FROM survey_attempts WHERE record_id = 'previous'`).Scan(&client, &variant, &revision); err != nil || client != "unknown" || variant != "B" || revision != 3 {
		t.Fatalf("upgrade changed the source or previous assignment: %q %q %d %v", client, variant, revision, err)
	}
	if _, err := provider.Down(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := database.QueryRow(`SELECT variant, revision FROM survey_attempts WHERE record_id = 'previous'`).Scan(&variant, &revision); err != nil || variant != "B" || revision != 3 {
		t.Fatalf("rollback lost progress: %q %d %v", variant, revision, err)
	}
}

func TestSurveyRollbackProtectsStudyDefinitions(t *testing.T) {
	database, provider := migrationDatabase(t, 14)
	if _, err := provider.Down(t.Context()); err != nil {
		t.Fatalf("a database without studies can roll back: %v", err)
	}
	if _, err := provider.UpTo(t.Context(), 14); err != nil {
		t.Fatal(err)
	}
	if _, err := database.Exec(`INSERT INTO surveys VALUES ('walk', ?, 1, 100, 100)`, coastStudy); err != nil {
		t.Fatal(err)
	}
	if _, err := provider.Down(t.Context()); err == nil {
		t.Fatal("a study draft would be unreadable after a downgrade")
	}
	if _, err := database.Exec(`INSERT INTO survey_batches (id, survey_code, revision, request_id, definition, notice, created_at, expires_at, purpose)
		VALUES ('primary', 'walk', 1, 'initial', ?, 'test', 100, 200, 'pilot')`, coastStudy); err != nil {
		t.Fatal(err)
	}
	if _, err := database.Exec(`UPDATE surveys SET definition = ?, revision = 2`, string(feedbackDefinition(1))); err != nil {
		t.Fatal(err)
	}
	if _, err := provider.Down(t.Context()); err == nil {
		t.Fatal("a frozen study must not become a public whole-form document on downgrade")
	}
	if _, err := database.Exec(`INSERT INTO survey_batches (id, survey_code, revision, request_id, definition, notice, created_at, expires_at, english_id, purpose)
		VALUES ('another', 'walk', 2, 'next', ?, 'test', 100, 200, 'primary', 'demo')`, coastStudy); err == nil {
		t.Fatal("the same invitation could refer to two languages in different batches")
	}
	var count int
	if err := database.QueryRow(`SELECT count(*) FROM survey_batches WHERE purpose = 'pilot'`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("rejected migration damaged the publication: %d %v", count, err)
	}
}

func TestSurveyEditionInvitations(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	open := feedbackPublication(1, 1)
	open["purpose"] = "pilot"
	w.request("POST", feedbackBatches, open, owner, 400)
	definition := jsontext.Value(`{"format":"noel-survey/3","title":"车站导览","pages":[{"title":"行前","questions":[{"id":"score","type":"rating","title":"站名是否醒目","required":true}]}],"english":{"title":"Station guide","pages":[{"title":"From the platform","questions":[{"id":"name","type":"short","title":"Can you see the sign?","required":false}]}]}}`)
	save := map[string]any{"revision": 1, "definition": definition}
	w.request("PUT", feedbackPath, save, owner, 200)
	w.request("PUT", feedbackPath, save, owner, 200)
	open["revision"] = 2
	w.request("POST", feedbackBatches, open, owner, 400)
	open["englishNotice"] = "Please contact the station team."
	for _, purpose := range []any{nil, "invalid", ""} {
		open["purpose"] = purpose
		w.request("POST", feedbackBatches, open, owner, 400)
	}
	delete(open, "purpose")
	w.request("POST", feedbackBatches, open, owner, 400)
	open["purpose"] = "demo"
	first := noteRequest[reportBatch](w, "POST", feedbackBatches, open, owner, 200)
	if len(first.ID) != 16 || len(first.EnglishID) != 16 || first.ID == first.EnglishID || first.Purpose != "demo" || first.EnglishNotice != open["englishNotice"] {
		t.Fatalf("bad invitations: %+v", first)
	}
	if retry := noteRequest[reportBatch](w, "POST", feedbackBatches, open, owner, 200); retry != first {
		t.Fatal("invitation changed on retry")
	}
	open["purpose"] = "live"
	w.request("POST", feedbackBatches, open, owner, 409)
	open["purpose"] = "demo"
	open["englishNotice"] = "A different notice"
	w.request("POST", feedbackBatches, open, owner, 409)
	got := noteRequest[struct {
		Code       string         `json:"code"`
		Revision   int            `json:"revision"`
		UpdatedAt  time.Time      `json:"updatedAt"`
		Definition jsontext.Value `json:"definition"`
		Batches    []reportBatch  `json:"batches"`
	}](w, "GET", feedbackPath, nil, owner, 200)
	if len(got.Batches) != 1 || got.Batches[0] != first {
		t.Fatal("draft snapshot lost the original invitations")
	}
	for _, item := range []struct{ id, title, language, notice string }{{first.ID, "车站导览", "zh", feedbackNotice}, {first.EnglishID, "Station guide", "en", first.EnglishNotice}} {
		path := "/api/v1/forms/" + item.id
		info := noteRequest[map[string]any](w, "GET", path, nil, respondent, 200)
		if info["title"] != item.title || info["language"] != item.language || info["notice"] != item.notice || len(info) != 5 {
			t.Fatalf("unexpected public invitation: %v", info)
		}
	}
	w.request("GET", feedbackBatches+"/"+first.EnglishID+"/results", nil, owner, 404)
	w.request("POST", feedbackBatches+"/"+first.ID+"/close", nil, owner, 204)
	for _, id := range []string{first.ID, first.EnglishID} {
		w.request("GET", "/api/v1/forms/"+id, nil, respondent, 410)
	}
}
