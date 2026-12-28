package notes

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"math"
	"net/http"
	"net/mail"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

const submissionPageSize = 20

var (
	errSubmissionNotFound = errors.New("投稿不存在")
	errSubmissionConflict = errors.New("投稿状态已变化，请重新读取后再试")
)

type newSubmission struct {
	Title  httpx.OptionalNullable[string] `json:"title"`
	Body   string                         `json:"body"`
	Author httpx.OptionalNullable[string] `json:"author"`
	Email  httpx.OptionalNullable[string] `json:"email"`
}

func trimText(s string) string {
	return strings.TrimFunc(s, func(r rune) bool {
		return unicode.IsSpace(r) || unicode.Is(unicode.Cf, r)
	})
}

func lineControl(r rune) bool {
	return unicode.IsControl(r) || r == '\u2028' || r == '\u2029'
}

func validSubmissionBody(s string) bool {
	if utf8.RuneCountInString(s) > 10000 {
		return false
	}
	for _, r := range s {
		if unicode.IsControl(r) && r != '\r' && r != '\n' && r != '\t' {
			return false
		}
	}
	return true
}

func validEmail(email string) bool {
	if email == "" {
		return true
	}
	local, domain, ok := strings.Cut(email, "@")
	if !ok || len(email) > 254 || len(local) > 64 || strings.ContainsAny(local, "?#") {
		return false
	}
	for _, r := range local {
		if unicode.IsSpace(r) || unicode.Is(unicode.Cf, r) {
			return false
		}
	}
	if strings.Contains(local, "%") {
		lower := strings.ToLower(local)
		if strings.Contains(lower, "%0d") || strings.Contains(lower, "%0a") {
			return false
		}
	}
	for label := range strings.SplitSeq(domain, ".") {
		if len(label) == 0 || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
			return false
		}
		for _, r := range label {
			if r != '-' && !unicode.IsLetter(r) && !unicode.IsDigit(r) && !unicode.IsMark(r) {
				return false
			}
		}
	}
	addr, err := mail.ParseAddress(email)
	return err == nil && addr.Name == "" && addr.Address == email
}

func (s *newSubmission) validate() error {
	if s.Title.Null || s.Author.Null || s.Email.Null {
		return invalidNote("请检查投稿信息")
	}
	if strings.IndexFunc(s.Title.Value, lineControl) >= 0 || utf8.RuneCountInString(s.Title.Value) > 120 {
		return invalidNote("标题不能换行，最多 120 字")
	}
	s.Title.Value = trimText(s.Title.Value)
	if strings.IndexFunc(s.Author.Value, lineControl) >= 0 || utf8.RuneCountInString(s.Author.Value) > 32 {
		return invalidNote("署名不能换行，最多 32 字")
	}
	s.Author.Value = trimText(s.Author.Value)
	email := strings.TrimSpace(s.Email.Value)
	if utf8.RuneCountInString(s.Email.Value) > 254 || strings.IndexFunc(s.Email.Value, lineControl) >= 0 || !validEmail(email) {
		return invalidNote("请只填写一个有效的回信邮箱")
	}
	s.Email.Value = email
	if !validSubmissionBody(s.Body) {
		return invalidNote("正文应为 1 至 10000 字，且不包含控制字符")
	}
	s.Body = trimText(s.Body)
	if s.Body == "" {
		return invalidNote("请填写投稿正文")
	}
	return nil
}

func decodeSubmission(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	if err := json.UnmarshalRead(r.Body, dst, json.RejectUnknownMembers(true)); err != nil {
		return errInvalidJSON
	}
	return nil
}

