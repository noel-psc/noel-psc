package schedule

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/store"
)

var weekdayToRFC5545 = map[string]struct {
	byDay   string
	weekday time.Weekday
}{
	"mon": {byDay: "MO", weekday: time.Monday},
	"tue": {byDay: "TU", weekday: time.Tuesday},
	"wed": {byDay: "WE", weekday: time.Wednesday},
	"thu": {byDay: "TH", weekday: time.Thursday},
	"fri": {byDay: "FR", weekday: time.Friday},
	"sat": {byDay: "SA", weekday: time.Saturday},
	"sun": {byDay: "SU", weekday: time.Sunday},
}

// ExportICS renders the poll's FinalizedSlot as an RFC 5545 iCalendar payload.
func (s *Service) ExportICS(ctx context.Context, code, manageToken string) (string, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer func() { _ = tx.Rollback() }()

	poll, _, err := s.getActivePoll(ctx, store.New(tx), code, manageToken)
	if err != nil {
		return "", err
	}
	fs, err := decodeFinalizedSlot(poll.FinalizedJson)
	if err != nil {
		return "", err
	}
	if fs == nil {
		return "", newError(http.StatusConflict, "NOT_FINALIZED", "发起人尚未敲定最终时间，暂不可导出日历")
	}

	loc, err := time.LoadLocation(poll.Timezone)
	if err != nil {
		return "", fmt.Errorf("load poll timezone: %w", err)
	}

	var baseDate time.Time
	var rruleLine string

	if poll.DateMode == "specific_dates" {
		baseDate, err = time.ParseInLocation("2006-01-02", fs.DateKey, loc)
		if err != nil {
			return "", fmt.Errorf("parse finalized date: %w", err)
		}
	} else {
		spec, ok := weekdayToRFC5545[fs.DateKey]
		if !ok {
			return "", fmt.Errorf("unknown weekday key %q", fs.DateKey)
		}
		createdAt, err := time.Parse(time.RFC3339, poll.CreatedAt)
		if err != nil {
			createdAt = s.now()
		}
		localCreated := createdAt.In(loc)
		dayStart := time.Date(localCreated.Year(), localCreated.Month(), localCreated.Day(), 0, 0, 0, 0, loc)
		offset := (int(spec.weekday) - int(dayStart.Weekday()) + 7) % 7
		baseDate = dayStart.AddDate(0, 0, offset)
		rruleLine = "RRULE:FREQ=WEEKLY;BYDAY=" + spec.byDay
	}

	y, m, d := baseDate.Date()
	startLocal := time.Date(y, m, d, fs.StartMinute/60, fs.StartMinute%60, 0, 0, loc)
	endLocal := time.Date(y, m, d, fs.EndMinute/60, fs.EndMinute%60, 0, 0, loc)

	descParts := []string{}
	if poll.Description != "" {
		descParts = append(descParts, poll.Description)
	}
	if fs.Note != "" {
		descParts = append(descParts, "敲定备注："+fs.Note)
	}
	descParts = append(descParts, "来自 noel-psc.cn 约时间助理")

	lines := []string{
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//noel-psc.cn//Schedule Poll//ZH",
		"CALSCALE:GREGORIAN",
		"METHOD:PUBLISH",
		"BEGIN:VEVENT",
		"UID:schedule-" + poll.Code + "@noel-psc.cn",
		"DTSTAMP:" + s.now().UTC().Format("20060102T150405Z"),
		"DTSTART:" + startLocal.UTC().Format("20060102T150405Z"),
		"DTEND:" + endLocal.UTC().Format("20060102T150405Z"),
		"SUMMARY:" + escapeICSText(poll.Title),
		"DESCRIPTION:" + escapeICSText(strings.Join(descParts, "\n")),
	}
	if rruleLine != "" {
		lines = append(lines, rruleLine)
	}
	lines = append(lines, "END:VEVENT", "END:VCALENDAR", "")

	return strings.Join(lines, "\r\n"), nil
}

func escapeICSText(raw string) string {
	r := strings.NewReplacer(
		`\`, `\\`,
		`;`, `\;`,
		`,`, `\,`,
		"\r\n", `\n`,
		"\r", `\n`,
		"\n", `\n`,
	)
	return r.Replace(raw)
}
