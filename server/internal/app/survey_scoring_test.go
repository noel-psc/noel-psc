package app

import (
	"bytes"
	"encoding/json/jsontext"
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"
)

type dimensionFact struct {
	Valid       int      `json:"valid"`
	Weight      int      `json:"weight"`
	WeightedSum int      `json:"weightedSum"`
	Score       *float64 `json:"score"`
}

type dimensionReport struct {
	Scored    int      `json:"scored"`
	Missing   int      `json:"missing"`
	Mean      *float64 `json:"mean"`
	Median    *float64 `json:"median"`
	Deviation *float64 `json:"deviation"`
}

const scoringMembers = `[{"field":"strain","weight":2},{"field":"signs.route"},{"field":"signs.tower","weight":3}]`
const scoringWalk = `{"format":"noel-survey/3","title":"渡口回访","dimensions":[
	{"id":"ease","title":"导览易用度","method":"mean","minimum":2,"items":` + scoringMembers + `},
	{"id":"constructor","title":"完整总分","method":"sum","items":` + scoringMembers + `}
],"pages":[
	{"title":"行程","lockAfter":true,"questions":[
		{"id":"strain","type":"rating","title":"找路费力程度","required":false,"reverse":true},
		{"id":"note","type":"short","title":"哪段路好走？","required":false,"when":{"question":"strain","op":"lte","value":2},"quote":true}]},
	{"title":"沿途","questions":[
		{"id":"read","type":"material","title":"须知","body":"自行车免费。","alternative":"骑车不收费。","required":false},
		{"id":"quiz","type":"single","title":"要加钱吗","required":true,"correct":"free","shuffleOptions":["free","pay"],"options":[{"id":"free","title":"不需要"},{"id":"pay","title":"要"}]},
		{"id":"signs","type":"scale","title":"指引","required":false,
		 "options":[{"id":"one","title":"1"},{"id":"two","title":"2"},{"id":"three","title":"3"},{"id":"four","title":"4"},{"id":"five","title":"5"}],
		 "rows":[{"id":"route","title":"方向清楚"},{"id":"tower","title":"钟楼难找","reverse":true,"when":{"question":"strain","op":"lte","value":3},"special":{"id":"absent","title":"没见过","code":97}}]},
		{"id":"independent","type":"rating","title":"等待焦虑","required":false,"reverse":true}]}
],"english":{"title":"Walk","dimensions":[{"id":"ease","title":"Ease","method":"mean","items":[{"field":"strain"},{"field":"other"}]}],
	"pages":[{"title":"Trip","questions":[{"id":"strain","type":"rating","title":"Finding the pier was easy","required":true},{"id":"other","type":"rating","title":"Feeling lost","required":true,"reverse":true}]}]}}`

