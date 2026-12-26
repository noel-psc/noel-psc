package schedule

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

const (
	MaxTitleRunes        = 80
	MaxDescriptionRunes  = 500
	MaxParticipantRunes  = 40
	MaxDatesPerPoll      = 14
	MaxGridCells         = 672
	MaxParticipants      = 100
	MaxFinalizedNoteRune = 200
	ActiveTTL            = 30 * 24 * time.Hour
	LongTTL              = 90 * 24 * time.Hour
)

var weekdayOrder = map[string]int{
	"mon": 1,
	"tue": 2,
	"wed": 3,
	"thu": 4,
	"fri": 5,
	"sat": 6,
	"sun": 7,
}

// DomainError maps schedule validation, auth, and conflict failures to HTTP status codes.
type DomainError struct {
	Status  int
	Code    string
	Message string
}

func (e *DomainError) Error() string {
	return fmt.Sprintf("%s: %s", e.Code, e.Message)
}

func newError(status int, code, message string) error {
	return &DomainError{Status: status, Code: code, Message: message}
}

// CreatePollRequest matches OpenAPI CreateSchedulePollRequest.
type CreatePollRequest struct {
	Access      *access.Options `json:"access"`
	Title       string          `json:"title"`
	Description string          `json:"description"`
	DateMode    string          `json:"dateMode"`
	Dates       []string        `json:"dates"`
	StartMinute int             `json:"startMinute"`
	EndMinute   int             `json:"endMinute"`
	SlotMinutes int             `json:"slotMinutes"`
	Timezone    string          `json:"timezone"`
}

// CreatePollResponse matches OpenAPI CreateSchedulePollResponse.
type CreatePollResponse struct {
	Poll        Poll   `json:"poll"`
	ManageToken string `json:"manageToken,omitempty"`
}

// UpdatePollRequest matches OpenAPI UpdateSchedulePollRequest.
type UpdatePollRequest struct {
	Title         *string                               `json:"title"`
	Description   *string                               `json:"description"`
	FinalizedSlot httpx.OptionalNullable[FinalizedSlot] `json:"finalizedSlot"`
	Archived      *bool                                 `json:"archived"`
}

// AvailabilityEntry matches OpenAPI AvailabilityEntry.
type AvailabilityEntry struct {
	DateKey     string `json:"dateKey"`
	MinuteOfDay int    `json:"minuteOfDay"`
	Status      string `json:"status"`
}

// UpsertResponseRequest matches OpenAPI UpsertScheduleResponseRequest.
type UpsertResponseRequest struct {
	Name  string              `json:"name"`
	Slots []AvailabilityEntry `json:"slots"`
}

// UpsertResponseResult matches OpenAPI UpsertScheduleResponseResult.
type UpsertResponseResult struct {
	Participant      Participant `json:"participant"`
	ParticipantToken string      `json:"participantToken,omitempty"`
	Poll             Poll        `json:"poll"`
	Created          bool        `json:"-"`
}

// Participant matches OpenAPI ScheduleParticipant.
type Participant struct {
	ID        int64               `json:"id"`
	Name      string              `json:"name"`
	IsSelf    bool                `json:"isSelf"`
	Slots     []AvailabilityEntry `json:"slots"`
	UpdatedAt string              `json:"updatedAt"`
}

// RecommendedWindow matches OpenAPI RecommendedWindow.
type RecommendedWindow struct {
	DateKey           string `json:"dateKey"`
	StartMinute       int    `json:"startMinute"`
	EndMinute         int    `json:"endMinute"`
	AvailableCount    int    `json:"availableCount"`
	MaybeCount        int    `json:"maybeCount"`
	TotalParticipants int    `json:"totalParticipants"`
	AllAvailable      bool   `json:"allAvailable"`
}

// FinalizedSlot matches OpenAPI FinalizedSlot.
type FinalizedSlot struct {
	DateKey     string `json:"dateKey"`
	StartMinute int    `json:"startMinute"`
	EndMinute   int    `json:"endMinute"`
	Note        string `json:"note,omitempty"`
}

