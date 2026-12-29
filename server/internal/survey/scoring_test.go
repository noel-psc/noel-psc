package survey

import (
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/noel-psc/noel-psc/server/internal/store"
)

const scoringStudy = `{"format":"noel-survey/3","title":"观景","pages":[
{"title":"印象","questions":[
	{"id":"constructor","type":"rating","title":"拥挤","required":false,"reverse":true},
	{"id":"reason","type":"short","title":"原因","required":false,"when":{"question":"constructor","op":"lte","value":2}},
	{"id":"extra","type":"rating","title":"便捷","required":false}
]},
{"title":"环境","questions":[
	{"id":"park","type":"scale","title":"公园","required":false,"options":[{"id":"z","title":"少"},{"id":"b","title":"较少"},{"id":"a","title":"中"},{"id":"d","title":"较多"},{"id":"f","title":"多"}],"rows":[
		{"id":"trees","title":"树木","special":{"id":"none","title":"未见"}},
		{"id":"cars","title":"车辆","reverse":true,"special":{"id":"unknown","title":"不确定","code":97}},
		{"id":"noise","title":"噪声","reverse":true,"when":{"question":"constructor","op":"lte","value":2}}
	]}
]}],"dimensions":[
	{"id":"constructor","title":"舒适","method":"mean","minimum":2,"items":[{"field":"park.trees"},{"field":"constructor","weight":2},{"field":"park.cars","weight":3}]},
	{"id":"total","title":"合计","method":"sum","items":[{"field":"constructor"},{"field":"park.cars","weight":4}]}
]}`

func TestSurveyScoringValidation(t *testing.T) {
	for _, tc := range []struct{ old, replacement string }{
		{`"reverse":true`, `"reverse":false`},
		{`"reverse":true`, `"reverse":null`},
		{`"type":"short"`, `"type":"short","reverse":true`},
		{`"type":"scale"`, `"type":"scale","reverse":true`},
		{`"车辆","reverse":true`, `"车辆","reverse":false`},
		{`"车辆","reverse":true`, `"车辆","reverse":null`},
		{`"id":"constructor","title":"舒适"`, `"id":"total","title":"舒适"`},
		{`"title":"舒适"`, `"title":"合计"`},
		{`"舒适"`, `"舒适　"`},
		{`"舒适"`, `"舒\u2028适"`},
		{`"舒适"`, `"` + strings.Repeat("𠮷", 81) + `"`},
		{`"total"`, `"Total"`},
		{`"total"`, `"` + strings.Repeat("a", 65) + `"`},
		{`"mean"`, `"median"`},
		{`"mean"`, `"sum"`},
		{`"minimum":2`, `"minimum":0`},
		{`"minimum":2`, `"minimum":4`},
		{`"minimum":2`, `"minimum":null`},
		{`"minimum":2`, `"minimum":1.5`},
		{`"weight":2`, `"weight":0`},
		{`"weight":2`, `"weight":101`},
		{`"weight":2`, `"weight":null`},
		{`"weight":2`, `"weight":1.5`},
		{`"weight":2`, `"reverse":true`},
		{`{"field":"constructor"},`, ``},
		{`"park.trees"`, `"park.cars"`},
		{`"park.trees"`, `"park"`},
		{`"park.trees"`, `"park.gone"`},
		{`"park.trees"`, `"reason"`},
		{`,{"id":"f","title":"多"}`, ``},
	} {
		if err := decodeDraft(strings.Replace(scoringStudy, tc.old, tc.replacement, 1)); err == nil {
			t.Errorf("accepted invalid scoring rule %s -> %s", tc.old, tc.replacement)
		}
	}
	plain, _, _ := strings.Cut(scoringStudy, `,"dimensions":`)
	plain = strings.ReplaceAll(plain, `,"reverse":true`, "")
	for _, raw := range []string{plain + `,"dimensions":[]}`, plain + `,"dimensions":null}`,
		strings.Replace(plain, `"scale"`, `"matrix"`, 1) + `,"dimensions":[{"id":"x","title":"合计","method":"sum","items":[{"field":"park.trees"},{"field":"park.cars"}]}]}`,
		strings.NewReplacer(`"scale"`, `"matrix"`, `"车辆"`, `"车辆","reverse":true`).Replace(plain) + `}`,
		researchDefinition(`{"id":"x","type":"rating","title":"评分","required":false,"reverse":true}`),
	} {
		if err := decodeDraft(raw); err == nil {
			t.Errorf("accepted invalid scoring configuration: %s", raw)
		}
	}
}

