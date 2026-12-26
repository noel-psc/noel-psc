package schedule

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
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

func TestPollCreationWithoutWorkspaceSessionRollsBack(t *testing.T) {
	svc := newTestService(t)
	_, err := svc.CreatePoll(context.Background(), CreatePollRequest{
		Title: "工作台活动", DateMode: "weekdays", Dates: []string{"mon"},
		StartMinute: 600, EndMinute: 660, SlotMinutes: 30, Timezone: "UTC",
		Access: &access.Options{Mode: "private", Workspace: true},
	})
	assertAccessStatus(t, err, http.StatusUnauthorized, "WORKSPACE_LOCKED")
	var count int
	if err := svc.db.QueryRow(`SELECT (SELECT count(*) FROM schedule_polls) + (SELECT count(*) FROM item_access)`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("failed workspace creation left %d rows: %v", count, err)
	}
}

func TestCreatePollGranularitiesAndGridCap(t *testing.T) {
	ctx := context.Background()
	svc := newTestService(t)

	for _, slot := range []int{15, 30, 60} {
		res, err := svc.CreatePoll(ctx, CreatePollRequest{
			Title:       "评审会",
			DateMode:    "specific_dates",
			Dates:       []string{"2026-12-18", "2026-12-16"},
			StartMinute: 9 * 60,
			EndMinute:   12 * 60,
			SlotMinutes: slot,
			Timezone:    "Asia/Shanghai",
		})
		if err != nil {
			t.Fatalf("slotMinutes=%d failed: %v", slot, err)
		}
		if res.Poll.Dates[0] != "2026-12-16" || res.Poll.Dates[1] != "2026-12-18" {
			t.Fatalf("dates not sorted canonically: %v", res.Poll.Dates)
		}
	}

	// Reject unsupported granularity (e.g., 10 min)
	_, err := svc.CreatePoll(ctx, CreatePollRequest{
		Title:       "太细",
		DateMode:    "weekdays",
		Dates:       []string{"mon"},
		StartMinute: 9 * 60,
		EndMinute:   10 * 60,
		SlotMinutes: 10,
		Timezone:    "Asia/Shanghai",
	})
	assertDomainStatus(t, err, http.StatusBadRequest, "INVALID_SLOT_MINUTES")

	// Reject > 672 grid cells (14 days * 16 hours * 4 slots/h = 896)
	manyDates := make([]string, 14)
	for i := range manyDates {
		manyDates[i] = time.Date(2026, 12, 16+i, 0, 0, 0, 0, time.UTC).Format("2006-01-02")
	}
	_, err = svc.CreatePoll(ctx, CreatePollRequest{
		Title:       "超大网格",
		DateMode:    "specific_dates",
		Dates:       manyDates,
		StartMinute: 8 * 60,
		EndMinute:   24 * 60,
		SlotMinutes: 15,
		Timezone:    "Asia/Shanghai",
	})
	assertDomainStatus(t, err, http.StatusBadRequest, "GRID_TOO_LARGE")

	// Reject invalid IANA timezone
	_, err = svc.CreatePoll(ctx, CreatePollRequest{
		Title:       "无效时区",
		DateMode:    "weekdays",
		Dates:       []string{"fri", "mon"},
		StartMinute: 10 * 60,
		EndMinute:   12 * 60,
		SlotMinutes: 30,
		Timezone:    "Mars/Olympus",
	})
	assertDomainStatus(t, err, http.StatusBadRequest, "INVALID_TIMEZONE")
}

