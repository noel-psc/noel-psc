package draw

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/db"
)

func newTestService(t *testing.T) *Service {
	t.Helper()
	sqlDB, err := db.Open(context.Background(), ":memory:")
	if err != nil {
		t.Fatalf("open test db: %v", err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	return NewService(sqlDB)
}

func assertDomainStatus(t *testing.T, err error, wantStatus int, wantCode string) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected error %d/%s, got nil", wantStatus, wantCode)
	}
	var de *DomainError
	if !errors.As(err, &de) {
		t.Fatalf("expected DomainError, got %T: %v", err, err)
	}
	if de.Status != wantStatus || de.Code != wantCode {
		t.Fatalf("got %d/%s, want %d/%s (%s)", de.Status, de.Code, wantStatus, wantCode, de.Message)
	}
}

func assertAccessStatus(t *testing.T, err error, status int, code string) {
	t.Helper()
	var ae *access.Error
	if !errors.As(err, &ae) || ae.Status != status || ae.Code != code {
		t.Fatalf("expected access error %d/%s, got %v", status, code, err)
	}
}

func TestCreateRoomDeduplicatesAndIssuesManageToken(t *testing.T) {
	ctx := context.Background()
	svc := newTestService(t)

	res, err := svc.CreateRoom(ctx, CreateRoomRequest{
		Title:         "  周五评审抽签  ",
		AllowSelfJoin: true,
		Candidates:    []string{"Alice", " alice ", "Bob", "", "Carol"},
	})
	if err != nil {
		t.Fatalf("CreateRoom failed: %v", err)
	}
	if len(res.Room.Code) != 10 {
		t.Fatalf("expected 10-char code, got %q", res.Room.Code)
	}
	if res.ManageToken == "" {
		t.Fatal("expected non-empty ManageToken")
	}
	if !res.Room.CanManage {
		t.Fatal("expected creator response canManage=true")
	}
	if len(res.Room.Candidates) != 3 {
		t.Fatalf("expected 3 deduplicated candidates, got %d", len(res.Room.Candidates))
	}

	publicView, err := svc.GetRoom(ctx, res.Room.Code, "")
	if err != nil {
		t.Fatalf("GetRoom failed: %v", err)
	}
	if publicView.CanManage {
		t.Fatal("expected public view canManage=false")
	}
}

func TestRoomCreationWithoutWorkspaceSessionRollsBack(t *testing.T) {
	svc := newTestService(t)
	_, err := svc.CreateRoom(context.Background(), CreateRoomRequest{
		Title: "工作台抽签", Candidates: []string{"A"},
		Access: &access.Options{Mode: "private", Workspace: true},
	})
	assertAccessStatus(t, err, http.StatusUnauthorized, "WORKSPACE_LOCKED")
	var count int
	if err := svc.db.QueryRow(`SELECT (SELECT count(*) FROM draw_rooms) + (SELECT count(*) FROM draw_candidates) + (SELECT count(*) FROM item_access)`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("failed workspace creation left %d rows: %v", count, err)
	}
}

func TestPasswordRoomRequiresAccessBeforeSelfJoin(t *testing.T) {
	ctx := context.Background()
	svc := newTestService(t)
	created, err := svc.CreateRoom(ctx, CreateRoomRequest{
		Title: "抽签", AllowSelfJoin: true,
		Access: &access.Options{Mode: "password", Passphrase: "test-room-passphrase"},
	})
	if err != nil {
		t.Fatal(err)
	}
	code := created.Room.Code
	_, err = svc.GetRoom(ctx, code, "")
	assertAccessStatus(t, err, http.StatusUnauthorized, "PASSWORD_REQUIRED")
	_, err = svc.AddCandidates(ctx, code, "", AddCandidatesRequest{Names: []string{"A"}})
	assertAccessStatus(t, err, http.StatusUnauthorized, "PASSWORD_REQUIRED")
	room, err := svc.GetRoom(ctx, code, created.ManageToken)
	if err != nil || !room.CanManage || len(room.Candidates) != 0 {
		t.Fatalf("manager view after rejected join: %+v, err=%v", room, err)
	}
}