func TestSurveyScoringEditionsAndReader(t *testing.T) {
	const english = `,"english":{"title":"Visit","pages":[{"title":"Opinion","questions":[
		{"id":"constructor","type":"rating","title":"Crowds","required":false},
		{"id":"other","type":"rating","title":"Other","required":false}]}],
		"dimensions":[{"id":"total","title":"合计","method":"sum","items":[{"field":"constructor"},{"field":"other","weight":100}]}]}}`
	raw := strings.TrimSuffix(scoringStudy, "}") + english
	d, err := readDefinition(raw)
	if err != nil {
		t.Fatal(err)
	}
	if err := decodeDraft(strings.Replace(raw, `"field":"other"`, `"field":"extra"`, 1)); err == nil || !strings.Contains(err.Error(), "英文版") {
		t.Fatalf("English edition borrowed a Chinese field: %v", err)
	}
	for _, lang := range []string{"zh", "en"} {
		selected, err := d.forLanguage(lang)
		if err != nil {
			t.Fatal(err)
		}
		for page := range selected.Pages {
			step := selected.step(store.SurveyAttempt{PageIndex: int64(page)}, nil, surveyOrder[int]{})
			b, err := json.Marshal(step)
			if err != nil || strings.Contains(string(b), `"reverse"`) || strings.Contains(string(b), `"dimensions"`) || strings.Contains(string(b), `"score"`) {
				t.Fatalf("private scoring leaked into anonymous step: %s %v", b, err)
			}
		}
		b, err := json.Marshal(selected)
		if err != nil || !strings.Contains(string(b), `"dimensions"`) || strings.Contains(string(b), `"weight":100`) != (lang == "en") || strings.Count(string(b), `"reverse":true`) != map[string]int{"zh": 3, "en": 0}[lang] {
			t.Fatalf("private edition %s lost or borrowed rules: %s %v", lang, b, err)
		}
	}
}

func TestSurveyScoringFinalAnswers(t *testing.T) {
	d := pathDefinition(t, scoringStudy)
	for _, tc := range []struct {
		input map[string]any
		want  string
	}{
		{map[string]any{"constructor": "2", "park.trees": "z", "park.cars": "b", "park.noise": "a", "reason": "人少"},
			`{"constructor":{"valid":3,"weight":6,"weightedSum":21,"score":3.5},"total":{"valid":2,"weight":5,"weightedSum":20,"score":20}}`},
		{map[string]any{"constructor": "2", "park.trees": "a", "park.cars": "unknown"},
			`{"constructor":{"valid":2,"weight":3,"weightedSum":11,"score":3.6666666666666665},"total":{"valid":1,"weight":1,"weightedSum":4}}`},
		{map[string]any{"park.trees": "none", "park.cars": "f"},
			`{"constructor":{"valid":1,"weight":3,"weightedSum":3},"total":{"valid":1,"weight":4,"weightedSum":4}}`},
		{map[string]any{}, `{"constructor":{"valid":0,"weight":0,"weightedSum":0},"total":{"valid":0,"weight":0,"weightedSum":0}}`},
	} {
		answers, err := d.effectiveAnswers(tc.input)
		if err != nil {
			t.Fatal(err)
		}
		var want map[string]dimensionScore
		if err := json.Unmarshal([]byte(tc.want), &want); err != nil {
			t.Fatal(err)
		}
		if got := d.dimensionScores(answers); !reflect.DeepEqual(got, want) {
			t.Errorf("scores for %v = %+v, want %s", tc.input, got, tc.want)
		}
		if tc.input["constructor"] == "2" {
			if _, visible := answers["reason"]; !visible || answers["constructor"] != "2" {
				t.Fatalf("reverse scoring changed answers or follow-up: %+v", answers)
			}
		}
	}
}

