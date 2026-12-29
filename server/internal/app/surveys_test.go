package app

import (
	"bytes"
	"encoding/json"
	"encoding/json/jsontext"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

const (
	surveysPath     = "/api/v1/workspace/surveys"
	feedbackPath    = surveysPath + "/73131005-5714-4546-8418-495366cc3831"
	feedbackBatches = feedbackPath + "/batches"
	feedbackNotice  = "用于改进工作坊，联系活动负责人可咨询数据用途。"
)

// Keep the httptest connection on loopback while sending the selected virtual host.
type surveyTransport struct{ http.RoundTripper }

func (s surveyTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if host := r.Header.Get("Host"); host != "" {
		r = r.WithContext(r.Context())
		r.Host = host
	}
	return s.RoundTripper.RoundTrip(r)
}

type feedbackBatch struct {
	ID         string    `json:"id"`
	Revision   int       `json:"revision"`
	Title      string    `json:"title"`
	Notice     string    `json:"notice"`
	Individual bool      `json:"individual"`
	CreatedAt  time.Time `json:"createdAt"`
	ExpiresAt  time.Time `json:"expiresAt"`
	Closed     bool      `json:"closed"`
	Total      int       `json:"total"`
}

type feedbackResults struct {
	AsOf       time.Time       `json:"asOf"`
	Definition *jsontext.Value `json:"definition"`
	Total      int             `json:"total"`
	Questions  []struct {
		ID           string         `json:"id"`
		Eligible     int            `json:"eligible"`
		Answered     int            `json:"answered"`
		Distribution []int          `json:"distribution"`
		OptionCounts map[string]int `json:"optionCounts"`
	} `json:"questions"`
}

type feedbackComments struct {
	Items      []string `json:"items"`
	NextBefore int64    `json:"nextBefore"`
}

type feedbackReceipt struct {
	Receipt     string    `json:"receipt"`
	SubmittedAt time.Time `json:"submittedAt"`
}

func feedbackDefinition(threshold int) jsontext.Value {
	return jsontext.Value(fmt.Sprintf(`{"format":"noel-survey/1","title":"工作坊反馈","pages":[{"title":"活动体验","questions":[
		{"id":"satisfaction","type":"rating","title":"你对这次工作坊的整体体验满意吗？","required":true},
		{"id":"reason","type":"long","title":"哪里没达到你的预期？","required":false,"when":{"question":"satisfaction","op":"lte","value":%d}}
	]}]}`, threshold))
}

func feedbackSave(revision, threshold int) map[string]any {
	return map[string]any{"revision": revision, "definition": feedbackDefinition(threshold)}
}

func feedbackPublication(revision, id int) map[string]any {
	return map[string]any{"revision": revision, "requestId": fmt.Sprintf("badfeedd-ed11-4157-ac20-%012d", id), "notice": feedbackNotice, "retentionDays": 7}
}

func feedbackSubmission(id int, answers any) map[string]any {
	return map[string]any{"submissionId": fmt.Sprintf("ab94efaa-1caf-4312-b777-%012d", id), "consented": true, "answers": answers}
}

func feedbackWorkspace(t *testing.T) (*workspaceTest, map[string]string, map[string]string) {
	t.Helper()
	w := workspaceServer(t)
	client := w.server.Client()
	client.Transport = surveyTransport{client.Transport}
	owner := w.unlock()
	w.request("PUT", feedbackPath, feedbackSave(0, 2), owner, 200)
	return w, owner, map[string]string{"Host": "q.localhost", "Origin": "http://q.localhost"}
}

func TestSurveyQuestionSource(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	w.request("POST", feedbackBatches, feedbackPublication(1, 1), owner, 200)
	catalogue := func() int {
		t.Helper()
		rows := noteRequest[[]map[string]jsontext.Value](w, "GET", surveysPath, nil, owner, 200)
		if len(rows) != 1 {
			t.Fatal("expected the published survey in the catalogue")
		}
		revision, err := strconv.Atoi(string(rows[0]["revision"]))
		if err != nil || revision < 1 {
			t.Fatal("missing draft revision")
		}
		return revision
	}
	stale := catalogue()
	w.request("PUT", feedbackPath, feedbackSave(1, 3), owner, 200)
	w.request("DELETE", feedbackPath, map[string]int{"revision": stale}, owner, 409)
	const source = feedbackPath + "/source"
	w.request("GET", source, nil, nil, 401)
	w.request("GET", source, nil, respondent, 404)
	w.request("GET", source, nil, map[string]string{"Cookie": owner["Cookie"], "Origin": "http://q.localhost"}, 403)
	got := noteRequest[map[string]jsontext.Value](w, "GET", source, nil, owner, 200)
	if len(got) != 2 || string(got["revision"]) != "2" {
		t.Fatal("reuse must return only the latest revision and its editable definition")
	}
	definition := got["definition"]
	expectDocument(t, &definition, feedbackDefinition(3))
	w.request("DELETE", feedbackPath, map[string]int{"revision": catalogue()}, owner, 204)
	w.request("GET", source, nil, owner, 404)
}

func TestSurveyAnonymousFeedback(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	publish := feedbackPublication(1, 1)
	b := noteRequest[feedbackBatch](w, "POST", feedbackBatches, publish, owner, 200)
	if b.Revision != 1 || b.Closed || b.Total != 0 || b.ExpiresAt.Sub(b.CreatedAt) != 7*24*time.Hour || len(b.ID) != 16 {
		t.Fatalf("unexpected opening batch: %+v", b)
	}
	if retry := noteRequest[feedbackBatch](w, "POST", feedbackBatches, publish, owner, 200); retry != b {
		t.Fatal("retry opened another batch or extended retention")
	}
	publish["retentionDays"] = 8
	w.request("POST", feedbackBatches, publish, owner, 409)
	form, batch := "/api/v1/forms/"+b.ID, feedbackBatches+"/"+b.ID
	w.request("GET", form, nil, respondent, 200)
	w.request("POST", form+"/responses", feedbackSubmission(1, map[string]string{"satisfaction": "5", "reason": "改分前的旧追问"}), respondent, 200)
	blank := feedbackSubmission(2, map[string]string{"satisfaction": "2"})
	w.request("POST", form+"/responses", blank, respondent, 200)
	last := feedbackSubmission(3, map[string]string{"satisfaction": "1", "reason": "演示太快"})
	receipt := noteRequest[feedbackReceipt](w, "POST", form+"/responses", last, respondent, 200)
	if retry := noteRequest[feedbackReceipt](w, "POST", form+"/responses", last, respondent, 200); receipt.Receipt == "" || receipt.SubmittedAt.IsZero() || retry != receipt {
		t.Fatal("lost receipt could not be recovered")
	}
	last["answers"] = map[string]string{"satisfaction": "4"}
	w.request("POST", form+"/responses", last, respondent, 409)

	w.request("PUT", feedbackPath, feedbackSave(1, 1), owner, 200)
	w.request("POST", feedbackBatches, feedbackPublication(1, 2), owner, 409)
	newer := noteRequest[feedbackBatch](w, "POST", feedbackBatches, feedbackPublication(2, 2), owner, 200)
	w.request("POST", "/api/v1/forms/"+newer.ID+"/responses", blank, respondent, 200)
	current := noteRequest[feedbackResults](w, "GET", feedbackBatches+"/"+newer.ID+"/results", nil, owner, 200)
	if current.Total != 1 || len(current.Questions) != 2 || current.Questions[1].Eligible != 0 {
		t.Fatalf("new batch inherited the old threshold or responses: %+v", current)
	}
	old := noteRequest[struct {
		Definition *jsontext.Value `json:"definition"`
		Notice     string          `json:"notice"`
		ExpiresAt  time.Time       `json:"expiresAt"`
	}](w, "GET", form, nil, respondent, 200)
	expectDocument(t, old.Definition, feedbackDefinition(2))
	if old.Notice != feedbackNotice || old.ExpiresAt != b.ExpiresAt {
		t.Fatal("old invitation changed after republication")
	}
	before := time.Now()
	results := noteRequest[feedbackResults](w, "GET", batch+"/results", nil, owner, 200)
	if results.AsOf.Before(before) || results.AsOf.After(time.Now()) {
		t.Fatalf("the summary timestamp must describe the read, not the release: %v", results.AsOf)
	}
	expectDocument(t, results.Definition, feedbackDefinition(2))
	if results.Total != 3 || len(results.Questions) != 2 {
		t.Fatalf("unexpected retained results: %+v", results)
	}
	rating, reason := results.Questions[0], results.Questions[1]
	if rating.ID != "satisfaction" || rating.Eligible != 3 || rating.Answered != 3 || !slices.Equal(rating.Distribution, []int{1, 1, 0, 0, 1}) {
		t.Fatalf("wrong rating distribution: %+v", rating)
	}
	comments := noteRequest[feedbackComments](w, "GET", batch+"/comments?question=reason", nil, owner, 200)
	if reason.ID != "reason" || reason.Eligible != 2 || reason.Answered != 1 || !slices.Equal(comments.Items, []string{"演示太快"}) {
		t.Fatalf("wrong follow-up denominator or stale text: %+v %+v", reason, comments)
	}
}

func TestSurveyIsolationAndInvalidSubmissions(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	publish := feedbackPublication(1, 1)
	b := noteRequest[feedbackBatch](w, "POST", feedbackBatches, publish, owner, 200)
	form, batch := "/api/v1/forms/"+b.ID, feedbackBatches+"/"+b.ID
	for _, path := range []string{surveysPath, feedbackPath, batch + "/results", batch + "/comments?question=reason"} {
		w.request("GET", path, nil, nil, 401)
		w.request("GET", path, nil, map[string]string{"Host": "q.localhost", "Cookie": owner["Cookie"]}, 404)
	}
	w.request("PUT", feedbackPath, feedbackSave(1, 1), nil, 401)
	w.request("POST", feedbackBatches, publish, nil, 401)
	w.request("POST", batch+"/close", nil, nil, 401)
	w.request("DELETE", feedbackPath, map[string]int{"revision": 1}, nil, 401)
	w.request("GET", form, nil, owner, 404)
	w.request("GET", form, nil, map[string]string{"Host": "q.localhost.example"}, http.StatusMisdirectedRequest)
	valid := feedbackSubmission(1, map[string]string{"satisfaction": "3"})
	w.request("POST", form+"/responses", valid, nil, 404)
	w.request("POST", form+"/responses", valid, map[string]string{"Host": "q.localhost", "Origin": w.server.URL}, 403)
	w.request("POST", batch+"/close", nil, map[string]string{"Cookie": owner["Cookie"], "Origin": "http://q.localhost"}, 403)

	other := surveysPath + "/64d81796-b179-4a4e-b4d2-b786738264cc"
	w.request("PUT", other, feedbackSave(0, 2), owner, 200)
	wrong := other + "/batches/" + b.ID
	w.request("GET", wrong+"/results", nil, owner, 404)
	w.request("GET", wrong+"/comments?question=reason", nil, owner, 404)
	w.request("POST", wrong+"/close", nil, owner, 404)
	for _, answers := range []map[string]string{
		{}, {"reason": "只有追问"}, {"satisfaction": "0"}, {"satisfaction": "6"}, {"satisfaction": "1.5"},
		{"satisfaction": "2", "reason": strings.Repeat("字", 2001)}, {"satisfaction": "3", "extra": "未知问题"},
	} {
		w.request("POST", form+"/responses", feedbackSubmission(1, answers), respondent, 400)
	}
	valid["consented"] = false
	w.request("POST", form+"/responses", valid, respondent, 400)
	if results := noteRequest[feedbackResults](w, "GET", batch+"/results", nil, owner, 200); results.Total != 0 {
		t.Fatal("a rejected response was counted")
	}
}

func TestSurveyConcurrentWrites(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	b := noteRequest[feedbackBatch](w, "POST", feedbackBatches, feedbackPublication(1, 1), owner, 200)
	type result struct {
		status int
		body   []byte
	}
	race := func(method, path string, headers map[string]string, bodies [2]any) [2]result {
		t.Helper()
		var results [2]result
		var wg sync.WaitGroup
		start := make(chan struct{})
		for i, body := range bodies {
			raw, err := json.Marshal(body)
			if err != nil {
				t.Fatal(err)
			}
			req, err := http.NewRequestWithContext(t.Context(), method, w.server.URL+path, bytes.NewReader(raw))
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Content-Type", "application/json")
			for k, v := range headers {
				req.Header.Set(k, v)
			}
			wg.Go(func() {
				<-start
				resp, err := w.server.Client().Do(req)
				if err != nil {
					t.Error(err)
					return
				}
				defer resp.Body.Close()
				results[i].status = resp.StatusCode
				results[i].body, err = io.ReadAll(resp.Body)
				if err != nil {
					t.Error(err)
				}
			})
		}
		close(start)
		wg.Wait()
		return results
	}
	edits := [2]any{feedbackSave(1, 1), feedbackSave(1, 3)}
	saves := race("PUT", feedbackPath, owner, edits)
	winner := 0
	if saves[0].status == 409 {
		winner = 1
	}
	if saves[winner].status != 200 || saves[1-winner].status != 409 {
		t.Fatalf("concurrent saves returned %d, %d", saves[0].status, saves[1].status)
	}
	w.request("PUT", feedbackPath, edits[winner], owner, 200)
	_, raw := w.request("GET", feedbackPath, nil, owner, 200)
	var draft struct {
		Revision   int
		Definition *jsontext.Value
	}
	if json.Unmarshal(raw, &draft) != nil || draft.Revision != 2 {
		t.Fatal("retry advanced the revision")
	}
	expectDocument(t, draft.Definition, feedbackDefinition([]int{1, 3}[winner]))
	form := "/api/v1/forms/" + b.ID
	answer := feedbackSubmission(1, map[string]string{"satisfaction": "2", "reason": "重复交卷"})
	posts := race("POST", form+"/responses", respondent, [2]any{answer, answer})
	var a, c feedbackReceipt
	if posts[0].status != 200 || posts[1].status != 200 || json.Unmarshal(posts[0].body, &a) != nil || json.Unmarshal(posts[1].body, &c) != nil || a.Receipt == "" || a != c {
		t.Fatalf("concurrent submissions did not share a receipt: %d, %d", posts[0].status, posts[1].status)
	}
	results := noteRequest[feedbackResults](w, "GET", feedbackBatches+"/"+b.ID+"/results", nil, owner, 200)
	if results.Total != 1 {
		t.Fatal("concurrent retries counted twice")
	}
	w.request("DELETE", feedbackPath, map[string]int{"revision": 1}, owner, 409)
	w.request("DELETE", feedbackPath, map[string]int{"revision": 2}, owner, 204)
	w.request("GET", form, nil, respondent, 404)
}

func TestSurveyCommentsClosureAndExpiry(t *testing.T) {
	w, owner, respondent := feedbackWorkspace(t)
	b := noteRequest[feedbackBatch](w, "POST", feedbackBatches, feedbackPublication(1, 1), owner, 200)
	form, batch := "/api/v1/forms/"+b.ID, feedbackBatches+"/"+b.ID
	comment := func(i int) map[string]any {
		return feedbackSubmission(i, map[string]string{"satisfaction": "1", "reason": "意见" + strconv.Itoa(i)})
	}
	for i := 1; i <= 20; i++ {
		w.request("POST", form+"/responses", comment(i), respondent, 200)
	}
	last := noteRequest[feedbackReceipt](w, "POST", form+"/responses", comment(21), respondent, 200)
	w.request("POST", batch+"/close", nil, owner, 204)
	w.request("GET", form, nil, respondent, 410)
	w.request("POST", form+"/responses", comment(22), respondent, 410)
	if retry := noteRequest[feedbackReceipt](w, "POST", form+"/responses", comment(21), respondent, 200); retry != last {
		t.Fatal("manual closure invalidated a confirmed receipt")
	}
	comments := batch + "/comments?question=reason"
	w.request("GET", comments+"&before=0", nil, owner, 400)
	page := noteRequest[feedbackComments](w, "GET", comments, nil, owner, 200)
	if len(page.Items) != 20 || page.NextBefore <= 0 {
		t.Fatalf("missing first page or cursor: %+v", page)
	}
	for i, text := range page.Items {
		if text != "意见"+strconv.Itoa(21-i) {
			t.Fatalf("wrong comment at %d: %q", i, text)
		}
	}
	tail := noteRequest[feedbackComments](w, "GET", comments+"&before="+strconv.FormatInt(page.NextBefore, 10), nil, owner, 200)
	if !slices.Equal(tail.Items, []string{"意见1"}) || tail.NextBefore != 0 {
		t.Fatalf("missing or repeated comment: %+v", tail)
	}
	if _, err := w.app.db.Exec(`UPDATE survey_batches SET created_at = 1, expires_at = 2 WHERE id = ?`, b.ID); err != nil {
		t.Fatal(err)
	}
	w.request("GET", form, nil, respondent, 404)
	w.request("POST", form+"/responses", comment(21), respondent, 404)
	w.request("GET", batch+"/results", nil, owner, 404)
	w.request("GET", comments, nil, owner, 404)
	_, raw := w.request("GET", surveysPath, nil, owner, 200)
	var list []struct {
		Collecting bool
		Total      int
	}
	if json.Unmarshal(raw, &list) != nil || len(list) != 1 || list[0].Collecting || list[0].Total != 0 {
		t.Fatal("expired responses remained in the catalogue")
	}
	if err := w.app.RunCleanupOnce(t.Context()); err != nil {
		t.Fatal(err)
	}
	var retained int
	if err := w.app.db.QueryRow(`SELECT (SELECT count(*) FROM survey_batches) + (SELECT count(*) FROM survey_responses) + (SELECT count(*) FROM survey_answers)`).Scan(&retained); err != nil || retained != 0 {
		t.Fatalf("retained expired survey data: %d (%v)", retained, err)
	}
	w.request("GET", feedbackPath, nil, owner, 200)
}
