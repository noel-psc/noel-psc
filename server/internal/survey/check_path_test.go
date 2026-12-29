package survey

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"
)

func pathDefinition(t *testing.T, raw string) definition {
	t.Helper()
	d, err := readDefinition(raw)
	if err != nil {
		t.Fatal(err)
	}
	zh, err := d.forLanguage("zh")
	if err != nil {
		t.Fatal(err)
	}
	return zh
}

func savedPath(t *testing.T, d definition, variant string, input map[string]any) checkExpectation {
	t.Helper()
	path, err := capturePath(d, variant, input)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(path)
	if err != nil {
		t.Fatal(err)
	}
	var saved checkExpectation
	if err := json.Unmarshal(raw, &saved); err != nil {
		t.Fatal(err)
	}
	if changes := comparePath(d, variant, input, saved); changes == nil || len(changes) != 0 {
		t.Fatalf("unchanged path after storage: %#v", changes)
	}
	return saved
}

func requirePathChange(t *testing.T, changes []checkChange, key string, words ...string) {
	t.Helper()
	for _, change := range changes {
		if change.Field == key && !slices.ContainsFunc(words, func(word string) bool { return !strings.Contains(change.Message, word) }) {
			return
		}
	}
	t.Errorf("missing change for %s containing %v in %+v", key, words, changes)
}

func TestSurveyCheckPathThreshold(t *testing.T) {
	const feedback = `{"format":"noel-survey/1","title":"体验","pages":[{"title":"反馈","questions":[
		{"id":"overall","type":"rating","title":"评分","required":true},
		{"id":"reason","type":"long","title":"原因","required":false,"when":{"question":"overall","op":"lte","value":2}}
	]}]}`
	d := pathDefinition(t, feedback)
	for _, input := range []map[string]any{
		nil, {}, {"overall": 2.0}, {"overall": "6"}, {"overall": true}, {"overall": "2", "extra": true},
		{"overall": "3", "reason": true}, {"overall": "2", "reason": false}, {"overall": "2", "reason": "原话"},
		{"overall": "2", "reason": nil}, {"overall": "2", "reason": []any{"private"}},
	} {
		if _, err := capturePath(d, "", input); err == nil {
			t.Errorf("accepted incomplete, hidden or malformed input: %v", input)
		} else if _, ok := err.(invalid); !ok {
			t.Errorf("wrong validation error: %T", err)
		}
	}
	two := map[string]any{"overall": "2", "reason": true}
	three := map[string]any{"overall": "3"}
	shown := savedPath(t, d, "", two)
	skipped := savedPath(t, d, "", three)
	blank := savedPath(t, d, "", map[string]any{"overall": "2"})
	follow := &d.Pages[0].Questions[1]
	follow.When = ratingCondition("overall", 3)
	if changes := comparePath(d, "", two, shown); len(changes) != 0 {
		t.Fatalf("changed a still-active path: %+v", changes)
	}
	requirePathChange(t, comparePath(d, "", three, skipped), "reason", "未触发", "留空")
	follow.Required = new(true)
	requirePathChange(t, comparePath(d, "", map[string]any{"overall": "2"}, blank), "reason", "留空", "必答")
	follow.ID = "why"
	changes := comparePath(d, "", two, shown)
	requirePathChange(t, changes, "reason", "移除")
	requirePathChange(t, changes, "why", "新增", "留空", "必答")
}

