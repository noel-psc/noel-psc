package notes

import (
	"encoding/json/jsontext"
	"net/http"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

type draft struct {
	Code         string         `json:"code"`
	Title        string         `json:"title"`
	Font         string         `json:"font"`
	Author       string         `json:"author,omitempty"`
	Body         string         `json:"body"`
	Document     jsontext.Value `json:"document,omitempty"`
	ExcerptAfter int64          `json:"excerptAfter"`
	Revision     int64          `json:"revision"`
	State        string         `json:"state"`
	UpdatedAt    time.Time      `json:"updatedAt"`
	PublishedAt  time.Time      `json:"publishedAt,omitzero"`
}

type workspaceNote struct {
	Code      string    `json:"code"`
	Revision  int64     `json:"revision"`
	Home      bool      `json:"home"`
	Label     string    `json:"label"`
	Author    string    `json:"author,omitempty"`
	State     string    `json:"state"`
	UpdatedAt time.Time `json:"updatedAt"`
}

func state(revision, publishedRevision int64) string {
	switch publishedRevision {
	case 0:
		return "draft"
	case revision:
		return "published"
	default:
		return "revised"
	}
}

func asDraft(row store.GetNoteDraftRow) draft {
	d := draft{
		Code: row.Code, Title: row.Title, Author: row.Author, Font: row.Font,
		Body: row.Body, Document: jsontext.Value(row.Document), ExcerptAfter: row.ExcerptAfter, Revision: row.Revision,
		State: state(row.Revision, row.PublishedRevision), UpdatedAt: time.UnixMilli(row.UpdatedAt).UTC(),
	}
	if row.PublishedAt != 0 {
		d.PublishedAt = time.UnixMilli(row.PublishedAt).UTC()
	}
	return d
}

func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	rows, err := h.q.ListWorkspaceNotes(r.Context())
	if err != nil {
		writeError(w, r, err)
		return
	}
	items := make([]workspaceNote, len(rows))
	for i, row := range rows {
		items[i] = workspaceNote{
			Code: row.Code, Label: label(row.Title, row.Opening), Author: row.Author,
			Revision: row.Revision, Home: row.Home != 0,
			State: state(row.Revision, row.PublishedRevision), UpdatedAt: time.UnixMilli(row.UpdatedAt).UTC(),
		}
	}
	httpx.WriteJSON(w, http.StatusOK, items)
}

func (h *Handler) draft(w http.ResponseWriter, r *http.Request) {
	row, err := h.q.GetNoteDraft(r.Context(), r.PathValue("code"))
	if err != nil {
		writeError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, asDraft(row))
}
