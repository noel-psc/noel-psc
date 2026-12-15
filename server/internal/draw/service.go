package draw

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

const (
	MaxCandidatesPerRoom = 200
	MaxRoundsPerRoom     = 50
	MaxTitleRunes        = 80
	MaxCandidateRunes    = 60
	ActiveTTL            = 30 * 24 * time.Hour
	ArchivedTTL          = 90 * 24 * time.Hour
)

// DomainError maps domain validation, auth, and conflict failures to HTTP status codes.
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

// CreateRoomRequest matches OpenAPI CreateDrawRoomRequest.
type CreateRoomRequest struct {
	Title         string   `json:"title"`
	AllowSelfJoin bool     `json:"allowSelfJoin"`
	Candidates    []string `json:"candidates"`
}

// CreateRoomResponse matches OpenAPI CreateDrawRoomResponse.
type CreateRoomResponse struct {
	Room        Room   `json:"room"`
	ManageToken string `json:"manageToken"`
}

// UpdateRoomRequest matches OpenAPI UpdateDrawRoomRequest.
type UpdateRoomRequest struct {
	Title            *string `json:"title"`
	AllowSelfJoin    *bool   `json:"allowSelfJoin"`
	CandidatesLocked *bool   `json:"candidatesLocked"`
	Archived         *bool   `json:"archived"`
}

// AddCandidatesRequest matches OpenAPI AddCandidatesRequest.
type AddCandidatesRequest struct {
	Names []string `json:"names"`
}

// AddCandidatesResponse matches OpenAPI AddCandidatesResponse.
type AddCandidatesResponse struct {
	Candidates        []Candidate `json:"candidates"`
	AddedCount        int         `json:"addedCount"`
	SkippedDuplicates int         `json:"skippedDuplicates"`
}

// ExecuteRoundRequest matches OpenAPI ExecuteDrawRoundRequest.
type ExecuteRoundRequest struct {
	Mode               string `json:"mode"`
	Count              *int   `json:"count"`
	GroupBy            string `json:"groupBy"`
	WithoutReplacement *bool  `json:"withoutReplacement"`
}

// ExecuteRoundResponse matches OpenAPI ExecuteDrawRoundResponse.
type ExecuteRoundResponse struct {
	Round Round `json:"round"`
	Room  Room  `json:"room"`
}

// Candidate matches OpenAPI DrawCandidate.
type Candidate struct {
	ID         int64  `json:"id"`
	Name       string `json:"name"`
	DrawnCount int    `json:"drawnCount"`
	CreatedAt  string `json:"createdAt"`
}

// RoundResult matches OpenAPI DrawRoundResult.
type RoundResult struct {
	Winners []string   `json:"winners,omitempty"`
	Groups  [][]string `json:"groups,omitempty"`
	Order   []string   `json:"order,omitempty"`
}

// Round matches OpenAPI DrawRound.
type Round struct {
	ID                 int64       `json:"id"`
	RoundNumber        int         `json:"roundNumber"`
	Mode               string      `json:"mode"`
	WithoutReplacement bool        `json:"withoutReplacement"`
	PoolSize           int         `json:"poolSize"`
	Result             RoundResult `json:"result"`
	DigestSHA256       string      `json:"digestSha256"`
	CreatedAt          string      `json:"createdAt"`
}

// Room matches OpenAPI DrawRoom.
type Room struct {
	Code             string      `json:"code"`
	Title            string      `json:"title"`
	AllowSelfJoin    bool        `json:"allowSelfJoin"`
	CandidatesLocked bool        `json:"candidatesLocked"`
	Archived         bool        `json:"archived"`
	CanManage        bool        `json:"canManage"`
	Candidates       []Candidate `json:"candidates"`
	Rounds           []Round     `json:"rounds"`
	CreatedAt        string      `json:"createdAt"`
	UpdatedAt        string      `json:"updatedAt"`
	ExpiresAt        string      `json:"expiresAt"`
}

// Service implements Team Draw room persistence, capability authorization, and CSPRNG rounds.
type Service struct {
	db  *sql.DB
	now func() time.Time
}

// NewService creates a Team Draw domain service backed by SQLite.
func NewService(db *sql.DB) *Service {
	return &Service{
		db: db,
		now: func() time.Time {
			return time.Now().UTC()
		},
	}
}