// Poll matches OpenAPI SchedulePoll.
type Poll struct {
	Code               string              `json:"code"`
	Title              string              `json:"title"`
	Description        string              `json:"description"`
	DateMode           string              `json:"dateMode"`
	Dates              []string            `json:"dates"`
	StartMinute        int                 `json:"startMinute"`
	EndMinute          int                 `json:"endMinute"`
	SlotMinutes        int                 `json:"slotMinutes"`
	Timezone           string              `json:"timezone"`
	Archived           bool                `json:"archived"`
	CanManage          bool                `json:"canManage"`
	FinalizedSlot      *FinalizedSlot      `json:"finalizedSlot"`
	Participants       []Participant       `json:"participants"`
	RecommendedWindows []RecommendedWindow `json:"recommendedWindows"`
	CreatedAt          string              `json:"createdAt"`
	UpdatedAt          string              `json:"updatedAt"`
	ExpiresAt          string              `json:"expiresAt"`
}

// Service implements Schedule Poll persistence, conflict-safe responses, recommendations, and ICS export.
type Service struct {
	db  *sql.DB
	now func() time.Time
}

// NewService creates a Schedule Poll domain service backed by SQLite.
func NewService(db *sql.DB) *Service {
	return &Service{
		db: db,
		now: func() time.Time {
			return time.Now().UTC()
		},
	}
}

// CreatePoll validates configuration bounds (including 15/30/60 min granularity & 672-cell cap) and creates a poll.
func (s *Service) CreatePoll(ctx context.Context, req CreatePollRequest) (CreatePollResponse, error) {
	title := httpx.CleanDisplayName(req.Title)
	if title == "" || utf8.RuneCountInString(title) > MaxTitleRunes {
		return CreatePollResponse{}, newError(http.StatusBadRequest, "INVALID_TITLE", "活动标题须为 1–80 个字符")
	}

	desc := strings.TrimSpace(req.Description)
	if utf8.RuneCountInString(desc) > MaxDescriptionRunes {
		return CreatePollResponse{}, newError(http.StatusBadRequest, "INVALID_DESCRIPTION", "活动说明不能超过 500 个字符")
	}

	if req.SlotMinutes != 15 && req.SlotMinutes != 30 && req.SlotMinutes != 60 {
		return CreatePollResponse{}, newError(http.StatusBadRequest, "INVALID_SLOT_MINUTES", "时间粒度仅支持 15、30 或 60 分钟")
	}

	if req.StartMinute < 0 || req.EndMinute > 1440 || req.StartMinute >= req.EndMinute {
		return CreatePollResponse{}, newError(http.StatusBadRequest, "INVALID_TIME_RANGE", "每日时间区间无效")
	}
	if req.StartMinute%req.SlotMinutes != 0 || req.EndMinute%req.SlotMinutes != 0 {
		return CreatePollResponse{}, newError(http.StatusBadRequest, "UNALIGNED_TIME_RANGE", "起止时间必须与所选粒度对齐")
	}

	dates, err := normalizeDates(req.DateMode, req.Dates)
	if err != nil {
		return CreatePollResponse{}, err
	}

	slotsPerDay := (req.EndMinute - req.StartMinute) / req.SlotMinutes
	if len(dates)*slotsPerDay > MaxGridCells {
		return CreatePollResponse{}, newError(http.StatusBadRequest, "GRID_TOO_LARGE", "时间网格总格数不能超过 672 格，请缩短天数或每日区间")
	}

	tz := strings.TrimSpace(req.Timezone)
	if tz == "" {
		return CreatePollResponse{}, newError(http.StatusBadRequest, "INVALID_TIMEZONE", "时区不能为空")
	}
	if _, err := time.LoadLocation(tz); err != nil {
		return CreatePollResponse{}, newError(http.StatusBadRequest, "INVALID_TIMEZONE", "无效的 IANA 时区标识")
	}

	creation, err := access.Prepare("schedule", req.Access)
	if err != nil {
		return CreatePollResponse{}, err
	}
	code, err := httpx.GenerateCode(10)
	if err != nil {
		return CreatePollResponse{}, err
	}

	datesBytes, err := json.Marshal(dates)
	if err != nil {
		return CreatePollResponse{}, fmt.Errorf("marshal dates: %w", err)
	}

	now := s.now().UTC()
	nowStr := now.Format(time.RFC3339)
	expStr := now.Add(ActiveTTL).Format(time.RFC3339)

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return CreatePollResponse{}, err
	}
	defer func() { _ = tx.Rollback() }()

	q := store.New(tx)
	row, err := q.CreateSchedulePoll(ctx, store.CreateSchedulePollParams{
		Code:          code,
		Title:         title,
		Description:   desc,
		DateMode:      req.DateMode,
		DatesJson:     string(datesBytes),
		StartMinute:   int64(req.StartMinute),
		EndMinute:     int64(req.EndMinute),
		SlotMinutes:   int64(req.SlotMinutes),
		Timezone:      tz,
		FinalizedJson: sql.NullString{},
		Archived:      0,
		CreatedAt:     nowStr,
		UpdatedAt:     nowStr,
		ExpiresAt:     expStr,
	})
	if err != nil {
		return CreatePollResponse{}, fmt.Errorf("create schedule poll: %w", err)
	}
	if err := creation.Save(ctx, q, code); err != nil {
		return CreatePollResponse{}, err
	}

	pollDTO, err := s.assemblePoll(ctx, q, row, true, "")
	if err != nil {
		return CreatePollResponse{}, err
	}

	if err := tx.Commit(); err != nil {
		return CreatePollResponse{}, fmt.Errorf("commit create poll: %w", err)
	}
	return CreatePollResponse{
		Poll:        pollDTO,
		ManageToken: creation.ManageToken,
	}, nil
}