func TestParticipantOverwriteProtectionAndRecommendations(t *testing.T) {
	ctx := context.Background()
	svc := newTestService(t)

	created, err := svc.CreatePoll(ctx, CreatePollRequest{
		Title:       "周会定档",
		DateMode:    "specific_dates",
		Dates:       []string{"2026-12-16", "2026-12-17"},
		StartMinute: 19 * 60,
		EndMinute:   21 * 60,
		SlotMinutes: 15,
		Timezone:    "Asia/Shanghai",
	})
	if err != nil {
		t.Fatalf("CreatePoll failed: %v", err)
	}
	code := created.Poll.Code

	// Alice submits -> 201 + participantToken
	aliceRes, err := svc.UpsertResponse(ctx, code, "", "", UpsertResponseRequest{
		Name: "Alice",
		Slots: []AvailabilityEntry{
			{DateKey: "2026-12-16", MinuteOfDay: 19 * 60, Status: "available"},
			{DateKey: "2026-12-16", MinuteOfDay: 19*60 + 15, Status: "available"},
			{DateKey: "2026-12-17", MinuteOfDay: 20 * 60, Status: "maybe"},
		},
	})
	if err != nil {
		t.Fatalf("Alice submit failed: %v", err)
	}
	if !aliceRes.Created || aliceRes.ParticipantToken == "" || !aliceRes.Participant.IsSelf {
		t.Fatalf("unexpected Alice response: %+v", aliceRes)
	}

	// An invalid management link takes precedence even over a valid participant token.
	_, err = svc.GetPoll(ctx, code, "wrong-token", aliceRes.ParticipantToken)
	assertAccessStatus(t, err, http.StatusForbidden, "INVALID_MANAGER")
	_, err = svc.UpsertResponse(ctx, code, aliceRes.ParticipantToken, "wrong-token", UpsertResponseRequest{Name: "Alice"})
	assertAccessStatus(t, err, http.StatusForbidden, "INVALID_MANAGER")
	_, err = svc.DeleteParticipant(ctx, code, "wrong-token", aliceRes.ParticipantToken, aliceRes.Participant.ID)
	assertAccessStatus(t, err, http.StatusForbidden, "INVALID_MANAGER")

	// Stranger tries to overwrite "alice" without token -> 409
	_, err = svc.UpsertResponse(ctx, code, "", "", UpsertResponseRequest{
		Name: " alice ",
		Slots: []AvailabilityEntry{
			{DateKey: "2026-12-17", MinuteOfDay: 19 * 60, Status: "available"},
		},
	})
	assertDomainStatus(t, err, http.StatusConflict, "PARTICIPANT_NAME_TAKEN")

	// Alice updates using her participantToken -> 200
	aliceUpdate, err := svc.UpsertResponse(ctx, code, aliceRes.ParticipantToken, "", UpsertResponseRequest{
		Name: "Alice",
		Slots: []AvailabilityEntry{
			{DateKey: "2026-12-16", MinuteOfDay: 19 * 60, Status: "available"},
			{DateKey: "2026-12-16", MinuteOfDay: 19*60 + 15, Status: "available"},
			{DateKey: "2026-12-16", MinuteOfDay: 19*60 + 30, Status: "maybe"},
		},
	})
	if err != nil || aliceUpdate.Created || aliceUpdate.ParticipantToken != "" {
		t.Fatalf("unexpected Alice update: %+v (err=%v)", aliceUpdate, err)
	}

	// Bob submits
	bobRes, err := svc.UpsertResponse(ctx, code, "", "", UpsertResponseRequest{
		Name: "Bob",
		Slots: []AvailabilityEntry{
			{DateKey: "2026-12-16", MinuteOfDay: 19 * 60, Status: "available"},
			{DateKey: "2026-12-16", MinuteOfDay: 19*60 + 15, Status: "available"},
			{DateKey: "2026-12-16", MinuteOfDay: 19*60 + 30, Status: "available"},
		},
	})
	if err != nil {
		t.Fatalf("Bob submit failed: %v", err)
	}

	// Verify Top 1 recommended window merges 19:00..19:30 allAvailable=true
	if len(bobRes.Poll.RecommendedWindows) < 2 {
		t.Fatalf("expected >= 2 merged windows, got %+v", bobRes.Poll.RecommendedWindows)
	}
	top := bobRes.Poll.RecommendedWindows[0]
	if top.DateKey != "2026-12-16" || top.StartMinute != 19*60 || top.EndMinute != 19*60+30 || !top.AllAvailable || top.AvailableCount != 2 {
		t.Fatalf("unexpected top recommendation: %+v", top)
	}
	second := bobRes.Poll.RecommendedWindows[1]
	if second.StartMinute != 19*60+30 || second.EndMinute != 19*60+45 || second.AvailableCount != 1 || second.MaybeCount != 1 {
		t.Fatalf("unexpected second recommendation: %+v", second)
	}

	// Delete participant requires matching token or manage token
	_, err = svc.DeleteParticipant(ctx, code, "", "wrong-token", bobRes.Participant.ID)
	assertDomainStatus(t, err, http.StatusForbidden, "FORBIDDEN")

	afterDel, err := svc.DeleteParticipant(ctx, code, created.ManageToken, "", bobRes.Participant.ID)
	if err != nil {
		t.Fatalf("manager delete participant failed: %v", err)
	}
	if len(afterDel.Participants) != 1 {
		t.Fatalf("expected 1 participant left, got %d", len(afterDel.Participants))
	}
	remaining, err := svc.DeleteParticipant(ctx, code, "", aliceRes.ParticipantToken, aliceRes.Participant.ID)
	if err != nil || remaining.CanManage || len(remaining.Participants) != 0 {
		t.Fatalf("participant could not remove own response: %+v, err=%v", remaining, err)
	}
}