// CreateRoom creates a new persistent Draw Room with optional deduplicated initial candidates.
func (s *Service) CreateRoom(ctx context.Context, req CreateRoomRequest) (CreateRoomResponse, error) {
	title := httpx.CleanDisplayName(req.Title)
	if title == "" || utf8.RuneCountInString(title) > MaxTitleRunes {
		return CreateRoomResponse{}, newError(http.StatusBadRequest, "INVALID_TITLE", "房间标题须为 1–80 个字符")
	}

	cleanedNames, err := sanitizeCandidateBatch(req.Candidates, false)
	if err != nil {
		return CreateRoomResponse{}, err
	}
	if len(cleanedNames) > MaxCandidatesPerRoom {
		return CreateRoomResponse{}, newError(http.StatusBadRequest, "TOO_MANY_CANDIDATES", "单房间最多支持 200 名候选人")
	}

	manageToken, err := httpx.GenerateToken()
	if err != nil {
		return CreateRoomResponse{}, err
	}
	code, err := httpx.GenerateCode(10)
	if err != nil {
		return CreateRoomResponse{}, err
	}

	now := s.now().UTC()
	nowStr := now.Format(time.RFC3339)
	expStr := now.Add(ActiveTTL).Format(time.RFC3339)

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return CreateRoomResponse{}, err
	}
	defer func() { _ = tx.Rollback() }()

	q := store.New(tx)
	roomRow, err := q.CreateDrawRoom(ctx, store.CreateDrawRoomParams{
		Code:             code,
		Title:            title,
		ManageTokenHash:  httpx.HashToken(manageToken),
		AllowSelfJoin:    boolToInt64(req.AllowSelfJoin),
		CandidatesLocked: 0,
		Archived:         0,
		CreatedAt:        nowStr,
		UpdatedAt:        nowStr,
		ExpiresAt:        expStr,
	})
	if err != nil {
		return CreateRoomResponse{}, fmt.Errorf("create draw room: %w", err)
	}

	for _, name := range cleanedNames {
		if _, err := q.InsertDrawCandidate(ctx, store.InsertDrawCandidateParams{
			RoomID:         roomRow.ID,
			Name:           name,
			NormalizedName: httpx.NormalizeName(name),
			CreatedAt:      nowStr,
		}); err != nil && !errors.Is(err, sql.ErrNoRows) {
			return CreateRoomResponse{}, fmt.Errorf("insert initial candidate: %w", err)
		}
	}

	roomDTO, err := s.assembleRoom(ctx, q, roomRow, true)
	if err != nil {
		return CreateRoomResponse{}, err
	}

	if err := tx.Commit(); err != nil {
		return CreateRoomResponse{}, fmt.Errorf("commit create room: %w", err)
	}

	return CreateRoomResponse{
		Room:        roomDTO,
		ManageToken: manageToken,
	}, nil
}

// GetRoom fetches an active non-expired Draw Room by code.
func (s *Service) GetRoom(ctx context.Context, code, manageToken string) (Room, error) {
	q := store.New(s.db)
	roomRow, err := s.getActiveRoom(ctx, q, code)
	if err != nil {
		return Room{}, err
	}
	canManage := httpx.VerifyToken(manageToken, roomRow.ManageTokenHash)
	return s.assembleRoom(ctx, q, roomRow, canManage)
}

// UpdateRoom updates title, flags, or archive state when authorized by Capability Token.
func (s *Service) UpdateRoom(ctx context.Context, code, manageToken string, req UpdateRoomRequest) (Room, error) {
	q := store.New(s.db)
	roomRow, err := s.requireManagedRoom(ctx, q, code, manageToken)
	if err != nil {
		return Room{}, err
	}

	title := roomRow.Title
	if req.Title != nil {
		cleaned := httpx.CleanDisplayName(*req.Title)
		if cleaned == "" || utf8.RuneCountInString(cleaned) > MaxTitleRunes {
			return Room{}, newError(http.StatusBadRequest, "INVALID_TITLE", "房间标题须为 1–80 个字符")
		}
		title = cleaned
	}

	allowSelfJoin := roomRow.AllowSelfJoin
	if req.AllowSelfJoin != nil {
		allowSelfJoin = boolToInt64(*req.AllowSelfJoin)
	}

	candidatesLocked := roomRow.CandidatesLocked
	if req.CandidatesLocked != nil {
		candidatesLocked = boolToInt64(*req.CandidatesLocked)
	}

	archived := roomRow.Archived
	if req.Archived != nil {
		archived = boolToInt64(*req.Archived)
	}

	now := s.now().UTC()
	ttl := ActiveTTL
	if archived == 1 {
		ttl = ArchivedTTL
	}

	updated, err := q.UpdateDrawRoom(ctx, store.UpdateDrawRoomParams{
		Title:            title,
		AllowSelfJoin:    allowSelfJoin,
		CandidatesLocked: candidatesLocked,
		Archived:         archived,
		UpdatedAt:        now.Format(time.RFC3339),
		ExpiresAt:        now.Add(ttl).Format(time.RFC3339),
		ID:               roomRow.ID,
	})
	if err != nil {
		return Room{}, fmt.Errorf("update draw room: %w", err)
	}

	return s.assembleRoom(ctx, q, updated, true)
}