func TestSurveyScoringEffectivePath(t *testing.T) {
	raw := strings.NewReplacer(`"park.trees"`, `"park.noise"`, `"minimum":2`, `"minimum":3`).Replace(scoringStudy)
	d := pathDefinition(t, raw)
	answers := map[string]string{"constructor": "2", "park.noise": "z", "park.cars": "d"}
	if err := d.updatePage(answers, 0, map[string]any{"constructor": "4"}, "next"); err != nil {
		t.Fatal(err)
	}
	if err := d.updatePage(answers, 1, map[string]any{"park.cars": "d"}, "submit"); err != nil {
		t.Fatal(err)
	}
	scores := d.dimensionScores(answers)
	if _, retained := answers["park.noise"]; retained || scores["constructor"] != (dimensionScore{Valid: 2, Weight: 5, WeightedSum: 10}) {
		t.Fatalf("a hidden member contributed points or reduced the threshold: %v %+v", answers, scores)
	}
	if sum := scores["total"]; sum.Score == nil || *sum.Score != 10 {
		t.Fatalf("lost a complete dimension sharing the visible items: %+v", sum)
	}
}

func TestSurveyScoringScaleLevels(t *testing.T) {
	for k := 2; k <= 10; k++ {
		var options []string
		for i := range k {
			options = append(options, fmt.Sprintf(`{"id":"c%d","title":"列%d"}`, k-i, i+1))
		}
		d := pathDefinition(t, `{"format":"noel-survey/3","title":"交通","pages":[{"title":"出行","questions":[
			{"id":"q","type":"scale","title":"路况","required":false,"options":[`+strings.Join(options, ",")+`],"rows":[{"id":"x","title":"顺畅"},{"id":"y","title":"拥堵","reverse":true}]}
		]}],"dimensions":[{"id":"d","title":"体验","method":"mean","items":[{"field":"q.x"},{"field":"q.y","weight":2}]}]}`)
		for _, id := range []string{"c1", fmt.Sprintf("c%d", k)} {
			score := d.dimensionScores(map[string]string{"q.x": id, "q.y": id})["d"]
			want := k + 2
			if id != "c1" {
				want = 1 + 2*k
			}
			if score.Score == nil || *score.Score != float64(want)/3 {
				t.Errorf("%d levels, %s: expected %d/3, got %+v", k, id, want, score)
			}
		}
		if score := d.dimensionScores(map[string]string{"q.y": "c1"})["d"]; score.Score != nil || score.Valid != 1 || score.WeightedSum != 2 {
			t.Errorf("mean without minimum must require all members: %+v", score)
		}
	}
}