func TestParticipantTokenCannotUnlockPasswordPoll(t *testing.T) {
	ctx := context.Background()
	svc := newTestService(t)
	created, err := svc.CreatePoll(ctx, CreatePollRequest{
		Title: "小组讨论", DateMode: "weekdays", Dates: []string{"mon"},
		StartMinute: 600, EndMinute: 660, SlotMinutes: 30, Timezone: "UTC",
		Access: &access.Options{Mode: "password", Passphrase: "test-poll-passphrase"},
	})
	if err != nil {
		t.Fatal(err)
	}
	code := created.Poll.Code
	_, err = svc.ExportICS(ctx, code, "")
	assertAccessStatus(t, err, http.StatusUnauthorized, "PASSWORD_REQUIRED")
	response, err := svc.UpsertResponse(ctx, code, "", created.ManageToken, UpsertResponseRequest{
		Name: "A", Slots: []AvailabilityEntry{{DateKey: "mon", MinuteOfDay: 600, Status: "available"}},
	})
	if err != nil || !response.Poll.CanManage || response.ParticipantToken == "" {
		t.Fatalf("manager submission failed: %v", err)
	}
	token := response.ParticipantToken
	_, err = svc.GetPoll(ctx, code, "", token)
	assertAccessStatus(t, err, http.StatusUnauthorized, "PASSWORD_REQUIRED")
	_, err = svc.UpsertResponse(ctx, code, token, "", UpsertResponseRequest{Name: "A"})
	assertAccessStatus(t, err, http.StatusUnauthorized, "PASSWORD_REQUIRED")
	_, err = svc.DeleteParticipant(ctx, code, "", token, response.Participant.ID)
	assertAccessStatus(t, err, http.StatusUnauthorized, "PASSWORD_REQUIRED")

	var patch UpdatePollRequest
	patch.FinalizedSlot.Set = true
	patch.FinalizedSlot.Value = FinalizedSlot{DateKey: "mon", StartMinute: 600, EndMinute: 630}
	updated, err := svc.UpdatePoll(ctx, code, created.ManageToken, patch)
	if err != nil || len(updated.Participants) != 1 || len(updated.Participants[0].Slots) != 1 {
		t.Fatalf("responses after rejected edits: %+v, err=%v", updated.Participants, err)
	}
	_, err = svc.ExportICS(ctx, code, "")
	assertAccessStatus(t, err, http.StatusUnauthorized, "PASSWORD_REQUIRED")
	ics, err := svc.ExportICS(ctx, code, created.ManageToken)
	if err != nil || !strings.Contains(ics, "SUMMARY:小组讨论") {
		t.Fatalf("manager calendar export failed: %v", err)
	}
}