// AddCandidates adds either one self-join candidate or a manager-authorized batch of candidates.
func (s *Service) AddCandidates(ctx context.Context, code, manageToken string, req AddCandidatesRequest) (AddCandidatesResponse, error) {
	if len(req.Names) == 0 || len(req.Names) > MaxCandidatesPerRoom {
		return AddCandidatesResponse{}, newError(http.StatusBadRequest, "INVALID_CANDIDATES", "候选人列表不能为空且每次最多 200 条")
	}

	names, err := sanitizeCandidateBatch(req.Names, true)
	if err != nil {
		return AddCandidatesResponse{}, err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return AddCandidatesResponse{}, err
	}
	defer func() { _ = tx.Rollback() }()

	q := store.New(tx)
	roomRow, err := s.getActiveRoom(ctx, q, code)
	if err != nil {
		return AddCandidatesResponse{}, err
	}
	if roomRow.Archived == 1 {
		return AddCandidatesResponse{}, newError(http.StatusConflict, "ROOM_ARCHIVED", "抽签房间已归档，无法修改候选人")
	}

	hasToken := manageToken != ""
	isManager := httpx.VerifyToken(manageToken, roomRow.ManageTokenHash)
	if hasToken && !isManager {
		return AddCandidatesResponse{}, newError(http.StatusForbidden, "INVALID_MANAGE_TOKEN", "管理凭证无效")
	}

	if !isManager {
		if roomRow.AllowSelfJoin == 0 || roomRow.CandidatesLocked == 1 {
			return AddCandidatesResponse{}, newError(http.StatusForbidden, "SELF_JOIN_DISABLED", "当前房间未开放自助报名或名单已锁定")
		}
		if len(names) != 1 {
			return AddCandidatesResponse{}, newError(http.StatusForbidden, "MANAGE_TOKEN_REQUIRED", "批量导入名单需要管理凭证")
		}
	}

	existing, err := q.ListDrawCandidates(ctx, roomRow.ID)
	if err != nil {
		return AddCandidatesResponse{}, fmt.Errorf("list candidates: %w", err)
	}
	seen := make(map[string]struct{}, len(existing))
	for _, c := range existing {
		seen[c.NormalizedName] = struct{}{}
	}

	now := s.now().UTC()
	nowStr := now.Format(time.RFC3339)
	added := 0
	skipped := 0
	currentCount := len(existing)

	for _, name := range names {
		norm := httpx.NormalizeName(name)
		if _, exists := seen[norm]; exists {
			skipped++
			continue
		}
		if currentCount >= MaxCandidatesPerRoom {
			return AddCandidatesResponse{}, newError(http.StatusConflict, "CAPACITY_EXCEEDED", "单房间最多容纳 200 名候选人")
		}
		if _, err := q.InsertDrawCandidate(ctx, store.InsertDrawCandidateParams{
			RoomID:         roomRow.ID,
			Name:           name,
			NormalizedName: norm,
			CreatedAt:      nowStr,
		}); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				skipped++
				continue
			}
			return AddCandidatesResponse{}, fmt.Errorf("insert candidate: %w", err)
		}
		seen[norm] = struct{}{}
		currentCount++
		added++
	}

	if err := q.TouchDrawRoom(ctx, store.TouchDrawRoomParams{
		UpdatedAt: nowStr,
		ExpiresAt: now.Add(ActiveTTL).Format(time.RFC3339),
		ID:        roomRow.ID,
	}); err != nil {
		return AddCandidatesResponse{}, fmt.Errorf("touch room: %w", err)
	}

	updatedCandidates, err := q.ListDrawCandidates(ctx, roomRow.ID)
	if err != nil {
		return AddCandidatesResponse{}, fmt.Errorf("reload candidates: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return AddCandidatesResponse{}, fmt.Errorf("commit add candidates: %w", err)
	}

	return AddCandidatesResponse{
		Candidates:        mapCandidates(updatedCandidates),
		AddedCount:        added,
		SkippedDuplicates: skipped,
	}, nil
}

