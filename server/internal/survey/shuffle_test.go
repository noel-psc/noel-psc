package survey

import (
	"bytes"
	"encoding/json"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/noel-psc/noel-psc/server/internal/store"
)

const shuffledStudy = `{"format":"noel-survey/3","title":"水鸟","pages":[
	{"title":"行程","questions":[{"id":"distance","type":"rating","title":"距离","required":true}]},
	{"title":"观察","questions":[
		{"id":"guide","type":"material","title":"位置","required":false,"body":"甲地","alternative":"乙地"},
		{"id":"place","type":"single","title":"地点","label":"2(b).","required":false,"shuffleGroup":"first_group","shuffleOptions":["far","near"],"options":[
			{"id":"near","title":"近岸","when":{"question":"distance","op":"lte","value":2}},
			{"id":"unknown","title":"不清楚","code":96},
			{"id":"far","title":"远岸","image":{"id":"abcdefghijklmnopqrstuvwx","alt":"远景"}}]},
		{"id":"tags","type":"multiple","title":"景物","required":false,"shuffleGroup":"second_group","shuffleOptions":["tree","bird"],"options":[
			{"id":"tree","title":"树"},{"id":"none","title":"都没有","exclusive":true},{"id":"bird","title":"鸟"}]},
		{"id":"fixed","type":"short","title":"印象","label":"F.","quote":true,"required":false},
		{"id":"direction","type":"single","title":"方向","required":true,"shuffleGroup":"first_group","correct":"north","shuffleOptions":["north","south"],"options":[
			{"id":"north","title":"北"},{"id":"south","title":"南"}]},
		{"id":"memo","type":"long","title":"说明","label":"M.","quote":true,"required":false,"shuffleGroup":"second_group"},
		{"id":"view","type":"matrix","title":"颜色","required":false,"options":[{"id":"red","title":"红"},{"id":"blue","title":"蓝"}],"rows":[
			{"id":"bank","title":"河岸","when":{"question":"distance","op":"lte","value":2}},
			{"id":"sky","title":"天空","special":{"id":"other","title":"其他","code":97},"when":{"question":"place","op":"in","value":["near","far"]}}]}
	]},
	{"title":"近岸","questions":[
		{"id":"story","type":"material","title":"材料","required":false,"body":"浅滩","when":{"question":"distance","op":"lte","value":2}},
		{"id":"shallow","type":"short","title":"滩涂","required":false,"quote":true,"when":{"question":"distance","op":"lte","value":2}},
		{"id":"depth","type":"single","title":"深度","required":true,"shuffleOptions":["one","two"],"options":[
			{"id":"one","title":"一米","when":{"question":"distance","op":"lte","value":2}},
			{"id":"two","title":"两米","when":{"question":"distance","op":"lte","value":2}}]}
	]}
],"english":{"title":"Birds","pages":[{"title":"Walk","questions":[{"id":"distance","type":"rating","title":"Distance","required":false}]}]}}`

