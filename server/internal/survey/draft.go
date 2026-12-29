package survey

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/store"
)

type summary struct {
	Code       string    `json:"code"`
	Revision   int64     `json:"revision"`
	Title      string    `json:"title"`
	UpdatedAt  time.Time `json:"updatedAt"`
	Collecting bool      `json:"collecting"`
	Total      int64     `json:"total"`
}

type draft struct {
	Code       string          `json:"code"`
	Revision   int64           `json:"revision"`
	UpdatedAt  time.Time       `json:"updatedAt"`
	Definition json.RawMessage `json:"definition"`
	Batches    []batch         `json:"batches"`
}

func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	h.owner(w, r, nil, func(q *store.Queries) (any, error) {
		rows, err := q.ListSurveys(r.Context(), time.Now().UnixMilli())
		if err != nil {
			return nil, err
		}
		items := make([]summary, len(rows))
		for i, row := range rows {
			items[i] = summary{Code: row.Code, Revision: row.Revision, Title: row.Title, UpdatedAt: timestamp(row.UpdatedAt),
				Collecting: row.Collecting != 0, Total: row.Total}
		}
		return items, nil
	})
}

func snapshot(ctx context.Context, q *store.Queries, s store.Survey) (draft, error) {
	rows, err := q.ListSurveyBatches(ctx, store.ListSurveyBatchesParams{SurveyCode: s.Code, NowMs: time.Now().UnixMilli()})
	if err != nil {
		return draft{}, err
	}
	batches := make([]batch, len(rows))
	for i, row := range rows {
		batches[i] = batch{ID: row.ID, Revision: row.Revision, Title: row.Title, Notice: row.Notice,
			EnglishID: row.EnglishID, EnglishNotice: row.EnglishNotice, Purpose: row.Purpose, Individual: row.Individual != 0,
			CreatedAt: timestamp(row.CreatedAt), ExpiresAt: timestamp(row.ExpiresAt), Closed: row.Closed != 0, Total: row.Total}
	}
	return draft{Code: s.Code, Revision: s.Revision, UpdatedAt: timestamp(s.UpdatedAt), Definition: json.RawMessage(s.Definition), Batches: batches}, nil
}

// Browsing another draft to reuse a question does not open that project or
// require its collection history, notices or invitations.
func (h *Handler) source(w http.ResponseWriter, r *http.Request) {
	h.owner(w, r, nil, func(q *store.Queries) (any, error) {
		s, err := q.GetSurvey(r.Context(), r.PathValue("code"))
		if err != nil {
			return nil, err
		}
		return struct {
			Revision   int64           `json:"revision"`
			Definition json.RawMessage `json:"definition"`
		}{s.Revision, json.RawMessage(s.Definition)}, nil
	})
}

func (h *Handler) get(w http.ResponseWriter, r *http.Request) {
	h.owner(w, r, nil, func(q *store.Queries) (any, error) {
		ctx, code := r.Context(), r.PathValue("code")
		s, err := q.GetSurvey(ctx, code)
		if err != nil {
			return nil, err
		}
		if err = q.TouchSurvey(ctx, store.TouchSurveyParams{Code: code, OpenedAt: time.Now().UnixMilli()}); err != nil {
			return nil, err
		}
		return snapshot(ctx, q, s)
	})
}

func (h *Handler) save(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Revision   *int64     `json:"revision"`
		Definition definition `json:"definition"`
	}
	h.owner(w, r, &in, func(q *store.Queries) (any, error) {
		ctx, code := r.Context(), r.PathValue("code")
		if !keyPattern.MatchString(code) || in.Revision == nil || *in.Revision < 0 {
			return nil, invalid("问卷标识或修订号无效")
		}
		if err := in.Definition.validate(false); err != nil {
			return nil, err
		}
		content, err := json.Marshal(in.Definition)
		if err != nil {
			return nil, err
		}
		revision, now := *in.Revision, time.Now().UnixMilli()
		s, err := q.GetSurvey(ctx, code)
		switch {
		case errors.Is(err, sql.ErrNoRows) && revision == 0:
			err = q.CreateSurvey(ctx, store.CreateSurveyParams{Code: code, Definition: string(content), NowMs: now})
		case err != nil:
			return nil, err
		case s.Revision == revision+1 && s.Definition == string(content):
			// The client may have lost the acknowledgement after a successful save.
			return snapshot(ctx, q, s)
		case s.Revision != revision:
			return nil, errRevision
		default:
			var affected int64
			affected, err = q.UpdateSurvey(ctx, store.UpdateSurveyParams{Code: code, Revision: revision, Definition: string(content), NowMs: now})
			if err == nil && affected == 0 {
				return nil, errRevision
			}
		}
		if err != nil {
			return nil, err
		}
		if err := in.Definition.syncImages(ctx, q, code); err != nil {
			return nil, err
		}
		return snapshot(ctx, q, store.Survey{Code: code, Revision: revision + 1, UpdatedAt: now, Definition: string(content)})
	})
}

func (h *Handler) remove(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Revision int64 `json:"revision"`
	}
	h.owner(w, r, &in, func(q *store.Queries) (any, error) {
		if in.Revision < 1 {
			return nil, invalid("缺少问卷修订号")
		}
		ctx, code := r.Context(), r.PathValue("code")
		n, err := q.DeleteSurvey(ctx, store.DeleteSurveyParams{Code: code, Revision: in.Revision})
		if err == nil && n == 0 {
			if _, err = q.GetSurvey(ctx, code); err != nil {
				return nil, err
			}
			return nil, errRevision
		}
		return nil, err
	})
}