func TestSurveyScoringPublication(t *testing.T) {
	w, owner, reader := feedbackWorkspace(t)
	save := func(revision int, doc string, status int) {
		t.Helper()
		w.request("PUT", feedbackPath, map[string]any{"revision": revision, "definition": jsontext.Value(doc)}, owner, status)
	}
	save(1, strings.Replace(scoringWalk, `"field":"signs.tower"`, `"field":"quiz"`, 1), 400)
	save(1, strings.Replace(scoringWalk, `"field":"other"`, `"field":"signs.route"`, 1), 400)
	save(1, scoringWalk, 200)
	pub := feedbackPublication(2, 1)
	pub["purpose"], pub["englishNotice"] = "demo", "Visit the help desk."
	batch := noteRequest[reportBatch](w, "POST", feedbackBatches, pub, owner, 200)
	path := feedbackBatches + "/" + batch.ID
	get := func(language string) reportResults {
		t.Helper()
		return noteRequest[reportResults](w, "GET", path+"/results?language="+language, nil, owner, 200)
	}
	empty := get("zh").Study.Dimensions
	if len(empty) != 2 || empty["ease"] != (dimensionReport{}) || empty["constructor"] != (dimensionReport{}) {
		t.Fatal("empty results need stable dimensions without invented statistics")
	}
	// This revision changes directions, threshold and weight before any response.
	newDoc := strings.ReplaceAll(scoringWalk, `,"reverse":true`, "")
	newDoc = strings.Replace(newDoc, `"minimum":2`, `"minimum":3`, 1)
	save(2, strings.ReplaceAll(newDoc, `"weight":2`, `"weight":10`), 200)
	form := "/api/v1/forms/" + batch.ID
	for _, request := range []struct {
		method string
		suffix string
		body   map[string]any
	}{
		{"GET", "", nil},
		{"POST", "/progress", progressInput(74, "start")},
		{"POST", "/progress", progressMove(74, "next", 1, 1, map[string]any{"strain": "2", "note": "演练中的行程"})},
		{"POST", "/progress", progressInput(74, "resume")},
	} {
		_, raw := w.request(request.method, form+request.suffix, request.body, reader, 200)
		for _, forbidden := range []string{"reverse", "dimensions", "weightedSum", "导览易用度", "rawScore", "itemScore", "correct", "score"} {
			if bytes.Contains(raw, []byte(forbidden)) {
				t.Fatal("public form or step leaked research rules")
			}
		}
	}
	shown := progressInput(74, "shown")
	shown["revision"] = 2
	w.request("POST", form+"/progress", shown, reader, 200)
	finish := progressMove(74, "submit", 2, 2, map[string]any{"quiz": "pay", "signs.route": "five", "signs.tower": "absent", "independent": "1"})
	finish["quote"] = "allow"
	finish["dimensions"] = map[string]int{"ease": 100}
	w.request("POST", form+"/progress", finish, reader, 400)
	delete(finish, "dimensions")
	receipt := noteRequest[feedbackReceipt](w, "POST", form+"/progress", finish, reader, 200)
	if again := noteRequest[feedbackReceipt](w, "POST", form+"/progress", finish, reader, 200); again != receipt {
		t.Fatal("replaying a scored submission produced another receipt")
	}
	one := get("zh").Study.Dimensions["ease"]
	if one.Scored != 1 || one.Deviation != nil || one.Mean == nil || *one.Mean != 13.0/3 {
		t.Fatal("one observation must not have a sample deviation or be rounded prematurely")
	}
	reportAttempt(w, reader, batch.ID, 2, "", map[string]any{"strain": "5"}, map[string]any{"signs.route": "one", "quiz": "free"})
	reportAttempt(w, reader, batch.ID, 3, "", map[string]any{"strain": "1"}, map[string]any{"signs.route": "three", "signs.tower": "four", "quiz": "free"})
	reportAttempt(w, reader, batch.ID, 4, "", map[string]any{"strain": "3"}, map[string]any{"quiz": "free"})
	reportAttempt(w, reader, batch.ID, 5, "", map[string]any{}, map[string]any{"quiz": "pay"})
	reportAttempt(w, reader, batch.EnglishID, 6, "", map[string]any{"strain": "2", "other": "5"})
	zh := get("zh")
	avg, sum := zh.Study.Dimensions["ease"], zh.Study.Dimensions["constructor"]
	if zh.Total != 5 || zh.Study.ScoreTotal != 3 || !slices.Equal(zh.Questions[0].Distribution, []int{1, 1, 1, 0, 1}) ||
		avg.Scored != 3 || avg.Missing != 2 || avg.Mean == nil || math.Abs(*avg.Mean-17.0/6) > 1e-12 || avg.Median == nil || *avg.Median != 19.0/6 ||
		avg.Deviation == nil || math.Abs(*avg.Deviation-math.Sqrt(103.0/36)) > 1e-12 || sum.Scored != 1 || sum.Missing != 4 || sum.Mean == nil || *sum.Mean != 19 || sum.Deviation != nil {
		t.Fatalf("wrong denominators, raw bins or per-response aggregates: %v %v", avg, sum)
	}
	en := get("en")
	if en.Total != 1 || len(en.Study.Dimensions) != 1 || en.Study.Dimensions["ease"].Mean == nil || *en.Study.Dimensions["ease"].Mean != 1.5 {
		t.Fatal("shared dimension identifier merged two editions")
	}
	page := noteRequest[reportPage](w, "GET", path+"/analysis?language=zh&quotes=false", nil, owner, 200)
	if len(page.Items) != 5 || page.NextBefore != 0 {
		t.Fatal("unexpected scope of per-edition scoring review")
	}
	for _, item := range page.Items {
		if item.Language != "zh" || len(item.Dimensions) != 2 {
			t.Fatal("review mixed editions")
		}
	}
	blank, partial, complete, skipped, special := page.Items[0], page.Items[1], page.Items[2], page.Items[3], page.Items[4]
	if blank.Dimensions["ease"] != (dimensionFact{}) || partial.Dimensions["ease"] != (dimensionFact{Valid: 1, Weight: 2, WeightedSum: 6}) ||
		partial.Fields["signs.route"].Code != 99 || partial.Fields["signs.route"].RawScore != nil || skipped.Fields["signs.tower"].Code != 98 || skipped.Fields["signs.tower"].ItemScore != nil {
		t.Fatal("missing values were replaced by scores or counted in the denominator")
	}
	f := special.Dimensions["ease"]
	strain, independent, tower := special.Fields["strain"], special.Fields["independent"], complete.Fields["signs.tower"]
	if f.Score == nil || *f.Score != 13.0/3 || f.Valid != 2 || f.Weight != 3 || f.WeightedSum != 13 || special.Dimensions["constructor"].Score != nil ||
		special.Score != 0 || special.Fields["signs.tower"].Code != 97 || special.Fields["signs.tower"].RawScore != nil || special.Fields["signs.tower"].ItemScore != nil ||
		string(strain.Value) != `"2"` || strain.RawScore == nil || *strain.RawScore != 2 || strain.ItemScore == nil || *strain.ItemScore != 4 || independent.ItemScore == nil || *independent.ItemScore != 5 ||
		tower.RawScore == nil || *tower.RawScore != 4 || tower.ItemScore == nil || *tower.ItemScore != 2 || special.Fields["note"].Status != "answered" || len(special.Fields["note"].Value) > 0 {
		t.Fatal("per-response scoring changed an answer, merged objective points, or disclosed quoted text")
	}
	all := noteRequest[reportPage](w, "GET", path+"/analysis", nil, owner, 200)
	if len(all.Items) != 6 || all.Items[0].Language != "en" || all.Items[5].ID != special.ID || len(all.Items[0].Dimensions) != 1 {
		t.Fatal("whole-batch download no longer aligns with edition review")
	}
}

