package notes

import (
	"context"
	"database/sql"
	"encoding/json"
	"encoding/json/jsontext"
	"errors"
	"net/http"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
)

// Publication contains only reader-visible fields. The detail query populates
// both immediate links from the same SQLite snapshot as the article itself.
type Publication struct {
	Code        string         `json:"code"`
	Title       string         `json:"title"`
	Font        string         `json:"font"`
	Author      string         `json:"author,omitempty"`
	Body        string         `json:"body"`
	Document    jsontext.Value `json:"document,omitempty"`
	PublishedAt time.Time      `json:"publishedAt"`
	Older       *NoteLink      `json:"older,omitempty"`
	Newer       *NoteLink      `json:"newer,omitempty"`
}

type NoteLink struct {
	Code  string `json:"code"`
	Label string `json:"label"`
}

type archiveEntry struct {
	NoteLink
	Author      string    `json:"author,omitempty"`
	PublishedAt time.Time `json:"publishedAt"`
}

type Feed struct {
	Featured  *Publication   `json:"featured,omitempty"`
	Truncated bool           `json:"truncated"`
	Archive   []archiveEntry `json:"archive"`
}

func (h *Handler) ReadPublication(ctx context.Context, code string) (*Publication, error) {
	row, err := h.q.GetPublishedNote(ctx, code)
	if err != nil {
		return nil, err
	}
	p := &Publication{
		Code: row.Code, Title: row.PublishedTitle, Author: row.PublishedAuthor, Font: row.PublishedFont, Body: row.PublishedBody,
		Document: jsontext.Value(row.PublishedDocument), PublishedAt: time.UnixMilli(row.PublishedAt).UTC(),
	}
	if row.OlderCode.Valid {
		p.Older = &NoteLink{Code: row.OlderCode.String, Label: label(row.OlderTitle.String, row.OlderOpening)}
	}
	if row.NewerCode.Valid {
		p.Newer = &NoteLink{Code: row.NewerCode.String, Label: label(row.NewerTitle.String, row.NewerOpening)}
	}
	return p, nil
}

func (h *Handler) ReadFeed(ctx context.Context) (Feed, error) {
	// Take one snapshot so a concurrent replacement can neither lose nor duplicate a row.
	tx, err := h.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return Feed{}, err
	}
	defer tx.Rollback()
	q := h.q.WithTx(tx)
	home, err := q.GetHomeNote(ctx)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return Feed{}, err
	}
	rows, err := q.ListNoteArchive(ctx)
	if err != nil {
		return Feed{}, err
	}
	if err := tx.Commit(); err != nil {
		return Feed{}, err
	}
	items := Feed{Archive: make([]archiveEntry, len(rows))}
	if home.Code != "" {
		preview, err := makeExcerpt(home.PublishedBody, jsontext.Value(home.PublishedDocument), home.PublishedExcerptAfter)
		if err != nil {
			return Feed{}, err
		}
		items.Featured = &Publication{
			Code: home.Code, Title: home.PublishedTitle, Author: home.PublishedAuthor, Font: home.PublishedFont,
			Body: preview.Body, Document: preview.Document, PublishedAt: time.UnixMilli(home.PublishedAt).UTC(),
		}
		items.Truncated = preview.Truncated
	}
	for i, row := range rows {
		items.Archive[i] = archiveEntry{
			NoteLink: NoteLink{Code: row.Code, Label: label(row.PublishedTitle, row.Opening)},
			Author:   row.PublishedAuthor, PublishedAt: time.UnixMilli(row.PublishedAt).UTC(),
		}
	}
	return items, nil
}

func (h *Handler) published(w http.ResponseWriter, r *http.Request) {
	item, err := h.ReadPublication(r.Context(), r.PathValue("code"))
	if err != nil {
		writeError(w, r, err)
		return
	}
	writePublicationJSON(w, r, item)
}

func (h *Handler) feed(w http.ResponseWriter, r *http.Request) {
	items, err := h.ReadFeed(r.Context())
	if err != nil {
		writeError(w, r, err)
		return
	}
	writePublicationJSON(w, r, items)
}

func writePublicationJSON(w http.ResponseWriter, r *http.Request, v any) {
	body, err := json.Marshal(v)
	if err != nil {
		httpx.WriteInternalError(w, r, err)
		return
	}
	httpx.NewPublicResponse("application/json; charset=utf-8", body).ServeHTTP(w, r)
}
