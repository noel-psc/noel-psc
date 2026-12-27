package gantt

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"net/http"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/realtime"
)

const (
	boardPath    = "/api/v1/gantt/boards"
	manageHeader = "X-Manage-Token"
	boardUpdated = "board_updated"
)

type Handler struct {
	svc    *Service
	broker *realtime.Broker
}

func NewHandler(svc *Service, broker *realtime.Broker) *Handler {
	return &Handler{svc: svc, broker: broker}
}

func (h *Handler) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/workspace/gantt", h.listWorkspace)
	mux.HandleFunc("POST "+boardPath, h.createBoard)
	mux.HandleFunc("GET "+boardPath+"/{code}", h.getBoard)
	mux.HandleFunc("PATCH "+boardPath+"/{code}", h.updateBoard)
	mux.HandleFunc("DELETE "+boardPath+"/{code}", h.deleteBoard)
	mux.HandleFunc("GET "+boardPath+"/{code}/summary", h.getSummary)
}

// Enforce item counts while decoding: a small body full of empty objects
// could otherwise allocate hundreds of thousands of task structs.
func boundedList[T any](limit int) *json.Unmarshalers {
	return json.UnmarshalFromFunc(func(d *jsontext.Decoder, dst *[]T) error {
		opening, err := d.ReadToken()
		if err != nil {
			return err
		}
		if opening.Kind() != '[' {
			return errors.New("expected array")
		}
		items := []T{}
		for d.PeekKind() != ']' {
			if len(items) == limit {
				return errors.New("too many items")
			}
			var item T
			if err := json.UnmarshalDecode(d, &item); err != nil {
				return err
			}
			items = append(items, item)
		}
		_, err = d.ReadToken()
		*dst = items
		return err
	})
}

var listLimits = json.WithUnmarshalers(json.JoinUnmarshalers(boundedList[Task](maxTasks), boundedList[string](maxTasks-1)))

func decode(w http.ResponseWriter, r *http.Request, dst any) bool {
	// Keep httpx's body limit and also reject duplicate keys, case variants,
	// unpaired surrogates and invalid UTF-8 before accepting any credentials.
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	if err := json.UnmarshalRead(r.Body, dst, json.RejectUnknownMembers(true), listLimits); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "请求体 JSON 格式错误")
		return false
	}
	return true
}

func writeServiceError(w http.ResponseWriter, r *http.Request, err error) {
	if access.WriteError(w, r, err) {
		return
	}
	var de *DomainError
	if errors.As(err, &de) {
		httpx.WriteError(w, r, de.Status, de.Code, de.Message)
		return
	}
	httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "服务器内部错误")
}

func (h *Handler) listWorkspace(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListWorkspace(r.Context())
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, items)
}

func (h *Handler) getSummary(w http.ResponseWriter, r *http.Request) {
	item, err := h.svc.GetManagedSummary(r.Context(), r.PathValue("code"), r.Header.Get(manageHeader))
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, item)
}

func (h *Handler) createBoard(w http.ResponseWriter, r *http.Request) {
	var req CreateBoardRequest
	if !decode(w, r, &req) {
		return
	}
	res, err := h.svc.CreateBoard(r.Context(), req)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, res)
}

func (h *Handler) getBoard(w http.ResponseWriter, r *http.Request) {
	board, err := h.svc.GetBoard(r.Context(), r.PathValue("code"), r.Header.Get(manageHeader))
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, board)
}

func (h *Handler) updateBoard(w http.ResponseWriter, r *http.Request) {
	var req UpdateBoardRequest
	if !decode(w, r, &req) {
		return
	}
	board, err := h.svc.UpdateBoard(r.Context(), r.PathValue("code"), r.Header.Get(manageHeader), req)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	h.broker.Publish("gantt:"+board.Code, boardUpdated, struct{}{})
	httpx.WriteJSON(w, http.StatusOK, board)
}

func (h *Handler) deleteBoard(w http.ResponseWriter, r *http.Request) {
	var req DeleteBoardRequest
	if !decode(w, r, &req) {
		return
	}
	code := r.PathValue("code")
	if err := h.svc.DeleteBoard(r.Context(), code, r.Header.Get(manageHeader), req); err != nil {
		writeServiceError(w, r, err)
		return
	}
	h.broker.Publish("gantt:"+code, access.AccessChanged, struct{}{})
	w.WriteHeader(http.StatusNoContent)
}
