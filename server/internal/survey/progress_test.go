package survey

import (
	"encoding/json"
	"maps"
	"strings"
	"testing"

	"github.com/noel-psc/noel-psc/server/internal/store"
)

const routeStudy = `{"format":"noel-survey/3","title":"步行路线","pages":[
	{"title":"起点","questions":[{"id":"start","type":"rating","title":"距离","required":true}]},
	{"title":"路线","questions":[
		{"id":"stops","type":"matrix_multiple","title":"途中停留","required":true,
		 "options":[{"id":"tree","title":"林地"},{"id":"sea","title":"海边"}],
		 "rows":[{"id":"near","title":"近处","when":{"question":"start","op":"lte","value":2}},
		         {"id":"far","title":"远处","required":false}]},
		{"id":"detail","type":"rating","title":"海风","required":false,"when":{"question":"stops.near","op":"in","value":["sea"]}}
	]},
	{"title":"回顾","questions":[
		{"id":"recall","type":"rating","title":"印象","required":false},
		{"id":"view","type":"matrix","title":"景色","required":true,
		 "options":[{"id":"yes","title":"看到了"},{"id":"unsure","title":"不确定","code":96}],
		 "when":{"op":"all","rules":[{"question":"start","op":"lte","value":2},{"question":"recall","op":"lte","value":3}]},
		 "rows":[{"id":"sky","title":"天空","special":{"id":"other","title":"无法判断","code":97},"when":{"op":"any","rules":[{"question":"stops.near","op":"in","value":["sea"]},{"question":"recall","op":"lte","value":1}]}},
		         {"id":"hill","title":"山坡","when":{"question":"detail","op":"lte","value":2}}]},
		{"id":"reason","type":"short","title":"描述","required":false,"quote":true,"when":{"op":"any","rules":[{"question":"view.hill","op":"eq","value":"yes"},{"question":"recall","op":"lte","value":1}]}}
	]}
]}`

func TestSurveyProgressConditionalAnswers(t *testing.T) {
	d, err := readDefinition(routeStudy)
	if err != nil {
		t.Fatal(err)
	}
	input := map[string]any{"start": "2", "stops.near": []any{"sea", "tree"}, "detail": "1", "recall": "2", "view.sky": "other"}
	if _, err := d.effectiveAnswers(input); err == nil {
		t.Fatal("missed a required final-page row depending on a previous page")
	}
	input["view.hill"] = "yes"
	answers, err := d.effectiveAnswers(input)
	want := map[string]string{"start": "2", "stops.near": "tree,sea", "stops.far": "", "detail": "1", "recall": "2", "view.sky": "other", "view.hill": "yes", "reason": ""}
	if err != nil || !maps.Equal(answers, want) {
		t.Fatalf("wrong applicable fields across pages: %v, %v", answers, err)
	}
	if err := d.updatePage(answers, 0, map[string]any{"start": "5"}, "next"); err != nil {
		t.Fatal(err)
	}
	if err := d.updatePage(answers, 0, map[string]any{"start": "2"}, "next"); err != nil {
		t.Fatal(err)
	}
	if !maps.Equal(answers, map[string]string{"start": "2", "recall": "2"}) {
		t.Fatalf("restoring an earlier trigger revived invalid downstream answers: %v", answers)
	}
	if err := d.updatePage(answers, 1, map[string]any{}, "next"); err == nil {
		t.Fatal("a newly applicable row needs an answer before continuing")
	}
}

func TestSurveyProgressLocalConditions(t *testing.T) {
	d, err := readDefinition(routeStudy)
	if err != nil {
		t.Fatal(err)
	}
	last := store.SurveyAttempt{PageIndex: 2, Revision: 3}
	step := d.step(last, map[string]string{"start": "2", "stops.near": "tree,sea", "recall": "2", "view.sky": "yes"}, surveyOrder[int]{})
	qs := step.Page.Questions
	if len(qs) != 3 || qs[1].When.Question != "recall" || qs[1].When.Op != "lte" || len(qs[1].Rows) != 1 || qs[1].Rows[0].When.Op != "" || qs[2].When.Question != "recall" {
		t.Fatalf("mixed page predicates were not reduced: %+v", qs)
	}
	if !maps.Equal(step.Answers, map[string]any{"recall": "2", "view.sky": "yes"}) {
		t.Fatalf("wrong page answers: %v", step.Answers)
	}
	raw, err := json.Marshal(step)
	if err != nil {
		t.Fatal(err)
	}
	for _, private := range []string{`"start"`, `"stops.near"`, `"view.hill"`, `"code"`, `"quote"`} {
		if strings.Contains(string(raw), private) {
			t.Fatalf("leaked %s in %s", private, raw)
		}
	}
	inactive := d.step(last, map[string]string{"start": "5"}, surveyOrder[int]{}).Page.Questions
	if len(inactive) != 2 || inactive[1].ID != "reason" || inactive[1].When.Question != "recall" {
		t.Fatalf("a suppressed block was still available as a local condition: %+v", inactive)
	}
}
