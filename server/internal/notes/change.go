package notes

import (
	"context"
	"database/sql"
	"encoding/json/jsontext"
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

const defaultFont = "default"

type noteText struct {
	Title        *string                        `json:"title"`
	Font         httpx.OptionalNullable[string] `json:"font"`
	ExcerptAfter httpx.OptionalNullable[int64]  `json:"excerptAfter"`
	Author       httpx.OptionalNullable[string] `json:"author"`
	Body         httpx.OptionalNullable[string] `json:"body"`
	Document     jsontext.Value                 `json:"document"`
}

type noteRevision struct {
	Revision int64 `json:"revision"`
}

type change struct {
	noteText
	noteRevision
	images map[string]struct{}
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
	if c.Title == nil || c.Author.Null || c.Body.Null || c.Body.Set == (c.Document != nil) {
		return invalidNote("请提交标题，并选择纯文本或排版正文中的一种")
	}
	if c.Font.Set {
		switch c.Font.Value {
		case defaultFont, "wenkai", "huiwen", "marker":
		default:
			return invalidNote("请选择支持的小记字体")
		}
	} else if op == create {
		c.Font.Value = defaultFont
	}
	if c.Author.Set {
		if strings.IndexFunc(c.Author.Value, lineControl) >= 0 || utf8.RuneCountInString(c.Author.Value) > 32 {
			return invalidNote("署名不能换行，最多 32 字")
		}
		c.Author.Value = trimText(c.Author.Value)
	}
	if c.ExcerptAfter.Null || c.ExcerptAfter.Value < 0 || c.ExcerptAfter.Value != 0 && c.Document == nil {
		return invalidNote("请在正文段落后设置首页分界")
	}
	if c.Document != nil {
		var err error
		c.Body.Value, c.images, err = readDraftDocument(c.Document, c.ExcerptAfter.Value)
		if err != nil {
			return err
		}
	}
	if strings.ContainsAny(*c.Title, lineBreaks+"\x00") || strings.ContainsRune(c.Body.Value, '\x00') {
		return invalidNote("标题不能换行，标题和正文不能包含空字符")
	}
	if utf8.RuneCountInString(*c.Title) > 120 || utf8.RuneCountInString(c.Body.Value) > 50000 {
		return invalidNote("标题最多 120 字，正文最多 50000 字")
	}
	*c.Title = strings.TrimSpace(*c.Title)
	if strings.TrimSpace(c.Body.Value) == "" {
		if *c.Title == "" {
			return invalidNote("请填写标题或正文")
		}
		c.Body.Value = ""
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
	tx, q, err := h.beginWrite(ctx)
	if err != nil {
		return store.GetNoteDraftRow{}, err
	}
	defer tx.Rollback()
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
	if err := c.updateImages(ctx, q, code, op); err != nil {
		return store.GetNoteDraftRow{}, err
	}
	return row, tx.Commit()
}

func (h *Handler) beginWrite(ctx context.Context) (*sql.Tx, *store.Queries, error) {
	tx, err := h.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, nil, err
	}
	q := h.q.WithTx(tx)
	// The owner may have locked the workspace while a document or image was uploading.
	if err := access.RequireOwner(ctx, q); err != nil {
		tx.Rollback()
		return nil, nil, err
	}
	return tx, q, nil
}

func (c change) updateImages(ctx context.Context, q *store.Queries, code string, op operation) error {
	switch op {
	case remove:
		// Deleting a draft cascades to its references and starts the retention period.
		return nil
	case publish, withdraw:
		if err := q.ClearNoteImageRefs(ctx, store.ClearNoteImageRefsParams{Code: code, Published: 1}); err != nil {
			return err
		}
		if op == publish {
			return q.PublishNoteImages(ctx, code)
		}
		return nil
	case save:
		if err := q.ClearNoteImageRefs(ctx, store.ClearNoteImageRefsParams{Code: code}); err != nil {
			return err
		}
	}
	for id := range c.images {
		count, err := q.ReferenceNoteImage(ctx, store.ReferenceNoteImageParams{Code: code, ImageID: id})
		if err != nil {
			return err
		}
		if count == 0 {
			return invalidNote("插图不存在，请重新上传")
		}
	}
	return nil
}

func (c change) apply(ctx context.Context, q *store.Queries, code string, op operation) (store.GetNoteDraftRow, error) {
	now := time.Now().UnixMilli()
	switch op {
	case create:
		row, err := q.CreateNote(ctx, store.CreateNoteParams{
			Code: code, Title: *c.Title, Author: c.Author.Value, Font: c.Font.Value,
			Body: c.Body.Value, Document: string(c.Document), ExcerptAfter: c.ExcerptAfter.Value, UpdatedAt: now,
		})
		return store.GetNoteDraftRow(row), err
	case save:
		var setAuthor int64
		if c.Author.Set {
			setAuthor = 1
		}
		row, err := q.SaveNote(ctx, store.SaveNoteParams{
			Code: code, Revision: c.Revision, Title: *c.Title, SetAuthor: setAuthor, Author: c.Author.Value,
			Font: sql.NullString{String: c.Font.Value, Valid: c.Font.Set},
			Body: c.Body.Value, Document: string(c.Document), ExcerptAfter: c.ExcerptAfter.Value, UpdatedAt: now,
		})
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