func TestSurveyScoringCursorAndCheck(t *testing.T) {
	w, owner, reader := feedbackWorkspace(t)
	save := func(rev int, text string) {
		w.request("PUT", feedbackPath, map[string]any{"revision": rev, "definition": jsontext.Value(text)}, owner, 200)
	}
	save(1, scoringWalk)
	trial := map[string]any{"id": feedbackCheckID(10), "revision": 2, "name": "中间档", "language": "zh", "variant": "B", "answers": map[string]any{"strain": "3", "quiz": "free", "signs.tower": "three", "signs.route": "three"}}
	w.request("POST", feedbackChecks, trial, owner, 204)
	pub := feedbackPublication(2, 2)
	pub["purpose"], pub["englishNotice"] = "demo", "Study example"
	batch := noteRequest[reportBatch](w, "POST", feedbackBatches, pub, owner, 200)
	for i, changed := range []string{
		strings.Replace(scoringWalk, `"weight":2`, `"weight":4`, 1),
		strings.Replace(scoringWalk, `"minimum":2`, `"minimum":3`, 1),
		strings.Replace(scoringWalk, `,"reverse":true`, "", 1),
		scoringWalk,
	} {
		save(i+2, changed)
		out := noteRequest[surveyCheckReport](w, "GET", feedbackChecks, nil, owner, 200)
		if len(out.Items) != 1 || out.Items[0].Issue != "" || (len(out.Items[0].Changes) == 0) != (i == 3) {
			t.Fatalf("case %d: same numerical result must not conceal a rule change", i)
		}
	}
	for n := 1; n <= 51; n++ {
		reportAttempt(w, reader, batch.EnglishID, 100+n, "", map[string]any{"strain": "2", "other": "1"})
		if n%5 == 0 {
			reportAttempt(w, reader, batch.ID, 200+n, "", map[string]any{}, map[string]any{"quiz": "pay"})
		}
	}
	path := feedbackBatches + "/" + batch.ID + "/analysis?language=en&quotes=false"
	first := noteRequest[reportPage](w, "GET", path, nil, owner, 200)
	if len(first.Items) != 50 || first.NextBefore == 0 {
		t.Fatal("filtered analysis cursor must count only the requested edition")
	}
	seen := make(map[string]bool)
	for _, item := range first.Items {
		if seen[item.ID] || item.Language != "en" {
			t.Fatal("duplicate record or wrong language")
		}
		seen[item.ID] = true
	}
	tail := noteRequest[reportPage](w, "GET", fmt.Sprintf("%s&before=%d", path, first.NextBefore), nil, owner, 200)
	if len(tail.Items) != 1 || tail.NextBefore != 0 || seen[tail.Items[0].ID] || tail.Items[0].Language != "en" {
		t.Fatal("cross-language records polluted the end of pagination")
	}
}

