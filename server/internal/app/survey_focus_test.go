package app

import (
	"encoding/json/jsontext"
	"testing"
)

const focusStudy = `{"format":"noel-survey/3","title":"沿岸","appearance":{"layout":"focus"},"pages":[
	{"title":"出发","questions":[{"id":"origin","type":"short","title":"起点","required":false}]},
	{"title":"沿途","lockAfter":true,"questions":[
		{"id":"intro","type":"material","title":"航线","required":false,"body":"沿河北上。"},
		{"id":"feeling","type":"rating","title":"感受","required":true},
		{"id":"guide","type":"material","title":"路线","required":false,"body":"灯塔","alternative":"桥梁"},
		{"id":"time","type":"short","title":"时间","required":false}]},
	{"title":"结束","questions":[{"id":"memo","type":"long","title":"建议","required":false}]}]}`

func TestSurveyFocusPassage(t *testing.T) {
	w, owner, reader := feedbackWorkspace(t)
	w.request("PUT", feedbackPath, map[string]any{"revision": 1, "definition": jsontext.Value(focusStudy)}, owner, 200)
	pub := feedbackPublication(2, 1)
	pub["purpose"] = "demo"
	batch := noteRequest[reportBatch](w, "POST", feedbackBatches, pub, owner, 200)
	form := "/api/v1/forms/" + batch.ID
	invitation := noteRequest[map[string]any](w, "GET", form, nil, reader, 200)
	if invitation["style"].(map[string]any)["layout"] != "focus" || invitation["displayAt"] != nil {
		t.Fatal("the cover must convey the layout, but no passage identity")
	}
	type page struct {
		progressTestPage
		DisplayAt string `json:"displayAt"`
	}
	step := func(request map[string]any) page {
		t.Helper()
		return noteRequest[page](w, "POST", form+"/progress", request, reader, 200)
	}
	const session = 501
	empty := map[string]any{}
	answers := map[string]any{"feeling": "3"}
	if step(progressInput(session, "start")).DisplayAt != "" {
		t.Fatal("an earlier page revealed the future presentation target")
	}
	first := step(progressMove(session, "next", 1, 1, empty))
	if !first.ConfirmDisplay || first.DisplayAt != "guide" || !first.CanBack || len(first.Page.Questions) != 4 {
		t.Fatal("missing screen target, or the first unassigned material was targeted")
	}
	w.request("POST", form+"/progress", progressMove(session, "next", 2, 2, answers), reader, 400)
	back := step(progressMove(session, "back", 2, 3, empty))
	if back.PageIndex != 0 || back.ConfirmDisplay || back.DisplayAt != "" {
		t.Fatal("going back before seeing the passage blocked or exposed the assignment")
	}
	shown := progressInput(session, "shown")
	shown["revision"] = 3
	w.request("POST", form+"/progress", shown, reader, 400)
	again := step(progressMove(session, "next", 3, 4, empty))
	if again.DisplayAt != "guide" || first.Page.Questions[2].Body != again.Page.Questions[2].Body {
		t.Fatal("the pending material was redrawn")
	}
	path := feedbackBatches + "/" + batch.ID + "/results?language=zh"
	readCounts := func(want int) {
		t.Helper()
		result := noteRequest[reportResults](w, "GET", path, nil, owner, 200)
		allocated, displayed := 0, 0
		for _, v := range result.Study.Variants {
			allocated += v.Assigned
			displayed += v.Shown
		}
		if allocated != 1 || displayed != want {
			t.Fatalf("got %d assignments, %d presentations, want 1 and %d", allocated, displayed, want)
		}
	}
	readCounts(0)
	shown["revision"] = 4
	for range 2 {
		confirmed := step(shown)
		if confirmed.ConfirmDisplay || confirmed.DisplayAt != "" {
			t.Fatal("acknowledged material still pending")
		}
	}
	readCounts(1)
	last := step(progressMove(session, "next", 4, 5, answers))
	if last.CanBack || last.PageIndex != 2 {
		t.Fatal("local position weakened the actual lock boundary")
	}
	w.request("POST", form+"/progress", progressMove(session, "back", 5, 6, empty), reader, 400)
	w.request("POST", form+"/progress", progressMove(session, "submit", 5, 7, empty), reader, 200)
}
