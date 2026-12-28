package messages

import (
	"database/sql"
	"encoding/json/v2"
	"errors"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

const (
	guestbook    = "/api/v1/guestbook"
	comments     = "/api/v1/notes/{code}/comments"
	settingsPath = "/api/v1/workspace/notes/{code}/comments"
	inboxPath    = "/api/v1/workspace/messages"
	pageSize     = 20
)

type Handler struct {
	db         *sql.DB
	q          *store.Queries
	configured bool
	limiter    *httpx.RateLimiter
	origins    http.CrossOriginProtection
}

func NewHandler(db *sql.DB, configured bool, limiter *httpx.RateLimiter) *Handler {
	return &Handler{db: db, q: store.New(db), configured: configured, limiter: limiter}
}

func (h *Handler) RegisterRoutes(mux *http.ServeMux) {
	submit := h.limiter.Middleware(http.HandlerFunc(h.submit))
	for _, path := range []string{guestbook, comments} {
		mux.HandleFunc("GET "+path, h.thread)
		mux.Handle("POST "+path, submit)
	}
	mux.HandleFunc("GET "+settingsPath, h.settings)
	mux.HandleFunc("PUT "+settingsPath, h.settings)
	mux.HandleFunc("GET "+inboxPath, h.inbox)
	mux.HandleFunc("PUT "+inboxPath+"/{id}", h.change)
	mux.HandleFunc("DELETE "+inboxPath+"/{id}", h.change)
}

type invalid string

func (e invalid) Error() string { return string(e) }

var errConflict = errors.New("内容已更新，请重新读取后再试")

func writeError(w http.ResponseWriter, r *http.Request, err error) {
	if access.WriteError(w, r, err) {
		return
	}
	var bad invalid
	switch {
	case errors.As(err, &bad):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_MESSAGE", bad.Error())
	case errors.Is(err, sql.ErrNoRows):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "留言或小记不存在")
	case errors.Is(err, errConflict):
		httpx.WriteError(w, r, http.StatusConflict, "MESSAGE_CONFLICT", errConflict.Error())
	default:
		httpx.WriteInternalError(w, r, err)
	}
}

func decode(w http.ResponseWriter, r *http.Request, dst any) error {
	// Allow the full text limit even when every code point is a JSON surrogate pair.
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	if err := json.UnmarshalRead(r.Body, dst, json.RejectUnknownMembers(true)); err != nil {
		if httpx.IsBodyTooLarge(err) {
			return &access.Error{Status: http.StatusRequestEntityTooLarge, Code: "PAYLOAD_TOO_LARGE", Message: "请求体过大"}
		}
		return invalid("请求体 JSON 格式错误")
	}
	return nil
}

type publicMessage struct {
	ID        int64     `json:"id"`
	Nickname  string    `json:"nickname"`
	Body      string    `json:"body"`
	Reply     string    `json:"reply"`
	CreatedAt time.Time `json:"createdAt"`
}

type page[T any] struct {
	Items      []T   `json:"items"`
	NextBefore int64 `json:"nextBefore,omitempty"`
}

func positiveID(value string) (int64, error) {
	n, err := strconv.ParseUint(value, 10, 63)
	if err != nil || n == 0 {
		return 0, invalid("请指定有效的留言编号")
	}
	return int64(n), nil
}

func pageQuery(r *http.Request) (url.Values, int64, error) {
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || len(query["before"]) > 1 {
		return nil, 0, invalid("分页参数无效")
	}
	if !query.Has("before") {
		return query, math.MaxInt64, nil
	}
	before, err := positiveID(query.Get("before"))
	return query, before, err
}

func flag(value bool) int64 {
	if value {
		return 1
	}
	return 0
}