// GetPoll fetches an active non-expired Schedule Poll and computes Top 3 recommended windows.
func (s *Service) GetPoll(ctx context.Context, code, manageToken, participantToken string) (Poll, error) {
	// Keep the access check, participants and availability in one snapshot.
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Poll{}, err
	}
	defer func() { _ = tx.Rollback() }()

	q := store.New(tx)
	row, grant, err := s.getActivePoll(ctx, q, code, manageToken)
	if err != nil {
		return Poll{}, err
	}
	return s.assemblePoll(ctx, q, row, grant.CanManage, participantToken)
}

// UpsertResponse records or updates a participant's availability while protecting existing nicknames.
func (s *Service) UpsertResponse(ctx context.Context, code, participantToken, manageToken string, req UpsertResponseRequest) (UpsertResponseResult, error) {
	name := httpx.CleanDisplayName(req.Name)
	if name == "" || utf8.RuneCountInString(name) > MaxParticipantRunes {
		return UpsertResponseResult{}, newError(http.StatusBadRequest, "INVALID_NAME", "显示昵称须为 1–40 个字符")
	}
	normName := httpx.NormalizeName(name)

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return UpsertResponseResult{}, err
	}
	defer func() { _ = tx.Rollback() }()

	q := store.New(tx)
	pollRow, grant, err := s.getActivePoll(ctx, q, code, manageToken)
	if err != nil {
		return UpsertResponseResult{}, err
	}
	if pollRow.Archived == 1 {
		return UpsertResponseResult{}, newError(http.StatusConflict, "POLL_ARCHIVED", "约时间活动已归档，无法提交或修改")
	}

	var dates []string
	if err := json.Unmarshal([]byte(pollRow.DatesJson), &dates); err != nil {
		return UpsertResponseResult{}, fmt.Errorf("decode poll dates: %w", err)
	}
	validatedSlots, err := validateAvailabilitySlots(req.Slots, dates, int(pollRow.StartMinute), int(pollRow.EndMinute), int(pollRow.SlotMinutes))
	if err != nil {
		return UpsertResponseResult{}, err
	}

	now := s.now().UTC()
	nowStr := now.Format(time.RFC3339)

	existing, err := q.GetScheduleParticipantByNormalizedName(ctx, store.GetScheduleParticipantByNormalizedNameParams{
		PollID:         pollRow.ID,
		NormalizedName: normName,
	})
	var participantRow store.ScheduleParticipant
	var issuedToken string
	created := false

	switch {
	case errors.Is(err, sql.ErrNoRows):
		count, err := q.CountScheduleParticipants(ctx, pollRow.ID)
		if err != nil {
			return UpsertResponseResult{}, fmt.Errorf("count participants: %w", err)
		}
		if count >= MaxParticipants {
			return UpsertResponseResult{}, newError(http.StatusConflict, "CAPACITY_EXCEEDED", "单活动最多支持 100 名参与者")
		}
		issuedToken, err = httpx.GenerateToken()
		if err != nil {
			return UpsertResponseResult{}, err
		}
		participantRow, err = q.InsertScheduleParticipant(ctx, store.InsertScheduleParticipantParams{
			PollID:         pollRow.ID,
			Name:           name,
			NormalizedName: normName,
			TokenHash:      httpx.HashToken(issuedToken),
			CreatedAt:      nowStr,
			UpdatedAt:      nowStr,
		})
		if err != nil {
			return UpsertResponseResult{}, fmt.Errorf("insert participant: %w", err)
		}
		created = true

	case err != nil:
		return UpsertResponseResult{}, fmt.Errorf("lookup participant: %w", err)

	default:
		if !grant.CanManage && !httpx.VerifyToken(participantToken, existing.TokenHash) {
			return UpsertResponseResult{}, newError(http.StatusConflict, "PARTICIPANT_NAME_TAKEN", "该昵称已被占用，请更换昵称或使用原设备修改")
		}
		participantRow, err = q.UpdateScheduleParticipantUpdatedAt(ctx, store.UpdateScheduleParticipantUpdatedAtParams{
			Name:      name,
			UpdatedAt: nowStr,
			ID:        existing.ID,
		})
		if err != nil {
			return UpsertResponseResult{}, fmt.Errorf("update participant: %w", err)
		}
	}

	if err := q.DeleteParticipantAvailabilities(ctx, participantRow.ID); err != nil {
		return UpsertResponseResult{}, fmt.Errorf("clear participant slots: %w", err)
	}
	for _, slot := range validatedSlots {
		if err := q.InsertScheduleAvailability(ctx, store.InsertScheduleAvailabilityParams{
			ParticipantID: participantRow.ID,
			DateKey:       slot.DateKey,
			MinuteOfDay:   int64(slot.MinuteOfDay),
			Status:        slot.Status,
		}); err != nil {
			return UpsertResponseResult{}, fmt.Errorf("insert availability: %w", err)
		}
	}

	ttl := ActiveTTL
	if pollRow.FinalizedJson.Valid {
		ttl = LongTTL
	}
	expStr := now.Add(ttl).Format(time.RFC3339)
	if err := q.TouchSchedulePoll(ctx, store.TouchSchedulePollParams{
		UpdatedAt: nowStr,
		ExpiresAt: expStr,
		ID:        pollRow.ID,
	}); err != nil {
		return UpsertResponseResult{}, fmt.Errorf("touch poll: %w", err)
	}
	pollRow.UpdatedAt = nowStr
	pollRow.ExpiresAt = expStr

	effectiveParticipantToken := participantToken
	if issuedToken != "" {
		effectiveParticipantToken = issuedToken
	}

	pollDTO, err := s.assemblePoll(ctx, q, pollRow, grant.CanManage, effectiveParticipantToken)
	if err != nil {
		return UpsertResponseResult{}, err
	}

	var selfParticipant Participant
	for _, p := range pollDTO.Participants {
		if p.ID == participantRow.ID {
			selfParticipant = p
			break
		}
	}

	if err := tx.Commit(); err != nil {
		return UpsertResponseResult{}, fmt.Errorf("commit upsert response: %w", err)
	}

	return UpsertResponseResult{
		Participant:      selfParticipant,
		ParticipantToken: issuedToken,
		Poll:             pollDTO,
		Created:          created,
	}, nil
}

