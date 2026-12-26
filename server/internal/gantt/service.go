package gantt

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

const (
	activeTTL   = 30 * 24 * time.Hour
	archivedTTL = 90 * 24 * time.Hour
	sessionTTL  = 24 * time.Hour
)

type DomainError struct {
	Status  int
	Code    string
	Message string
}

func (e *DomainError) Error() string { return e.Code + ": " + e.Message }

func invalid(message string) error {
	return &DomainError{http.StatusBadRequest, "INVALID_BOARD", message}
}

var (
	errUnauthorized = &DomainError{http.StatusUnauthorized, "UNAUTHORIZED", "请先提供访问凭证"}
	errForbidden    = &DomainError{http.StatusForbidden, "FORBIDDEN", "访问凭证无效或已失效"}
	errNotFound     = &DomainError{http.StatusNotFound, "NOT_FOUND", "看板不存在或已过期"}
	errRateLimited  = &DomainError{http.StatusTooManyRequests, "RATE_LIMITED", "操作过于频繁，请稍后再试"}
)

type Service struct {
	db        *sql.DB
	queries   *store.Queries
	passwords passphrases
}

func NewService(db *sql.DB) *Service {
	return &Service{
		db:      db,
		queries: store.New(db),
		passwords: passphrases{
			slots: make(chan struct{}, concurrentKeys),
			tries: make(map[attemptKey]failures),
		},
	}
}

type CreateBoardRequest struct {
	Data       BoardData `json:"data"`
	Passphrase string    `json:"passphrase"`
}

type CreateBoardResponse struct {
	Board       Board  `json:"board"`
	ManageToken string `json:"manageToken"`
}

func (s *Service) CreateBoard(ctx context.Context, req CreateBoardRequest) (CreateBoardResponse, error) {
	data, err := req.Data.encode()
	if err != nil {
		return CreateBoardResponse{}, err
	}
	hash, err := s.passwords.hash(req.Passphrase)
	if err != nil {
		return CreateBoardResponse{}, err
	}
	code, err := httpx.GenerateCode(10)
	if err != nil {
		return CreateBoardResponse{}, err
	}
	manager, err := httpx.GenerateToken()
	if err != nil {
		return CreateBoardResponse{}, err
	}
	row, err := s.queries.CreateGanttBoard(ctx, store.CreateGanttBoardParams{
		Code:            code,
		DataJson:        data,
		ManageTokenHash: httpx.HashToken(manager),
		PassphraseHash:  hash,
		ExpiresAt:       time.Now().Add(activeTTL).Unix(),
	})
	if err != nil {
		return CreateBoardResponse{}, err
	}
	return CreateBoardResponse{Board: snapshot(row, true), ManageToken: manager}, nil
}

func (s *Service) load(ctx context.Context, code string) (store.GanttBoard, error) {
	row, err := s.queries.GetGanttBoard(ctx, store.GetGanttBoardParams{Code: code, ExpiresAt: time.Now().Unix()})
	if errors.Is(err, sql.ErrNoRows) {
		return row, errNotFound
	}
	return row, err
}

func verifyManager(row store.GanttBoard, header []string) error {
	if len(header) == 0 {
		return errUnauthorized
	}
	if len(header) != 1 || !httpx.VerifyToken(header[0], row.ManageTokenHash) {
		return errForbidden
	}
	return nil
}

// Bind the insert to the verified passphrase hash. A concurrent rotation
// cannot resurrect a session, even though key derivation runs outside SQLite.
func (s *Service) issueSession(ctx context.Context, row store.GanttBoard) (string, error) {
	token, err := httpx.GenerateToken()
	if err != nil {
		return "", err
	}
	now := time.Now()
	created, err := s.queries.CreateGanttSession(ctx, store.CreateGanttSessionParams{
		TokenHash:      httpx.HashToken(token),
		SessionExpiry:  now.Add(sessionTTL).Unix(),
		Code:           row.Code,
		PassphraseHash: row.PassphraseHash,
		NowSec:         now.Unix(),
	})
	if err != nil {
		return "", err
	}
	if created == 0 {
		return "", errForbidden
	}
	return token, nil
}

func (s *Service) Unlock(ctx context.Context, code, ip, passphrase string) (Board, string, error) {
	if err := validatePassphrase(passphrase); err != nil {
		return Board{}, "", err
	}
	row, err := s.load(ctx, code)
	if err != nil {
		return Board{}, "", err
	}
	if err := s.passwords.verify(attemptKey{code, ip}, passphrase, row.PassphraseHash); err != nil {
		return Board{}, "", err
	}
	token, err := s.issueSession(ctx, row)
	if err != nil {
		return Board{}, "", err
	}
	return snapshot(row, false), token, nil
}

func (s *Service) sessionExpiry(ctx context.Context, code, sessionHash string) (int64, error) {
	if sessionHash == "" {
		return 0, errUnauthorized
	}
	expires, err := s.queries.GetGanttSessionExpiry(ctx, store.GetGanttSessionExpiryParams{
		TokenHash: sessionHash,
		Code:      code,
		ExpiresAt: time.Now().Unix(),
	})
	if errors.Is(err, sql.ErrNoRows) {
		return 0, errForbidden
	}
	return expires, err
}

// A supplied capability must be valid even when a viewer cookie is present.
// Only a manager reading a snapshot may establish a missing viewer session.
func (s *Service) GetBoard(ctx context.Context, code string, manager []string, sessionHash string) (Board, string, error) {
	if len(manager) == 0 && sessionHash == "" {
		return Board{}, "", errUnauthorized
	}
	row, err := s.load(ctx, code)
	if err != nil {
		return Board{}, "", err
	}
	manage := len(manager) != 0
	if manage {
		if err := verifyManager(row, manager); err != nil {
			return Board{}, "", err
		}
	}
	var token string
	_, err = s.sessionExpiry(ctx, code, sessionHash)
	if manage && (err == errUnauthorized || err == errForbidden) {
		token, err = s.issueSession(ctx, row)
	}
	if err != nil {
		return Board{}, "", err
	}
	return snapshot(row, manage), token, nil
}

func (s *Service) Leave(ctx context.Context, code, sessionHash string) (bool, error) {
	_, err := s.sessionExpiry(ctx, code, sessionHash)
	if err == errUnauthorized || err == errForbidden {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	err = s.queries.DeleteGanttSession(ctx, store.DeleteGanttSessionParams{Code: code, TokenHash: sessionHash})
	return err == nil, err
}

func (s *Service) DeleteExpired(ctx context.Context) (boards, sessions int64, err error) {
	now := time.Now()
	s.passwords.forgetExpired(now)
	sessions, err = s.queries.DeleteExpiredGanttSessions(ctx, now.Unix())
	if err != nil {
		return 0, 0, err
	}
	boards, err = s.queries.DeleteExpiredGanttBoards(ctx, now.Unix())
	return boards, sessions, err
}
