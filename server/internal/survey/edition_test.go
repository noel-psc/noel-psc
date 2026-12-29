package survey

import (
	"encoding/json/v2"
	"strings"
	"testing"
)

const studyWalk = `{"format":"noel-survey/3","title":"夜航前测","pages":[
{"title":"出发前","lockAfter":true,"questions":[{"id":"prior","title":"见过船吗","type":"single","required":true,"options":[{"id":"yes","title":"见过"},{"id":"unknown","title":"记不清","code":96}]}]},
{"title":"读告示","questions":[{"id":"poster","title":"夜间航线","type":"material","required":false,"body":"行至北岸。","alternative":"从南向北。"},
{"id":"note","title":"在哪儿看到","type":"short","quote":true,"required":false,"when":{"question":"prior","op":"eq","value":"yes"}},
{"id":"direction","title":"终点在哪","type":"single","required":true,"correct":"north","options":[{"id":"north","title":"北"},{"id":"south","title":"南"}]}]}],
"english":{"title":"Night ferry","pages":[{"title":"Check","questions":[{"id":"prior","type":"rating","title":"How bright was the light?","required":false}]}]}}`

func TestSurveyStudyDefinition(t *testing.T) {
	d, err := readDefinition(studyWalk)
	if err != nil {
		t.Fatal(err)
	}
	for lang, want := range map[string]string{"zh": "夜航前测", "en": "Night ferry"} {
		selected, err := d.forLanguage(lang)
		if err != nil || *selected.Title != want || selected.English.set {
			t.Fatalf("edition %s: %+v %v", lang, selected, err)
		}
	}
	if _, err := d.forLanguage("fr"); err == nil {
		t.Fatal("invalid language exposed a fallback")
	}
	for _, tc := range []struct{ old, replacement string }{
		{`"lockAfter":true`, `"lockAfter":false`},
		{`"读告示","questions"`, `"读告示","lockAfter":true,"questions"`},
		{`"correct":"north"`, `"correct":"east"`},
		{`"correct":"north"`, `"correct":"north","when":{"question":"prior","op":"eq","value":"yes"}`},
		{`"correct":"north"`, `"quote":true`},
		{`"title":"北"`, `"title":"北","code":97`},
		{`"code":96`, `"code":98`},
		{`"quote":true`, `"quote":null`},
		{`"quote":true`, `"quote":false`},
		{`"quote":true`, `"alternative":"文稿"`},
		{`"id":"direction"`, `"id":"prior"`},
		{`"alternative":"从南向北。"`, `"alternative":"与答案相关","when":{"question":"prior","op":"eq","value":"yes"}`},
		{`"type":"rating"`, `"type":"rating","when":{"question":"direction","op":"eq","value":"north"}`},
		{`"title":"Check"`, `"title":"Check","lockAfter":true`},
		{`"english":{`, `"english":{"format":"noel-survey/3",`},
	} {
		in := strings.Replace(studyWalk, tc.old, tc.replacement, 1)
		var draft definition
		if err := json.Unmarshal([]byte(in), &draft, json.RejectUnknownMembers(true)); err == nil && draft.validate(false) == nil {
			t.Errorf("accepted malformed draft: %s", tc.replacement)
		}
	}
}

func TestSurveyStudyDraftBoundaries(t *testing.T) {
	for _, body := range []string{"", " 行至北岸。 "} {
		var d definition
		in := strings.Replace(studyWalk, "从南向北。", body, 1)
		if err := json.Unmarshal([]byte(in), &d); err != nil || d.validate(false) != nil || d.validate(true) == nil {
			t.Errorf("draft only alternative %q: %v", body, err)
		}
	}
	for _, k := range []string{`"quote":true`, `"lockAfter":true`, `"alternative":"water"`, `"correct":"up"`, `"code":96`} {
		legacy := `{"format":"noel-survey/2","title":"旧版","pages":[{"title":"第一页","questions":[{"id":"note","type":"long","title":"建议","required":true,` + k + `}]}]}`
		if _, err := readDefinition(legacy); err == nil {
			t.Errorf("accepted study parameter in old format: %s", k)
		}
	}
}
