package survey

import (
	"encoding/json"
	"maps"
	"slices"
	"strings"
	"testing"

	"github.com/noel-psc/noel-psc/server/internal/store"
)

const exhibitStudy = `{"format":"noel-survey/3","title":"展览回顾","pages":[
	{"title":"参观","questions":[
		{"id":"seen","type":"matrix","title":"到访记录","required":false,
		 "options":[{"id":"yes","title":"去过"},{"id":"no","title":"没去过"}],
		 "rows":[{"id":"hall","title":"展厅"},{"id":"yard","title":"庭院"}]}
	]},
	{"title":"印象","questions":[
		{"id":"light","type":"rating","title":"亮度","required":false},
		{"id":"place","type":"single","label":"展 2(b).","title":"最想重访哪里","required":true,
		 "options":[
			{"id":"indoor","title":"主展厅","when":{"op":"all","rules":[{"question":"seen.hall","op":"eq","value":"yes"},{"question":"light","op":"lte","value":3}]}},
			{"id":"outdoor","title":"外院","code":96,"when":{"op":"any","rules":[{"question":"seen.yard","op":"eq","value":"yes"},{"question":"light","op":"lte","value":1}]}}
		 ]},
		{"id":"painting","type":"short","title":"画名","required":false,"when":{"question":"place","op":"eq","value":"indoor"}},
		{"id":"memory","type":"long","label":"展 2(b).","title":"留下的印象","required":false,"quote":true,
		 "when":{"question":"place","op":"in","value":["indoor","outdoor"]}}
	]}
]}`

func TestSurveyOptionRuleDrafts(t *testing.T) {
	const rating = `{"id":"light","type":"rating","title":"光线","required":true}`
	const when = `"when":{"question":"light","op":"lte","value":2}`
	const choice = `{"id":"spot","type":"single","title":"位置","required":true,"options":[{"id":"left","title":"左侧"},{"id":"right","title":"右侧",` + when + `}]}`
	study := func(blocks ...string) string {
		return strings.Replace(researchDefinition(blocks...), "survey/2", "survey/3", 1)
	}
	labelled := strings.Replace(rating, `"title"`, `"label":"L.","title"`, 1)
	for _, raw := range []string{researchDefinition(labelled), researchDefinition(rating, choice)} {
		for _, version := range []string{"survey/1", "survey/2"} {
			if err := decodeDraft(strings.Replace(raw, "survey/2", version, 1)); err == nil {
				t.Errorf("%s accepted a new field: %s", version, raw)
			}
		}
	}
	for _, label := range []string{`null`, `""`, `" 甲"`, `"甲　"`, `"甲\n乙"`, `"甲\u2028乙"`, `"` + strings.Repeat("𠮷", 25) + `"`} {
		if err := decodeDraft(study(strings.Replace(labelled, `"L."`, label, 1))); err == nil {
			t.Errorf("accepted invalid label %s", label)
		}
	}
	for name, raw := range map[string]string{
		"material label":  study(strings.Replace(walkNote, `"body"`, `"label":"L.","body"`, 1)),
		"null condition":  study(rating, strings.Replace(choice, when, `"when":null`, 1)),
		"empty group":     study(rating, strings.Replace(choice, when, `"when":{"op":"any","rules":[]}`, 1)),
		"unknown option":  study(visitGrid, strings.Replace(choice, when, `"when":{"question":"visit.lake","op":"eq","value":"never"}`, 1)),
		"self reference":  study(strings.Replace(choice, when, `"when":{"question":"spot","op":"eq","value":"left"}`, 1)),
		"forward source":  study(choice, rating),
		"other edition":   strings.TrimSuffix(study(rating), "}") + `,"english":{"title":"Light","pages":[{"title":"Hall","questions":[` + choice + `]}]}}`,
		"scored question": study(rating, strings.Replace(choice, `"options"`, `"correct":"left","options"`, 1)),
		"multiple":        study(rating, strings.Replace(choice, `"single"`, `"multiple"`, 1)),
		"matrix column":   study(rating, strings.Replace(visitGrid, `"once"`, `"once",`+when, 1)),
		"row special":     study(rating, strings.Replace(visitGrid, `"never"`, `"never",`+when, 1)),
		"special null":    study(rating, strings.Replace(visitGrid, `"never"`, `"never","when":null`, 1)),
	} {
		if err := decodeDraft(raw); err == nil {
			t.Errorf("saved invalid draft: %s", name)
		}
	}
	blank := study(labelled, strings.Replace(choice, "右侧", "", 1))
	if err := decodeDraft(blank); err != nil {
		t.Fatal(err)
	}
	if _, err := readDefinition(blank); err == nil {
		t.Fatal("published an unfinished conditional choice")
	}
}

func TestSurveySourceTextLimits(t *testing.T) {
	for _, tc := range []struct {
		raw, text string
		limit     int
	}{
		{exhibitStudy, "展 2(b).", 24},
		{exhibitStudy, "最想重访哪里", 600},
		{exhibitStudy, "主展厅", 240},
		{researchDefinition(walkNote, visitGrid), "记录说明", 600},
		{researchDefinition(visitGrid), "没去过", 240},
		{researchDefinition(visitGrid), "湖边", 300},
	} {
		atLimit := strings.Repeat("𠮷", tc.limit)
		if _, err := readDefinition(strings.Replace(tc.raw, tc.text, atLimit, 1)); err != nil {
			t.Errorf("%s rejected at %d characters: %v", tc.text, tc.limit, err)
		}
		if err := decodeDraft(strings.Replace(tc.raw, tc.text, atLimit+"字", 1)); err == nil {
			t.Errorf("saved %s over %d characters", tc.text, tc.limit)
		}
	}
}

