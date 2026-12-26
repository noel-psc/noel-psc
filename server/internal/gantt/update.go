package gantt

import (
	"context"
	"database/sql"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"net/http"
	"time"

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
	Revision   int64             `json:"revision"`
	Data       change[BoardData] `json:"data"`
	Passphrase change[string]    `json:"passphrase"`
	Archived   change[bool]      `json:"archived"`
}

var errConflict = &DomainError{http.StatusConflict, "REVISION_CONFLICT", "看板已更新，请刷新后再编辑"}

func (s *Service) UpdateBoard(ctx context.Context, code string, manager []string, req UpdateBoardRequest) (Board, error) {
	if len(manager) == 0 {
		return Board{}, errUnauthorized
	}
	row, err := s.load(ctx, code)
	if err != nil {
		return Board{}, err
	}
	if err := verifyManager(row, manager); err != nil {
		return Board{}, err
	}
	if row.Archived != 0 {
		return Board{}, &DomainError{http.StatusConflict, "BOARD_ARCHIVED", "看板已归档，不能再修改"}
	}
	changes := 0
	for _, set := range []bool{req.Data.set, req.Passphrase.set, req.Archived.set} {
		if set {
			changes++
		}
	}
	if changes != 1 || req.Revision < 1 || (req.Archived.set && !req.Archived.value) {
		return Board{}, invalid("请提供有效版本号，并且只提交编辑、换口令或归档中的一项")
	}
	if row.Revision != req.Revision {
		return Board{}, errConflict
	}

	ttl := activeTTL
	switch {
	case req.Data.set:
		row.DataJson, err = req.Data.value.encode()
	case req.Passphrase.set:
		row.PassphraseHash, err = s.passwords.hash(req.Passphrase.value)
	case req.Archived.set:
		row.Archived = 1
		ttl = archivedTTL
	}
	if err != nil {
		return Board{}, err
	}

	// Keep expensive validation and PBKDF2 outside the single SQLite writer.
	// The update itself rechecks revision, archive status and expiry.
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Board{}, err
	}
	defer tx.Rollback()
	q := s.queries.WithTx(tx)
	now := time.Now()
	updated, err := q.UpdateGanttBoard(ctx, store.UpdateGanttBoardParams{
		DataJson:       row.DataJson,
		PassphraseHash: row.PassphraseHash,
		Archived:       row.Archived,
		ExpiresAt:      now.Add(ttl).Unix(),
		Code:           code,
		Revision:       req.Revision,
		NowSec:         now.Unix(),
	})
	if errors.Is(err, sql.ErrNoRows) {
		if now.Unix() >= row.ExpiresAt {
			return Board{}, errNotFound
		}
		return Board{}, errConflict
	}
	if err != nil {
		return Board{}, err
	}
	if req.Passphrase.set {
		if err := q.RevokeGanttSessions(ctx, code); err != nil {
			return Board{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return Board{}, err
	}
	return snapshot(updated, true), nil
}