func TestSurveyShuffleProjection(t *testing.T) {
	d := pathDefinition(t, shuffledStudy)
	before, err := json.Marshal(d)
	if err != nil {
		t.Fatal(err)
	}
	// Every two-member draw swaps. Reversing the input list of option IDs
	// cannot change which positions are eligible.
	order, err := d.drawOrder(bytes.NewReader(make([]byte, 64)))
	if err != nil {
		t.Fatal(err)
	}
	a := store.SurveyAttempt{PageIndex: 1, Variant: "B", Revision: 2}
	shown := d.step(a, map[string]string{"distance": "5", "place": "far", "tags": "tree,bird"}, order)
	qs := shown.Page.Questions
	if len(qs) != 7 || !shown.ConfirmDisplay || qs[0].Body.value != "乙地" || qs[1].ID != "direction" || qs[2].ID != "memo" || qs[3].ID != "fixed" || qs[4].ID != "place" || qs[5].ID != "tags" || qs[6].ID != "view" {
		t.Fatalf("wrong material or slot order: %+v", shown)
	}
	if qs[1].Options[0].ID != "south" || qs[4].Label.value != "2(b)." || len(qs[4].Options) != 2 || qs[4].Options[0].ID != "far" || qs[4].Options[1].ID != "unknown" || qs[5].Options[0].ID != "bird" || !qs[5].Options[1].Exclusive.value {
		t.Fatalf("wrong fixed or conditional choices: %+v", qs)
	}
	if len(qs[6].Rows) != 1 || qs[6].Rows[0].Special.value.ID != "other" || !slices.Equal(qs[6].Rows[0].When.Value.([]any), []any{"far"}) || !slices.Equal(shown.Answers["tags"].([]string), []string{"tree", "bird"}) {
		t.Fatalf("wrong local source, row or selection: %+v", shown)
	}
	var images int
	if err := shown.Page.visitImages(func(img *illustration) error {
		images++
		img.ID = "ticket"
		return nil
	}); err != nil || images != 1 || qs[4].Options[0].Image.value.ID != "ticket" {
		t.Fatalf("image did not follow option: %d %v", images, err)
	}
	raw, err := json.Marshal(shown)
	if err != nil {
		t.Fatal(err)
	}
	for _, secret := range []string{"shuffle", "first_group", "second_group", "alternative", "甲地", "correct", "code", "quote", "distance", "near", "bank", "depth", "abcdefghijklmnopqrstuvwx"} {
		if strings.Contains(string(raw), secret) {
			t.Errorf("leaked %s in %s", secret, raw)
		}
	}
	a.Variant, a.ShownAt = "A", 10
	changed := d.step(a, map[string]string{"distance": "1"}, order)
	opts := changed.Page.Questions[4].Options
	if changed.ConfirmDisplay || changed.Page.Questions[0].Body.value != "甲地" || len(opts) != 3 || opts[0].ID != "far" || opts[2].ID != "near" || opts[0].Image.value.ID != "abcdefghijklmnopqrstuvwx" {
		t.Fatalf("new branch changed the draw or reused a ticket: %+v", changed)
	}
	a.PageIndex++
	last := d.step(a, map[string]string{"distance": "5"}, order)
	if len(last.Page.Questions) != 0 || !slices.Equal(last.QuoteTitles, []string{"M. 说明", "F. 印象"}) {
		t.Fatalf("hidden branch or wrong quote labels: %+v", last)
	}
	if after, err := json.Marshal(d); err != nil || !bytes.Equal(before, after) {
		t.Fatalf("projection changed the frozen edition: %s, %v", after, err)
	}
}

func TestSurveyShuffleFinalOrder(t *testing.T) {
	d := pathDefinition(t, shuffledStudy)
	order, err := d.drawOrder(bytes.NewReader(make([]byte, 64)))
	if err != nil {
		t.Fatal(err)
	}
	input := map[string]any{"distance": "5", "direction": "north", "tags": []any{"bird", "tree"}}
	answers, err := d.effectiveAnswers(input)
	if err != nil || answers["tags"] != "tree,bird" {
		t.Fatalf("changed the frozen selection order: %v, %v", answers, err)
	}
	want := surveyOrder[string]{
		Pages:   [][]string{{"distance"}, {"guide", "direction", "memo", "fixed", "place", "tags"}, {}},
		Options: map[string][]string{"direction": {"south", "north"}, "place": {"far", "unknown"}, "tags": {"bird", "none", "tree"}},
	}
	if got := d.finalOrder(order, answers); !reflect.DeepEqual(got, want) {
		t.Fatalf("eligible blank, hidden grid, empty page or fixed choice missing: %+v", got)
	}
	input["distance"], input["depth"] = "1", "one"
	answers, err = d.effectiveAnswers(input)
	if err != nil {
		t.Fatal(err)
	}
	want.Pages[1] = append(want.Pages[1], "view")
	want.Pages[2] = []string{"story", "shallow", "depth"}
	want.Options["place"] = []string{"far", "unknown", "near"}
	want.Options["depth"] = []string{"two", "one"}
	if got := d.finalOrder(order, answers); !reflect.DeepEqual(got, want) {
		t.Fatalf("did not re-evaluate the final path against the same draw: %+v", got)
	}
}