func TestSelfJoinLockAndCapabilityAuth(t *testing.T) {
	ctx := context.Background()
	svc := newTestService(t)

	created, err := svc.CreateRoom(ctx, CreateRoomRequest{
		Title:         "团队报名",
		AllowSelfJoin: true,
		Candidates:    []string{"Noel"},
	})
	if err != nil {
		t.Fatalf("CreateRoom failed: %v", err)
	}

	// A bad management link cannot silently fall back to a public read or join.
	_, err = svc.GetRoom(ctx, created.Room.Code, "wrong-token")
	assertAccessStatus(t, err, http.StatusForbidden, "INVALID_MANAGER")
	_, err = svc.AddCandidates(ctx, created.Room.Code, "wrong-token", AddCandidatesRequest{Names: []string{"Mina"}})
	assertAccessStatus(t, err, http.StatusForbidden, "INVALID_MANAGER")

	// Self-join 1 person succeeds without manage token
	added, err := svc.AddCandidates(ctx, created.Room.Code, "", AddCandidatesRequest{Names: []string{"Mina"}})
	if err != nil {
		t.Fatalf("self-join failed: %v", err)
	}
	if added.AddedCount != 1 || added.SkippedDuplicates != 0 {
		t.Fatalf("unexpected add counts: %+v", added)
	}

	// Batch self-join without token rejected
	_, err = svc.AddCandidates(ctx, created.Room.Code, "", AddCandidatesRequest{Names: []string{"A", "B"}})
	assertAccessStatus(t, err, http.StatusUnauthorized, "MANAGE_TOKEN_REQUIRED")

	// Only managers may lock the candidate list.
	locked := true
	_, err = svc.UpdateRoom(ctx, created.Room.Code, "", UpdateRoomRequest{CandidatesLocked: &locked})
	assertAccessStatus(t, err, http.StatusUnauthorized, "MANAGE_TOKEN_REQUIRED")

	_, err = svc.UpdateRoom(ctx, created.Room.Code, "wrong-token", UpdateRoomRequest{CandidatesLocked: &locked})
	assertAccessStatus(t, err, http.StatusForbidden, "INVALID_MANAGER")

	_, err = svc.UpdateRoom(ctx, created.Room.Code, created.ManageToken, UpdateRoomRequest{CandidatesLocked: &locked})
	if err != nil {
		t.Fatalf("lock failed: %v", err)
	}

	// Self-join blocked after lock
	_, err = svc.AddCandidates(ctx, created.Room.Code, "", AddCandidatesRequest{Names: []string{"Dave"}})
	assertDomainStatus(t, err, http.StatusForbidden, "SELF_JOIN_DISABLED")

	// Manager batch import bypasses self-join lock and deduplicates
	batch, err := svc.AddCandidates(ctx, created.Room.Code, created.ManageToken, AddCandidatesRequest{
		Names: []string{"noel", "Dave", "Eve"},
	})
	if err != nil {
		t.Fatalf("manager batch add failed: %v", err)
	}
	if batch.AddedCount != 2 || batch.SkippedDuplicates != 1 {
		t.Fatalf("unexpected batch result: %+v", batch)
	}
}

