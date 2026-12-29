package survey

import (
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

const (
	photoID           = `abcdefghijklmnpqrstuvw29`
	photoA            = `{"id":"` + photoID + `","alt":"北岸地图","caption":"北岸码头"}`
	photoB            = `{"id":"bbbbbbbbbbbbbbbbbbbbbbbb","alt":"南岸地图"}`
	firstBold         = `[{"start":0,"end":1,"style":"bold"}]`
	secondArt         = `,"alternativeMarks":[{"start":0,"end":1,"style":"italic"}],"alternativeImage":` + photoB
	illustratedSurvey = `{"format":"noel-survey/3","title":"沿江路线","pages":[
		{"title":"起点","questions":[{"id":"distance","type":"rating","title":"距离","required":true}]},
		{"title":"看图","questions":[
			{"id":"poster","type":"material","title":"告示","required":false,"marks":` + firstBold + `,
			 "body":"甲𠮷","bodyMarks":[{"start":1,"end":2,"style":"underline"}],"image":` + photoA + `,
			 "alternative":"乙"` + secondArt + `},
			{"id":"grid","type":"matrix","title":"景色","required":false,"marks":` + firstBold + `,"image":{"id":"` + photoID + `","alt":"全景"},
			 "options":[{"id":"yes","title":"遇","marks":` + firstBold + `,"image":{"id":"` + photoID + `","alt":"共用列"}},{"id":"no","title":"没遇见"}],
			 "rows":[{"id":"dock","title":"渡","marks":` + firstBold + `,"image":{"id":"` + photoID + `","alt":"渡口"},
			          "when":{"question":"distance","op":"lte","value":2},
			          "special":{"id":"other","title":"忘","marks":` + firstBold + `,"image":{"id":"` + photoID + `","alt":"特殊项"}}},
			         {"id":"shore","title":"江岸"}]},
			{"id":"place","type":"single","title":"想去哪里","required":false,"options":[
				{"id":"near","title":"近郊","image":{"id":"` + photoID + `","alt":"郊野"},"when":{"question":"distance","op":"lte","value":2}},
				{"id":"city","title":"城区","image":{"id":"` + photoID + `","alt":"老城"},"when":{"question":"grid.shore","op":"eq","value":"no"}},
				{"id":"none","title":"都不去"}]}
		]}
	]}`
)

func TestSurveyContentMarkRanges(t *testing.T) {
	withMarks := func(text, ranges string) string {
		return strings.Replace(illustratedSurvey, `"title":"距离"`, `"title":"`+text+`","marks":`+ranges, 1)
	}
	const adjacent = `[{"start":0,"end":1,"style":"bold"},{"start":1,"end":3,"style":"underline"}]`
	const literal = "𠮷e\u0301<b>**原文**</b>"
	d := pathDefinition(t, withMarks(literal, adjacent))
	got := d.Pages[0].Questions[0]
	if *got.Title != literal || !slices.Equal(got.Marks, marks{{0, 1, "bold"}, {1, 3, "underline"}}) {
		t.Fatalf("lost literal text or adjacent ranges: %+v", got)
	}
	for _, ranges := range []string{
		`null`, `[]`, `{}`, `[null]`, `[{}]`, `[{"end":1,"style":"bold"}]`, `[{"start":null,"end":1,"style":"bold"}]`,
		`[{"start":0,"style":"bold"}]`, `[{"start":0,"end":null,"style":"bold"}]`, `[{"start":0,"end":1}]`,
		`[{"start":0,"end":1,"style":"link"}]`, `[{"start":0,"end":1,"style":"bold","color":"red"}]`,
		`[{"start":-1,"end":1,"style":"bold"}]`, `[{"start":1,"end":1,"style":"bold"}]`, `[{"start":2,"end":1,"style":"bold"}]`,
		`[{"start":0.5,"end":1,"style":"bold"}]`, `[{"start":0,"end":1.5,"style":"bold"}]`, `[{"start":"0","end":1,"style":"bold"}]`,
		`[{"start":0,"end":2,"style":"bold"},{"start":1,"end":2,"style":"italic"}]`,
		`[{"start":1,"end":2,"style":"bold"},{"start":0,"end":1,"style":"italic"}]`,
		adjacent, // 𠮷江 is two code points, three UTF-16 units.
	} {
		if err := decodeDraft(withMarks("𠮷江", ranges)); err == nil {
			t.Errorf("accepted invalid ranges %s", ranges)
		}
	}
	var ranges []string
	for i := range 49 {
		ranges = append(ranges, fmt.Sprintf(`{"start":%d,"end":%d,"style":"italic"}`, i, i+1))
	}
	for _, n := range []int{48, 49} {
		err := decodeDraft(withMarks(strings.Repeat("𠮷", n), "["+strings.Join(ranges[:n], ",")+"]"))
		if (err == nil) != (n == 48) {
			t.Errorf("%d ranges: %v", n, err)
		}
	}
}

func TestSurveyContentFieldScope(t *testing.T) {
	for _, tc := range []struct{ old, replacement string }{
		{`"title":"距离"`, `"title":"距离","bodyMarks":` + firstBold},
		{`"title":"距离"`, `"title":"距离","alternativeImage":` + photoB},
		{`"alternative":"乙"` + secondArt, `"alternativeMarks":` + firstBold},
		{`"alternative":"乙"` + secondArt, `"alternativeImage":` + photoB},
		{`"alternative":"乙"` + secondArt, `"alternative":"乙","alternativeMarks":null`},
		{`"body":"甲𠮷"`, `"body":"𠮷"`},
		{`"alternative":"乙"`, `"alternative":""`},
		{`"title":"遇"`, `"title":""`},
		{`"title":"渡"`, `"title":""`},
		{`"title":"忘"`, `"title":""`},
		{`"title":"忘"`, `"title":"忘","bodyMarks":` + firstBold},
	} {
		if decodeDraft(strings.Replace(illustratedSurvey, tc.old, tc.replacement, 1)) == nil {
			t.Errorf("invalid content accepted: %s", tc.replacement)
		}
	}
	for _, field := range []string{`"marks":` + firstBold, `"image":` + photoA} {
		for _, v := range []string{"survey/1", "survey/2"} {
			raw := researchDefinition(`{"id":"distance","type":"rating","title":"距离","required":true,` + field + `}`)
			if decodeDraft(strings.Replace(raw, "survey/2", v, 1)) == nil {
				t.Errorf("%s accepted %s", v, field)
			}
		}
		for _, target := range []string{`"once"`, `"park"`, `"never"`} {
			if decodeDraft(researchDefinition(strings.Replace(visitGrid, target, target+","+field, 1))) == nil {
				t.Errorf("legacy %s accepted %s", target, field)
			}
		}
	}
}

func TestSurveyContentImageMetadata(t *testing.T) {
	withImage := func(img string) string { return strings.Replace(illustratedSurvey, photoA, img, 1) }
	alt, caption := strings.Repeat("𠮷", 160), strings.Repeat("𠮷", 240)
	atLimit := strings.NewReplacer("北岸地图", alt, "北岸码头", caption).Replace(photoA)
	if _, err := readDefinition(withImage(atLimit)); err != nil {
		t.Fatal(err)
	}
	for _, img := range []string{
		`null`, `{}`, `{"alt":"北岸"}`, `{"id":"` + photoID + `"}`, `{"id":"https://example.org/a.jpg","alt":"图"}`,
		strings.Replace(photoA, photoID, photoID[1:], 1), strings.Replace(photoA, photoID, "1"+photoID[1:], 1),
		strings.Replace(photoA, `"alt"`, `"src":"外链","alt"`, 1), strings.Replace(photoA, `"北岸码头"`, `null`, 1),
		strings.Replace(atLimit, alt, alt+"字", 1), strings.Replace(atLimit, caption, caption+"字", 1),
	} {
		if err := decodeDraft(withImage(img)); err == nil {
			t.Errorf("invalid image: %s", img)
		}
	}
	for _, field := range []string{"北岸地图", "北岸码头"} {
		for _, bad := range []string{"", " 图", "图　", `分\n行`, `分\u2029行`} {
			if err := decodeDraft(withImage(strings.Replace(photoA, field, bad, 1))); err == nil {
				t.Errorf("accepted %s=%q", field, bad)
			}
		}
	}
}

func TestSurveyContentPlacementLimitPerEdition(t *testing.T) {
	// The second page already has eight placements, including both passages.
	withCopies := func(n int) string {
		var b strings.Builder
		for i := range n {
			fmt.Fprintf(&b, `{"id":"copy%d","type":"short","title":"简答","required":false,"image":%s},`, i, photoA)
		}
		return strings.Replace(illustratedSurvey, `{"id":"distance"`, b.String()+`{"id":"distance"`, 1)
	}
	bilingual := func(zh, en string) string {
		return strings.TrimSuffix(zh, "}") + `,"english":{` + strings.TrimPrefix(en, `{"format":"noel-survey/3",`) + "}"
	}
	forty, extra := withCopies(32), withCopies(33)
	const cover = `{"id":"cccccccccccccccccccccccc","alt":"航线"}`
	full := bilingual(forty, forty)
	for _, raw := range []string{full, withAppearance(full, `{"cover":`+cover+`,"englishCover":`+cover+`}`)} {
		if _, err := readDefinition(raw); err != nil {
			t.Fatal(err)
		}
	}
	for _, raw := range []string{bilingual(extra, forty), bilingual(forty, extra)} {
		if err := decodeDraft(raw); err == nil || !strings.Contains(err.Error(), "40") {
			t.Fatalf("did not count all repeated placements: %v", err)
		}
	}
}

func TestSurveyContentStepsAndTickets(t *testing.T) {
	d := pathDefinition(t, illustratedSurvey)
	original, err := json.Marshal(d)
	if err != nil {
		t.Fatal(err)
	}
	stop := errors.New("stop after B")
	var visited []string
	err = d.Pages[1].visitImages(func(img *illustration) error {
		visited = append(visited, img.Alt)
		if img.Alt == "南岸地图" {
			return stop
		}
		return nil
	})
	if err != stop || !slices.Equal(visited, []string{"北岸地图", "南岸地图"}) {
		t.Fatalf("traversal continued after an error: %v, %v", visited, err)
	}
	for _, tc := range []struct {
		variant, distance, body, style string
		images                         []string
	}{
		{"B", "4", "乙", "italic", []string{"南岸地图", "全景", "共用列", "老城"}},
		{"A", "2", "甲𠮷", "underline", []string{"北岸地图", "全景", "共用列", "渡口", "特殊项", "郊野", "老城"}},
	} {
		step := d.step(store.SurveyAttempt{PageIndex: 1, Variant: tc.variant}, map[string]string{"distance": tc.distance}, surveyOrder[int]{})
		material := step.Page.Questions[0]
		if !step.ConfirmDisplay || material.Body.value != tc.body || len(material.BodyMarks) != 1 || material.BodyMarks[0].Style != tc.style || material.Marks[0].Style != "bold" {
			t.Fatalf("wrong passage or formatting for %s: %+v", tc.variant, material)
		}
		const ticket = "zzzzzzzzzzzzzzzzzzzzzzzz"
		visited = nil
		err = step.Page.visitImages(func(img *illustration) error {
			visited = append(visited, img.Alt)
			img.ID = ticket
			return nil
		})
		if err != nil || !slices.Equal(visited, tc.images) {
			t.Fatalf("%s got the wrong placements: %v, %v", tc.variant, visited, err)
		}
		raw, err := json.Marshal(step)
		if err != nil || strings.Contains(string(raw), "alternative") || strings.Contains(string(raw), photoID) || strings.Count(string(raw), ticket) != len(tc.images) {
			t.Fatalf("step retained private fields or lost tickets: %s, %v", raw, err)
		}
	}
	if after, err := json.Marshal(d); err != nil || string(after) != string(original) {
		t.Fatalf("issuing tickets mutated the source: %s, %v", after, err)
	}
	plainB := pathDefinition(t, strings.Replace(illustratedSurvey, secondArt, "", 1))
	q := plainB.step(store.SurveyAttempt{PageIndex: 1, Variant: "B"}, nil, surveyOrder[int]{}).Page.Questions[0]
	if q.Image.set || q.BodyMarks != nil || q.Body.value != "乙" {
		t.Fatalf("plain second passage inherited artwork: %+v", q)
	}
}

func TestSurveyContentCheckPath(t *testing.T) {
	d := pathDefinition(t, illustratedSurvey)
	near := map[string]any{"distance": "2", "grid.shore": "yes"}
	far := map[string]any{"distance": "4", "grid.shore": "yes"}
	a, b := savedPath(t, d, "A", near), savedPath(t, d, "B", near)
	hidden := savedPath(t, d, "B", far)
	raw, err := json.Marshal([]checkExpectation{a, b})
	if err != nil || strings.ContainsAny(string(raw), "甲乙岸码头江遇渡忘郊景城") || strings.Contains(string(raw), photoID) || strings.Contains(string(raw), "italic") {
		t.Fatalf("check retained private wording or artwork: %s, %v", raw, err)
	}
	for _, tc := range []struct{ old, replacement, field string }{
		{"北岸地图", "北岸路线", "poster"}, {"北岸码头", "北岸栈桥", "poster"},
		{"underline", "italic", "poster"}, {photoID, "cccccccccccccccccccccccc", "poster"},
		{"渡口", "老渡口", "grid.dock"}, {"特殊项", "忘记了", "grid.dock"}, {"郊野", "郊区", "place"},
	} {
		edited := pathDefinition(t, strings.Replace(illustratedSurvey, tc.old, tc.replacement, 1))
		changes := comparePath(edited, "A", near, a)
		if len(changes) != 1 || changes[0].Field != tc.field {
			t.Errorf("change to %s reported for wrong fields: %+v", tc.old, changes)
		}
		if changes = comparePath(edited, "B", far, hidden); len(changes) != 0 {
			t.Errorf("hidden change to %s affected a different path: %+v", tc.old, changes)
		}
	}
	withoutB := pathDefinition(t, strings.Replace(illustratedSurvey, secondArt, "", 1))
	requirePathChange(t, comparePath(withoutB, "B", near, b), "poster", "材料")
	if changes := comparePath(withoutB, "A", near, a); len(changes) != 0 {
		t.Errorf("B's missing content affected A: %+v", changes)
	}
	grid := &d.Pages[1].Questions[1]
	slices.Reverse(grid.Options)
	d.Pages[1].Questions[2].Options[1].Image.value.Alt = "老城街景" // Ineligible for this local row answer.
	if changes := comparePath(d, "A", near, a); len(changes) != 0 {
		t.Fatalf("option order or a locally hidden image affected the check: %+v", changes)
	}
	grid.Options[1].Marks[0].Style = "italic"
	for _, key := range []string{"grid.dock", "grid.shore"} {
		requirePathChange(t, comparePath(d, "A", near, a), key, "图文")
	}
}

func TestSurveyContentPlainSavedCheck(t *testing.T) {
	d := pathDefinition(t, researchDefinition(walkNote, walkTags))
	old := checkExpectation{Items: []checkItem{
		{Key: "note", State: "shown", Type: "material", BodyHash: httpx.HashToken("回忆上次漫步。\n\n想一想途中的风景。")},
		{Key: "tags", State: "blank", Type: "multiple", OptionsHash: httpx.HashToken("bird,none,tree")},
	}}
	if changes := comparePath(d, "", map[string]any{}, old); len(changes) != 0 {
		t.Fatalf("plain path changed on upgrade: %+v", changes)
	}
}