func TestSurveyShuffleCheckPath(t *testing.T) {
	d := pathDefinition(t, shuffledStudy)
	input := map[string]any{"distance": "5", "direction": "north", "memo": true}
	saved := savedPath(t, d, "A", input)
	raw, err := json.Marshal(saved)
	if err != nil {
		t.Fatal(err)
	}
	for _, secret := range []string{"first_group", "second_group", "north", "south", "far", "near", "甲地", "乙地", "说明", "abcdefghijklmnopqrstuvwx"} {
		if strings.Contains(string(raw), secret) {
			t.Fatalf("stored private rule or content %q in %s", secret, raw)
		}
	}
	// Different draws and representation order of the same set do not change a check.
	for _, pick := range []byte{0, 1} {
		order, err := d.drawOrder(bytes.NewReader(bytes.Repeat([]byte{pick}, 64)))
		if err != nil {
			t.Fatal(err)
		}
		shown := d.step(store.SurveyAttempt{PageIndex: 1, Variant: "A"}, map[string]string{"distance": "5"}, order)
		if first := shown.Page.Questions[1].ID; first != []string{"direction", "place"}[pick] {
			t.Fatalf("unexpected first question for draw %d: %s", pick, first)
		}
		slices.Reverse(d.Pages[1].Questions[1].ShuffleOptions.value)
		if changes := comparePath(d, "A", input, saved); len(changes) != 0 {
			t.Errorf("a draw or set serialization changed the path: %+v", changes)
		}
	}
	questions := d.Pages[1].Questions
	questions[1].ShuffleGroup, questions[2].ShuffleGroup = questions[2].ShuffleGroup, questions[1].ShuffleGroup
	questions[4].ShuffleOptions = optional[[]string]{}
	d.Pages[2].Questions[2].ShuffleOptions = optional[[]string]{}
	changes := comparePath(d, "A", input, saved)
	for _, id := range []string{"place", "tags", "direction", "depth"} {
		requirePathChange(t, changes, id, "随机")
	}
	legacy := pathDefinition(t, studyWalk)
	answers := map[string]any{"prior": "unknown", "direction": "north"}
	old := savedPath(t, legacy, "A", answers)
	legacy.Pages[1].Questions[2].ShuffleOptions = optional[[]string]{set: true, value: []string{"north", "south"}}
	requirePathChange(t, comparePath(legacy, "A", answers, old), "direction", "随机")
}

func shuffleStudy(blocks ...string) string {
	return strings.Replace(researchDefinition(blocks...), "survey/2", "survey/3", 1)
}

