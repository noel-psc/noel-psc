package notes

import (
	"context"
	"net/http"
	"regexp"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
)

var noteCodePattern = regexp.MustCompile(`^[a-z0-9]{12}$`)

type homeSelection struct {
	Revision int64                          `json:"revision"`
	Selected *bool                          `json:"selected"`
	Previous httpx.OptionalNullable[string] `json:"previous"`
}

func (h *Handler) setHome(w http.ResponseWriter, r *http.Request) {
	var choice homeSelection
	if err := httpx.DecodeJSON(w, r, &choice); err != nil {
		writeError(w, r, errInvalidJSON)
		return
	}
	code := r.PathValue("code")
	if choice.Revision < 1 || choice.Selected == nil || choice.Previous.Set &&
		(!*choice.Selected || !noteCodePattern.MatchString(choice.Previous.Value) || choice.Previous.Value == code) {
		writeError(w, r, invalidNote("请指定文章版本和原首页文章"))
		return
	}
	if err := h.changeHome(r.Context(), code, choice); err != nil {
		writeError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) changeHome(ctx context.Context, code string, choice homeSelection) error {
	tx, q, err := h.beginWrite(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	target, err := q.GetHomeTarget(ctx, code)
	if err != nil {
		return err
	}
	// Removing a selection must still refer to the same displayed article.
	expected := choice.Previous.Value
	if !*choice.Selected {
		expected = code
	}
	if target.PublishedAt == 0 || target.Revision != choice.Revision || target.CurrentHome != expected {
		return errConflict
	}
	if expected != "" {
		if err := q.ClearHomeNote(ctx); err != nil {
			return err
		}
	}
	if *choice.Selected {
		if err := q.SelectHomeNote(ctx, code); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (h *Handler) preview(w http.ResponseWriter, r *http.Request) {
	var c change
	if err := c.decode(w, r, create); err != nil {
		writeError(w, r, err)
		return
	}
	preview, err := makeExcerpt(c.Body.Value, c.Document, c.ExcerptAfter.Value)
	if err != nil {
		writeError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, preview)
}
