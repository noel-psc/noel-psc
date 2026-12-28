package survey

import (
	stdjson "encoding/json"
	"encoding/json/v2"
	"fmt"
	"maps"
	"strings"
	"testing"
)

func TestSurveyLegacyDefinitionEncoding(t *testing.T) {
	// Draft retries compare the serialized definition byte for byte.
	const original = `{"format":"noel-survey/1","title":"工作坊","pages":[{"title":"反馈","questions":[{"id":"visit","type":"single","title":"参加方式","required":true,"options":[{"id":"online","title":"线上"},{"id":"room","title":"现场"}]},{"id":"score","type":"rating","title":"场地","required":false,"when":{"question":"visit","op":"eq","value":"room"}},{"id":"detail","type":"long","title":"建议","required":false,"when":{"question":"score","op":"lte","value":3}}]}]}`
	d, err := readDefinition(original)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := stdjson.Marshal(d); err != nil || string(got) != original {
		t.Fatalf("changed the saved v1 definition: %s, %v", got, err)
	}
}

func researchDefinition(blocks ...string) string {
	return `{"format":"noel-survey/2","title":"城市观察","pages":[{"title":"周末漫步","questions":[` + strings.Join(blocks, ",") + `]}]}`
}

const (
	visitGrid = `{"id":"visit","type":"matrix","title":"到访过吗","required":true,"options":[{"id":"once","title":"一次"},{"id":"often","title":"经常"}],"rows":[{"id":"park","title":"公园","special":{"id":"never","title":"没去过"}},{"id":"lake","title":"湖边","required":false}]}`
	walkNote  = `{"id":"note","type":"material","title":"记录说明","required":false,"body":"回忆上次漫步。\n\n想一想途中的风景。"}`
	walkTags  = `{"id":"tags","type":"multiple","title":"拍了什么","required":false,"options":[{"id":"tree","title":"树"},{"id":"bird","title":"鸟"},{"id":"none","title":"没拍","exclusive":true}],"maxSelections":2}`
)

func decodeDraft(raw string) error {
	var d definition
	if err := json.Unmarshal([]byte(raw), &d, json.RejectUnknownMembers(true)); err != nil {
		return err
	}
	return d.validate(false)
}