// DeleteParticipant lets a manager or the participant remove a response.
func (s *Service) DeleteParticipant(ctx context.Context, code, manageToken, participantToken string, participantID int64) (Poll, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Poll{}, err
	}
	defer func() { _ = tx.Rollback() }()

	q := store.New(tx)
	pollRow, grant, err := s.getActivePoll(ctx, q, code, manageToken)
	if err != nil {
		return Poll{}, err
	}
	if !grant.CanManage && participantToken == "" {
		return Poll{}, newError(http.StatusUnauthorized, "TOKEN_REQUIRED", "需要管理权限或本人参与凭证")
	}
	if pollRow.Archived == 1 {
		return Poll{}, newError(http.StatusConflict, "POLL_ARCHIVED", "约时间活动已归档，无法移除参与者")
	}

	target, err := q.GetScheduleParticipantByID(ctx, store.GetScheduleParticipantByIDParams{
		PollID: pollRow.ID,
		ID:     participantID,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Poll{}, newError(http.StatusNotFound, "PARTICIPANT_NOT_FOUND", "参与者记录不存在")
		}
		return Poll{}, fmt.Errorf("get participant: %w", err)
	}

	if !grant.CanManage && !httpx.VerifyToken(participantToken, target.TokenHash) {
		return Poll{}, newError(http.StatusForbidden, "FORBIDDEN", "无权删除他人提交记录")
	}

	if _, err := q.DeleteScheduleParticipant(ctx, store.DeleteScheduleParticipantParams{
		PollID: pollRow.ID,
		ID:     participantID,
	}); err != nil {
		return Poll{}, fmt.Errorf("delete participant: %w", err)
	}

	now := s.now().UTC()
	nowStr := now.Format(time.RFC3339)
	ttl := ActiveTTL
	if pollRow.FinalizedJson.Valid {
		ttl = LongTTL
	}
	expStr := now.Add(ttl).Format(time.RFC3339)
	if err := q.TouchSchedulePoll(ctx, store.TouchSchedulePollParams{
		UpdatedAt: nowStr,
		ExpiresAt: expStr,
		ID:        pollRow.ID,
	}); err != nil {
		return Poll{}, fmt.Errorf("touch poll: %w", err)
	}

	pollRow.UpdatedAt = nowStr
	pollRow.ExpiresAt = expStr
	pollDTO, err := s.assemblePoll(ctx, q, pollRow, grant.CanManage, participantToken)
	if err != nil {
		return Poll{}, err
	}

	if err := tx.Commit(); err != nil {
		return Poll{}, fmt.Errorf("commit delete participant: %w", err)
	}
	return pollDTO, nil
}

