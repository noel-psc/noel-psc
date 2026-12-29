package app

import (
	"encoding/json/jsontext"
	"maps"
	"strconv"
	"strings"
	"testing"
	"time"
)

func individualPublication(revision, id int) map[string]any {
	body := feedbackPublication(revision, id)
	body["individual"] = true
	return body
}

func individualSubmission(id int, answers any) map[string]any {
	body := feedbackSubmission(id, answers)
	body["individual"] = true
	return body
}

func originalRecords(ids ...string) map[string][]string {
	return map[string][]string{"records": ids}
}

func TestSurveyIndividualConsentAndReceipt(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	doc := surveyQuestions(surveyAttend, surveyScore, surveyDetail, surveyTopics, surveyNote)
	w.request("PUT", feedbackPath, map[string]any{"revision": 1, "definition": doc}, owner, 200)
	legacy := noteRequest[feedbackBatch](w, "POST", feedbackBatches, feedbackPublication(2, 1), owner, 200)
	w.request("POST", feedbackBatches, individualPublication(2, 1), owner, 409)
	publish := individualPublication(2, 2)
	for _, bad := range []any{false, nil, "true"} {
		publish["individual"] = bad
		w.request("POST", feedbackBatches, publish, owner, 400)
	}
	publish["individual"] = true
	b := noteRequest[feedbackBatch](w, "POST", feedbackBatches, publish, owner, 200)
	if !b.Individual || legacy.Individual || b.ID == legacy.ID {
		t.Fatal("publication did not freeze the notice per batch")
	}
	w.request("POST", feedbackBatches, feedbackPublication(2, 2), owner, 409)
	for _, batch := range []feedbackBatch{legacy, b} {
		form := noteRequest[map[string]jsontext.Value](w, "GET", "/api/v1/forms/"+batch.ID, nil, respondent, 200)
		if flag, present := form["individual"]; present != batch.Individual || present && string(flag) != "true" {
			t.Fatalf("wrong single-page notice: %s", flag)
		}
	}
	path := feedbackBatches + "/" + b.ID
	before := time.Now()
	empty := noteRequest[reportPage](w, "GET", path+"/analysis", nil, owner, 200)
	if empty.Items == nil || len(empty.Items) != 0 || empty.NextBefore != 0 || empty.AsOf.Before(before) || empty.AsOf.After(time.Now()) {
		t.Fatalf("invalid empty page or server time: %+v", empty)
	}
	w.request("GET", path+"/analysis?language=en", nil, owner, 400)
	post, oldPost := "/api/v1/forms/"+b.ID+"/responses", "/api/v1/forms/"+legacy.ID+"/responses"
	const note = "  =1+2\n保留原文 <>&  "
	answers := map[string]any{"attend": "room", "score": "2", "detail": "过快", "note": note, "topics": []string{"a", "z"}}
	input := feedbackSubmission(1, answers)
	w.request("POST", post, input, respondent, 400)
	for _, bad := range []any{false, nil} {
		input["individual"] = bad
		w.request("POST", post, input, respondent, 400)
		w.request("POST", oldPost, input, respondent, 400)
	}
	input["individual"] = true
	w.request("POST", oldPost, input, respondent, 400)
	for _, bad := range []any{"", "unknown", "other", nil} {
		input["client"] = bad
		w.request("POST", post, input, respondent, 400)
	}
	input["client"] = "wechat"
	receipt := noteRequest[feedbackReceipt](w, "POST", post, input, respondent, 200)
	delete(input, "individual")
	w.request("POST", post, input, respondent, 400)
	w.request("POST", oldPost, input, respondent, 200)
	var id, client string
	if err := w.app.db.QueryRow(`SELECT single_record, single_client FROM survey_responses WHERE batch_id=?`, legacy.ID).Scan(&id, &client); err != nil || id != "" || client != "" {
		t.Fatalf("legacy submission acquired a record or source: %q %q %v", id, client, err)
	}
	w.request("GET", feedbackBatches+"/"+legacy.ID+"/analysis", nil, owner, 400)
	w.request("POST", post, individualSubmission(2, map[string]any{"note": "  \n", "detail": "隐藏"}), respondent, 200)
	w.request("POST", path+"/close", nil, owner, 204)
	w.request("PUT", feedbackPath, feedbackSave(2, 3), owner, 200)
	input["individual"], input["client"] = true, "web"
	answers["topics"] = []string{"z", "a"}
	if retry := noteRequest[feedbackReceipt](w, "POST", post, input, respondent, 200); retry != receipt || receipt.Receipt == "" {
		t.Fatal("a lost receipt could not be recovered after closure")
	}
	answers["score"] = "1"
	w.request("POST", post, input, respondent, 409)
	if retry := noteRequest[feedbackBatch](w, "POST", feedbackBatches, publish, owner, 200); retry.ID != b.ID || !retry.Individual || !retry.Closed || retry.Total != 2 {
		t.Fatalf("publication retry changed the batch or counted a replay: %+v", retry)
	}
	listed := noteRequest[struct {
		Code       string          `json:"code"`
		Revision   int             `json:"revision"`
		UpdatedAt  time.Time       `json:"updatedAt"`
		Definition jsontext.Value  `json:"definition"`
		Batches    []feedbackBatch `json:"batches"`
	}](w, "GET", feedbackPath, nil, owner, 200)
	if len(listed.Batches) != 2 {
		t.Fatalf("unexpected batches: %+v", listed.Batches)
	}
	for _, batch := range listed.Batches {
		if batch.Individual != (batch.ID == b.ID) {
			t.Fatalf("draft snapshot changed the notice: %+v", batch)
		}
	}
	page := noteRequest[reportPage](w, "GET", path+"/analysis?language=zh&quotes=true", nil, owner, 200)
	if len(page.Items) != 2 || page.AsOf.Before(empty.AsOf) {
		t.Fatalf("unexpected completed page: %+v", page)
	}
	blank, first := page.Items[0], page.Items[1]
	if !strings.HasPrefix(first.ID, "r_") || first.ID == input["submissionId"] || first.ID == receipt.Receipt || first.ID == blank.ID || first.Client != "wechat" || blank.Client != "unknown" || first.Language != "zh" || first.DurationMs != nil || first.Quote != "unset" || first.Scores == nil || len(first.Scores) != 0 {
		t.Fatalf("wrong identity, timing or source: %+v", page.Items)
	}
	if len(first.Fields) != 5 || string(first.Fields["attend"].Value) != `"room"` || string(first.Fields["score"].Value) != `"2"` || string(first.Fields["topics"].Value) != `["z","a"]` || first.Fields["note"].Status != "answered" || first.Fields["note"].Value != nil || first.Fields["detail"].Value != nil || blank.Fields["detail"].Code != 98 || blank.Fields["note"].Code != 99 {
		t.Fatalf("incorrect frozen fields or text disclosure: %+v", page.Items)
	}
	originals := noteRequest[map[string]map[string]string](w, "POST", path+"/originals", originalRecords(first.ID, blank.ID), owner, 200)
	if len(originals) != 2 || originals[blank.ID] == nil || len(originals[blank.ID]) != 0 || !maps.Equal(originals[first.ID], map[string]string{"note": note, "detail": "过快"}) {
		t.Fatalf("wrong originals or missing empty record: %+v", originals)
	}
	w.request("POST", feedbackBatches+"/"+legacy.ID+"/originals", originalRecords(first.ID), owner, 400)
}