func TestFinalizeClearAndExportICS(t *testing.T) {
	ctx := context.Background()
	svc := newTestService(t)
	svc.now = func() time.Time {
		return time.Date(2026, 12, 15, 10, 0, 0, 0, time.UTC)
	}

	created, err := svc.CreatePoll(ctx, CreatePollRequest{
		Title:       "软件评审, 线上;第一期",
		Description: "Line1\nLine2",
		DateMode:    "specific_dates",
		Dates:       []string{"2026-12-16"},
		StartMinute: 19 * 60,
		EndMinute:   21 * 60,
		SlotMinutes: 30,
		Timezone:    "Asia/Shanghai",
	})
	if err != nil {
		t.Fatalf("CreatePoll failed: %v", err)
	}

	// Unfinalized ICS returns 409
	_, err = svc.ExportICS(ctx, created.Poll.Code, "")
	assertDomainStatus(t, err, http.StatusConflict, "NOT_FINALIZED")

	// Finalize 19:00-20:00 Asia/Shanghai => 11:00Z-12:00Z UTC
	var patchReq UpdatePollRequest
	if err := json.Unmarshal([]byte(`{"finalizedSlot":{"dateKey":"2026-12-16","startMinute":1140,"endMinute":1200,"note":"腾讯会议"}}`), &patchReq); err != nil {
		t.Fatalf("unmarshal patch: %v", err)
	}
	_, err = svc.UpdatePoll(ctx, created.Poll.Code, "", patchReq)
	assertAccessStatus(t, err, http.StatusUnauthorized, "MANAGE_TOKEN_REQUIRED")
	_, err = svc.UpdatePoll(ctx, created.Poll.Code, "wrong-token", patchReq)
	assertAccessStatus(t, err, http.StatusForbidden, "INVALID_MANAGER")
	updated, err := svc.UpdatePoll(ctx, created.Poll.Code, created.ManageToken, patchReq)
	if err != nil || updated.FinalizedSlot == nil {
		t.Fatalf("finalize failed: %v", err)
	}

	_, err = svc.ExportICS(ctx, created.Poll.Code, "wrong-token")
	assertAccessStatus(t, err, http.StatusForbidden, "INVALID_MANAGER")
	ics, err := svc.ExportICS(ctx, created.Poll.Code, "")
	if err != nil {
		t.Fatalf("ExportICS failed: %v", err)
	}
	for _, needle := range []string{
		"BEGIN:VCALENDAR\r\n",
		"DTSTART:20261216T110000Z\r\n",
		"DTEND:20261216T120000Z\r\n",
		`SUMMARY:软件评审\, 线上\;第一期`,
		`Line1\nLine2\n敲定备注：腾讯会议`,
	} {
		if !strings.Contains(ics, needle) {
			t.Fatalf("ICS missing %q:\n%s", needle, ics)
		}
	}

	// Explicit null clears finalizedSlot
	var clearReq UpdatePollRequest
	if err := json.Unmarshal([]byte(`{"finalizedSlot":null}`), &clearReq); err != nil {
		t.Fatalf("unmarshal clear: %v", err)
	}
	cleared, err := svc.UpdatePoll(ctx, created.Poll.Code, created.ManageToken, clearReq)
	if err != nil {
		t.Fatalf("clear finalize failed: %v", err)
	}
	if cleared.FinalizedSlot != nil {
		t.Fatalf("expected nil FinalizedSlot, got %+v", cleared.FinalizedSlot)
	}

	// Weekdays mode emits RRULE
	weekly, err := svc.CreatePoll(ctx, CreatePollRequest{
		Title:       "每周站会",
		DateMode:    "weekdays",
		Dates:       []string{"wed", "mon"},
		StartMinute: 10 * 60,
		EndMinute:   11 * 60,
		SlotMinutes: 30,
		Timezone:    "Asia/Shanghai",
	})
	if err != nil {
		t.Fatalf("create weekly poll failed: %v", err)
	}
	var weeklyPatch UpdatePollRequest
	_ = json.Unmarshal([]byte(`{"finalizedSlot":{"dateKey":"wed","startMinute":600,"endMinute":630}}`), &weeklyPatch)
	if _, err := svc.UpdatePoll(ctx, weekly.Poll.Code, weekly.ManageToken, weeklyPatch); err != nil {
		t.Fatalf("finalize weekly failed: %v", err)
	}
	archived := true
	if _, err := svc.UpdatePoll(ctx, weekly.Poll.Code, weekly.ManageToken, UpdatePollRequest{Archived: &archived}); err != nil {
		t.Fatalf("archive weekly poll: %v", err)
	}
	_, err = svc.UpdatePoll(ctx, weekly.Poll.Code, weekly.ManageToken, clearReq)
	assertDomainStatus(t, err, http.StatusConflict, "POLL_ARCHIVED")
	weeklyICS, err := svc.ExportICS(ctx, weekly.Poll.Code, "")
	if err != nil {
		t.Fatalf("weekly ICS failed: %v", err)
	}
	if !strings.Contains(weeklyICS, "RRULE:FREQ=WEEKLY;BYDAY=WE\r\n") {
		t.Fatalf("weekly ICS missing RRULE:\n%s", weeklyICS)
	}
}