func (h *Handler) submitNote(w http.ResponseWriter, r *http.Request) {
	if !h.configured {
		httpx.WriteError(w, r, http.StatusForbidden, "NOT_CONFIGURED", "暂时无法接收投稿")
		return
	}
	var s newSubmission
	if err := decodeSubmission(w, r, &s); err != nil {
		writeError(w, r, err)
		return
	}
	if err := s.validate(); err != nil {
		writeError(w, r, err)
		return
	}
	if err := h.q.AddNoteSubmission(r.Context(), store.AddNoteSubmissionParams{
		Title: s.Title.Value, Body: s.Body, Author: s.Author.Value, Email: s.Email.Value, CreatedAt: time.Now().UnixMilli(),
	}); err != nil {
		writeError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}

func (h *Handler) ownerSubmission(w http.ResponseWriter, r *http.Request, body any, status int, run func(*store.Queries) (any, error)) {
	ctx := r.Context()
	if body == nil {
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
		if err := decodeSubmission(w, r, body); err != nil {
			writeError(w, r, err)
			return
		}
	}
	result, err := h.runSubmissionAsOwner(ctx, run)
	if err != nil {
		writeError(w, r, err)
		return
	}
	if result == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	httpx.WriteJSON(w, status, result)
}

func (h *Handler) runSubmissionAsOwner(ctx context.Context, run func(*store.Queries) (any, error)) (any, error) {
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

func positiveSubmissionID(value string) (int64, error) {
	n, err := strconv.ParseUint(value, 10, 63)
	if err != nil || n == 0 {
		return 0, invalidNote("请指定有效的投稿编号")
	}
	return int64(n), nil
}

func submissionPageQuery(r *http.Request) (url.Values, int64, error) {
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || len(query["before"]) > 1 {
		return nil, 0, invalidNote("分页参数无效")
	}
	if !query.Has("before") {
		return query, math.MaxInt64, nil
	}
	before, err := positiveSubmissionID(query.Get("before"))
	return query, before, err
}

type workspaceSubmission struct {
	ID        int64     `json:"id"`
	Title     string    `json:"title"`
	Body      string    `json:"body"`
	Author    string    `json:"author"`
	Email     string    `json:"email"`
	Status    string    `json:"status"`
	NoteCode  string    `json:"noteCode,omitempty"`
	NoteState string    `json:"noteState,omitempty"`
	Revision  int64     `json:"revision"`
	CreatedAt time.Time `json:"createdAt"`
}

type submissionInbox struct {
	Items      []workspaceSubmission `json:"items"`
	NextBefore int64                 `json:"nextBefore,omitempty"`
}

func (h *Handler) listSubmissions(w http.ResponseWriter, r *http.Request) {
	h.ownerSubmission(w, r, nil, http.StatusOK, func(q *store.Queries) (any, error) {
		query, before, err := submissionPageQuery(r)
		if err != nil {
			return nil, err
		}
		status := query.Get("status")
		if len(query["status"]) != 1 || status != "pending" && status != "accepted" && status != "archived" {
			return nil, invalidNote("请选择投稿状态")
		}
		rows, err := q.ListWorkspaceSubmissions(r.Context(), store.ListWorkspaceSubmissionsParams{
			Status: status, BeforeID: before,
		})
		if err != nil {
			return nil, err
		}
		var result submissionInbox
		if len(rows) > submissionPageSize {
			rows = rows[:submissionPageSize]
			result.NextBefore = rows[submissionPageSize-1].ID
		}
		result.Items = make([]workspaceSubmission, len(rows))
		for i, row := range rows {
			item := workspaceSubmission{
				ID: row.ID, Title: row.Title, Body: row.Body, Author: row.Author, Email: row.Email,
				Status: row.Status, Revision: row.Revision, CreatedAt: time.UnixMilli(row.CreatedAt).UTC(),
			}
			if row.Status == "accepted" {
				if row.NoteExists == 0 {
					item.NoteState = "deleted"
				} else {
					item.NoteCode = row.NoteCode.String
					item.NoteState = state(row.NoteRevision, row.NotePublishedRevision)
				}
			}
			result.Items[i] = item
		}
		return result, nil
	})
}

func (h *Handler) acceptSubmission(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Revision int64 `json:"revision"`
		Publish  *bool `json:"publish"`
	}
	h.ownerSubmission(w, r, &req, http.StatusOK, func(q *store.Queries) (any, error) {
		id, err := positiveSubmissionID(r.PathValue("id"))
		if err != nil {
			return nil, err
		}
		if req.Revision < 1 || req.Publish == nil {
			return nil, invalidNote("请指定投稿版本和采纳方式")
		}
		ctx := r.Context()
		sub, err := q.GetNoteSubmission(ctx, id)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, errSubmissionNotFound
		}
		if err != nil {
			return nil, err
		}
		if sub.Revision != req.Revision || sub.Status == "accepted" || sub.NoteCode.Valid {
			return nil, errSubmissionConflict
		}
		docRaw, plainBody, err := parseSubmissionMarkdown(sub.Body)
		if err != nil {
			return nil, err
		}
		code, err := httpx.GenerateCode(12)
		if err != nil {
			return nil, err
		}
		noteAuthor := sub.Author
		if noteAuthor == "" {
			noteAuthor = "匿名"
		}
		now := time.Now().UnixMilli()
		var created store.GetNoteDraftRow
		if *req.Publish {
			row, err := q.CreatePublishedNote(ctx, store.CreatePublishedNoteParams{
				Code: code, Title: sub.Title, Author: noteAuthor, Body: plainBody, Document: string(docRaw), NowMs: now,
			})
			if err != nil {
				return nil, err
			}
			created = store.GetNoteDraftRow(row)
		} else {
			row, err := q.CreateNote(ctx, store.CreateNoteParams{
				Code: code, Title: sub.Title, Author: noteAuthor, Font: defaultFont,
				Body: plainBody, Document: string(docRaw), UpdatedAt: now,
			})
			if err != nil {
				return nil, err
			}
			created = store.GetNoteDraftRow(row)
		}
		count, err := q.AcceptNoteSubmission(ctx, store.AcceptNoteSubmissionParams{
			ID: id, Revision: req.Revision, NoteCode: sql.NullString{String: code, Valid: true},
		})
		if err != nil {
			return nil, err
		}
		if count == 0 {
			return nil, errSubmissionConflict
		}
		return asDraft(created), nil
	})
}