func TestSurveyScoringMigration(t *testing.T) {
	db, p := migrationDatabase(t, 19)
	if _, err := p.UpTo(t.Context(), 20); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO surveys VALUES('study',?,1,1,1)`, scoringWalk); err != nil {
		t.Fatal(err)
	}
	if _, err := p.Down(t.Context()); err == nil {
		t.Fatal("downgrade ignored private dimension rules")
	}
	if _, err := db.Exec(`UPDATE surveys SET definition=?`, strings.Replace(lanternRating, `"type":"rating"`, `"type":"rating","reverse":true`, 1)); err != nil {
		t.Fatal(err)
	}
	if _, err := p.Down(t.Context()); err == nil {
		t.Fatal("downgrade ignored a standalone reverse item")
	}
	if _, err := db.Exec(`UPDATE surveys SET definition=?`, lanternRating); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO survey_batches(id,survey_code,revision,request_id,definition,notice,created_at,expires_at,purpose)
		VALUES ('first','study',1,'publish',?,'test',1,2,'demo')`, scoringWalk); err != nil {
		t.Fatal(err)
	}
	if _, err := p.Down(t.Context()); err == nil {
		t.Fatal("downgrade ignored the frozen batch")
	}
	if _, err := db.Exec(`UPDATE survey_batches SET definition=?`, lanternRating); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO survey_responses VALUES(1,'first','submission','payload','receipt',1);
		INSERT INTO survey_attempts(session_hash,batch_id,language,record_id,started_at,response_id,dimension_scores)
		VALUES('session','first','zh','record',1,1,'{"ease":{"valid":0,"weight":0,"weightedSum":0}}')`); err != nil {
		t.Fatal(err)
	}
	if _, err := p.Down(t.Context()); err == nil {
		t.Fatal("downgrade discarded submitted dimension facts")
	}
	if _, err := db.Exec(`UPDATE survey_attempts SET dimension_scores=''`); err != nil {
		t.Fatal(err)
	}
	if _, err := p.Down(t.Context()); err != nil {
		t.Fatal(err)
	}
}
