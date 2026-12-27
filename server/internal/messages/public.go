package messages

import (
	"context"
	"database/sql"
	"net/http"
	"net/mail"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

type submission struct {
	Nickname httpx.OptionalNullable[string] `json:"nickname"`
	Email    httpx.OptionalNullable[string] `json:"email"`
	Body     string                         `json:"body"`
	Private  httpx.OptionalNullable[bool]   `json:"private"`
}

func validText(s string) bool {
	if utf8.RuneCountInString(s) > 1000 {
		return false
	}
	for _, r := range s {
		if unicode.IsControl(r) && r != '\r' && r != '\n' && r != '\t' {
			return false
		}
	}
	return true
}

func trimText(s string) string {
	// Preserve joiners inside words and emoji, but reject invisible-only posts.
	return strings.TrimFunc(s, func(r rune) bool {
		return unicode.IsSpace(r) || unicode.Is(unicode.Cf, r)
	})
}

func lineControl(r rune) bool {
	return unicode.IsControl(r) || r == '\u2028' || r == '\u2029'
}

func validEmail(email string) bool {
	if email == "" {
		return true
	}
	local, domain, ok := strings.Cut(email, "@")
	if !ok || len(email) > 254 || len(local) > 64 || strings.ContainsAny(local, "?#") {
		return false
	}
	// Reject whitespace, hidden formatting and encoded line breaks even if a
	// mail client interprets the address as a URI for a manual reply.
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
	// net/mail accepts RFC 5322 atoms beyond DNS host-name syntax.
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
	// The parser also accepts display names, comments and angle brackets.
	addr, err := mail.ParseAddress(email)
	return err == nil && addr.Name == "" && addr.Address == email
}

func (m *submission) validate() error {
	if m.Nickname.Null || m.Email.Null || m.Private.Null {
		return invalid("请检查留言信息")
	}
	if strings.IndexFunc(m.Nickname.Value, lineControl) >= 0 || utf8.RuneCountInString(m.Nickname.Value) > 32 {
		return invalid("昵称不能换行，最多 32 字")
	}
	m.Nickname.Value = trimText(m.Nickname.Value)
	email := strings.TrimSpace(m.Email.Value)
	if utf8.RuneCountInString(m.Email.Value) > 254 || strings.IndexFunc(m.Email.Value, lineControl) >= 0 || !validEmail(email) {
		return invalid("请只填写一个有效的回信邮箱")
	}
	m.Email.Value = email
	if !validText(m.Body) {
		return invalid("请填写 1 至 1000 字的纯文字留言")
	}
	m.Body = trimText(m.Body)
	if m.Body == "" {
		return invalid("请填写留言内容")
	}
	return nil
}

func noteCode(r *http.Request) sql.NullString {
	code := r.PathValue("code")
	return sql.NullString{String: code, Valid: code != ""}
}

func (h *Handler) submit(w http.ResponseWriter, r *http.Request) {
	if !h.configured {
		httpx.WriteError(w, r, http.StatusForbidden, "NOT_CONFIGURED", "暂时无法接收留言")
		return
	}
	var m submission
	if err := decode(w, r, &m); err != nil {
		writeError(w, r, err)
		return
	}
	if err := m.validate(); err != nil {
		writeError(w, r, err)
		return
	}
	count, err := h.q.AddReaderMessage(r.Context(), store.AddReaderMessageParams{
		NoteCode: noteCode(r), Nickname: m.Nickname.Value, Email: m.Email.Value, Body: m.Body,
		Private: flag(m.Private.Value), CreatedAt: time.Now().UnixMilli(),
	})
	if err == nil && count == 0 {
		err = sql.ErrNoRows
	}
	if err != nil {
		writeError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}

type thread struct {
	Enabled bool `json:"enabled"`
	page[publicMessage]
}

func (h *Handler) thread(w http.ResponseWriter, r *http.Request) {
	_, before, err := pageQuery(r)
	if err != nil {
		writeError(w, r, err)
		return
	}
	result, err := h.readThread(r.Context(), store.ListPublicMessagesParams{NoteCode: noteCode(r), BeforeID: before})
	if err != nil {
		writeError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, result)
}

func (h *Handler) readThread(ctx context.Context, params store.ListPublicMessagesParams) (thread, error) {
	q := h.q
	if params.NoteCode.Valid {
		// The switch and comments must describe the same publication snapshot.
		tx, err := h.db.BeginTx(ctx, nil)
		if err != nil {
			return thread{}, err
		}
		defer tx.Rollback()
		q = q.WithTx(tx)
		note, err := q.GetCommentSettings(ctx, params.NoteCode.String)
		if err != nil {
			return thread{}, err
		}
		if note.PublishedAt == 0 {
			return thread{}, sql.ErrNoRows
		}
		if note.CommentsEnabled == 0 {
			return thread{page: page[publicMessage]{Items: []publicMessage{}}}, nil
		}
	}
	rows, err := q.ListPublicMessages(ctx, params)
	if err != nil {
		return thread{}, err
	}
	result := thread{Enabled: true}
	if len(rows) > pageSize {
		rows = rows[:pageSize]
		result.NextBefore = rows[pageSize-1].ID
	}
	result.Items = make([]publicMessage, len(rows))
	for i, row := range rows {
		result.Items[i] = publicMessage{
			ID: row.ID, Nickname: row.Nickname, Body: row.Body, Reply: row.Reply,
			CreatedAt: time.UnixMilli(row.CreatedAt).UTC(),
		}
	}
	return result, nil
}