// DeleteCandidate removes a single candidate by ID when authorized by Capability Token.
func (s *Service) DeleteCandidate(ctx context.Context, code, manageToken string, candidateID int64) (Room, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Room{}, err
	}
	defer func() { _ = tx.Rollback() }()

	q := store.New(tx)
	roomRow, err := s.requireManagedRoom(ctx, q, code, manageToken)
	if err != nil {
		return Room{}, err
	}
	if roomRow.Archived == 1 {
		return Room{}, newError(http.StatusConflict, "ROOM_ARCHIVED", "抽签房间已归档，无法移除候选人")
	}

	affected, err := q.DeleteDrawCandidate(ctx, store.DeleteDrawCandidateParams{
		RoomID: roomRow.ID,
		ID:     candidateID,
	})
	if err != nil {
		return Room{}, fmt.Errorf("delete candidate: %w", err)
	}
	if affected == 0 {
		return Room{}, newError(http.StatusNotFound, "CANDIDATE_NOT_FOUND", "候选人不存在")
	}

	now := s.now().UTC()
	if err := q.TouchDrawRoom(ctx, store.TouchDrawRoomParams{
		UpdatedAt: now.Format(time.RFC3339),
		ExpiresAt: now.Add(ActiveTTL).Format(time.RFC3339),
		ID:        roomRow.ID,
	}); err != nil {
		return Room{}, fmt.Errorf("touch room: %w", err)
	}

	roomRow.UpdatedAt = now.Format(time.RFC3339)
	roomRow.ExpiresAt = now.Add(ActiveTTL).Format(time.RFC3339)
	roomDTO, err := s.assembleRoom(ctx, q, roomRow, true)
	if err != nil {
		return Room{}, err
	}

	if err := tx.Commit(); err != nil {
		return Room{}, fmt.Errorf("commit delete candidate: %w", err)
	}
	return roomDTO, nil
}