// UpdatePoll updates title, description, finalizedSlot (including clearing via null), or archive state.
func (s *Service) UpdatePoll(ctx context.Context, code, manageToken string, req UpdatePollRequest) (Poll, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Poll{}, err
	}
	defer func() { _ = tx.Rollback() }()

	q := store.New(tx)
	pollRow, err := s.requireManagedPoll(ctx, q, code, manageToken)
	if err != nil {
		return Poll{}, err
	}

	title := pollRow.Title
	if req.Title != nil {
		cleaned := httpx.CleanDisplayName(*req.Title)
		if cleaned == "" || utf8.RuneCountInString(cleaned) > MaxTitleRunes {
			return Poll{}, newError(http.StatusBadRequest, "INVALID_TITLE", "活动标题须为 1–80 个字符")
		}
		title = cleaned
	}

	desc := pollRow.Description
	if req.Description != nil {
		cleaned := strings.TrimSpace(*req.Description)
		if utf8.RuneCountInString(cleaned) > MaxDescriptionRunes {
			return Poll{}, newError(http.StatusBadRequest, "INVALID_DESCRIPTION", "活动说明不能超过 500 个字符")
		}
		desc = cleaned
	}

	finalizedJSON := pollRow.FinalizedJson
	if req.FinalizedSlot.Set {
		if req.FinalizedSlot.Null {
			finalizedJSON = sql.NullString{}
		} else {
			var dates []string
			if err := json.Unmarshal([]byte(pollRow.DatesJson), &dates); err != nil {
				return Poll{}, fmt.Errorf("decode poll dates: %w", err)
			}
			fs := req.FinalizedSlot.Value
			fs.Note = strings.TrimSpace(fs.Note)
			if err := validateFinalizedSlot(fs, dates, int(pollRow.StartMinute), int(pollRow.EndMinute), int(pollRow.SlotMinutes)); err != nil {
				return Poll{}, err
			}
			encoded, err := json.Marshal(fs)
			if err != nil {
				return Poll{}, fmt.Errorf("marshal finalized slot: %w", err)
			}
			finalizedJSON = sql.NullString{String: string(encoded), Valid: true}
		}
	}

	archived := pollRow.Archived
	if req.Archived != nil {
		archived = boolToInt64(*req.Archived)
	}

	now := s.now().UTC()
	ttl := ActiveTTL
	if archived == 1 || finalizedJSON.Valid {
		ttl = LongTTL
	}

	updated, err := q.UpdateSchedulePoll(ctx, store.UpdateSchedulePollParams{
		Title:         title,
		Description:   desc,
		FinalizedJson: finalizedJSON,
		Archived:      archived,
		UpdatedAt:     now.Format(time.RFC3339),
		ExpiresAt:     now.Add(ttl).Format(time.RFC3339),
		ID:            pollRow.ID,
	})
	if err != nil {
		return Poll{}, fmt.Errorf("update schedule poll: %w", err)
	}

	poll, err := s.assemblePoll(ctx, q, updated, true, "")
	if err != nil {
		return Poll{}, err
	}
	if err := tx.Commit(); err != nil {
		return Poll{}, fmt.Errorf("commit update poll: %w", err)
	}
	return poll, nil
}