func TestSurveyResearchDraftIntegrity(t *testing.T) {
	for name, raw := range map[string]string{
		"empty page":       researchDefinition(),
		"only material":    researchDefinition(walkNote),
		"blank material":   researchDefinition(visitGrid, strings.Replace(walkNote, `回忆上次漫步。\n\n想一想途中的风景。`, "", 1)),
		"blank row":        researchDefinition(strings.Replace(visitGrid, "公园", "　", 1)),
		"duplicate rows":   researchDefinition(strings.Replace(visitGrid, "公园", "  湖边　", 1)),
		"blank special":    researchDefinition(strings.Replace(visitGrid, "没去过", "", 1)),
		"matching special": researchDefinition(strings.Replace(visitGrid, "没去过", " 一次 ", 1)),
		"duplicate choice": researchDefinition(strings.Replace(walkTags, "没拍", " 树 ", 1)),
	} {
		t.Run(name, func(t *testing.T) {
			if err := decodeDraft(raw); err != nil {
				t.Fatalf("cannot save unfinished work: %v", err)
			}
			if _, err := readDefinition(raw); err == nil {
				t.Fatal("published incomplete content")
			}
		})
	}
	for _, tc := range []struct{ block, find, replacement string }{
		{visitGrid, `"matrix"`, `"single"`},
		{visitGrid, `"matrix"`, `"matrix_multiple"`}, // no row-specific multi-select option
		{visitGrid, `"lake"`, `"park"`},
		{visitGrid, `"lake"`, `"x.y"`},
		{visitGrid, `"lake"`, `"lake","other":1`},
		{visitGrid, `"required":false`, `"required":null`},
		{visitGrid, `"required":false`, `"when":null`},
		{visitGrid, `"required":false`, `"special":null`},
		{visitGrid, `"never"`, `"once"`},
		{visitGrid, `"never"`, `"never","exclusive":true`},
		{visitGrid, `"once"`, `"once","exclusive":true`},
		{visitGrid, `"matrix"`, `"scale","maxSelections":1`},
		{visitGrid, `"matrix"`, `"matrix","body":""`},
		{visitGrid, "湖边", strings.Repeat("𠮷", 301)},
		{walkNote, `"required":false`, `"required":true`},
		{walkNote, `"body"`, `"options":[],"body"`},
		{walkNote, `"body"`, `"rows":null,"body"`},
		{walkNote, `"body"`, `"rows":[],"body"`},
		{walkNote, `"body"`, `"maxSelections":1,"body"`},
		{walkNote, `\n\n`, `\r\n`},
		{walkNote, `\n\n`, `\u2028`},
		{walkNote, `回忆上次漫步。`, strings.Repeat("𠮷", 8001)},
		{walkTags, `"multiple"`, `"single"`},
		{walkTags, `"exclusive":true`, `"exclusive":false`},
		{walkTags, `"exclusive":true`, `"exclusive":null`},
		{walkTags, `"exclusive":true`, `"exclusive":1`},
		{walkTags, `"maxSelections":2`, `"maxSelections":null`},
		{walkTags, `"maxSelections":2`, `"maxSelections":0`},
		{walkTags, `"maxSelections":2`, `"maxSelections":4`},
		{walkTags, `"maxSelections":2`, `"maxSelections":1.5`},
		{walkTags, `"maxSelections":2`, `"maxSelections":"2"`},
	} {
		if err := decodeDraft(researchDefinition(strings.Replace(tc.block, tc.find, tc.replacement, 1))); err == nil {
			t.Errorf("saved an invalid %s -> %.50s", tc.find, tc.replacement)
		}
	}
	for _, block := range []string{visitGrid, walkTags, walkNote, strings.Replace(walkTags, `,"exclusive":true`, "", 1), strings.Replace(walkTags, `,"maxSelections":2`, "", 1)} {
		if err := decodeDraft(strings.Replace(researchDefinition(block), "survey/2", "survey/1", 1)); err == nil {
			t.Errorf("v1 accepted %s", block)
		}
	}
}

func TestSurveyResearchFieldLimits(t *testing.T) {
	makeGrid := func(kind string, rows, columns int) string {
		var choices, lines []string
		for i := range columns {
			choices = append(choices, fmt.Sprintf(`{"id":"c%d","title":"第%d列"}`, i, i))
		}
		for i := range rows {
			lines = append(lines, fmt.Sprintf(`{"id":"r%d","title":"第%d行"}`, i, i))
		}
		return fmt.Sprintf(`{"id":"grid","type":%q,"title":"风景","required":true,"options":[%s],"rows":[%s]}`, kind, strings.Join(choices, ","), strings.Join(lines, ","))
	}
	blocks := []string{walkNote}
	for i := range 10 {
		blocks = append(blocks, strings.Replace(makeGrid("scale", 20, 10), `"grid"`, fmt.Sprintf(`"grid%d"`, i), 1))
	}
	if _, err := readDefinition(researchDefinition(blocks...)); err != nil {
		t.Fatalf("rejected 200 fields and a material: %v", err)
	}
	for _, raw := range []string{
		researchDefinition(append(blocks, walkTags)...),
		researchDefinition(makeGrid("matrix", 21, 2)), researchDefinition(makeGrid("matrix", 0, 2)),
		researchDefinition(makeGrid("scale", 1, 11)), researchDefinition(makeGrid("matrix_multiple", 1, 31)),
		researchDefinition(`{"id":"grid","type":"matrix","title":"街景","required":true,"options":[{"id":"a","title":"晴"},{"id":"b","title":"雨"}]}`),
		researchDefinition(`{"id":"note","type":"material","title":"说明","required":false}`),
		researchDefinition(`{"id":"note","type":"material","title":"说明","required":false,"body":null}`),
		researchDefinition(walkNote, walkNote), researchDefinition(visitGrid, visitGrid),
	} {
		if err := decodeDraft(raw); err == nil {
			t.Errorf("saved invalid content: %.180s", raw)
		}
	}
}