func TestSurveyCheckPathRowsAndSelections(t *testing.T) {
	d := pathDefinition(t, researchDefinition(visitGrid, walkTags, walkNote))
	for _, input := range []map[string]any{
		{}, {"visit": "once"}, {"visit.park": "once", "visit.lake": "never"}, {"visit.park": "once", "note": true},
		{"visit.park": "once", "tags": "tree"}, {"visit.park": "once", "tags": []any{}},
		{"visit.park": "once", "tags": []any{"tree", "tree"}}, {"visit.park": "once", "tags": []any{"tree", "none"}},
	} {
		if _, err := capturePath(d, "", input); err == nil {
			t.Errorf("accepted invalid row, material or selection: %v", input)
		}
	}
	input := map[string]any{"visit.park": "never", "tags": []any{"tree", "bird"}}
	if _, err := capturePath(d, "A", input); err == nil {
		t.Fatal("accepted a variant for fixed material")
	}
	saved := savedPath(t, d, "", input)
	questions := d.Pages[0].Questions
	slices.Reverse(questions[0].Rows)
	slices.Reverse(questions[0].Options)
	slices.Reverse(questions[1].Options)
	slices.Reverse(questions)
	if changes := comparePath(d, "", input, saved); len(changes) != 0 {
		t.Fatalf("ordinary reordering affected a path: %+v", changes)
	}
	if !slices.Equal(input["tags"].([]any), []any{"tree", "bird"}) {
		t.Fatal("mutated the saved selections")
	}
	questions[0].Body.value = "换一段阅读材料。"
	questions[1].MaxSelections.value = 1
	questions[2].Rows[0].Required.value = true
	changes := comparePath(d, "", input, saved)
	requirePathChange(t, changes, "note", "材料")
	requirePathChange(t, changes, "tags", "失效")
	requirePathChange(t, changes, "visit.lake", "必答", "留空")
}

func TestSurveyCheckPathInvalidatedSource(t *testing.T) {
	d := pathDefinition(t, exhibitStudy)
	inside := map[string]any{"seen.hall": "yes", "seen.yard": "yes", "light": "2", "place": "indoor", "painting": true, "memory": true}
	outside := map[string]any{"seen.hall": "yes", "seen.yard": "yes", "light": "2", "place": "outdoor"}
	one := map[string]any{"seen.hall": "yes", "light": "2", "place": "indoor"}
	in, out, only := savedPath(t, d, "", inside), savedPath(t, d, "", outside), savedPath(t, d, "", one)
	place := &d.Pages[1].Questions[1]
	place.Label.value, place.Title = "B.2", new("下次还去哪里")
	place.Options[0].Title = new("大展厅")
	if changes := comparePath(d, "", inside, in); len(changes) != 0 {
		t.Fatalf("wording or label change: %+v", changes)
	}
	place.Options[0].When.Rules[1].Value = float64(1)
	if _, err := capturePath(d, "", inside); err == nil {
		t.Fatal("new check accepted an unavailable selection")
	}
	changes := comparePath(d, "", inside, in)
	requirePathChange(t, changes, "place", "失效")
	requirePathChange(t, changes, "painting", "未触发")
	requirePathChange(t, changes, "memory", "未触发")
	changes = comparePath(d, "", outside, out)
	requirePathChange(t, changes, "place", "可选项")
	if len(changes) != 1 {
		t.Fatalf("still-valid selection lost its follow-up: %+v", changes)
	}
	requirePathChange(t, comparePath(d, "", one, only), "place", "没有可选项")
	savedPath(t, d, "", map[string]any{"seen.hall": "yes", "light": "2"})
}

func TestSurveyCheckPathInvalidatedMatrixSelection(t *testing.T) {
	d := pathDefinition(t, routeStudy)
	input := map[string]any{
		"start": "2", "stops.near": []any{"sea", "tree"}, "detail": "1", "recall": "2",
		"view.sky": "other", "view.hill": "yes", "reason": true,
	}
	saved := savedPath(t, d, "", input)
	d.Pages[1].Questions[0].Options[0].Exclusive = optional[bool]{set: true, value: true}
	changes := comparePath(d, "", input, saved)
	requirePathChange(t, changes, "stops.near", "失效")
	for _, key := range []string{"detail", "view.sky", "view.hill", "reason"} {
		requirePathChange(t, changes, key, "未触发")
	}
}

func TestSurveyCheckPathConditionalMaterial(t *testing.T) {
	note := strings.Replace(walkNote, `"body"`, `"when":{"question":"tags","op":"in","value":["tree"]},"body"`, 1)
	d := pathDefinition(t, researchDefinition(walkTags, note))
	input := map[string]any{"tags": []any{"bird"}}
	saved := savedPath(t, d, "", input)
	passage := &d.Pages[0].Questions[1]
	passage.Body.value = "修改未读的段落。"
	if changes := comparePath(d, "", input, saved); len(changes) != 0 {
		t.Fatalf("hidden passage affected replay: %+v", changes)
	}
	passage.When.Value = []any{"bird"}
	requirePathChange(t, comparePath(d, "", input, saved), "note", "未触发", "材料")
}