func TestSurveyShuffleRules(t *testing.T) {
	const (
		a      = `{"id":"a","type":"rating","title":"距离","required":false,"shuffleGroup":"walk"}`
		b      = `{"id":"b","type":"rating","title":"亮度","required":false,"shuffleGroup":"walk"}`
		choice = `{"id":"spot","type":"single","title":"位置","required":true,"options":[{"id":"left","title":"左侧"},{"id":"unsure","title":"不确定","code":96},{"id":"right","title":"右侧"}],"correct":"left","shuffleOptions":["right","left"]}`
	)
	add := func(block, field string) string { return strings.TrimSuffix(block, "}") + "," + field + "}" }
	grouped := shuffleStudy(a, choice, b)
	english := func(zh, blocks string) string {
		return strings.TrimSuffix(zh, "}") + `,"english":{"title":"Visit","pages":[{"title":"Walk","questions":[` + blocks + `]}]}}`
	}
	for _, raw := range []string{
		grouped, english(grouped, a+","+b), strings.ReplaceAll(grouped, "walk", "g_"+strings.Repeat("0", 62)),
		shuffleStudy(add(walkTags, `"shuffleOptions":["bird","tree"]`)),
	} {
		if _, err := readDefinition(raw); err != nil {
			t.Errorf("rejected valid shuffle: %v", err)
		}
	}
	invalid := map[string]string{
		"singleton":                   shuffleStudy(a, choice),
		"one per edition":             english(shuffleStudy(a), b),
		"repeated in another page":    strings.Replace(grouped, `"questions":[`, `"questions":[`+strings.NewReplacer(`"a"`, `"x"`, `"b"`, `"y"`).Replace(a+","+b)+`]},{"title":"再访","questions":[`, 1),
		"across material":             shuffleStudy(a, walkNote, b),
		"across conditional material": shuffleStudy(a, add(walkNote, `"when":{"question":"a","op":"lte","value":3}`), b),
		"material member":             shuffleStudy(a, add(walkNote, `"shuffleGroup":"walk"`)),
		"matrix options":              shuffleStudy(add(visitGrid, `"shuffleOptions":["once","often"]`)),
		"scale options":               shuffleStudy(add(strings.Replace(visitGrid, `"matrix"`, `"scale"`, 1), `"shuffleOptions":["once","often"]`)),
		"multiple matrix options":     shuffleStudy(add(strings.NewReplacer(`"matrix"`, `"matrix_multiple"`, `,"special":{"id":"never","title":"没去过"}`, ``).Replace(visitGrid), `"shuffleOptions":["once","often"]`)),
		"rating options":              shuffleStudy(add(a, `"shuffleOptions":["once","often"]`), b),
		"exclusive":                   shuffleStudy(add(walkTags, `"shuffleOptions":["tree","none"]`)),
	}
	for _, version := range []string{"survey/1", "survey/2"} {
		invalid[version+" group"] = strings.Replace(shuffleStudy(a, b), "survey/3", version, 1)
		invalid[version+" options"] = strings.NewReplacer("survey/3", version, `,"correct":"left"`, "", `,"code":96`, "").Replace(shuffleStudy(choice))
	}
	for _, group := range []string{`null`, `true`, `[]`, `""`, `"x.y"`, `"X"`, `"_id"`, `"2"`, `"` + strings.Repeat("x", 65) + `"`} {
		invalid["group "+group] = strings.ReplaceAll(grouped, `"walk"`, group)
	}
	for _, ids := range []string{`null`, `true`, `"left"`, `[]`, `["left"]`, `["left","left"]`, `["left",null]`, `["left",2]`, `["left","other"]`, `["left","unsure"]`} {
		invalid["options "+ids] = strings.Replace(grouped, `["right","left"]`, ids, 1)
	}
	for name, raw := range invalid {
		t.Run(name, func(t *testing.T) {
			if err := decodeDraft(raw); err == nil {
				t.Error("saved invalid order")
			}
			if _, err := readDefinition(raw); err == nil {
				t.Error("published invalid order")
			}
		})
	}
}

func TestSurveyShuffleOptionSlots(t *testing.T) {
	const raw = `{"format":"noel-survey/3","title":"天气","pages":[{"title":"天气","questions":[
		{"id":"gate","type":"rating","title":"风力","required":true},
		{"id":"sky","type":"single","title":"天空","required":false,"shuffleOptions":["rain","sun"],"options":[
			{"id":"sun","title":"晴","when":{"question":"gate","op":"lte","value":2}},
			{"id":"mist","title":"雾"},{"id":"rain","title":"雨"},{"id":"snow","title":"雪"}]}
	]}]}`
	d := pathDefinition(t, raw)
	order, err := d.drawOrder(bytes.NewReader(make([]byte, 64)))
	if err != nil {
		t.Fatal(err)
	}
	step := d.step(store.SurveyAttempt{Revision: 1}, nil, order)
	choices := step.Page.Questions[1].Options
	if len(choices) != 4 || choices[0].ID != "rain" || choices[1].ID != "mist" || choices[2].ID != "sun" || choices[2].When.Question != "gate" || choices[3].ID != "snow" {
		t.Fatalf("moved unselected slots or lost the editable condition: %+v", choices)
	}
	if _, err := d.effectiveAnswers(map[string]any{"gate": "5", "sky": "sun"}); err == nil {
		t.Fatal("accepted a hidden option by its original ID")
	}
	input := map[string]any{"gate": "5"}
	answers, err := d.effectiveAnswers(input)
	if err != nil {
		t.Fatal(err)
	}
	if got := d.finalOrder(order, answers); !slices.Equal(got.Options["sky"], []string{"rain", "mist", "snow"}) {
		t.Fatalf("local predicate did not trim the assigned slots: %+v", got)
	}
	saved := savedPath(t, d, "", input)
	d.Pages[0].Questions[1].ShuffleOptions.value = []string{"sun", "snow"}
	requirePathChange(t, comparePath(d, "", input, saved), "sky", "随机选项")
}

