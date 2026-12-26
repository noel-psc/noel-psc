package gantt_test

import (
	"database/sql"
	"errors"
	"strconv"
	"strings"
	"testing"

	"github.com/noel-psc/noel-psc/server/internal/db"
	"github.com/noel-psc/noel-psc/server/internal/gantt"
	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

func newService(t *testing.T) (*gantt.Service, *sql.DB) {
	t.Helper()
	database, err := db.Open(t.Context(), ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = database.Close() })
	return gantt.NewService(database), database
}

func TestBoardLimits(t *testing.T) {
	svc, _ := newService(t)
	title := strings.Repeat("字", 80)
	note := strings.Repeat("字", 500)
	owner := strings.Repeat("字", 60)
	deliverable := strings.Repeat("字", 300)
	milestone := false
	tasks := make([]gantt.Task, 100)
	for i := range tasks {
		tasks[i] = gantt.Task{
			ID: strconv.Itoa(i), Task: title, Owner: &owner, Deliverable: &deliverable,
			Start: "2027-01-01", End: "2027-01-01", Status: "pending", Milestone: &milestone, DependsOn: []string{},
		}
	}
	for i := range 99 {
		tasks[99].DependsOn = append(tasks[99].DependsOn, tasks[i].ID)
	}
	tasks[99].Start, tasks[99].End = "2027-06-29", "2027-06-29"
	valid := gantt.BoardData{Title: title, Note: &note, Tasks: tasks}
	create := func(data gantt.BoardData) error {
		_, err := svc.CreateBoard(t.Context(), gantt.CreateBoardRequest{Data: data, Passphrase: "虚构测试查看口令"})
		return err
	}
	if err := create(valid); err != nil {
		t.Fatalf("100 tasks, 99 dependencies, 180 inclusive days: %v", err)
	}
	for _, tc := range []struct {
		name   string
		change func(*gantt.BoardData)
	}{
		{"blank title", func(b *gantt.BoardData) { b.Title = "\t " }},
		{"title", func(b *gantt.BoardData) { b.Title += "字" }},
		{"note", func(b *gantt.BoardData) { b.Note = new(note + "字") }},
		{"task", func(b *gantt.BoardData) { b.Tasks[0].Task += "字" }},
		{"owner", func(b *gantt.BoardData) { b.Tasks[0].Owner = new(owner + "字") }},
		{"deliverable", func(b *gantt.BoardData) { b.Tasks[0].Deliverable = new(deliverable + "字") }},
		{"181 inclusive days", func(b *gantt.BoardData) { b.Tasks[99].End = "2027-06-30" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			data := valid
			data.Tasks = append([]gantt.Task(nil), tasks...)
			tc.change(&data)
			var domain *gantt.DomainError
			if err := create(data); !errors.As(err, &domain) || domain.Status != 400 {
				t.Fatalf("expected validation error, got %v", err)
			}
		})
	}
}

func TestCredentialStorage(t *testing.T) {
	svc, database := newService(t)
	q := store.New(database)
	ctx := t.Context()
	req := gantt.CreateBoardRequest{
		Data:       gantt.BoardData{Title: "虚构活动", Note: new(""), Tasks: []gantt.Task{}},
		Passphrase: "请勿使用此测试口令",
	}
	var firstHash string
	for range 2 {
		created, err := svc.CreateBoard(ctx, req)
		if err != nil {
			t.Fatal(err)
		}
		row, err := q.GetGanttBoard(ctx, store.GetGanttBoardParams{Code: created.Board.Code})
		if err != nil {
			t.Fatal(err)
		}
		if !httpx.VerifyToken(created.ManageToken, row.ManageTokenHash) || strings.Contains(row.DataJson, created.ManageToken) {
			t.Fatal("manager credential was not stored as a separate digest")
		}
		if firstHash == row.PassphraseHash || strings.Contains(row.PassphraseHash, req.Passphrase) || strings.Contains(row.DataJson, req.Passphrase) {
			t.Fatal("identical passphrases must produce distinct, non-plaintext records")
		}
		firstHash = row.PassphraseHash
		_, token, err := svc.Unlock(ctx, row.Code, "192.0.2.1", req.Passphrase)
		if err != nil {
			t.Fatal(err)
		}
		var stored string
		if err := database.QueryRow(`SELECT token_hash FROM gantt_sessions WHERE code = ?`, row.Code).Scan(&stored); err != nil || !httpx.VerifyToken(token, stored) {
			t.Fatal("session credential was not stored as a digest")
		}
	}
}
