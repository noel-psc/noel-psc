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
	publicPath    = "/api/v1/notes"
	workspacePath = "/api/v1/workspace/notes"
)

type Handler struct {
	db     *sql.DB
	q      *store.Queries
	upload sync.Mutex
}

func NewHandler(db *sql.DB) *Handler {
	return &Handler{db: db, q: store.New(db)}
}

func (h *Handler) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET "+publicPath, h.feed)
	mux.HandleFunc("GET "+publicPath+"/{code}", h.published)
	mux.HandleFunc("GET "+imagePath+"{id}", h.image)
	mux.HandleFunc("POST /api/v1/workspace/note-images", h.ownerOnly(h.uploadImage))
	mux.HandleFunc("GET "+workspacePath, h.ownerOnly(h.list))
	mux.HandleFunc("GET "+workspacePath+"/{code}", h.ownerOnly(h.draft))
	mux.HandleFunc("POST "+workspacePath, h.ownerOnly(h.write(create)))
	mux.HandleFunc("PUT "+workspacePath+"/{code}", h.ownerOnly(h.write(save)))
	mux.HandleFunc("POST "+workspacePath+"/{code}/publish", h.ownerOnly(h.write(publish)))
	mux.HandleFunc("POST "+workspacePath+"/{code}/withdraw", h.ownerOnly(h.write(withdraw)))
	mux.HandleFunc("DELETE "+workspacePath+"/{code}", h.ownerOnly(h.write(remove)))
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
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "服务器内部错误")
	}
}
