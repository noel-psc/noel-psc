package gantt

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

type Summary struct {
	Code      string    `json:"code"`
	Title     string    `json:"title"`
	Archived  bool      `json:"archived"`
	Mode      string    `json:"mode"`
	Total     int64     `json:"total"`
	Completed int64     `json:"completed"`
	Revision  int64     `json:"revision"`
	ExpiresAt time.Time `json:"expiresAt,omitzero"`
}

func summary(row store.GanttSummary) Summary {
	return Summary{
		Code: row.Code, Title: row.Title, Archived: row.Archived != 0, Mode: row.Mode,
		Total: row.Total, Completed: row.Completed, Revision: row.Revision, ExpiresAt: expiryTime(row.ExpiresAt),
	}
}

func (s *Service) ListWorkspace(ctx context.Context) ([]Summary, error) {
	if err := access.RequireOwner(ctx, s.queries); err != nil {
		return nil, err
	}
	rows, err := s.queries.ListWorkspaceGantt(ctx)
	if err != nil {
		return nil, err
	}
	items := make([]Summary, len(rows))
	for i, row := range rows {
		items[i] = summary(row)
	}
	return items, nil
}

func (s *Service) GetManagedSummary(ctx context.Context, code, manageToken string) (Summary, error) {
	// Resolve the capability and progress from the same policy snapshot.
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Summary{}, err
	}
	defer tx.Rollback()
	q := s.queries.WithTx(tx)
	if err := access.RequireManagementLink(ctx, q, "gantt", code, manageToken); err != nil {
		return Summary{}, err
	}
	row, err := q.GetManagedGanttSummary(ctx, store.GetManagedGanttSummaryParams{Code: code, NowSec: unixSeconds(time.Now())})
	if errors.Is(err, sql.ErrNoRows) {
		return Summary{}, errNotFound
	}
	if err != nil {
		return Summary{}, err
	}
	return summary(row), nil
}
