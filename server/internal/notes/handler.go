package notes

import (
	"database/sql"
	"errors"
	"net/http"
	"sync"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

const (
	publicPath              = "/api/v1/notes"
	workspacePath           = "/api/v1/workspace/notes"
	submissionPublicPath    = "/api/v1/submissions"
	submissionWorkspacePath = "/api/v1/workspace/submissions"
)

type Handler struct {
	db         *sql.DB
	q          *store.Queries
	configured bool
	limiter    *httpx.RateLimiter
	origins    http.CrossOriginProtection
	upload     sync.Mutex
}

func NewHandler(db *sql.DB, configured bool, limiter *httpx.RateLimiter) *Handler {
	return &Handler{db: db, q: store.New(db), configured: configured, limiter: limiter}
}

func (h *Handler) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET "+publicPath, h.feed)
	mux.HandleFunc("GET "+publicPath+"/{code}", h.published)
	mux.HandleFunc("GET "+imagePath+"{id}", h.image)
	mux.HandleFunc("POST /api/v1/workspace/note-images", h.ownerOnly(h.uploadImage))
	mux.HandleFunc("GET "+workspacePath, h.ownerOnly(h.list))
	mux.HandleFunc("GET "+workspacePath+"/{code}", h.ownerOnly(h.draft))
	mux.HandleFunc("POST "+workspacePath, h.ownerOnly(h.write(create)))
	mux.HandleFunc("POST "+workspacePath+"/preview", h.ownerOnly(h.preview))
	mux.HandleFunc("PUT "+workspacePath+"/{code}/home", h.ownerOnly(h.setHome))
	mux.HandleFunc("PUT "+workspacePath+"/{code}", h.ownerOnly(h.write(save)))
	mux.HandleFunc("POST "+workspacePath+"/{code}/publish", h.ownerOnly(h.write(publish)))
	mux.HandleFunc("POST "+workspacePath+"/{code}/withdraw", h.ownerOnly(h.write(withdraw)))
	mux.HandleFunc("DELETE "+workspacePath+"/{code}", h.ownerOnly(h.write(remove)))

	submitHandler := http.HandlerFunc(h.submitNote)
	if h.limiter != nil {
		submitHandler = h.limiter.Middleware(submitHandler).ServeHTTP
	}
	mux.HandleFunc("POST "+submissionPublicPath, submitHandler)
	mux.HandleFunc("GET "+submissionWorkspacePath, h.listSubmissions)
	mux.HandleFunc("POST "+submissionWorkspacePath+"/{id}/accept", h.acceptSubmission)
	mux.HandleFunc("PUT "+submissionWorkspacePath+"/{id}", h.archiveSubmission)
	mux.HandleFunc("DELETE "+submissionWorkspacePath+"/{id}", h.deleteSubmission)
}

func (h *Handler) ownerOnly(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if err := access.RequireOwner(r.Context(), h.q); err != nil {
			writeError(w, r, err)
			return
		}
		next(w, r)
	}
}

func writeError(w http.ResponseWriter, r *http.Request, err error) {
	if access.WriteError(w, r, err) {
		return
	}
	var invalid invalidNote
	switch {
	case errors.Is(err, sql.ErrNoRows):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "小记不存在")
	case errors.Is(err, errInvalidJSON):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
	case errors.As(err, &invalid):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_NOTE", invalid.Error())
	case errors.Is(err, errConflict):
		httpx.WriteError(w, r, http.StatusConflict, "NOTE_CONFLICT", err.Error())
	case errors.Is(err, errSubmissionNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "投稿不存在")
	case errors.Is(err, errSubmissionConflict):
		httpx.WriteError(w, r, http.StatusConflict, "SUBMISSION_CONFLICT", err.Error())
	default:
		httpx.WriteInternalError(w, r, err)
	}
}
