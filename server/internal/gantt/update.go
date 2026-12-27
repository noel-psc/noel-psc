package gantt

import (
	"context"
	"database/sql"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"net/http"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

// Explicit null counts as a supplied change and never passes validation.
type change[T any] struct {
	set   bool
	value T
}

func (c *change[T]) UnmarshalJSONFrom(d *jsontext.Decoder) error {
	c.set = true
	return json.UnmarshalDecode(d, &c.value, json.RejectUnknownMembers(true))
}

type UpdateBoardRequest struct {
	Revision int64             `json:"revision"`
	Data     change[BoardData] `json:"data"`
	Archived change[bool]      `json:"archived"`
}

var errConflict = &DomainError{http.StatusConflict, "REVISION_CONFLICT", "看板已更新，请刷新后重试"}

func (s *Service) UpdateBoard(ctx context.Context, code, manageToken string, req UpdateBoardRequest) (Board, error) {
	if req.Revision < 1 || req.Data.set == req.Archived.set || (req.Archived.set && !req.Archived.value) {
		return Board{}, invalid("请提供有效版本号，并且只提交编辑或归档中的一项")
	}
	// Validate and encode the schedule before taking the single SQLite writer.
	params := store.UpdateGanttBoardParams{Code: code, Revision: req.Revision}
	if req.Data.set {
		data, err := req.Data.value.encode()
		if err != nil {
			return Board{}, err
		}
		params.DataJson = data
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Board{}, err
	}
	defer tx.Rollback()
	q := s.queries.WithTx(tx)
	row, grant, err := loadBoard(ctx, q, code, manageToken)
	if err != nil {
		return Board{}, err
	}
	if err := grant.RequireManager(); err != nil {
		return Board{}, err
	}
	if row.Archived != 0 {
		return Board{}, &DomainError{http.StatusConflict, "BOARD_ARCHIVED", "看板已归档，不能再修改"}
	}
	ttl := activeTTL
	if req.Archived.set {
		params.Archived = 1
		params.DataJson = row.DataJson
		ttl = archivedTTL
	}
	now := time.Now()
	params.NowSec = unixSeconds(now)
	if row.ExpiresAt.Valid {
		params.GuestExpiry = unixSeconds(now.Add(ttl))
	}
	updated, err := q.UpdateGanttBoard(ctx, params)
	if errors.Is(err, sql.ErrNoRows) {
		if row.ExpiresAt.Valid && params.NowSec.Int64 >= row.ExpiresAt.Int64 {
			return Board{}, errNotFound
		}
		return Board{}, errConflict
	}
	if err != nil {
		return Board{}, err
	}
	if err := tx.Commit(); err != nil {
		return Board{}, err
	}
	return snapshot(updated, true), nil
}

type DeleteBoardRequest struct {
	Revision int64 `json:"revision"`
}

func (s *Service) DeleteBoard(ctx context.Context, code, manageToken string, req DeleteBoardRequest) error {
	if req.Revision < 1 {
		return invalid("请提供有效版本号")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	q := s.queries.WithTx(tx)
	now := unixSeconds(time.Now())
	if err := access.RequirePolicyManager(ctx, q, "gantt", code, manageToken); err != nil {
		return err
	}
	deleted, err := q.DeleteGanttBoard(ctx, store.DeleteGanttBoardParams{Code: code, Revision: req.Revision, NowSec: now})
	if err != nil {
		return err
	}
	if deleted == 0 {
		return errConflict
	}
	return tx.Commit()
}