func TestSurveyScoringAnalysis(t *testing.T) {
	plain, _, _ := strings.Cut(scoringStudy, `,"dimensions":`)
	_, en, _ := strings.Cut(plain, `"title":"观景",`)
	raw := strings.TrimSuffix(scoringStudy, "}") + `,"english":{"title":"Visit",` + strings.Replace(en, `,"reverse":true`, "", 1) + `}}`
	d, err := readDefinition(raw)
	if err != nil {
		t.Fatal(err)
	}
	rows := []store.SurveyStudyRecordsRow{
		{ID: 3, Language: "zh", Scores: `{}`, DimensionScores: `{"constructor":{"valid":2,"weight":4,"weightedSum":13,"score":3.25},"total":{"valid":1,"weight":4,"weightedSum":12}}`},
		{ID: 2, Language: "en", Scores: `{}`},
		{ID: 1, Language: "zh", Scores: `{}`, DimensionScores: `{"constructor":{"valid":1,"weight":2,"weightedSum":4},"total":{"valid":1,"weight":1,"weightedSum":2}}`},
	}
	answers := []store.SurveyAnswer{
		{ResponseID: 3, QuestionID: "constructor", Answer: "2"},
		{ResponseID: 3, QuestionID: "park.trees", Answer: "b"},
		{ResponseID: 3, QuestionID: "park.cars", Answer: "d"},
		{ResponseID: 3, QuestionID: "extra", Answer: "5"},
		{ResponseID: 2, QuestionID: "constructor", Answer: "2"},
		{ResponseID: 2, QuestionID: "park.trees", Answer: "b"},
		{ResponseID: 2, QuestionID: "park.noise", Answer: "z"},
		{ResponseID: 1, QuestionID: "constructor", Answer: "4"},
		{ResponseID: 1, QuestionID: "park.trees", Answer: "none"},
		{ResponseID: 1, QuestionID: "park.cars", Answer: "unknown"},
		{ResponseID: 1, QuestionID: "extra", Answer: ""},
	}
	records, err := analysisRecords(d, rows, answers, false)
	if err != nil {
		t.Fatal(err)
	}
	zh, english, special := records[0], records[1], records[2]
	if score := zh.Dimensions["constructor"]; score.Score == nil || *score.Score != 3.25 || score.Valid != 2 || zh.Dimensions["total"].Score != nil || english.Dimensions != nil {
		t.Fatalf("recomputed or shared stored dimensions: %+v", records)
	}
	if zh.Fields["constructor"] != (analysisField{Status: "answered", Value: "2", RawScore: 2, ItemScore: 4}) ||
		zh.Fields["park.trees"] != (analysisField{Status: "answered", Value: "b", RawScore: 2, ItemScore: 2}) ||
		zh.Fields["park.cars"] != (analysisField{Status: "answered", Value: "d", RawScore: 4, ItemScore: 2}) ||
		english.Fields["park.noise"] != (analysisField{Status: "answered", Value: "z", RawScore: 1, ItemScore: 5}) {
		t.Fatalf("lost raw or adjusted values: %+v", records)
	}
	if zh.Fields["extra"] != (analysisField{Status: "answered", Value: "5"}) ||
		english.Fields["constructor"] != (analysisField{Status: "answered", Value: "2"}) ||
		english.Fields["park.trees"] != (analysisField{Status: "answered", Value: "b"}) ||
		special.Fields["park.trees"] != (analysisField{Status: "answered", Value: "none"}) ||
		special.Fields["park.cars"] != (analysisField{Status: "answered", Value: "unknown", Code: 97}) ||
		special.Fields["park.noise"] != (analysisField{Status: "skipped", Code: 98}) {
		t.Fatalf("invented score for unconfigured or non-numeric answer: %+v", records)
	}
}