func TestSurveyIndividualMatrix(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	w.request("PUT", feedbackPath, map[string]any{"revision": 1, "definition": jsontext.Value(weekendSurvey)}, owner, 200)
	old := noteRequest[feedbackBatch](w, "POST", feedbackBatches, feedbackPublication(2, 1), owner, 200)
	w.request("GET", feedbackBatches+"/"+old.ID+"/analysis?quotes=true", nil, owner, 400)
	b := noteRequest[feedbackBatch](w, "POST", feedbackBatches, individualPublication(2, 2), owner, 200)
	path, post := feedbackBatches+"/"+b.ID, "/api/v1/forms/"+b.ID+"/responses"
	input := individualSubmission(1, map[string]any{
		"visit.park": "often", "visit.lake": "once", "activity.park": []string{"photo", "walk"}, "activity.lake": []string{"none"},
		"view.park": "unsure", "view.lake": "open", "detail": "雾太大", "constructor": []string{"photo"},
	})
	input["client"] = "web"
	w.request("POST", post, input, respondent, 200)
	w.request("POST", post, individualSubmission(2, map[string]string{"visit.park": "constructor", "detail": "隐藏的旧答案"}), respondent, 200)
	w.request("PUT", feedbackPath, feedbackSave(2, 1), owner, 200)
	page := noteRequest[reportPage](w, "GET", path+"/analysis", nil, owner, 200)
	if len(page.Items) != 2 || page.Items[1].Client != "web" || page.Items[1].DurationMs != nil {
		t.Fatalf("wrong single-page records: %+v", page)
	}
	hidden, fields := page.Items[0].Fields, page.Items[1].Fields
	if len(fields) != 8 || string(fields["activity.park"].Value) != `["walk","photo"]` || string(fields["activity.lake"].Value) != `["none"]` || string(fields["constructor"].Value) != `["photo"]` || string(fields["view.park"].Value) != `"unsure"` || fields["view.park"].RawScore != nil || fields["view.lake"].Status != "skipped" || fields["detail"].Value != nil || string(hidden["visit.park"].Value) != `"constructor"` || hidden["visit.lake"].Status != "blank" || hidden["activity.park"].Code != 98 {
		t.Fatalf("lost frozen matrix rows, exclusive or special choices: %+v", page.Items)
	}
	first, second := page.Items[1].ID, page.Items[0].ID
	got := noteRequest[map[string]map[string]string](w, "POST", path+"/originals", originalRecords(first, second), owner, 200)
	if !maps.Equal(got[first], map[string]string{"detail": "雾太大"}) || got[second] == nil || len(got[second]) != 0 {
		t.Fatalf("matrix values or discarded text leaked: %+v", got)
	}
}