func TestDrawModesWithoutReplacementResetAndArchive(t *testing.T) {
	ctx := context.Background()
	svc := newTestService(t)

	created, err := svc.CreateRoom(ctx, CreateRoomRequest{
		Title:         "分组与连抽",
		AllowSelfJoin: false,
		Candidates:    []string{"A", "B", "C", "D", "E"},
	})
	if err != nil {
		t.Fatalf("CreateRoom failed: %v", err)
	}

	// Pick 3 without replacement
	count3 := 3
	r1, err := svc.ExecuteRound(ctx, created.Room.Code, created.ManageToken, ExecuteRoundRequest{
		Mode:  "pick",
		Count: &count3,
	})
	if err != nil {
		t.Fatalf("round 1 failed: %v", err)
	}
	if len(r1.Round.Result.Winners) != 3 || len(r1.Round.DigestSHA256) != 64 || r1.Round.PoolSize != 5 {
		t.Fatalf("unexpected round 1: %+v", r1.Round)
	}

	// Picking 3 more should fail (only 2 left)
	_, err = svc.ExecuteRound(ctx, created.Room.Code, created.ManageToken, ExecuteRoundRequest{
		Mode:  "pick",
		Count: &count3,
	})
	assertDomainStatus(t, err, http.StatusConflict, "POOL_EXHAUSTED")

	// Picking remaining 2 succeeds
	count2 := 2
	r2, err := svc.ExecuteRound(ctx, created.Room.Code, created.ManageToken, ExecuteRoundRequest{
		Mode:  "pick",
		Count: &count2,
	})
	if err != nil {
		t.Fatalf("round 2 failed: %v", err)
	}
	if r2.Round.PoolSize != 2 || r2.Round.RoundNumber != 2 {
		t.Fatalf("unexpected round 2: %+v", r2.Round)
	}

	// Ensure disjoint winners across rounds 1 and 2
	seen := map[string]bool{}
	for _, w := range r1.Round.Result.Winners {
		seen[w] = true
	}
	for _, w := range r2.Round.Result.Winners {
		if seen[w] {
			t.Fatalf("duplicate winner %q across without-replacement rounds", w)
		}
		seen[w] = true
	}
	if len(seen) != 5 {
		t.Fatalf("expected all 5 candidates drawn, got %d", len(seen))
	}

	// Group into 2 groups -> sizes 3 and 2
	r3, err := svc.ExecuteRound(ctx, created.Room.Code, created.ManageToken, ExecuteRoundRequest{
		Mode:    "group",
		GroupBy: "group_count",
		Count:   &count2,
	})
	if err != nil {
		t.Fatalf("group round failed: %v", err)
	}
	if len(r3.Round.Result.Groups) != 2 || len(r3.Round.Result.Groups[0])+len(r3.Round.Result.Groups[1]) != 5 {
		t.Fatalf("unexpected groups: %+v", r3.Round.Result.Groups)
	}

	// Order mode
	r4, err := svc.ExecuteRound(ctx, created.Room.Code, created.ManageToken, ExecuteRoundRequest{
		Mode: "order",
	})
	if err != nil {
		t.Fatalf("order round failed: %v", err)
	}
	if len(r4.Round.Result.Order) != 5 {
		t.Fatalf("unexpected order length: %d", len(r4.Round.Result.Order))
	}

	// Reset pool makes all 5 eligible again
	resetRoom, err := svc.ResetPool(ctx, created.Room.Code, created.ManageToken)
	if err != nil {
		t.Fatalf("reset pool failed: %v", err)
	}
	for _, c := range resetRoom.Candidates {
		if c.DrawnCount != 0 {
			t.Fatalf("expected drawnCount 0 after reset, got %d for %s", c.DrawnCount, c.Name)
		}
	}

	// Archive freezes mutations
	archived := true
	if _, err := svc.UpdateRoom(ctx, created.Room.Code, created.ManageToken, UpdateRoomRequest{Archived: &archived}); err != nil {
		t.Fatalf("archive failed: %v", err)
	}
	_, err = svc.ExecuteRound(ctx, created.Room.Code, created.ManageToken, ExecuteRoundRequest{Mode: "order"})
	assertDomainStatus(t, err, http.StatusConflict, "ROOM_ARCHIVED")
	archived = false
	_, err = svc.UpdateRoom(ctx, created.Room.Code, created.ManageToken, UpdateRoomRequest{Archived: &archived})
	assertDomainStatus(t, err, http.StatusConflict, "ROOM_ARCHIVED")
}

func TestRoomCapacityAndTTLExpiry(t *testing.T) {
	ctx := context.Background()
	svc := newTestService(t)

	current := time.Date(2026, 12, 15, 12, 0, 0, 0, time.UTC)
	svc.now = func() time.Time { return current }

	names := make([]string, 200)
	for i := range names {
		names[i] = fmt.Sprintf("User-%03d", i)
	}
	created, err := svc.CreateRoom(ctx, CreateRoomRequest{
		Title:         "满员房间",
		AllowSelfJoin: true,
		Candidates:    names,
	})
	if err != nil {
		t.Fatalf("create max room failed: %v", err)
	}

	_, err = svc.AddCandidates(ctx, created.Room.Code, "", AddCandidatesRequest{Names: []string{"Overflow"}})
	assertDomainStatus(t, err, http.StatusConflict, "CAPACITY_EXCEEDED")

	// Advance past 30-day TTL
	current = current.Add(31 * 24 * time.Hour)
	_, err = svc.GetRoom(ctx, created.Room.Code, "")
	assertDomainStatus(t, err, http.StatusNotFound, "ROOM_NOT_FOUND")

	deleted, err := svc.DeleteExpired(ctx)
	if err != nil || deleted != 1 {
		t.Fatalf("expected 1 deleted room, got %d (err=%v)", deleted, err)
	}
}