func TestSurveyScoringStats(t *testing.T) {
	d := pathDefinition(t, scoringStudy)
	rows := []store.SurveyStudyScoresRow{
		{Scores: `{"quiz":1}`, DimensionScores: `{"constructor":{"valid":3,"weight":6,"weightedSum":30,"score":5},"total":{"valid":2,"weight":5,"weightedSum":25,"score":25}}`},
		{Scores: `{"quiz":0}`, DimensionScores: `{"constructor":{"valid":1,"weight":3,"weightedSum":3},"total":{"valid":1,"weight":4,"weightedSum":4}}`},
		{Scores: `{"quiz":1}`, DimensionScores: `{"constructor":{"valid":2,"weight":4,"weightedSum":4,"score":1},"total":{"valid":1,"weight":4,"weightedSum":4}}`},
		{Scores: `{"quiz":0}`, DimensionScores: `{"constructor":{"valid":2,"weight":3,"weightedSum":6,"score":2},"total":{"valid":1,"weight":1,"weightedSum":2}}`},
	}
	quiz := []question{{ID: "quiz", Type: "single", Correct: optional[string]{set: true, value: "yes"}}}
	for _, tc := range []struct {
		rows []store.SurveyStudyScoresRow
		want dimensionStats
	}{
		{nil, dimensionStats{}},
		{rows[1:2], dimensionStats{Missing: 1}},
		{rows[:2], dimensionStats{Scored: 1, Missing: 1, Mean: new(5.0), Median: new(5.0)}},
		{rows[:3], dimensionStats{Scored: 2, Missing: 1, Mean: new(3.0), Median: new(3.0), Deviation: new(math.Sqrt(8))}},
		{[]store.SurveyStudyScoresRow{rows[0], rows[0]}, dimensionStats{Scored: 2, Mean: new(5.0), Median: new(5.0), Deviation: new(0.0)}},
	} {
		stats, err := summarizeStudy(nil, d.Dimensions.value, nil, tc.rows)
		if err != nil {
			t.Fatal(err)
		}
		if got, ok := stats.Dimensions["constructor"]; !ok || !reflect.DeepEqual(got, tc.want) {
			t.Errorf("wrong statistics for %d records: %+v, want %+v", len(tc.rows), got, tc.want)
		}
	}
	stats, err := summarizeStudy(quiz, d.Dimensions.value, nil, rows)
	if err != nil {
		t.Fatal(err)
	}
	if stats.ScoreTotal != 2 || stats.CorrectCounts["quiz"] != 2 || !reflect.DeepEqual(stats.Dimensions["total"], dimensionStats{Scored: 1, Missing: 3, Mean: new(25.0), Median: new(25.0)}) {
		t.Fatalf("mixed objectives and dimension scores: %+v", stats)
	}
	m := stats.Dimensions["constructor"]
	if m.Scored != 3 || m.Missing != 1 || m.Median == nil || *m.Median != 2 || m.Mean == nil || math.Abs(*m.Mean-8.0/3) > 1e-12 || m.Deviation == nil || math.Abs(*m.Deviation-math.Sqrt(13.0/3)) > 1e-12 {
		t.Fatalf("expected individual scores 1, 2, 5 with equal weight and sample deviation: %+v", m)
	}
}

func TestSurveyScoringCheckPath(t *testing.T) {
	d := pathDefinition(t, scoringStudy)
	input := map[string]any{"constructor": "3", "park.trees": "a", "park.cars": "a"}
	saved := savedPath(t, d, "", input)
	blank := savedPath(t, d, "", map[string]any{})
	if raw, err := json.Marshal(saved); err != nil || strings.ContainsAny(string(raw), "舒适合计树木车辆噪声拥挤原因") {
		t.Fatalf("stored wording in check: %s, %v", raw, err)
	}
	for _, tc := range []struct{ old, change, field, message string }{
		{`,"reverse":true`, ``, "constructor", "反向"},
		{`"车辆","reverse":true`, `"车辆"`, "park.cars", "反向"},
		{`"噪声","reverse":true`, `"噪声"`, "park.noise", "反向"},
		{`"weight":2`, `"weight":4`, "", "权重"},
		{`"minimum":2`, `"minimum":1`, "", "有效项"},
		{`"sum"`, `"mean"`, "", "合成"},
		{`"park.trees"`, `"extra"`, "", "成员"},
	} {
		changed := pathDefinition(t, strings.Replace(scoringStudy, tc.old, tc.change, 1))
		requirePathChange(t, comparePath(changed, "", input, saved), tc.field, tc.message)
		requirePathChange(t, comparePath(changed, "", map[string]any{}, blank), tc.field, tc.message)
	}
	dims := d.Dimensions.value
	dims[0].Items[0].Weight = optional[int]{set: true, value: 1}
	slices.Reverse(dims[0].Items)
	slices.Reverse(dims)
	slices.Reverse(d.Pages[1].Questions[0].Rows)
	if diff := comparePath(d, "", input, saved); len(diff) != 0 {
		t.Fatalf("reordering dimensions, members or rows changed scores: %+v", diff)
	}
	slices.Reverse(d.Pages[1].Questions[0].Options)
	requirePathChange(t, comparePath(d, "", input, saved), "park.trees", "列序")
	requirePathChange(t, comparePath(d, "", map[string]any{}, blank), "park.noise", "量程")
	standalone, _, _ := strings.Cut(scoringStudy, `,"dimensions":`)
	shorter := pathDefinition(t, strings.Replace(standalone, `,{"id":"f","title":"多"}`, "", 1)+`}`)
	base := pathDefinition(t, standalone+`}`)
	empty := map[string]any{}
	requirePathChange(t, comparePath(shorter, "", empty, savedPath(t, base, "", empty)), "park.noise", "量程")
	if base.dimensionScores(map[string]string{"constructor": "2"}) != nil {
		t.Fatal("standalone reverse scoring must not produce dimension data")
	}
}

