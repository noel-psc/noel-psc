package notes

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strconv"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/imageupload"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

func (h *Handler) uploadImage(w http.ResponseWriter, r *http.Request) {
	mediaType, data := imageupload.Read(w, r, imageupload.Original)
	if data == nil {
		return
	}
	id, err := httpx.GenerateCode(24)
	if err != nil {
		writeError(w, r, err)
		return
	}
	ctx := r.Context()
	tx, q, err := h.beginWrite(ctx)
	if err != nil {
		writeError(w, r, err)
		return
	}
	defer tx.Rollback()
	if err := q.CreateNoteImage(ctx, store.CreateNoteImageParams{ID: id, Mime: mediaType, Data: data}); err != nil {
		writeError(w, r, err)
		return
	}
	if err := tx.Commit(); err != nil {
		writeError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, map[string]string{"src": imagePath + id})
}

// Read the session and publication references from a single snapshot.
func (h *Handler) readImage(ctx context.Context, id string) (store.GetNoteImageRow, error) {
	tx, err := h.db.BeginTx(ctx, nil)
	if err != nil {
		return store.GetNoteImageRow{}, err
	}
	defer tx.Rollback()
	q := h.q.WithTx(tx)
	return q.GetNoteImage(ctx, store.GetNoteImageParams{ID: id, Owner: access.RequireOwner(ctx, q) == nil})
}

func (h *Handler) image(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	row, err := h.readImage(r.Context(), id)
	if errors.Is(err, sql.ErrNoRows) {
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "插图不存在")
		return
	}
	if err != nil {
		writeError(w, r, err)
		return
	}
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	if row.IsPublished == 1 {
		etag := `"img-` + id + `"`
		if httpx.NotModified(w, r, etag) {
			return
		}
	} else {
		w.Header().Set("Cache-Control", "no-store, no-transform")
	}
	w.Header().Set("Content-Type", row.Mime)
	w.Header().Set("Content-Length", strconv.Itoa(len(row.Data)))
	if r.Method != http.MethodHead {
		_, _ = w.Write(row.Data)
	}
}

// DeleteUnusedImages removes images left unreferenced for over a day.
func DeleteUnusedImages(ctx context.Context, db *sql.DB) (int64, error) {
	return store.New(db).DeleteUnusedNoteImages(ctx)
}