// ExecuteRound performs a server-side CSPRNG draw round and records its tamper-evident digest.
func (s *Service) ExecuteRound(ctx context.Context, code, manageToken string, req ExecuteRoundRequest) (ExecuteRoundResponse, error) {
	if req.Mode != "pick" && req.Mode != "group" && req.Mode != "order" {
		return ExecuteRoundResponse{}, newError(http.StatusBadRequest, "INVALID_MODE", "抽取模式必须为 pick、group 或 order")
	}

	withoutReplacement := true
	if req.WithoutReplacement != nil {
		withoutReplacement = *req.WithoutReplacement
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return ExecuteRoundResponse{}, err
	}
	defer func() { _ = tx.Rollback() }()

	q := store.New(tx)
	roomRow, err := s.requireManagedRoom(ctx, q, code, manageToken)
	if err != nil {
		return ExecuteRoundResponse{}, err
	}
	if roomRow.Archived == 1 {
		return ExecuteRoundResponse{}, newError(http.StatusConflict, "ROOM_ARCHIVED", "抽签房间已归档，无法继续开奖")
	}

	roundCount, err := q.CountDrawRounds(ctx, roomRow.ID)
	if err != nil {
		return ExecuteRoundResponse{}, fmt.Errorf("count draw rounds: %w", err)
	}
	if roundCount >= MaxRoundsPerRoom {
		return ExecuteRoundResponse{}, newError(http.StatusConflict, "MAX_ROUNDS_REACHED", "单房间最多记录 50 轮开奖")
	}

	candidates, err := q.ListDrawCandidates(ctx, roomRow.ID)
	if err != nil {
		return ExecuteRoundResponse{}, fmt.Errorf("list candidates: %w", err)
	}
	if len(candidates) == 0 {
		return ExecuteRoundResponse{}, newError(http.StatusConflict, "POOL_EXHAUSTED", "当前没有可抽取的候选人")
	}

	pool := buildPool(candidates, req.Mode, withoutReplacement)
	if len(pool) == 0 {
		return ExecuteRoundResponse{}, newError(http.StatusConflict, "POOL_EXHAUSTED", "剩余候选人已全部抽完，请先重置抽签池")
	}

	if err := shuffleCandidates(pool); err != nil {
		return ExecuteRoundResponse{}, err
	}

	var result RoundResult
	var drawnIDs []int64

	switch req.Mode {
	case "pick":
		count := 1
		if req.Count != nil {
			count = *req.Count
		}
		if count < 1 || count > MaxCandidatesPerRoom {
			return ExecuteRoundResponse{}, newError(http.StatusBadRequest, "INVALID_COUNT", "抽取数量须在 1–200 之间")
		}
		if count > len(pool) {
			return ExecuteRoundResponse{}, newError(http.StatusConflict, "POOL_EXHAUSTED", fmt.Sprintf("剩余候选池仅 %d 人，不足抽取 %d 人", len(pool), count))
		}
		selected := pool[:count]
		winners := make([]string, len(selected))
		drawnIDs = make([]int64, len(selected))
		for i, c := range selected {
			winners[i] = c.Name
			drawnIDs[i] = c.ID
		}
		result.Winners = winners

	case "group":
		if req.GroupBy != "group_count" && req.GroupBy != "group_size" {
			return ExecuteRoundResponse{}, newError(http.StatusBadRequest, "INVALID_GROUP_BY", "分组方式必须为 group_count 或 group_size")
		}
		if req.Count == nil || *req.Count < 1 || *req.Count > MaxCandidatesPerRoom {
			return ExecuteRoundResponse{}, newError(http.StatusBadRequest, "INVALID_COUNT", "分组参数须在 1–200 之间")
		}
		numGroups := *req.Count
		if req.GroupBy == "group_size" {
			groupSize := *req.Count
			numGroups = (len(pool) + groupSize - 1) / groupSize
		}
		if numGroups > len(pool) {
			numGroups = len(pool)
		}
		groups := make([][]string, numGroups)
		for i, c := range pool {
			g := i % numGroups
			groups[g] = append(groups[g], c.Name)
		}
		result.Groups = groups
		withoutReplacement = false

	case "order":
		order := make([]string, len(pool))
		for i, c := range pool {
			order[i] = c.Name
		}
		result.Order = order
		withoutReplacement = false
	}

	for _, id := range drawnIDs {
		if err := q.IncrementCandidateDrawnCount(ctx, store.IncrementCandidateDrawnCountParams{
			RoomID: roomRow.ID,
			ID:     id,
		}); err != nil {
			return ExecuteRoundResponse{}, fmt.Errorf("increment drawn count: %w", err)
		}
	}

	nextNum, err := q.GetNextDrawRoundNumber(ctx, roomRow.ID)
	if err != nil {
		return ExecuteRoundResponse{}, fmt.Errorf("next round number: %w", err)
	}

	resultBytes, err := json.Marshal(result)
	if err != nil {
		return ExecuteRoundResponse{}, fmt.Errorf("marshal round result: %w", err)
	}

	now := s.now().UTC()
	nowStr := now.Format(time.RFC3339)
	digest, err := computeRoundDigest(roomRow.Code, nextNum, req.Mode, len(pool), resultBytes, nowStr)
	if err != nil {
		return ExecuteRoundResponse{}, err
	}

	roundRow, err := q.InsertDrawRound(ctx, store.InsertDrawRoundParams{
		RoomID:             roomRow.ID,
		RoundNumber:        nextNum,
		Mode:               req.Mode,
		WithoutReplacement: boolToInt64(withoutReplacement),
		PoolSize:           int64(len(pool)),
		ResultJson:         string(resultBytes),
		DigestSha256:       digest,
		CreatedAt:          nowStr,
	})
	if err != nil {
		return ExecuteRoundResponse{}, fmt.Errorf("insert draw round: %w", err)
	}

	if err := q.TouchDrawRoom(ctx, store.TouchDrawRoomParams{
		UpdatedAt: nowStr,
		ExpiresAt: now.Add(ActiveTTL).Format(time.RFC3339),
		ID:        roomRow.ID,
	}); err != nil {
		return ExecuteRoundResponse{}, fmt.Errorf("touch room: %w", err)
	}

	roomRow.UpdatedAt = nowStr
	roomRow.ExpiresAt = now.Add(ActiveTTL).Format(time.RFC3339)
	roomDTO, err := s.assembleRoom(ctx, q, roomRow, true)
	if err != nil {
		return ExecuteRoundResponse{}, err
	}
	roundDTO, err := mapRound(roundRow)
	if err != nil {
		return ExecuteRoundResponse{}, err
	}

	if err := tx.Commit(); err != nil {
		return ExecuteRoundResponse{}, fmt.Errorf("commit draw round: %w", err)
	}

	return ExecuteRoundResponse{
		Round: roundDTO,
		Room:  roomDTO,
	}, nil
}