// DeleteExpired removes expired Schedule Polls past their TTL.
func (s *Service) DeleteExpired(ctx context.Context) (int64, error) {
	return store.New(s.db).DeleteExpiredSchedulePolls(ctx, s.now().UTC().Format(time.RFC3339))
}

func (s *Service) getActivePoll(ctx context.Context, q *store.Queries, code, manageToken string) (store.SchedulePoll, access.Grant, error) {
	row, err := q.GetSchedulePollByCode(ctx, store.GetSchedulePollByCodeParams{
		Code:      code,
		ExpiresAt: s.now().UTC().Format(time.RFC3339),
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return store.SchedulePoll{}, access.Grant{}, newError(http.StatusNotFound, "POLL_NOT_FOUND", "约时间活动不存在或已过期")
		}
		return store.SchedulePoll{}, access.Grant{}, fmt.Errorf("get schedule poll: %w", err)
	}
	grant, err := access.Check(ctx, q, "schedule", row.Code, manageToken)
	if err != nil {
		return store.SchedulePoll{}, access.Grant{}, err
	}
	return row, grant, nil
}

func (s *Service) requireManagedPoll(ctx context.Context, q *store.Queries, code, manageToken string) (store.SchedulePoll, error) {
	row, grant, err := s.getActivePoll(ctx, q, code, manageToken)
	if err != nil {
		return store.SchedulePoll{}, err
	}
	if err := grant.RequireManager(); err != nil {
		return store.SchedulePoll{}, err
	}
	if row.Archived == 1 {
		return store.SchedulePoll{}, newError(http.StatusConflict, "POLL_ARCHIVED", "约时间活动已归档，无法修改")
	}
	return row, nil
}

func decodeFinalizedSlot(raw sql.NullString) (*FinalizedSlot, error) {
	if !raw.Valid || raw.String == "" {
		return nil, nil
	}
	var slot FinalizedSlot
	if err := json.Unmarshal([]byte(raw.String), &slot); err != nil {
		return nil, fmt.Errorf("decode finalized slot: %w", err)
	}
	return &slot, nil
}

func (s *Service) assemblePoll(ctx context.Context, q *store.Queries, row store.SchedulePoll, canManage bool, participantToken string) (Poll, error) {
	var dates []string
	if err := json.Unmarshal([]byte(row.DatesJson), &dates); err != nil {
		return Poll{}, fmt.Errorf("decode dates: %w", err)
	}

	finalized, err := decodeFinalizedSlot(row.FinalizedJson)
	if err != nil {
		return Poll{}, err
	}

	pRows, err := q.ListScheduleParticipants(ctx, row.ID)
	if err != nil {
		return Poll{}, fmt.Errorf("list participants: %w", err)
	}
	availRows, err := q.ListScheduleAvailabilitiesByPoll(ctx, row.ID)
	if err != nil {
		return Poll{}, fmt.Errorf("list availabilities: %w", err)
	}

	slotsByParticipant := make(map[int64][]AvailabilityEntry, len(pRows))
	for _, a := range availRows {
		slotsByParticipant[a.ParticipantID] = append(slotsByParticipant[a.ParticipantID], AvailabilityEntry{
			DateKey:     a.DateKey,
			MinuteOfDay: int(a.MinuteOfDay),
			Status:      a.Status,
		})
	}

	participants := make([]Participant, 0, len(pRows))
	for _, p := range pRows {
		slots := slotsByParticipant[p.ID]
		if slots == nil {
			slots = []AvailabilityEntry{}
		}
		participants = append(participants, Participant{
			ID:        p.ID,
			Name:      p.Name,
			IsSelf:    httpx.VerifyToken(participantToken, p.TokenHash),
			Slots:     slots,
			UpdatedAt: p.UpdatedAt,
		})
	}

	recommended := ComputeRecommendedWindows(dates, int(row.StartMinute), int(row.EndMinute), int(row.SlotMinutes), participants)

	return Poll{
		Code:               row.Code,
		Title:              row.Title,
		Description:        row.Description,
		DateMode:           row.DateMode,
		Dates:              dates,
		StartMinute:        int(row.StartMinute),
		EndMinute:          int(row.EndMinute),
		SlotMinutes:        int(row.SlotMinutes),
		Timezone:           row.Timezone,
		Archived:           row.Archived == 1,
		CanManage:          canManage,
		FinalizedSlot:      finalized,
		Participants:       participants,
		RecommendedWindows: recommended,
		CreatedAt:          row.CreatedAt,
		UpdatedAt:          row.UpdatedAt,
		ExpiresAt:          row.ExpiresAt,
	}, nil
}

