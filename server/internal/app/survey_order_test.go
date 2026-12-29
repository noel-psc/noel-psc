package app

import (
	"encoding/json/jsontext"
	"reflect"
	"slices"
	"strings"
	"testing"
)

const randomizedWalk = `{"format":"noel-survey/3","title":"渡口漫步","pages":[
	{"title":"出行","questions":[
		{"id":"direction","type":"single","title":"船头方向","required":true,"correct":"north","shuffleGroup":"departure","shuffleOptions":["north","south"],"options":[{"id":"north","title":"北"},{"id":"maybe","title":"不确定","code":96},{"id":"south","title":"南"}]},
		{"id":"mood","type":"rating","title":"天气","required":false},
		{"id":"route","type":"multiple","title":"去过哪里","required":true,"shuffleGroup":"departure","shuffleOptions":["park","bay"],"options":[{"id":"park","title":"公园"},{"id":"none","title":"都没有","exclusive":true},{"id":"bay","title":"海湾"}]}]},
	{"title":"观察","lockAfter":true,"questions":[
		{"id":"guide","type":"material","title":"路线","required":false,"body":"看码头","alternative":"看灯塔"},
		{"id":"seen","type":"matrix","title":"看到什么","required":true,"shuffleGroup":"view","options":[{"id":"yes","title":"有"},{"id":"no","title":"没有"}],"rows":[{"id":"bird","title":"水鸟","when":{"question":"route","op":"in","value":["park"]}}]},
		{"id":"time","type":"single","title":"什么时候","required":true,"shuffleGroup":"view","correct":"day","shuffleOptions":["day","night"],"options":[{"id":"day","title":"白天"},{"id":"night","title":"晚上"}]},
		{"id":"stop","type":"single","title":"在哪里休息","required":true,"shuffleGroup":"view","shuffleOptions":["garden","bridge","pier"],"options":[{"id":"garden","title":"花园","when":{"question":"route","op":"in","value":["park"]}},{"id":"pier","title":"码头"},{"id":"bridge","title":"桥上"}]}]},
	{"title":"补充","questions":[{"id":"memo","type":"short","title":"水鸟的样子","required":false,"when":{"question":"seen.bird","op":"eq","value":"yes"}}]}
],"english":{"title":"Day trip","pages":[{"title":"Visit","questions":[{"id":"mood","type":"rating","title":"Weather","required":false}]}]}}`

type reportOrder struct {
	Pages   [][]string          `json:"pages"`
	Options map[string][]string `json:"options"`
}

