package notes

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

type operation int

const (
	create operation = iota
	save
	publish
	withdraw
	remove
)

type invalidNote string

func (e invalidNote) Error() string { return string(e) }

var (
	errInvalidJSON = errors.New("请求体 JSON 格式错误")
	errConflict    = errors.New("小记的版本或发布状态已变化，请重新读取")
)

type noteText struct {
	Title *string `json:"title"`
	Body  *string `json:"body"`
}

type noteRevision struct {
	Revision int64 `json:"revision"`
}

type change struct {
	noteText
	noteRevision
}

func (c *change) decode(w http.ResponseWriter, r *http.Request, op operation) error {
	// Restrict each operation to its own fields, including explicit nulls.
	var dst any = c
	switch op {
	case create:
		dst = &c.noteText
	case publish, withdraw, remove:
		dst = &c.noteRevision
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	if err := json.UnmarshalRead(r.Body, dst, json.RejectUnknownMembers(true)); err != nil {
		return errInvalidJSON
	}
	if op != create && c.Revision < 1 {
		return invalidNote("请指定已保存的小记版本")
	}
	if op != create && op != save {
		return nil
	}
	if c.Title == nil || c.Body == nil {
		return invalidNote("请同时提交标题和正文，无标题时请传空字符串")
	}
	if strings.ContainsAny(*c.Title, lineBreaks+"\x00") || strings.ContainsRune(*c.Body, '\x00') {
		return invalidNote("标题不能换行，标题和正文不能包含空字符")
	}
	if utf8.RuneCountInString(*c.Title) > 120 || utf8.RuneCountInString(*c.Body) > 50000 {
		return invalidNote("标题最多 120 字，正文最多 50000 字")
	}
	*c.Title = strings.TrimSpace(*c.Title)
	if strings.TrimSpace(*c.Body) == "" {
		if *c.Title == "" {
			return invalidNote("请填写标题或正文")
		}
		*c.Body = ""
	}
	return nil
}

func (h *Handler) write(op operation) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var c change
		if err := c.decode(w, r, op); err != nil {
			writeError(w, r, err)
			return
		}
		row, err := h.changeDraft(r.Context(), r.PathValue("code"), op, c)
		if err != nil {
			writeError(w, r, err)
			return
		}
		switch op {
		case remove:
			w.WriteHeader(http.StatusNoContent)
		case create:
			httpx.WriteJSON(w, http.StatusCreated, asDraft(row))
		default:
			httpx.WriteJSON(w, http.StatusOK, asDraft(row))
		}
	}
}

func (h *Handler) changeDraft(ctx context.Context, code string, op operation, c change) (store.GetNoteDraftRow, error) {
	if op == create {
		var err error
		code, err = httpx.GenerateCode(12)
		if err != nil {
			return store.GetNoteDraftRow{}, err
		}
	}
	tx, err := h.db.BeginTx(ctx, nil)
	if err != nil {
		return store.GetNoteDraftRow{}, err
	}
	defer tx.Rollback()
	q := h.q.WithTx(tx)
	// The owner may have locked the workspace while the request was uploading.
	if err := access.RequireOwner(ctx, q); err != nil {
		return store.GetNoteDraftRow{}, err
	}
	row, err := c.apply(ctx, q, code, op)
	if errors.Is(err, sql.ErrNoRows) {
		// Distinguish a missing note from a failed revision or state predicate.
		current, err := q.GetNoteDraft(ctx, code)
		if err != nil {
			return store.GetNoteDraftRow{}, err
		}
		if op == publish && current.Revision == c.Revision && current.Body == "" {
			return store.GetNoteDraftRow{}, invalidNote("请填写正文后再发布")
		}
		return store.GetNoteDraftRow{}, errConflict
	}
	if err != nil {
		return store.GetNoteDraftRow{}, err
	}
	return row, tx.Commit()
}

func (c change) apply(ctx context.Context, q *store.Queries, code string, op operation) (store.GetNoteDraftRow, error) {
	now := time.Now().UnixMilli()
	switch op {
	case create:
		row, err := q.CreateNote(ctx, store.CreateNoteParams{Code: code, Title: *c.Title, Body: *c.Body, UpdatedAt: now})
		return store.GetNoteDraftRow(row), err
	case save:
		row, err := q.SaveNote(ctx, store.SaveNoteParams{Code: code, Revision: c.Revision, Title: *c.Title, Body: *c.Body, UpdatedAt: now})
		return store.GetNoteDraftRow(row), err
	case publish:
		row, err := q.PublishNote(ctx, store.PublishNoteParams{Code: code, Revision: c.Revision, NowMs: now})
		return store.GetNoteDraftRow(row), err
	case withdraw:
		row, err := q.WithdrawNote(ctx, store.WithdrawNoteParams{Code: code, Revision: c.Revision, UpdatedAt: now})
		return store.GetNoteDraftRow(row), err
	case remove:
		count, err := q.DeleteNoteDraft(ctx, store.DeleteNoteDraftParams{Code: code, Revision: c.Revision})
		if err == nil && count == 0 {
			err = sql.ErrNoRows
		}
		return store.GetNoteDraftRow{}, err
	}
	panic("unknown note operation")
}