// ComputeRecommendedWindows merges contiguous identically-scored slots per day and returns Top 3 windows.
func ComputeRecommendedWindows(dates []string, startMinute, endMinute, slotMinutes int, participants []Participant) []RecommendedWindow {
	total := len(participants)
	if total == 0 || len(dates) == 0 || slotMinutes <= 0 {
		return []RecommendedWindow{}
	}

	type slotCounts struct {
		avail int
		maybe int
	}
	countsByDate := make(map[string]map[int]slotCounts, len(dates))
	for _, d := range dates {
		countsByDate[d] = make(map[int]slotCounts)
	}

	for _, p := range participants {
		for _, entry := range p.Slots {
			dayMap, ok := countsByDate[entry.DateKey]
			if !ok {
				continue
			}
			c := dayMap[entry.MinuteOfDay]
			if entry.Status == "available" {
				c.avail++
			} else if entry.Status == "maybe" {
				c.maybe++
			}
			dayMap[entry.MinuteOfDay] = c
		}
	}

	var windows []RecommendedWindow
	for _, dateKey := range dates {
		dayMap := countsByDate[dateKey]
		var active *RecommendedWindow
		flush := func() {
			if active != nil {
				windows = append(windows, *active)
				active = nil
			}
		}

		for m := startMinute; m < endMinute; m += slotMinutes {
			c := dayMap[m]
			if c.avail+c.maybe == 0 {
				flush()
				continue
			}
			if active != nil && active.EndMinute == m && active.AvailableCount == c.avail && active.MaybeCount == c.maybe {
				active.EndMinute = m + slotMinutes
				continue
			}
			flush()
			active = &RecommendedWindow{
				DateKey:           dateKey,
				StartMinute:       m,
				EndMinute:         m + slotMinutes,
				AvailableCount:    c.avail,
				MaybeCount:        c.maybe,
				TotalParticipants: total,
				AllAvailable:      c.avail == total,
			}
		}
		flush()
	}

	slices.SortFunc(windows, func(a, b RecommendedWindow) int {
		if a.AllAvailable != b.AllAvailable {
			if a.AllAvailable {
				return -1
			}
			return 1
		}
		if a.AvailableCount != b.AvailableCount {
			return b.AvailableCount - a.AvailableCount
		}
		sumA := a.AvailableCount + a.MaybeCount
		sumB := b.AvailableCount + b.MaybeCount
		if sumA != sumB {
			return sumB - sumA
		}
		durA := a.EndMinute - a.StartMinute
		durB := b.EndMinute - b.StartMinute
		if durA != durB {
			return durB - durA
		}
		if a.DateKey != b.DateKey {
			return strings.Compare(a.DateKey, b.DateKey)
		}
		return a.StartMinute - b.StartMinute
	})

	if len(windows) > 3 {
		windows = windows[:3]
	}
	if windows == nil {
		return []RecommendedWindow{}
	}
	return windows
}