func TestSurveyIndividualStudy(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	// The same ID is a quotable text question in Chinese and a rating in English.
	doc := strings.Replace(lanternSurvey, `"title":"Category","type":"short"`, `"title":"Satisfaction","type":"rating"`, 1)
	w.request("PUT", feedbackPath, map[string]any{"revision": 1, "definition": jsontext.Value(doc)}, owner, 200)
	publish := feedbackPublication(2, 1)
	publish["purpose"], publish["englishNotice"] = "pilot", "For route planning only."
	legacy := noteRequest[reportBatch](w, "POST", feedbackBatches, publish, owner, 200)
	publish["requestId"], publish["individual"] = feedbackPublication(2, 2)["requestId"], true
	b := noteRequest[reportBatch](w, "POST", feedbackBatches, publish, owner, 200)
	path, old := feedbackBatches+"/"+b.ID, feedbackBatches+"/"+legacy.ID
	for language, id := range map[string]string{"zh": b.ID, "en": b.EnglishID} {
		inv := noteRequest[map[string]any](w, "GET", "/api/v1/forms/"+id, nil, respondent, 200)
		if inv["individual"] != true || inv["language"] != language || inv["definition"] != nil {
			t.Fatalf("wrong invitation: %+v", inv)
		}
	}
	zh, en := "/api/v1/forms/"+b.ID+"/progress", "/api/v1/forms/"+b.EnglishID+"/progress"
	start := progressInput(1, "start")
	w.request("POST", zh, start, respondent, 400)
	for _, bad := range []any{false, nil} {
		start["individual"] = bad
		w.request("POST", zh, start, respondent, 400)
	}
	start["individual"] = true
	w.request("POST", "/api/v1/forms/"+legacy.ID+"/progress", start, respondent, 400)
	w.request("POST", zh, progressInput(1, "resume"), respondent, 404)
	w.request("POST", zh, start, respondent, 200)
	w.request("POST", zh, progressInput(1, "start"), respondent, 400)
	w.request("POST", zh, progressInput(1, "resume"), respondent, 200)
	next := progressMove(1, "next", 1, 1, map[string]any{"gate": "unknown"})
	shown := progressInput(1, "shown")
	shown["revision"] = 2
	submit := progressMove(1, "submit", 2, 2, map[string]any{"sign": "sun", "sound.bell": "unsure", "note": "拒绝摘引", "memo": "内部分类"})
	submit["quote"] = "deny"
	for _, action := range []map[string]any{progressInput(1, "resume"), next, shown, progressMove(1, "back", 2, 3, map[string]any{}), submit} {
		action["individual"] = true
		w.request("POST", zh, action, respondent, 400)
		delete(action, "individual")
	}
	w.request("POST", zh, next, respondent, 200)
	w.request("POST", zh, shown, respondent, 200)
	receipt := noteRequest[feedbackReceipt](w, "POST", zh, submit, respondent, 200)
	for _, replay := range []map[string]any{start, submit, progressInput(1, "resume")} {
		if retry := noteRequest[feedbackReceipt](w, "POST", zh, replay, respondent, 200); retry != receipt {
			t.Fatalf("lost study receipt: %+v", retry)
		}
	}
	for _, n := range []int{2, 3} {
		start := progressInput(n, "start")
		start["individual"], start["client"] = true, "wechat"
		w.request("POST", en, start, respondent, 200)
	}
	english := progressMove(2, "submit", 1, 4, map[string]any{"gate": "right", "note": "4", "memo": "quote me"})
	english["quote"] = "allow"
	w.request("POST", en, english, respondent, 200)
	if _, err := w.app.db.Exec(`UPDATE survey_attempts SET started_at=(SELECT submitted_at FROM survey_responses WHERE id=response_id) WHERE batch_id=? AND language='en' AND response_id IS NOT NULL`, b.ID); err != nil {
		t.Fatal(err)
	}
	var unfinished string
	if err := w.app.db.QueryRow(`SELECT record_id FROM survey_attempts WHERE batch_id=? AND response_id IS NULL`, b.ID).Scan(&unfinished); err != nil {
		t.Fatal(err)
	}
	w.request("PUT", feedbackPath, feedbackSave(2, 1), owner, 200)
	page := noteRequest[reportPage](w, "GET", path+"/analysis", nil, owner, 200)
	if len(page.Items) != 2 || page.AsOf.IsZero() {
		t.Fatalf("wrong study records: %+v", page)
	}
	a, z := page.Items[0], page.Items[1]
	if a.Language != "en" || a.Client != "wechat" || a.DurationMs == nil || *a.DurationMs != 0 || a.Fields["memo"].Value != nil || string(a.Fields["note"].Value) != `"4"` || z.Language != "zh" || z.Variant == "" || z.Fields["sound.bell"].Code != 97 || z.Fields["gate"].Code != 96 || z.Fields["light"].Code != 98 || z.Score != 1 || z.Fields["note"].Value != nil || z.Fields["memo"].Value != nil {
		t.Fatalf("incorrect study timing, language or text access: %+v", page.Items)
	}
	quotes := noteRequest[reportPage](w, "GET", path+"/analysis?quotes=true", nil, owner, 200)
	if len(quotes.Items) != 2 || string(quotes.Items[0].Fields["memo"].Value) != `"quote me"` || quotes.Items[1].Fields["note"].Value != nil || quotes.Items[1].Fields["memo"].Value != nil {
		t.Fatalf("internal access changed quotation scope: %+v", quotes)
	}
	got := noteRequest[map[string]map[string]string](w, "POST", path+"/originals", originalRecords(z.ID, a.ID), owner, 200)
	if !maps.Equal(got[z.ID], map[string]string{"note": "拒绝摘引", "memo": "内部分类"}) || !maps.Equal(got[a.ID], map[string]string{"memo": "quote me"}) {
		t.Fatalf("originals mixed editions or depended on quotation consent: %+v", got)
	}
	w.request("POST", path+"/originals", originalRecords(z.ID, unfinished), owner, 404)
	w.request("POST", feedbackBatches+"/"+b.EnglishID+"/originals", originalRecords(a.ID), owner, 404)
	reportAttempt(w, respondent, legacy.EnglishID, 9, "allow", map[string]any{"gate": "left", "memo": "previous"})
	previous := noteRequest[reportPage](w, "GET", old+"/analysis?quotes=true", nil, owner, 200)
	if len(previous.Items) != 1 || string(previous.Items[0].Fields["memo"].Value) != `"previous"` {
		t.Fatalf("legacy quotation permission was lost: %+v", previous)
	}
	w.request("POST", old+"/originals", originalRecords(previous.Items[0].ID), owner, 400)
}

