package survey

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/noel-psc/noel-psc/server/internal/db"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

func TestSurveyShuffleProgress(t *testing.T) {
	ctx := t.Context()
	database, err := db.Open(ctx, ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = database.Close() })
	h := NewHandler(database)
	// Include an independent draw on the very first page. English has no rules.
	raw := strings.Replace(shuffledStudy, `"id":"distance"`, `"id":"light","type":"rating","title":"亮度","required":false,"shuffleGroup":"start"},{"id":"distance","shuffleGroup":"start"`, 1)
	d, err := readDefinition(raw)
	if err != nil {
		t.Fatal(err)
	}
	if err := h.q.CreateSurvey(ctx, store.CreateSurveyParams{Code: "birds", Definition: raw, NowMs: 1}); err != nil {
		t.Fatal(err)
	}
	const imageID = "abcdefghijklmnopqrstuvwx"
	if err := h.q.CreateSurveyImage(ctx, store.CreateSurveyImageParams{ID: imageID, Mime: "image/png", Data: []byte("bird")}); err != nil {
		t.Fatal(err)
	}
	if err := d.syncImages(ctx, h.q, "birds"); err != nil {
		t.Fatal(err)
	}
	if err := h.q.PublishSurvey(ctx, store.PublishSurveyParams{ID: "zh", SurveyCode: "birds", Revision: 1, Definition: raw, EnglishID: "en", CreatedAt: 2, ExpiresAt: 1000}); err != nil {
		t.Fatal(err)
	}
	if err := h.q.PublishSurveyImages(ctx, store.PublishSurveyImagesParams{SurveyCode: "birds", BatchID: "zh"}); err != nil {
		t.Fatal(err)
	}
	now := int64(2)
	request := func(language, action string, revision int64, answers map[string]any) any {
		t.Helper()
		in := progressRequest{Action: action, SessionID: "00000000-0000-4000-8000-000000000001"}
		if language == "en" {
			in.SessionID = "00000000-0000-4000-8000-000000000002"
		}
		if action == "start" {
			in.Consented = optional[bool]{set: true, value: true}
		}
		if revision > 0 {
			in.Revision = optional[int64]{set: true, value: revision}
		}
		if answers != nil {
			in.RequestID = optional[string]{set: true, value: fmt.Sprintf("00000000-0000-4000-8000-%012d", revision)}
			in.Answers = optional[map[string]any]{set: true, value: answers}
		}
		move, err := in.prepare()
		if err != nil {
			t.Fatal(err)
		}
		now++
		result, err := h.transaction(ctx, func(q *store.Queries) (any, error) {
			inv, err := openInvitation(ctx, q, language, now)
			if err != nil {
				return nil, err
			}
			result, err := inv.advance(ctx, q, in, move, now)
			if step, ok := result.(surveyStep); ok && err == nil {
				err = step.grantImages(ctx, q, move.SessionHash)
			}
			return result, err
		})
		if err != nil {
			t.Fatalf("%s %s at revision %d: %v", language, action, revision, err)
		}
		return result
	}
	step := func(action string, revision int64, answers map[string]any) surveyStep {
		t.Helper()
		return request("zh", action, revision, answers).(surveyStep)
	}
	ids := func(s surveyStep) []string {
		var ids []string
		for i := range s.Page.Questions {
			ids = append(ids, s.Page.Questions[i].ID)
		}
		return ids
	}
	first := step("start", 0, nil)
	if !reflect.DeepEqual(first, step("start", 0, nil)) || !reflect.DeepEqual(first, step("resume", 0, nil)) {
		t.Fatal("start retry or resume changed the initial page")
	}
	near := map[string]any{"distance": "1"}
	visit := step("next", 1, near)
	if !visit.ConfirmDisplay || !reflect.DeepEqual(visit, step("next", 1, near)) || !reflect.DeepEqual(visit, step("resume", 0, nil)) {
		t.Fatal("replay changed the reading, order or image ticket")
	}
	shown := step("shown", 2, nil)
	if shown.ConfirmDisplay || !reflect.DeepEqual(visit.Page, shown.Page) {
		t.Fatal("display confirmation changed the page")
	}
	choices := func(s surveyStep) (map[string][]string, string) {
		options := make(map[string][]string)
		var ticket string
		for i := range s.Page.Questions {
			q := &s.Page.Questions[i]
			if q.Type != "multiple" && q.Type != "single" {
				continue
			}
			for _, opt := range q.Options {
				options[q.ID] = append(options[q.ID], opt.ID)
				if opt.Image.set {
					ticket = opt.Image.value.ID
				}
			}
		}
		return options, ticket
	}
	original, ticket := choices(visit)
	image, err := h.q.GetSurveyStepImage(ctx, store.GetSurveyStepImageParams{Ticket: ticket, NowMs: now})
	if err != nil || string(image.Data) != "bird" || ticket == imageID {
		t.Fatalf("missing or unprotected image: %v", err)
	}
	local := map[string]any{"place": "near", "direction": "south", "view.bank": "red"}
	if last := step("next", 2, local); !slices.Equal(ids(last), []string{"story", "shallow", "depth"}) {
		t.Fatalf("lost conditional last page: %+v", last)
	}
	if _, err := h.q.GetSurveyStepImage(ctx, store.GetSurveyStepImageParams{Ticket: ticket, NowMs: now}); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("ticket outlived its page: %v", err)
	}
	step("back", 3, map[string]any{"depth": "one"})
	if back := step("back", 4, local); !reflect.DeepEqual(first.Page, back.Page) {
		t.Fatal("backtracking changed the initial draw")
	}
	revised := step("next", 5, map[string]any{"distance": "5"})
	exposed, _ := choices(revised)
	original["place"] = slices.DeleteFunc(original["place"], func(id string) bool { return id == "near" })
	if !slices.Equal(ids(revised), ids(visit)) || revised.ConfirmDisplay || !reflect.DeepEqual(original, exposed) || !reflect.DeepEqual(revised, step("next", 1, near)) {
		t.Fatal("editing an earlier page or replaying an old move changed the remaining order")
	}
	if _, old := revised.Answers["place"]; old {
		t.Fatal("old option survived changing the trigger")
	}
	final := map[string]any{"direction": "north", "place": "far", "view.sky": "other", "tags": []any{"bird", "tree"}}
	if last := step("next", 6, final); len(last.Page.Questions) != 0 || len(last.Answers) != 0 {
		t.Fatalf("last page retained a previous branch: %+v", last)
	}
	empty := map[string]any{}
	result := request("zh", "submit", 7, empty).(receipt)
	if result != request("zh", "submit", 7, empty).(receipt) || result != request("zh", "resume", 0, nil).(receipt) {
		t.Fatal("submission was not idempotent")
	}
	request("en", "start", 0, nil)
	request("en", "submit", 1, empty)
	rows, err := h.q.SurveyStudyRecords(ctx, store.SurveyStudyRecordsParams{BatchID: "zh", BeforeID: sql.NullInt64{Int64: 100, Valid: true}})
	if err != nil || len(rows) != 2 {
		t.Fatalf("wrong number of submissions: %v, %v", rows, err)
	}
	answers, err := h.q.SurveyStudyAnswers(ctx, []int64{rows[0].ID, rows[1].ID})
	if err != nil {
		t.Fatal(err)
	}
	records, err := analysisRecords(d, rows, answers, false)
	if err != nil {
		t.Fatal(err)
	}
	plain, err := json.Marshal(records[0])
	if err != nil || records[0].Language != "en" || rows[0].DisplayOrder != "" || strings.Contains(string(plain), `"order"`) {
		t.Fatalf("unexpected draw for plain translation: %s, %v", plain, err)
	}
	got := records[1]
	want := &surveyOrder[string]{Pages: [][]string{ids(first), ids(revised), {}}, Options: exposed}
	if !reflect.DeepEqual(got.Order, want) || got.Score != 1 || got.Scores["direction"] != 1 || got.Fields["depth"].Status != "skipped" || got.Fields["view.sky"].Code != 97 || !slices.Equal(got.Fields["tags"].Value.([]string), []string{"tree", "bird"}) {
		t.Fatalf("wrong analysis, expected order %+v, got %+v (order %+v)", want, got, got.Order)
	}
}