func normalizeDates(dateMode string, rawDates []string) ([]string, error) {
	if dateMode != "specific_dates" && dateMode != "weekdays" {
		return nil, newError(http.StatusBadRequest, "INVALID_DATE_MODE", "日期模式必须为 specific_dates 或 weekdays")
	}
	if len(rawDates) == 0 || len(rawDates) > MaxDatesPerPoll {
		return nil, newError(http.StatusBadRequest, "INVALID_DATES", "日期数量须在 1–14 天之间")
	}

	seen := make(map[string]struct{}, len(rawDates))
	out := make([]string, 0, len(rawDates))

	for _, raw := range rawDates {
		d := strings.TrimSpace(raw)
		if dateMode == "weekdays" {
			d = strings.ToLower(d)
			if _, ok := weekdayOrder[d]; !ok {
				return nil, newError(http.StatusBadRequest, "INVALID_DATES", fmt.Sprintf("无效的星期标识 %q", raw))
			}
		} else {
			parsed, err := time.Parse("2006-01-02", d)
			if err != nil {
				return nil, newError(http.StatusBadRequest, "INVALID_DATES", fmt.Sprintf("无效日期格式 %q，须为 YYYY-MM-DD", raw))
			}
			d = parsed.Format("2006-01-02")
		}
		if _, dup := seen[d]; dup {
			continue
		}
		seen[d] = struct{}{}
		out = append(out, d)
	}

	if dateMode == "weekdays" {
		slices.SortFunc(out, func(a, b string) int {
			return weekdayOrder[a] - weekdayOrder[b]
		})
	} else {
		slices.Sort(out)
	}
	return out, nil
}

func validateAvailabilitySlots(raw []AvailabilityEntry, dates []string, startMinute, endMinute, slotMinutes int) ([]AvailabilityEntry, error) {
	if len(raw) > MaxGridCells {
		return nil, newError(http.StatusBadRequest, "TOO_MANY_SLOTS", "提交的时间格数量超出限制")
	}
	allowedDates := make(map[string]struct{}, len(dates))
	for _, d := range dates {
		allowedDates[d] = struct{}{}
	}

	type cellKey struct {
		dateKey string
		minute  int
	}
	dedup := make(map[cellKey]AvailabilityEntry, len(raw))

	for _, s := range raw {
		if _, ok := allowedDates[s.DateKey]; !ok {
			return nil, newError(http.StatusBadRequest, "INVALID_SLOT", fmt.Sprintf("日期 %q 不在活动范围内", s.DateKey))
		}
		if s.MinuteOfDay < startMinute || s.MinuteOfDay >= endMinute || (s.MinuteOfDay-startMinute)%slotMinutes != 0 {
			return nil, newError(http.StatusBadRequest, "INVALID_SLOT", "时间格刻度不在活动有效范围内")
		}
		if s.Status != "available" && s.Status != "maybe" {
			return nil, newError(http.StatusBadRequest, "INVALID_SLOT", "时间格状态必须为 available 或 maybe")
		}
		dedup[cellKey{dateKey: s.DateKey, minute: s.MinuteOfDay}] = s
	}

	out := make([]AvailabilityEntry, 0, len(dedup))
	for _, entry := range dedup {
		out = append(out, entry)
	}
	slices.SortFunc(out, func(a, b AvailabilityEntry) int {
		if a.DateKey != b.DateKey {
			return strings.Compare(a.DateKey, b.DateKey)
		}
		return a.MinuteOfDay - b.MinuteOfDay
	})
	return out, nil
}

func validateFinalizedSlot(fs FinalizedSlot, dates []string, startMinute, endMinute, slotMinutes int) error {
	if !slices.Contains(dates, fs.DateKey) {
		return newError(http.StatusBadRequest, "INVALID_FINALIZED_SLOT", "锁定日期不在活动范围内")
	}
	if fs.StartMinute < startMinute || fs.EndMinute > endMinute || fs.StartMinute >= fs.EndMinute {
		return newError(http.StatusBadRequest, "INVALID_FINALIZED_SLOT", "锁定时间段超出活动范围")
	}
	if (fs.StartMinute-startMinute)%slotMinutes != 0 || (fs.EndMinute-startMinute)%slotMinutes != 0 {
		return newError(http.StatusBadRequest, "INVALID_FINALIZED_SLOT", "锁定时间段必须对齐时间粒度")
	}
	if utf8.RuneCountInString(fs.Note) > MaxFinalizedNoteRune {
		return newError(http.StatusBadRequest, "INVALID_FINALIZED_SLOT", "敲定备注不能超过 200 个字符")
	}
	return nil
}

func boolToInt64(v bool) int64 {
	if v {
		return 1
	}
	return 0
}