func TestSurveyIndividualOriginalsAccessAndPaging(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	b := noteRequest[feedbackBatch](w, "POST", feedbackBatches, individualPublication(1, 1), owner, 200)
	other := noteRequest[feedbackBatch](w, "POST", feedbackBatches, individualPublication(1, 2), owner, 200)
	path := feedbackBatches + "/" + b.ID
	post := path + "/originals"
	submit := func(batch string, n int) {
		t.Helper()
		input := individualSubmission(n, map[string]string{"satisfaction": "1", "reason": "反馈" + strconv.Itoa(n)})
		w.request("POST", "/api/v1/forms/"+batch+"/responses", input, respondent, 200)
	}
	for n := 1; n <= 51; n++ {
		submit(b.ID, n)
	}
	page := noteRequest[reportPage](w, "GET", path+"/analysis", nil, owner, 200)
	if len(page.Items) != 50 || page.NextBefore == 0 || page.AsOf.IsZero() {
		t.Fatalf("wrong first page size or cursor: %d, %d", len(page.Items), page.NextBefore)
	}
	ids := make([]string, len(page.Items))
	for i, item := range page.Items {
		ids[i] = item.ID
	}
	submit(b.ID, 52)
	tail := noteRequest[reportPage](w, "GET", path+"/analysis?before="+strconv.FormatInt(page.NextBefore, 10), nil, owner, 200)
	if len(tail.Items) != 1 || tail.NextBefore != 0 || tail.AsOf.Before(page.AsOf) {
		t.Fatalf("new submission changed an earlier page: %+v", tail)
	}
	got := noteRequest[map[string]map[string]string](w, "POST", post, originalRecords(ids...), owner, 200)
	if len(got) != 50 {
		t.Fatalf("expected 50 complete records, got %d", len(got))
	}
	for i, id := range ids {
		if !maps.Equal(got[id], map[string]string{"reason": "反馈" + strconv.Itoa(51-i)}) {
			t.Fatalf("originals matched the wrong record on row %d: %+v", i, got[id])
		}
	}
	for _, bad := range []any{
		map[string]any{}, map[string]any{"records": []string{}}, map[string]any{"records": []any{nil}}, originalRecords(),
		originalRecords(""), originalRecords(strings.Repeat("a", 129)), originalRecords(ids[0], ids[0]),
		originalRecords(append(ids, tail.Items[0].ID)...), map[string]any{"records": ids, "quotes": true},
	} {
		w.request("POST", post, bad, owner, 400)
	}
	body := originalRecords(ids[0])
	w.request("POST", post+"?language=en", body, owner, 400)
	w.request("POST", post, body, nil, 401)
	w.request("POST", post, body, map[string]string{"Cookie": owner["Cookie"], "Origin": "http://q.localhost"}, 403)
	w.request("POST", post, body, map[string]string{"Cookie": owner["Cookie"], "Host": "q.localhost"}, 404)
	otherSurvey := surveysPath + "/64d81796-b179-4a4e-b4d2-b786738264cc"
	w.request("PUT", otherSurvey, feedbackSave(0, 1), owner, 200)
	w.request("POST", otherSurvey+"/batches/"+b.ID+"/originals", body, owner, 404)
	submit(other.ID, 1)
	foreign := noteRequest[reportPage](w, "GET", feedbackBatches+"/"+other.ID+"/analysis", nil, owner, 200)
	if len(foreign.Items) != 1 {
		t.Fatal("missing other batch")
	}
	for _, id := range []string{"r_unknown", foreign.Items[0].ID} {
		_, raw := w.request("POST", post, originalRecords(ids[0], id), owner, 404)
		if strings.Contains(string(raw), "反馈51") || strings.Contains(string(raw), ids[0]) {
			t.Fatal("rejected request returned a partial original")
		}
	}
	if _, err := w.app.db.Exec(`UPDATE survey_batches SET created_at=1, expires_at=2 WHERE id=?`, b.ID); err != nil {
		t.Fatal(err)
	}
	w.request("POST", post, body, owner, 404)
	w.request("GET", path+"/analysis", nil, owner, 404)
	if _, err := w.app.db.Exec(`UPDATE workspace_sessions SET expires_at=0`); err != nil {
		t.Fatal(err)
	}
	w.request("POST", feedbackBatches+"/"+other.ID+"/originals", originalRecords(foreign.Items[0].ID), owner, 401)
}

