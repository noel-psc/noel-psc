package messages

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

// Read request bodies outside SQLite's only connection, then check the session
// in the same snapshot as the protected read or write, even after a slow upload.
func (h *Handler) owner(w http.ResponseWriter, r *http.Request, body any, run func(*store.Queries) (any, error)) {
	ctx := r.Context()
	if body == nil {
		// The global CSRF check skips GET and HEAD. Apply the same origin policy
		// to private reads that expose contact information or draft settings.
		check := *r
		check.Method = http.MethodPost
		if h.origins.Check(&check) != nil {
			httpx.WriteError(w, r, http.StatusForbidden, "CROSS_ORIGIN", "请从本站发起操作")
			return
		}
	} else {
		if err := access.RequireOwner(ctx, h.q); err != nil {
			writeError(w, r, err)
			return
		}
		if err := decode(w, r, body); err != nil {
			writeError(w, r, err)
			return
		}
	}
	result, err := h.runAsOwner(ctx, run)
	if err != nil {
		writeError(w, r, err)
		return
	}
	if result == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, result)
}

func (h *Handler) runAsOwner(ctx context.Context, run func(*store.Queries) (any, error)) (any, error) {
	tx, err := h.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	q := h.q.WithTx(tx)
	if err := access.RequireOwner(ctx, q); err != nil {
		return nil, err
	}
	result, err := run(q)
	if err != nil {
		return nil, err
	}
	return result, tx.Commit()
}

type commentSettings struct {
	Enabled  bool  `json:"enabled"`
	Revision int64 `json:"revision"`
}

func (h *Handler) settings(w http.ResponseWriter, r *http.Request) {
	var change struct {
		Enabled  *bool `json:"enabled"`
		Revision int64 `json:"revision"`
	}
	var body any
	if r.Method == http.MethodPut {
		body = &change
	}
	h.owner(w, r, body, func(q *store.Queries) (any, error) {
		ctx, code := r.Context(), r.PathValue("code")
		if body == nil {
			row, err := q.GetCommentSettings(ctx, code)
			return commentSettings{Enabled: row.CommentsEnabled != 0, Revision: row.CommentsRevision}, err
		}
		if change.Enabled == nil || change.Revision < 1 {
			return nil, invalid("请指定留言开关及版本")
		}
		row, err := q.SetCommentSettings(ctx, store.SetCommentSettingsParams{
			Code: code, CommentsEnabled: flag(*change.Enabled), CommentsRevision: change.Revision,
		})
		if errors.Is(err, sql.ErrNoRows) {
			if _, err := q.GetCommentSettings(ctx, code); err != nil {
				return nil, err
			}
			return nil, errConflict
		}
		return commentSettings{Enabled: row.CommentsEnabled != 0, Revision: row.CommentsRevision}, err
	})
}

type inboxMessage struct {
	publicMessage
	Status    string  `json:"status"`
	Email     string  `json:"email"`
	Private   bool    `json:"private"`
	Revision  int64   `json:"revision"`
	NoteCode  string  `json:"noteCode,omitempty"`
	NoteTitle *string `json:"noteTitle,omitempty"`
	NoteOpen  *bool   `json:"noteOpen,omitempty"`
}

func (h *Handler) inbox(w http.ResponseWriter, r *http.Request) {
	h.owner(w, r, nil, func(q *store.Queries) (any, error) {
		query, before, err := pageQuery(r)
		if err != nil {
			return nil, err
		}
		status := query.Get("status")
		if len(query["status"]) != 1 || status != "pending" && status != "published" && status != "hidden" {
			return nil, invalid("请选择留言状态")
		}
		rows, err := q.ListInboxMessages(r.Context(), store.ListInboxMessagesParams{Status: status, BeforeID: before})
		if err != nil {
			return nil, err
		}
		var result page[inboxMessage]
		if len(rows) > pageSize {
			rows = rows[:pageSize]
			result.NextBefore = rows[pageSize-1].ID
		}
		result.Items = make([]inboxMessage, len(rows))
		for i, row := range rows {
			item := inboxMessage{
				publicMessage: publicMessage{ID: row.ID, Nickname: row.Nickname, Body: row.Body,
					Reply: row.Reply, CreatedAt: time.UnixMilli(row.CreatedAt).UTC()},
				Status: row.Status, Email: row.Email, Private: row.Private != 0, Revision: row.Revision,
			}
			if row.NoteCode.Valid {
				item.NoteCode = row.NoteCode.String
				item.NoteTitle = &row.NoteTitle
				item.NoteOpen = new(row.NoteOpen != 0)
			}
			result.Items[i] = item
		}
		return result, nil
	})
}

type version struct {
	Revision int64 `json:"revision"`
}

func (h *Handler) change(w http.ResponseWriter, r *http.Request) {
	var edit struct {
		version
		Status string  `json:"status"`
		Reply  *string `json:"reply"`
	}
	var body any = &edit
	remove := r.Method == http.MethodDelete
	if remove {
		body = &edit.version
	}
	h.owner(w, r, body, func(q *store.Queries) (any, error) {
		id, err := positiveID(r.PathValue("id"))
		if err != nil {
			return nil, err
		}
		if edit.Revision < 1 {
			return nil, invalid("请指定留言版本")
		}
		if !remove && (edit.Status != "published" && edit.Status != "hidden" || edit.Reply == nil || !validText(*edit.Reply)) {
			return nil, invalid("请选择公开或隐藏，回复最多 1000 字")
		}
		ctx := r.Context()
		current, err := q.GetMessageRevision(ctx, id)
		if err != nil {
			return nil, err
		}
		if current.Revision != edit.Revision {
			return nil, errConflict
		}
		var count int64
		if remove {
			count, err = q.DeleteMessage(ctx, store.DeleteMessageParams{ID: id, Revision: edit.Revision})
		} else {
			if current.Private != 0 && (edit.Status != "hidden" || *edit.Reply != "") {
				return nil, invalid("私密留言不能公开或在站内回复")
			}
			count, err = q.ModerateMessage(ctx, store.ModerateMessageParams{
				ID: id, Revision: edit.Revision, Status: edit.Status, Reply: trimText(*edit.Reply),
			})
		}
		if err == nil && count == 0 {
			err = errConflict
		}
		return nil, err
	})
}