func TestSurveyResearchSpecialAtColumnLimit(t *testing.T) {
	var choices, ids []string
	for i := range 30 {
		choices = append(choices, fmt.Sprintf(`{"id":"c%d","title":"场景 %d"}`, i, i))
		ids = append(ids, fmt.Sprintf(`"c%d"`, i))
	}
	grid := `{"id":"scene","type":"matrix","title":"观察点","required":true,"options":[` + strings.Join(choices, ",") + `],"rows":[{"id":"park","title":"公园","special":{"id":"none","title":"未观察"}},{"id":"lake","title":"湖边","special":{"id":"none","title":"未观察"}}]}`
	follow := `{"id":"why","type":"short","title":"原因","required":false,"when":{"question":"scene.park","op":"in","value":[` + strings.Join(ids, ",") + `,"none"]}}`
	blocks := []string{grid, follow}
	for i := range 38 {
		blocks = append(blocks, strings.Replace(walkNote, `"note"`, fmt.Sprintf(`"note%d"`, i), 1))
	}
	d, err := readDefinition(researchDefinition(blocks...))
	if err != nil {
		t.Fatal(err)
	}
	got, err := d.effectiveAnswers(map[string]any{"scene.park": "none", "scene.lake": "c29"})
	if err != nil || !maps.Equal(got, map[string]string{"scene.park": "none", "scene.lake": "c29", "why": ""}) {
		t.Fatalf("31st choice did not activate the follow-up: %v, %v", got, err)
	}
	if err := decodeDraft(researchDefinition(append(blocks, walkNote)...)); err == nil {
		t.Fatal("materials did not count toward the 40-block limit")
	}
}

func TestSurveyResearchPredicateSources(t *testing.T) {
	const (
		park = `{"question":"visit.park","op":"eq","value":"never"}`
		tree = `{"question":"tags","op":"in","value":["tree","bird"]}`
	)
	follow := func(rule string) string {
		return `{"id":"why","type":"short","title":"原因","required":false,"when":` + rule + `}`
	}
	group := `{"op":"any","rules":[` + park + `,` + tree + `]}`
	if _, err := readDefinition(researchDefinition(visitGrid, walkTags, follow(group))); err != nil {
		t.Fatal(err)
	}
	for _, rule := range []string{
		`{}`, `null`, `{"op":"any"}`, `{"op":"any","rules":[` + park + `]}`,
		`{"op":"all","rules":[` + strings.Repeat(park+`,`, 8) + tree + `]}`,
		`{"op":"any","rules":[` + group + `,` + park + `]}`,
		strings.Replace(group, `"rules"`, `"question":"","rules"`, 1),
		strings.Replace(group, `"rules"`, `"value":null,"rules"`, 1),
		strings.Replace(group, `"rules"`, `"unknown":false,"rules"`, 1),
		strings.Replace(group, `"tree"`, `"tree","tree"`, 1),
		strings.Replace(park, `"eq"`, `"eq","rules":[]`, 1),
		strings.Replace(park, `"eq"`, `"eq","rules":null`, 1),
		strings.Replace(park, "visit.park", "visit.lake", 1),
		strings.Replace(park, "visit.park", "visit", 1),
		strings.Replace(park, "visit.park", "note", 1),
		strings.Replace(park, "visit.park", "why", 1),
		`{"question":"visit.park","op":"lte","value":1}`,
		`{"question":"tags","op":"eq","value":"bird"}`,
		`{"question":"tags","op":"in","value":"bird"}`,
		`{"question":"tags","op":"in","value":[]}`,
		`{"question":"tags","op":"in","value":["tree",1]}`,
		`{"question":"tags","op":"in","value":["removed"]}`,
	} {
		if err := decodeDraft(researchDefinition(visitGrid, walkTags, walkNote, follow(rule))); err == nil {
			t.Errorf("saved invalid rule %s", rule)
		}
	}
	if err := decodeDraft(researchDefinition(strings.Replace(visitGrid, `"lake"`, `"lake","when":`+park, 1))); err == nil {
		t.Fatal("a row could depend on its sibling")
	}
	if err := decodeDraft(researchDefinition(follow(park), visitGrid)); err == nil {
		t.Fatal("a rule could reference a future row")
	}
	const choice = `{"id":"tags","type":"single","title":"拍了什么","required":false,"options":[{"id":"tree","title":"树"},{"id":"bird","title":"鸟"}]}`
	for _, rule := range []string{tree, `{"op":"all","rules":[{"question":"tags","op":"eq","value":"tree"},{"question":"tags","op":"eq","value":"bird"}]}`} {
		if err := decodeDraft(strings.Replace(researchDefinition(choice, follow(rule)), "survey/2", "survey/1", 1)); err == nil {
			t.Errorf("v1 accepted %s", rule)
		}
	}
}