func TestSurveyShuffleEnglishSlots(t *testing.T) {
	const raw = `{"format":"noel-survey/3","title":"散步","pages":[{"title":"起点","questions":[{"id":"start","type":"short","title":"起点","required":false}]}],
		"english":{"title":"Walk","pages":[{"title":"Details","questions":[
			{"id":"a","type":"rating","title":"Light","required":false,"shuffleGroup":"walk"},
			{"id":"b","type":"rating","title":"Weather","required":false},
			{"id":"c","type":"rating","title":"Water","required":false,"shuffleGroup":"walk"},
			{"id":"d","type":"rating","title":"Wind","required":false,"shuffleGroup":"walk"}
		]}]}}`
	d, err := readDefinition(raw)
	if err != nil {
		t.Fatal(err)
	}
	zh, err := d.forLanguage("zh")
	if err != nil {
		t.Fatal(err)
	}
	plain, err := zh.drawOrder(bytes.NewReader(nil))
	if err != nil || plain.Pages != nil {
		t.Fatalf("took a draw for an unrelated edition: %+v %v", plain, err)
	}
	en, err := d.forLanguage("en")
	if err != nil {
		t.Fatal(err)
	}
	order, err := en.drawOrder(bytes.NewReader(make([]byte, 64)))
	if err != nil {
		t.Fatal(err)
	}
	answers, err := en.effectiveAnswers(map[string]any{})
	if err != nil {
		t.Fatal(err)
	}
	final := en.finalOrder(order, answers)
	if got, err := final.encode(); err != nil || got != `{"pages":[["c","b","d","a"]],"options":{}}` {
		t.Fatalf("wrong three-way draw or fixed slot: %s, %v", got, err)
	}
}

func TestSurveyShuffleDependencies(t *testing.T) {
	const (
		fixed  = `{"id":"light","type":"rating","title":"亮度","required":false}`
		filler = `{"id":"sky","type":"rating","title":"天空","required":false}`
		other  = `{"id":"sea","type":"rating","title":"海面","required":false}`
		rule   = `"when":{"op":"any","rules":[{"question":"light","op":"lte","value":3},{"question":"visit.park","op":"eq","value":"never"}]}`
	)
	group := func(block, name string) string {
		return strings.TrimSuffix(block, "}") + `,"shuffleGroup":"` + name + `"}`
	}
	for target, consumer := range map[string]string{
		"question": `{"id":"why","type":"short","title":"原因","required":false,` + rule + `}`,
		"row":      `{"id":"views","type":"matrix","title":"印象","required":false,"options":[{"id":"a","title":"好"},{"id":"b","title":"差"}],"rows":[{"id":"sea","title":"海边",` + rule + `}]}`,
		"option":   `{"id":"where","type":"single","title":"去哪儿","required":false,"options":[{"id":"a","title":"远处"},{"id":"b","title":"近处",` + rule + `}],"shuffleOptions":["a","b"]}`,
	} {
		t.Run(target, func(t *testing.T) {
			for _, raw := range []string{
				shuffleStudy(fixed, group(visitGrid, "x"), group(consumer, "x")),
				shuffleStudy(fixed, group(visitGrid, "x"), consumer, group(filler, "x")),
				shuffleStudy(fixed, group(filler, "x"), visitGrid, group(consumer, "x")),
				shuffleStudy(fixed, group(visitGrid, "x"), group(filler, "y"), group(other, "x"), group(consumer, "y")),
			} {
				if err := decodeDraft(raw); err == nil {
					t.Errorf("allowed a possible forward dependency: %s", raw)
				}
			}
			for _, raw := range []string{
				shuffleStudy(fixed, group(visitGrid, "x"), group(filler, "x"), group(other, "y"), group(consumer, "y")),
				shuffleStudy(fixed, group(visitGrid, "x"), group(filler, "y"), group(other, "x"), group(strings.Replace(consumer, rule, `"when":{"question":"light","op":"lte","value":3}`, 1), "y")),
			} {
				if _, err := readDefinition(raw); err != nil {
					t.Errorf("safe ordering rejected: %v", err)
				}
			}
		})
	}
}
