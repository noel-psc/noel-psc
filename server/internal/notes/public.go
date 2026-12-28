package notes

import (
	"context"
	"database/sql"
	"encoding/json/jsontext"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
)

type publication struct {
	Code        string         `json:"code"`
	Title       string         `json:"title"`
	Author      string         `json:"author,omitempty"`
	Body        string         `json:"body"`
	Document    jsontext.Value `json:"document,omitempty"`
	PublishedAt time.Time      `json:"publishedAt"`
}

type earlierNote struct {
	Code        string    `json:"code"`
	Label       string    `json:"label"`
	Author      string    `json:"author,omitempty"`
	PublishedAt time.Time `json:"publishedAt"`
}

type feed struct {
	Latest    *publication  `json:"latest,omitempty"`
	Truncated bool          `json:"truncated"`
	Earlier   []earlierNote `json:"earlier"`
}

func (h *Handler) published(w http.ResponseWriter, r *http.Request) {
	row, err := h.q.GetPublishedNote(r.Context(), r.PathValue("code"))
	if err != nil {
		writeError(w, r, err)
		return
	}
	etag := fmt.Sprintf(`"note-%s-%d"`, row.Code, row.PublishedRevision)
	w.Header().Set("Cache-Control", "public, no-cache")
	w.Header().Set("ETag", etag)
	if matchETag(r.Header.Get("If-None-Match"), etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, publication{
		Code: row.Code, Title: row.PublishedTitle, Author: row.PublishedAuthor, Body: row.PublishedBody,
		Document: jsontext.Value(row.PublishedDocument), PublishedAt: time.UnixMilli(row.PublishedAt).UTC(),
	})
}

func (h *Handler) feed(w http.ResponseWriter, r *http.Request) {
	items, etag, err := h.readFeed(r.Context())
	if err != nil {
		writeError(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "public, no-cache")
	w.Header().Set("ETag", etag)
	if matchETag(r.Header.Get("If-None-Match"), etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, items)
}

func (h *Handler) readFeed(ctx context.Context) (feed, string, error) {
	// A simultaneous publication must not change which row the index skips.
	tx, err := h.db.BeginTx(ctx, nil)
	if err != nil {
		return feed{}, "", err
	}
	defer tx.Rollback()
	q := h.q.WithTx(tx)
	latest, err := q.GetLatestNote(ctx)
	if errors.Is(err, sql.ErrNoRows) {
		return feed{Earlier: []earlierNote{}}, `"feed-empty"`, nil
	}
	if err != nil {
		return feed{}, "", err
	}
	rows, err := q.ListEarlierNotes(ctx)
	if err != nil {
		return feed{}, "", err
	}
	if err := tx.Commit(); err != nil {
		return feed{}, "", err
	}
	body, truncated := excerpt(latest.Excerpt)
	items := feed{
		Latest: &publication{
			Code: latest.Code, Title: latest.PublishedTitle, Author: latest.PublishedAuthor, Body: body,
			Document: jsontext.Value(latest.PublishedDocument), PublishedAt: time.UnixMilli(latest.PublishedAt).UTC(),
		},
		Truncated: truncated, Earlier: make([]earlierNote, len(rows)),
	}
	for i, row := range rows {
		items.Earlier[i] = earlierNote{
			Code: row.Code, Label: label(row.PublishedTitle, row.Opening), Author: row.PublishedAuthor,
			PublishedAt: time.UnixMilli(row.PublishedAt).UTC(),
		}
	}
	etag := fmt.Sprintf(`"feed-%s-%d-%d"`, latest.Code, latest.PublishedRevision, len(rows))
	return items, etag, nil
}