func TestSurveyOptionRuleStep(t *testing.T) {
	d, err := readDefinition(exhibitStudy)
	if err != nil {
		t.Fatal(err)
	}
	last := store.SurveyAttempt{PageIndex: 1, Revision: 2}
	step := d.step(last, map[string]string{"seen.hall": "no", "seen.yard": "yes"}, surveyOrder[int]{})
	qs := step.Page.Questions
	if len(qs) != 3 || qs[1].Label.value != "展 2(b)." || len(qs[1].Options) != 1 || qs[1].Options[0].ID != "outdoor" || qs[1].Options[0].When.Op != "" {
		t.Fatalf("wrong choices after resolving earlier rows: %+v", qs)
	}
	if len(step.Answers) != 0 || !slices.Equal(step.QuoteTitles, []string{"展 2(b). 留下的印象"}) || !slices.Equal(qs[2].When.Value.([]any), []any{"outdoor"}) {
		t.Fatalf("wrong follow-up, prefilled answer or quotation title: %+v", step)
	}
	raw, err := json.Marshal(step)
	if err != nil {
		t.Fatal(err)
	}
	for _, private := range []string{"seen.", "indoor", "主展厅", "画名", `"code"`} {
		if strings.Contains(string(raw), private) {
			t.Errorf("exposed %s in %s", private, raw)
		}
	}
	// A different visitor can see both choices. Local rules must remain editable
	// and the first visit must not have pruned the shared in-list or code.
	qs = d.step(last, map[string]string{"seen.hall": "yes", "seen.yard": "no"}, surveyOrder[int]{}).Page.Questions
	if len(qs) != 4 || len(qs[1].Options) != 2 || len(qs[3].When.Value.([]any)) != 2 || d.Pages[1].Questions[1].Options[1].Code.value != 96 {
		t.Fatalf("changed the frozen definition or hid local choices: %+v", qs)
	}
	for i, limit := range []float64{3, 1} {
		if rule := qs[1].Options[i].When; rule.Op != "lte" || rule.Question != "light" || rule.Value != limit || len(rule.Rules) != 0 {
			t.Fatalf("did not retain the local predicate: %+v", rule)
		}
	}
}

func TestSurveyOptionRuleEligibility(t *testing.T) {
	// An open block can have no choices, and a closed block can have a matching choice.
	raw := strings.Replace(exhibitStudy, `"id":"light"`, `"id":"light","when":{"question":"seen.hall","op":"eq","value":"yes"}`, 1)
	raw = strings.Replace(raw, `"id":"place"`, `"id":"place","when":{"question":"seen.yard","op":"eq","value":"no"}`, 1)
	d, err := readDefinition(raw)
	if err != nil {
		t.Fatal(err)
	}
	for _, yard := range []string{"no", "yes"} {
		answers := map[string]string{"seen.hall": "yes", "seen.yard": "no", "light": "1", "place": "indoor", "painting": "星河"}
		if err := d.updatePage(answers, 0, map[string]any{"seen.hall": "no", "seen.yard": yard}, "next"); err != nil {
			t.Fatal(err)
		}
		if err := d.updatePage(answers, 1, map[string]any{}, "submit"); err != nil {
			t.Fatal(err)
		}
		if !maps.Equal(answers, map[string]string{"seen.hall": "no", "seen.yard": yard}) {
			t.Fatalf("a hidden source or block triggered a choice: %v", answers)
		}
	}
}

func TestSurveyOptionRuleCorrections(t *testing.T) {
	d, err := readDefinition(exhibitStudy)
	if err != nil {
		t.Fatal(err)
	}
	for _, input := range []map[string]any{
		{"seen.hall": "yes", "light": "2"},
		{"seen.hall": "yes", "light": "2", "place": "outdoor"},
		{"seen.hall": "no", "light": "1", "place": "indoor"},
		{"seen.hall": "no", "place": "outdoor"},
		{"seen.hall": "no", "memory": "旧印象"},
	} {
		if _, err := d.effectiveAnswers(input); err == nil {
			t.Errorf("accepted a missing, hidden or stale answer: %v", input)
		}
	}
	answers, err := d.effectiveAnswers(map[string]any{"seen.hall": "yes", "light": "2", "place": "indoor", "painting": "远山", "memory": "画框"})
	if err != nil {
		t.Fatal(err)
	}
	if err := d.updatePage(answers, 0, map[string]any{"seen.hall": "yes", "seen.yard": "yes"}, "next"); err != nil {
		t.Fatal(err)
	}
	if answers["place"] != "indoor" || answers["painting"] != "远山" || answers["memory"] != "画框" {
		t.Fatalf("lost a still available answer or its text: %v", answers)
	}
	for _, hall := range []string{"no", "yes"} {
		if err := d.updatePage(answers, 0, map[string]any{"seen.hall": hall, "seen.yard": "yes"}, "next"); err != nil {
			t.Fatal(err)
		}
	}
	if !maps.Equal(answers, map[string]string{"seen.hall": "yes", "seen.yard": "yes", "light": "2"}) {
		t.Fatalf("an invalid choice or its follow-up came back: %v", answers)
	}
	if err := d.updatePage(answers, 1, map[string]any{"light": "5"}, "submit"); err == nil || !strings.Contains(err.Error(), "展 2(b).") {
		t.Fatalf("the one remaining choice must be selected explicitly: %v", err)
	}
}
