package survey

import (
	"maps"
	"testing"
)

func TestNestedFollowUpCannotBeActivatedByStaleAnswer(t *testing.T) {
	required, optional := true, false
	d := definition{Format: "noel-survey/1", Title: new("读书会"), Pages: []page{{Title: new("体验"), Questions: []question{
		{ID: "overall", Title: new("整体"), Required: &required, Type: "rating"},
		{ID: "room", Title: new("环境"), Required: &optional, Type: "rating", When: condition{"overall", "lte", 3.0}},
		{ID: "detail", Title: new("具体建议"), Required: &required, Type: "long", When: condition{"room", "lte", 2.0}},
	}}}}
	if err := d.validate(true); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name  string
		input map[string]any
		want  map[string]string
	}{
		{"inactive parent", map[string]any{"overall": "4", "room": "1", "detail": "旧追问"}, map[string]string{"overall": "4"}},
		{"blank source", map[string]any{"overall": "3", "detail": "旧追问"}, map[string]string{"overall": "3", "room": ""}},
		{"required when shown", map[string]any{"overall": "3", "room": "2", "detail": " \t"}, nil},
		{"boundary", map[string]any{"overall": "3", "room": "2", "detail": "光线暗"}, map[string]string{"overall": "3", "room": "2", "detail": "光线暗"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			actual, err := d.effectiveAnswers(tc.input)
			if (err != nil) != (tc.want == nil) || !maps.Equal(actual, tc.want) {
				t.Fatalf("answers=%v err=%v", actual, err)
			}
		})
	}
}

func TestDraftCanBeIncompleteButCannotPublishAmbiguousRules(t *testing.T) {
	optional := false
	rating := question{ID: "score", Type: "rating", Required: &optional, Title: new("满意度")}
	follow := question{ID: "comment", Type: "long", Required: &optional, Title: new("原因"), When: condition{"score", "lte", 2.0}}
	d := definition{Format: "noel-survey/1", Title: new("评价"), Pages: []page{{Title: new("活动"), Questions: []question{}}}}
	if d.validate(false) != nil || d.validate(true) == nil {
		t.Fatal("an empty page should be draft-only")
	}
	for _, items := range [][]question{{follow, rating}, {rating, rating}, {rating, follow, {ID: "next", Type: "long", Required: &optional, Title: new("建议"), When: condition{"comment", "lte", 1.0}}}} {
		d.Pages[0].Questions = items
		if d.validate(false) == nil {
			t.Fatalf("allowed a broken reference or duplicate: %v", items)
		}
	}
}
