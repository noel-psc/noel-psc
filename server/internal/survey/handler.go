package survey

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

type Handler struct {
	db      *sql.DB
	q       *store.Queries
	origins http.CrossOriginProtection
}

func NewHandler(db *sql.DB) *Handler {
	return &Handler{db: db, q: store.New(db)}
}

func (h *Handler) RegisterOwnerRoutes(mux *http.ServeMux) {
	const path = "/api/v1/workspace/surveys"
	const batchPath = path + "/{code}/batches"
	mux.HandleFunc("POST /api/v1/workspace/survey-images", h.uploadImage)
	mux.HandleFunc("GET /api/v1/workspace/survey-images/{image}", h.ownerImage)
	mux.HandleFunc("GET "+path, h.list)
	mux.HandleFunc("GET "+path+"/{code}", h.get)
	mux.HandleFunc("GET "+path+"/{code}/source", h.source)
	mux.HandleFunc("PUT "+path+"/{code}", h.save)
	mux.HandleFunc("DELETE "+path+"/{code}", h.remove)
	mux.HandleFunc("GET "+path+"/{code}/checks", h.runChecks)
	mux.HandleFunc("POST "+path+"/{code}/checks", h.saveCheck)
	mux.HandleFunc("POST "+path+"/{code}/checks/preview", h.runChecks)
	mux.HandleFunc("DELETE "+path+"/{code}/checks/{check}", h.deleteCheck)
	mux.HandleFunc("POST "+batchPath, h.publish)
	mux.HandleFunc("POST "+batchPath+"/{batch}/close", h.closeBatch)
	mux.HandleFunc("GET "+batchPath+"/{batch}/results", h.results)
	mux.HandleFunc("GET "+batchPath+"/{batch}/comments", h.comments)
	mux.HandleFunc("GET "+batchPath+"/{batch}/analysis", h.analysis)
	mux.HandleFunc("POST "+batchPath+"/{batch}/originals", h.originals)
}

func (h *Handler) RegisterPublicRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/forms/images/{image}", h.stepImage)
	mux.HandleFunc("GET /api/v1/forms/covers/{image}", h.coverImage)
	mux.HandleFunc("GET /api/v1/forms/{batch}", h.form)
	mux.HandleFunc("POST /api/v1/forms/{batch}/responses", h.submit)
	mux.HandleFunc("POST /api/v1/forms/{batch}/progress", h.progress)
}

type invalid string

func (e invalid) Error() string { return string(e) }

var (
	errRevision = &access.Error{Status: 409, Code: "SURVEY_CONFLICT", Message: "问卷已在别处修改，请核对最新稿"}
	errRetry    = &access.Error{Status: 409, Code: "RETRY_CONFLICT", Message: "这次操作已经确认，不能更换内容"}
	errClosed   = &access.Error{Status: 410, Code: "SURVEY_CLOSED", Message: "问卷已停止收集"}
)

func respond(w http.ResponseWriter, r *http.Request, result any, err error) {
	var bad invalid
	switch {
	case err == nil && result == nil:
		w.WriteHeader(http.StatusNoContent)
	case err == nil:
		httpx.WriteJSON(w, http.StatusOK, result)
	case errors.Is(err, sql.ErrNoRows):
		httpx.WriteError(w, r, 404, "NOT_FOUND", "问卷不存在或已过期")
	case errors.As(err, &bad):
		httpx.WriteError(w, r, 400, "INVALID_SURVEY", bad.Error())
	case !access.WriteError(w, r, err):
		httpx.WriteInternalError(w, r, err)
	}
}

type operation func(*store.Queries) (any, error)

func (h *Handler) transaction(ctx context.Context, run operation) (any, error) {
	tx, err := h.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	result, err := run(h.q.WithTx(tx))
	if err != nil {
		return nil, err
	}
	return result, tx.Commit()
}

// Apply the same origin policy to private GET and HEAD requests as to writes.
func (h *Handler) sameOrigin(w http.ResponseWriter, r *http.Request) bool {
	check := *r
	check.Method = http.MethodPost
	if h.origins.Check(&check) != nil {
		httpx.WriteError(w, r, 403, "CROSS_ORIGIN", "请从本站发起操作")
		return false
	}
	return true
}

func (h *Handler) owner(w http.ResponseWriter, r *http.Request, body any, run operation) {
	if !h.sameOrigin(w, r) {
		return
	}
	ctx := r.Context()
	if body != nil {
		if err := access.RequireOwner(ctx, h.q); err != nil {
			respond(w, r, nil, err)
			return
		}
		if err := httpx.DecodeJSON(w, r, body); err != nil {
			httpx.WriteDecodeError(w, r, err)
			return
		}
	}
	result, err := h.runAsOwner(ctx, run)
	respond(w, r, result, err)
}

// A slow request body must not occupy SQLite's single connection. Recheck the
// session after upload, in the same snapshot as the protected operation.
func (h *Handler) runAsOwner(ctx context.Context, run operation) (any, error) {
	return h.transaction(ctx, func(q *store.Queries) (any, error) {
		if err := access.RequireOwner(ctx, q); err != nil {
			return nil, err
		}
		return run(q)
	})
}

func (h *Handler) DeleteExpired(ctx context.Context) (int64, error) {
	return h.q.DeleteExpiredSurveyBatches(ctx, time.Now().UnixMilli())
}

func timestamp(ms int64) time.Time { return time.UnixMilli(ms).UTC() }