func TestSurveyIndividualMigration(t *testing.T) {
	db, provider := migrationDatabase(t, 20)
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO surveys VALUES('survey',?,1,1,1)`, string(feedbackDefinition(2)))
	exec(`INSERT INTO survey_batches(id,survey_code,revision,request_id,definition,notice,created_at,expires_at)
		SELECT 'first',code,revision,'release',definition,'notice',1,2 FROM surveys`)
	exec(`INSERT INTO survey_responses(id,batch_id,submission_hash,payload_hash,receipt,submitted_at) VALUES(1,'first','submission','payload','receipt',1)`)
	exec(`INSERT INTO survey_answers VALUES(1,'reason','保留旧答案')`)
	upgrade := func() {
		t.Helper()
		if _, err := provider.UpTo(t.Context(), 21); err != nil {
			t.Fatal(err)
		}
	}
	upgrade()
	var individual int
	var record, client string
	if err := db.QueryRow(`SELECT b.individual,r.single_record,r.single_client FROM survey_batches b JOIN survey_responses r ON b.id=r.batch_id`).Scan(&individual, &record, &client); err != nil || individual != 0 || record != "" || client != "" {
		t.Fatalf("migration expanded legacy consent: %d %q %q %v", individual, record, client, err)
	}
	if _, err := provider.Down(t.Context()); err != nil {
		t.Fatal(err)
	}
	upgrade()
	exec(`UPDATE survey_batches SET individual=1`)
	if _, err := provider.Down(t.Context()); err == nil {
		t.Fatal("rollback discarded the notice before collecting a new record")
	}
	exec(`UPDATE survey_batches SET individual=0`)
	exec(`UPDATE survey_responses SET single_record='r_test', single_client='web'`)
	if _, err := provider.Down(t.Context()); err == nil {
		t.Fatal("rollback discarded a single-page record")
	}
	var answer string
	if err := db.QueryRow(`SELECT r.single_record,r.single_client,a.answer FROM survey_responses r JOIN survey_answers a ON a.response_id=r.id`).Scan(&record, &client, &answer); err != nil || record != "r_test" || client != "web" || answer != "保留旧答案" {
		t.Fatalf("rejected rollback changed retained answers: %q %q %q %v", record, client, answer, err)
	}
}
