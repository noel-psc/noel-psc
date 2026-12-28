package gantt

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

const (
	activeTTL   = 30 * 24 * time.Hour
	archivedTTL = 90 * 24 * time.Hour
)

func unixSeconds(t time.Time) sql.NullInt64 {
	return sql.NullInt64{Int64: t.Unix(), Valid: true}
}

type DomainError struct {
	Status  int
	Code    string
	Message string
}

func (e *DomainError) Error() string { return e.Code + ": " + e.Message }

func invalid(message string) error {
	return &DomainError{http.StatusBadRequest, "INVALID_BOARD", message}
}

var errNotFound = &DomainError{http.StatusNotFound, "NOT_FOUND", "看板不存在或已过期"}

type Service struct {
	db      *sql.DB
	queries *store.Queries
}

func NewService(db *sql.DB) *Service {
	return &Service{db: db, queries: store.New(db)}
}

type CreateBoardRequest struct {
	Data   BoardData       `json:"data"`
	Access *access.Options `json:"access"`
}

type CreateBoardResponse struct {
	Board       Board  `json:"board"`
	ManageToken string `json:"manageToken,omitempty"`
}

func (s *Service) CreateBoard(ctx context.Context, req CreateBoardRequest) (CreateBoardResponse, error) {
	data, err := req.Data.encode()
	if err != nil {
		return CreateBoardResponse{}, err
	}
	creation, err := access.Prepare("gantt", req.Access)
	if err != nil {
		return CreateBoardResponse{}, err
	}
	code, err := httpx.GenerateCode(10)
	if err != nil {
		return CreateBoardResponse{}, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return CreateBoardResponse{}, err
	}
	defer tx.Rollback()
	q := s.queries.WithTx(tx)
	params := store.CreateGanttBoardParams{Code: code, DataJson: data}
	if !req.Access.Workspace {
		params.ExpiresAt = unixSeconds(time.Now().Add(activeTTL))
	}
	row, err := q.CreateGanttBoard(ctx, params)
	if err != nil {
		return CreateBoardResponse{}, err
	}
	if err := creation.Save(ctx, q, code); err != nil {
		return CreateBoardResponse{}, err
	}
	if err := tx.Commit(); err != nil {
		return CreateBoardResponse{}, err
	}
	return CreateBoardResponse{Board: snapshot(row, true), ManageToken: creation.ManageToken}, nil
}

func loadBoard(ctx context.Context, q *store.Queries, code, manageToken string) (store.GanttBoard, access.Grant, error) {
	row, err := q.GetGanttBoard(ctx, store.GetGanttBoardParams{Code: code, NowSec: unixSeconds(time.Now())})
	if errors.Is(err, sql.ErrNoRows) {
		return row, access.Grant{}, errNotFound
	}
	if err != nil {
		return row, access.Grant{}, err
	}
	grant, err := access.Check(ctx, q, "gantt", code, manageToken)
	return row, grant, err
}

func (s *Service) GetBoard(ctx context.Context, code, manageToken string) (Board, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return Board{}, err
	}
	defer tx.Rollback()
	row, grant, err := loadBoard(ctx, s.queries.WithTx(tx), code, manageToken)
	if err != nil {
		return Board{}, err
	}
	return snapshot(row, grant.CanManage), nil
}

func (s *Service) DeleteExpired(ctx context.Context) (int64, error) {
	return s.queries.DeleteExpiredGanttBoards(ctx, unixSeconds(time.Now()))
}
