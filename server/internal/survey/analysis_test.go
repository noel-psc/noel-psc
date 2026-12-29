package survey

import (
	"maps"
	"slices"
	"testing"

	"github.com/noel-psc/noel-psc/server/internal/store"
)

func TestSurveyStudyDenominators(t *testing.T) {
	items := []question{
		{ID: "read", Type: "material", Alternative: optional[string]{set: true, value: "另一段文字"}},
		{ID: "first", Type: "single", Correct: optional[string]{set: true, value: "left"}},
		{ID: "second", Type: "single", Correct: optional[string]{set: true, value: "up"}},
		{ID: "opinions", Type: "short"},
	}
	groups := []store.SurveyStudyGroupsRow{
		{Variant: "B", Started: 3, Shown: 1, Submitted: 1},
		{Started: 5},
		{Variant: "A", Started: 3, Shown: 3, Submitted: 2},
	}
	submissions := []store.SurveyStudyScoresRow{
		{Scores: `{"first":1,"second":0}`, QuoteChoice: "allow", Client: "wechat"},
		{Scores: `{"first":0,"second":0}`, QuoteChoice: "deny", Client: "web"},
		{Scores: `{"first":1,"second":0}`, QuoteChoice: "unset", Client: "wechat"},
	}
	got, err := summarizeStudy(items, nil, groups, submissions)
	if err != nil {
		t.Fatal(err)
	}
	if got.Started != 11 || !slices.Equal(got.Variants, []variantStats{
		{Variant: "A", Assigned: 3, Shown: 3, Submitted: 2},
		{Variant: "B", Assigned: 3, Shown: 1, Submitted: 1},
	}) {
		t.Fatalf("lost attempts before assignment or display: %+v", got)
	}
	if got.ScoreTotal != 2 || !maps.Equal(got.CorrectCounts, map[string]int{"first": 2, "second": 0}) ||
		!maps.Equal(got.ClientCounts, map[string]int{"web": 1, "wechat": 2, "unknown": 0}) ||
		!maps.Equal(got.QuoteCounts, map[string]int{"allow": 1, "deny": 1, "unset": 1}) {
		t.Fatalf("completion totals must include only submitted answers: %+v", got)
	}
	empty, err := summarizeStudy(items, nil, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(empty.Variants, []variantStats{{Variant: "A"}, {Variant: "B"}}) ||
		!maps.Equal(empty.CorrectCounts, map[string]int{"first": 0, "second": 0}) ||
		!maps.Equal(empty.QuoteCounts, map[string]int{"allow": 0, "deny": 0, "unset": 0}) {
		t.Fatalf("new batch omitted groups or zero counts: %+v", empty)
	}
}

func TestSurveyAnalysisFinalFields(t *testing.T) {
	d, err := readDefinition(`{"format":"noel-survey/3","title":"风筝","pages":[{"title":"选材","questions":[
		{"id":"paper","title":"材料","type":"single","required":true,"options":[{"id":"thin","title":"薄纸"},{"id":"thick","title":"厚纸"},{"id":"unsure","title":"不确定","code":96}],"correct":"thin"},
		{"id":"weight","title":"重量","type":"rating","required":false,"when":{"question":"paper","op":"eq","value":"thin"}},
		{"id":"sizes","title":"尺寸","type":"matrix_multiple","required":false,"options":[{"id":"wide","title":"宽"},{"id":"tall","title":"高"}],"rows":[{"id":"tail","title":"尾部"},{"id":"wing","title":"两翼"}]},
		{"id":"feel","title":"手感","type":"scale","required":false,"options":[{"id":"soft","title":"软"},{"id":"hard","title":"硬"}],"rows":[{"id":"frame","title":"骨架","special":{"id":"unknown","title":"无法判断","code":97}}]},
		{"id":"colors","title":"颜色","type":"matrix","required":false,"options":[{"id":"red","title":"红"},{"id":"maybe","title":"不确定","code":96}],"rows":[{"id":"head","title":"头部"}]},
		{"id":"tags","title":"图案","type":"multiple","required":false,"options":[{"id":"sun","title":"太阳"},{"id":"moon","title":"月亮"}]}
	]}]}`)
	if err != nil {
		t.Fatal(err)
	}
	rows := []store.SurveyRecordsRow{{ID: 52, RecordID: "kite", Language: "zh", StartedAt: 5000, SubmittedAt: 5120, QuoteChoice: "unset", Scores: `{"paper":0}`}}
	answers := []store.SurveyAnswer{
		{ResponseID: 52, QuestionID: "sizes.tail", Answer: "wide,tall"},
		{ResponseID: 52, QuestionID: "feel.frame", Answer: "unknown"},
		{ResponseID: 52, QuestionID: "paper", Answer: "unsure"},
		{ResponseID: 52, QuestionID: "sizes.wing", Answer: ""},
		{ResponseID: 52, QuestionID: "colors.head", Answer: "maybe"},
		{ResponseID: 52, QuestionID: "tags", Answer: "moon"},
	}
	records, err := analysisRecords(d, rows, answers, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(records) != 1 || records[0].DurationMs == nil || *records[0].DurationMs != 120 || records[0].AssignedMs != nil || records[0].ShownMs != nil {
		t.Fatalf("unexpected timing for a survey without allocation: %+v", records)
	}
	fields := records[0].Fields
	if len(fields) != 7 || fields["weight"] != (analysisField{Status: "skipped", Code: 98}) ||
		fields["sizes.wing"] != (analysisField{Status: "blank", Code: 99}) ||
		fields["paper"] != (analysisField{Status: "answered", Value: "unsure", Code: 96}) ||
		fields["colors.head"] != (analysisField{Status: "answered", Value: "maybe", Code: 96}) ||
		fields["feel.frame"] != (analysisField{Status: "answered", Value: "unknown", Code: 97}) {
		t.Fatalf("lost row eligibility or coded choices: %+v", fields)
	}
	for id, want := range map[string][]string{"sizes.tail": {"wide", "tall"}, "tags": {"moon"}} {
		got, ok := fields[id].Value.([]string)
		if !ok || !slices.Equal(got, want) || fields[id].Status != "answered" {
			t.Errorf("%s: want ordered option IDs %v, got %+v", id, want, fields[id])
		}
	}
}