// ResetPool sets drawn_count back to 0 for all candidates in the Draw Room.
func (s *Service) ResetPool(ctx context.Context, code, manageToken string) (Room, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Room{}, err
	}
	defer func() { _ = tx.Rollback() }()

	q := store.New(tx)
	roomRow, err := s.requireManagedRoom(ctx, q, code, manageToken)
	if err != nil {
		return Room{}, err
	}
	if roomRow.Archived == 1 {
		return Room{}, newError(http.StatusConflict, "ROOM_ARCHIVED", "抽签房间已归档，无法重置抽签池")
	}

	if err := q.ResetDrawRoomPool(ctx, roomRow.ID); err != nil {
		return Room{}, fmt.Errorf("reset pool: %w", err)
	}

	now := s.now().UTC()
	nowStr := now.Format(time.RFC3339)
	expStr := now.Add(ActiveTTL).Format(time.RFC3339)
	if err := q.TouchDrawRoom(ctx, store.TouchDrawRoomParams{
		UpdatedAt: nowStr,
		ExpiresAt: expStr,
		ID:        roomRow.ID,
	}); err != nil {
		return Room{}, fmt.Errorf("touch room: %w", err)
	}

	roomRow.UpdatedAt = nowStr
	roomRow.ExpiresAt = expStr
	roomDTO, err := s.assembleRoom(ctx, q, roomRow, true)
	if err != nil {
		return Room{}, err
	}

	if err := tx.Commit(); err != nil {
		return Room{}, fmt.Errorf("commit reset pool: %w", err)
	}
	return roomDTO, nil
}

// DeleteExpired removes Draw Rooms past their TTL.
func (s *Service) DeleteExpired(ctx context.Context) (int64, error) {
	return store.New(s.db).DeleteExpiredDrawRooms(ctx, s.now().UTC().Format(time.RFC3339))
}

func (s *Service) getActiveRoom(ctx context.Context, q *store.Queries, code string) (store.DrawRoom, error) {
	if strings.TrimSpace(code) == "" {
		return store.DrawRoom{}, newError(http.StatusNotFound, "ROOM_NOT_FOUND", "抽签房间不存在或已过期")
	}
	roomRow, err := q.GetDrawRoomByCode(ctx, store.GetDrawRoomByCodeParams{
		Code:      code,
		ExpiresAt: s.now().UTC().Format(time.RFC3339),
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return store.DrawRoom{}, newError(http.StatusNotFound, "ROOM_NOT_FOUND", "抽签房间不存在或已过期")
		}
		return store.DrawRoom{}, fmt.Errorf("get draw room: %w", err)
	}
	return roomRow, nil
}

func (s *Service) requireManagedRoom(ctx context.Context, q *store.Queries, code, manageToken string) (store.DrawRoom, error) {
	roomRow, err := s.getActiveRoom(ctx, q, code)
	if err != nil {
		return store.DrawRoom{}, err
	}
	if manageToken == "" {
		return store.DrawRoom{}, newError(http.StatusUnauthorized, "MANAGE_TOKEN_REQUIRED", "需要提供管理凭证")
	}
	if !httpx.VerifyToken(manageToken, roomRow.ManageTokenHash) {
		return store.DrawRoom{}, newError(http.StatusForbidden, "INVALID_MANAGE_TOKEN", "管理凭证无效")
	}
	return roomRow, nil
}