func TestSurveyCheckPathAssignmentAndScores(t *testing.T) {
	d := pathDefinition(t, studyWalk)
	input := map[string]any{"prior": "unknown", "direction": "north"}
	for _, variant := range []string{"", "C"} {
		if _, err := capturePath(d, variant, input); err == nil {
			t.Errorf("accepted variant %q", variant)
		}
	}
	a, b := savedPath(t, d, "A", input), savedPath(t, d, "B", input)
	raw, err := json.Marshal([]checkExpectation{a, b})
	if err != nil || strings.ContainsAny(string(raw), "航线北岸南船") {
		t.Fatalf("private passages or wording in snapshot: %s, %v", raw, err)
	}
	poster := &d.Pages[1].Questions[0]
	poster.Body.value = "新的甲文。"
	requirePathChange(t, comparePath(d, "A", input, a), "poster", "材料")
	if changes := comparePath(d, "B", input, b); len(changes) != 0 {
		t.Fatalf("group B saw edits to A: %+v", changes)
	}
	poster.Body.value, poster.Alternative.value = "行至北岸。", "新的乙文。"
	if changes := comparePath(d, "A", input, a); len(changes) != 0 {
		t.Fatalf("group A saw edits to B: %+v", changes)
	}
	d.Pages[0].Questions[0].Options[1].Code.value = 97
	direction := &d.Pages[1].Questions[2]
	direction.Correct.value = "south"
	changes := comparePath(d, "B", input, b)
	requirePathChange(t, changes, "poster", "材料")
	requirePathChange(t, changes, "prior", "96", "97")
	requirePathChange(t, changes, "direction", "客观", "1", "0")
	wrong := savedPath(t, d, "B", input)
	direction.Correct = optional[string]{}
	poster.Alternative = optional[string]{}
	changes = comparePath(d, "B", input, wrong)
	requirePathChange(t, changes, "direction", "不再计入")
	requirePathChange(t, changes, "poster", "固定正文")
}

func TestSurveyCheckPathScaleValues(t *testing.T) {
	raw := strings.NewReplacer("survey/2", "survey/3", `"matrix"`, `"scale"`, `"never"`, `"never","code":97`).Replace(researchDefinition(visitGrid))
	d := pathDefinition(t, raw)
	input := map[string]any{"visit.park": "never", "visit.lake": "often"}
	saved := savedPath(t, d, "", input)
	grid := &d.Pages[0].Questions[0]
	slices.Reverse(grid.Options)
	changes := comparePath(d, "", input, saved)
	requirePathChange(t, changes, "visit.lake", "量表", "2", "1")
	if len(changes) != 1 {
		t.Fatalf("scored a row-specific special choice: %+v", changes)
	}
	grid.Rows[0].Special.value.Code.value = 96
	requirePathChange(t, comparePath(d, "", input, saved), "visit.park", "97", "96")
}

func TestSurveyCheckPathLockScope(t *testing.T) {
	d := pathDefinition(t, routeStudy)
	input := map[string]any{"start": "5"}
	saved := savedPath(t, d, "", input)
	d.Pages[1].LockAfter = optional[bool]{set: true, value: true}
	changes := comparePath(d, "", input, saved)
	requirePathChange(t, changes, "start", "锁答")
	requirePathChange(t, changes, "stops.far", "锁答")
	if len(changes) != 2 {
		t.Fatalf("locked hidden rows or later pages: %+v", changes)
	}
	locked := savedPath(t, d, "", input)
	last := &d.Pages[2]
	d.Pages[1].Questions = append(d.Pages[1].Questions, last.Questions[0])
	last.Questions = last.Questions[1:]
	changes = comparePath(d, "", input, locked)
	requirePathChange(t, changes, "recall", "锁答")
	if len(changes) != 1 {
		t.Fatalf("moving one field across the lock changed unrelated fields: %+v", changes)
	}
}