func TestSurveyScoringCheckDefaultsAndLegacy(t *testing.T) {
	const raw = `{"format":"noel-survey/3","title":"试填","pages":[{"title":"感受","questions":[
		{"id":"a","type":"rating","title":"轻松","required":false},
		{"id":"b","type":"rating","title":"自然","required":false}]}]}`
	legacy := pathDefinition(t, raw)
	input := map[string]any{"a": "3", "b": "3"}
	old := savedPath(t, legacy, "", input)
	if b, err := json.Marshal(old); err != nil || strings.Contains(string(b), "dimensions") || strings.Contains(string(b), "itemScore") {
		t.Fatalf("unconfigured checks gained scores: %s, %v", b, err)
	}
	d := pathDefinition(t, strings.TrimSuffix(raw, "}")+`,"dimensions":[{"id":"m","title":"体验","method":"mean","items":[{"field":"a"},{"field":"b"}]}]}`)
	saved := savedPath(t, d, "", input)
	requirePathChange(t, comparePath(d, "", input, old), "", "新增", "维度")
	requirePathChange(t, comparePath(legacy, "", input, saved), "", "移除", "维度")
	d.Dimensions.value[0].Minimum = optional[int]{set: true, value: 2}
	if diff := comparePath(d, "", input, saved); len(diff) != 0 {
		t.Fatalf("equivalent explicit minimum changed a path: %+v", diff)
	}
	d.Pages[0].Questions[1].When = ratingCondition("a", 2)
	requirePathChange(t, comparePath(d, "", input, saved), "", "维度分")
}

func TestSurveyScoringLimits(t *testing.T) {
	var qs, fields []string
	for q := range 10 {
		var rows []string
		for r := range 20 {
			rows = append(rows, fmt.Sprintf(`{"id":"r%d","title":"行%d"}`, r, r))
			fields = append(fields, fmt.Sprintf(`{"field":"q%d.r%d"}`, q, r))
		}
		qs = append(qs, fmt.Sprintf(`{"id":"q%d","type":"scale","title":"量表","required":false,"options":[{"id":"a","title":"低"},{"id":"b","title":"高"}],"rows":[%s]}`, q, strings.Join(rows, ",")))
	}
	plain := researchDefinition(qs...)
	makeStudy := func(format string, counts ...int) string {
		var dims []string
		for i, count := range counts {
			dims = append(dims, fmt.Sprintf(`{"id":"d%d","title":"维度%d","method":"mean","items":[%s]}`, i, i, strings.Join(fields[:count], ",")))
		}
		return strings.Replace(strings.TrimSuffix(plain, "}"), "noel-survey/2", format, 1) + `,"dimensions":[` + strings.Join(dims, ",") + `]}`
	}
	counts := make([]int, 33)
	for i := range counts {
		counts[i] = 2
	}
	for _, ok := range []string{makeStudy(studyFormat, 200, 200), makeStudy(studyFormat, counts[:32]...)} {
		if _, err := readDefinition(ok); err != nil {
			t.Fatalf("rejected scoring limit: %v", err)
		}
	}
	for _, bad := range []string{makeStudy(studyFormat, 200, 199, 2), makeStudy(studyFormat, counts...), makeStudy("noel-survey/2", 2), strings.Replace(plain, `"id":"r0"`, `"id":"r0","reverse":true`, 1)} {
		if err := decodeDraft(bad); err == nil {
			t.Errorf("saved invalid limits or version: %.150s", bad)
		}
	}
}