func (h *Handler) archiveSubmission(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Status   string `json:"status"`
		Revision int64  `json:"revision"`
	}
	h.ownerSubmission(w, r, &req, http.StatusNoContent, func(q *store.Queries) (any, error) {
		id, err := positiveSubmissionID(r.PathValue("id"))
		if err != nil {
			return nil, err
		}
		if req.Revision < 1 || req.Status != "archived" {
			return nil, invalidNote("请指定归档状态与投稿版本")
		}
		ctx := r.Context()
		current, err := q.GetNoteSubmission(ctx, id)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, errSubmissionNotFound
		}
		if err != nil {
			return nil, err
		}
		if current.Revision != req.Revision || current.Status != "pending" {
			return nil, errSubmissionConflict
		}
		count, err := q.ArchiveNoteSubmission(ctx, store.ArchiveNoteSubmissionParams{ID: id, Revision: req.Revision})
		if err == nil && count == 0 {
			err = errSubmissionConflict
		}
		return nil, err
	})
}

func (h *Handler) deleteSubmission(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Revision int64 `json:"revision"`
	}
	h.ownerSubmission(w, r, &req, http.StatusNoContent, func(q *store.Queries) (any, error) {
		id, err := positiveSubmissionID(r.PathValue("id"))
		if err != nil {
			return nil, err
		}
		if req.Revision < 1 {
			return nil, invalidNote("请指定投稿版本")
		}
		ctx := r.Context()
		current, err := q.GetNoteSubmission(ctx, id)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, errSubmissionNotFound
		}
		if err != nil {
			return nil, err
		}
		if current.Revision != req.Revision {
			return nil, errSubmissionConflict
		}
		count, err := q.DeleteNoteSubmission(ctx, store.DeleteNoteSubmissionParams{ID: id, Revision: req.Revision})
		if err == nil && count == 0 {
			err = errSubmissionConflict
		}
		return nil, err
	})
}