func TestSurveyResearchEffectiveAnswers(t *testing.T) {
	const photos = `{"id":"photos","type":"matrix_multiple","title":"拍摄对象","required":false,"options":[{"id":"tree","title":"树"},{"id":"bird","title":"鸟"},{"id":"bridge","title":"桥"},{"id":"none","title":"没拍","exclusive":true}],"maxSelections":2,"when":{"question":"tags","op":"in","value":["bird"]},"rows":[
		{"id":"park","title":"公园","required":true,"when":{"question":"visit.park","op":"in","value":["once","often"]}},
		{"id":"lake","title":"湖边","when":{"question":"visit.lake","op":"eq","value":"once"}}]}`
	const follow = `{"id":"why","type":"short","title":"原因","required":true,"when":{"op":"all","rules":[{"question":"photos.park","op":"in","value":["tree"]},{"question":"photos.lake","op":"in","value":["bird","bridge"]}]}}`
	d, err := readDefinition(researchDefinition(walkNote, visitGrid, walkTags, photos, follow))
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name  string
		input map[string]any
		want  map[string]string
	}{
		{"hidden block", map[string]any{"visit.park": "once", "visit.lake": "once", "photos.park": 1, "photos.lake": []any{"bird"}, "why": "失效"}, map[string]string{"visit.park": "once", "visit.lake": "once", "tags": ""}},
		{"all rows hidden", map[string]any{"visit.park": "never", "tags": []any{"bird"}, "photos.park": []any{"tree"}, "photos.lake": []any{"bird"}}, map[string]string{"visit.park": "never", "visit.lake": "", "tags": "bird"}},
		{"blank optional row", map[string]any{"visit.park": "once", "visit.lake": "once", "tags": []any{"bird"}, "photos.park": []any{"tree"}, "why": "失效"}, map[string]string{"visit.park": "once", "visit.lake": "once", "tags": "bird", "photos.park": "tree", "photos.lake": ""}},
		{"both rows match", map[string]any{"visit.park": "often", "visit.lake": "once", "tags": []any{"bird", "tree"}, "photos.park": []any{"bird", "tree"}, "photos.lake": []any{"bridge", "bird"}, "why": "季节"}, map[string]string{"visit.park": "often", "visit.lake": "once", "tags": "tree,bird", "photos.park": "tree,bird", "photos.lake": "bird,bridge", "why": "季节"}},
		{"required override", map[string]any{"visit.park": "once", "tags": []any{"bird"}}, nil},
		{"ordinary exclusive", map[string]any{"visit.park": "once", "tags": []any{"none", "tree"}}, nil},
		{"row exclusive", map[string]any{"visit.park": "once", "tags": []any{"bird"}, "photos.park": []any{"tree", "none"}}, nil},
		{"row cap", map[string]any{"visit.park": "once", "tags": []any{"bird"}, "photos.park": []any{"tree", "bird", "bridge"}}, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := d.effectiveAnswers(tc.input)
			if (err != nil) != (tc.want == nil) || !maps.Equal(got, tc.want) {
				t.Fatalf("answers=%v err=%v", got, err)
			}
		})
	}
}