func (s *Service) assembleRoom(ctx context.Context, q *store.Queries, row store.DrawRoom, canManage bool) (Room, error) {
	candidates, err := q.ListDrawCandidates(ctx, row.ID)
	if err != nil {
		return Room{}, fmt.Errorf("list candidates: %w", err)
	}
	roundRows, err := q.ListDrawRounds(ctx, row.ID)
	if err != nil {
		return Room{}, fmt.Errorf("list rounds: %w", err)
	}

	rounds := make([]Round, 0, len(roundRows))
	for _, r := range roundRows {
		mapped, err := mapRound(r)
		if err != nil {
			return Room{}, err
		}
		rounds = append(rounds, mapped)
	}

	return Room{
		Code:             row.Code,
		Title:            row.Title,
		AllowSelfJoin:    row.AllowSelfJoin == 1,
		CandidatesLocked: row.CandidatesLocked == 1,
		Archived:         row.Archived == 1,
		CanManage:        canManage,
		Candidates:       mapCandidates(candidates),
		Rounds:           rounds,
		CreatedAt:        row.CreatedAt,
		UpdatedAt:        row.UpdatedAt,
		ExpiresAt:        row.ExpiresAt,
	}, nil
}

func mapCandidates(rows []store.DrawCandidate) []Candidate {
	out := make([]Candidate, 0, len(rows))
	for _, c := range rows {
		out = append(out, Candidate{
			ID:         c.ID,
			Name:       c.Name,
			DrawnCount: int(c.DrawnCount),
			CreatedAt:  c.CreatedAt,
		})
	}
	return out
}

func mapRound(r store.DrawRound) (Round, error) {
	var res RoundResult
	if err := json.Unmarshal([]byte(r.ResultJson), &res); err != nil {
		return Round{}, fmt.Errorf("decode round result: %w", err)
	}
	return Round{
		ID:                 r.ID,
		RoundNumber:        int(r.RoundNumber),
		Mode:               r.Mode,
		WithoutReplacement: r.WithoutReplacement == 1,
		PoolSize:           int(r.PoolSize),
		Result:             res,
		DigestSHA256:       r.DigestSha256,
		CreatedAt:          r.CreatedAt,
	}, nil
}

func sanitizeCandidateBatch(raw []string, rejectEmpty bool) ([]string, error) {
	out := make([]string, 0, len(raw))
	seen := make(map[string]struct{}, len(raw))
	for _, entry := range raw {
		cleaned := httpx.CleanDisplayName(entry)
		if cleaned == "" {
			if rejectEmpty {
				return nil, newError(http.StatusBadRequest, "INVALID_CANDIDATE_NAME", "候选人名称不能为空")
			}
			continue
		}
		if utf8.RuneCountInString(cleaned) > MaxCandidateRunes {
			return nil, newError(http.StatusBadRequest, "INVALID_CANDIDATE_NAME", "候选人名称不能超过 60 个字符")
		}
		norm := httpx.NormalizeName(cleaned)
		if _, dup := seen[norm]; dup {
			continue
		}
		seen[norm] = struct{}{}
		out = append(out, cleaned)
	}
	return out, nil
}

func buildPool(candidates []store.DrawCandidate, mode string, withoutReplacement bool) []store.DrawCandidate {
	if mode != "pick" || !withoutReplacement {
		pool := make([]store.DrawCandidate, len(candidates))
		copy(pool, candidates)
		return pool
	}
	pool := make([]store.DrawCandidate, 0, len(candidates))
	for _, c := range candidates {
		if c.DrawnCount == 0 {
			pool = append(pool, c)
		}
	}
	return pool
}

func shuffleCandidates(items []store.DrawCandidate) error {
	for i := len(items) - 1; i > 0; i-- {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(i+1)))
		if err != nil {
			return fmt.Errorf("csprng shuffle: %w", err)
		}
		j := int(n.Int64())
		items[i], items[j] = items[j], items[i]
	}
	return nil
}

func computeRoundDigest(code string, roundNumber int64, mode string, poolSize int, resultJSON []byte, createdAt string) (string, error) {
	var nonce [16]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		return "", fmt.Errorf("generate digest nonce: %w", err)
	}
	h := sha256.New()
	_, _ = fmt.Fprintf(h, "%s|%d|%s|%d|%s|%s|", code, roundNumber, mode, poolSize, createdAt, hex.EncodeToString(nonce[:]))
	h.Write(resultJSON)
	return hex.EncodeToString(h.Sum(nil)), nil
}

func boolToInt64(v bool) int64 {
	if v {
		return 1
	}
	return 0
}