func TestSurveyShuffleAttemptAndFinalOrder(t *testing.T) {
	w, owner, reader := feedbackWorkspace(t)
	save := func(text string, status int) {
		t.Helper()
		w.request("PUT", feedbackPath, map[string]any{"revision": 1, "definition": jsontext.Value(text)}, owner, status)
	}
	save(strings.Replace(randomizedWalk, `"north","south"`, `"north","maybe"`, 1), 400)
	save(strings.Replace(randomizedWalk, `"park","bay"`, `"park","none"`, 1), 400)
	save(strings.Replace(randomizedWalk, `"shuffleGroup":"view"`, `"shuffleGroup":"departure"`, 1), 400)
	save(randomizedWalk, 200)
	pub := feedbackPublication(2, 5)
	pub["purpose"], pub["englishNotice"] = "demo", "Walking tour"
	batch := noteRequest[reportBatch](w, "POST", feedbackBatches, pub, owner, 200)
	// Replacing the draft must not change an open invitation's order spec.
	w.request("PUT", feedbackPath, feedbackSave(2, 3), owner, 200)
	path := "/api/v1/forms/" + batch.ID + "/progress"
	analysis := feedbackBatches + "/" + batch.ID + "/analysis"
	const session = 46
	start, resume := progressInput(session, "start"), progressInput(session, "resume")
	start["client"] = "web"
	step := func(body map[string]any) progressTestPage {
		t.Helper()
		// Strict decoding also refuses any group, permutation, score or code.
		return noteRequest[progressTestPage](w, "POST", path, body, reader, 200)
	}
	ids := func(page progressTestPage, field string) []string {
		out := []string{}
		for _, q := range page.Page.Questions {
			if field == "" {
				out = append(out, q.ID)
			} else if field == q.ID {
				for _, opt := range q.Options {
					out = append(out, opt.ID)
				}
			}
		}
		return out
	}
	first := step(start)
	if !reflect.DeepEqual(first, step(start)) || !reflect.DeepEqual(first, step(resume)) {
		t.Fatal("start or resume replaced the first draw")
	}
	if ids(first, "")[1] != "mood" || ids(first, "direction")[1] != "maybe" || ids(first, "route")[1] != "none" {
		t.Fatal("fixed question or special choice changed slots")
	}
	walk := map[string]any{"direction": "north", "route": []string{"park"}}
	enter := progressMove(session, "next", 1, 1, walk)
	second := step(enter)
	if !second.ConfirmDisplay || !second.CanBack || !second.Page.LockAfter || ids(second, "")[0] != "guide" || !reflect.DeepEqual(second, step(enter)) {
		t.Fatal("the move or its retry changed the material, lock or question order")
	}
	shown := progressInput(session, "shown")
	shown["revision"] = 2
	if !reflect.DeepEqual(step(shown).Page, second.Page) {
		t.Fatal("presentation confirmation changed the page")
	}
	back := step(progressMove(session, "back", 2, 2, map[string]any{"time": "day", "seen.bird": "yes", "stop": "garden"}))
	if !reflect.DeepEqual(back.Page, first.Page) || back.Answers["direction"] != "north" {
		t.Fatal("returning changed question or choice order, or lost the scored ID")
	}
	w.request("POST", path, progressMove(session, "next", 1, 3, walk), reader, 409)
	changed := step(progressMove(session, "next", 3, 4, map[string]any{"direction": "north", "route": []string{"bay"}}))
	if changed.ConfirmDisplay || changed.Page.Questions[0].Body != second.Page.Questions[0].Body ||
		!slices.Equal(ids(changed, ""), slices.DeleteFunc(ids(second, ""), func(id string) bool { return id == "seen" })) ||
		!slices.Equal(ids(changed, "stop"), slices.DeleteFunc(ids(second, "stop"), func(id string) bool { return id == "garden" })) ||
		!slices.Equal(ids(changed, "time"), ids(second, "time")) || len(changed.Answers) != 1 || changed.Answers["time"] != "day" {
		t.Fatal("changing an earlier answer must filter rather than redraw, retaining only eligible answers")
	}
	lock := progressMove(session, "next", 4, 5, map[string]any{"time": "day", "stop": "bridge"})
	last := step(lock)
	if last.CanBack || len(last.Page.Questions) != 0 || !reflect.DeepEqual(last, step(enter)) {
		t.Fatal("old request exposed a locked page or a removed branch")
	}
	w.request("POST", path, progressMove(session, "back", 5, 6, map[string]any{}), reader, 400)
	finish := progressMove(session, "submit", 5, 7, map[string]any{})
	receipt := noteRequest[map[string]any](w, "POST", path, finish, reader, 200)
	if receipt["receipt"] == nil || !reflect.DeepEqual(receipt, noteRequest[map[string]any](w, "POST", path, finish, reader, 200)) {
		t.Fatal("lost receipt could not be recovered")
	}
	reportAttempt(w, reader, batch.EnglishID, 53, "", map[string]any{"mood": "4"})
	out := noteRequest[reportPage](w, "GET", analysis, nil, owner, 200)
	if len(out.Items) != 2 || out.Items[0].Order != nil || out.Items[0].Language != "en" {
		t.Fatal("fixed edition inherited a draw, or a retry increased the count")
	}
	expected := &reportOrder{Pages: [][]string{ids(first, ""), ids(changed, ""), {}}, Options: map[string][]string{
		"direction": ids(first, "direction"), "route": ids(first, "route"), "time": ids(changed, "time"), "stop": ids(changed, "stop"),
	}}
	got := out.Items[1]
	if !reflect.DeepEqual(got.Order, expected) || got.Score != 2 || got.Scores["direction"] != 1 || got.Scores["time"] != 1 ||
		got.Fields["seen.bird"].Code != 98 || got.Fields["memo"].Code != 98 || got.Fields["mood"].Code != 99 || string(got.Fields["stop"].Value) != `"bridge"` {
		t.Fatal("analysis lost the visible order, scored by position, or retained a discarded branch")
	}
}

func TestSurveyShuffleMigration(t *testing.T) {
	db, provider := migrationDatabase(t, 17)
	if _, err := provider.UpTo(t.Context(), 18); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO surveys VALUES ('walk', ?, 1, 100, 100)`, randomizedWalk); err != nil {
		t.Fatal(err)
	}
	if _, err := provider.Down(t.Context()); err == nil {
		t.Fatal("rollback would orphan a randomized draft")
	}
	if _, err := db.Exec(`UPDATE surveys SET definition=? WHERE code='walk'`, coastStudy); err != nil {
		t.Fatal(err)
	}
	if _, err := provider.Down(t.Context()); err != nil {
		t.Fatal(err)
	}
}
