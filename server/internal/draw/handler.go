package draw

import (
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/realtime"
)

// Handler exposes HTTP endpoints and SSE real-time streams for the Team Draw module.
type Handler struct {
	svc    *Service
	broker *realtime.Broker
}

// NewHandler constructs a draw HTTP handler.
func NewHandler(svc *Service, broker *realtime.Broker) *Handler {
	return &Handler{svc: svc, broker: broker}
}

// RegisterRoutes mounts all draw API endpoints on the provided ServeMux.
func (h *Handler) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/draw/rooms", h.createRoom)
	mux.HandleFunc("GET /api/v1/draw/rooms/{code}", h.getRoom)
	mux.HandleFunc("GET /api/v1/draw/rooms/{code}/events", h.streamEvents)
	mux.HandleFunc("PATCH /api/v1/draw/rooms/{code}", h.updateRoom)
	mux.HandleFunc("POST /api/v1/draw/rooms/{code}/candidates", h.addCandidates)
	mux.HandleFunc("DELETE /api/v1/draw/rooms/{code}/candidates/{candidateId}", h.deleteCandidate)
	mux.HandleFunc("POST /api/v1/draw/rooms/{code}/rounds", h.executeRound)
	mux.HandleFunc("POST /api/v1/draw/rooms/{code}/reset-pool", h.resetPool)
}

func (h *Handler) createRoom(w http.ResponseWriter, r *http.Request) {
	var req CreateRoomRequest
	if err := httpx.DecodeJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "请求体 JSON 格式错误")
		return
	}
	res, err := h.svc.CreateRoom(r.Context(), req)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, res)
}

func (h *Handler) getRoom(w http.ResponseWriter, r *http.Request) {
	res, err := h.svc.GetRoom(r.Context(), r.PathValue("code"), r.Header.Get("X-Manage-Token"))
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, res)
}

func (h *Handler) streamEvents(w http.ResponseWriter, r *http.Request) {
	code := r.PathValue("code")
	if _, err := h.svc.GetRoom(r.Context(), code, ""); err != nil {
		writeServiceError(w, r, err)
		return
	}
	realtime.ServeSSE(w, r, h.broker, "draw:"+code, 25*time.Second)
}

func (h *Handler) updateRoom(w http.ResponseWriter, r *http.Request) {
	code := r.PathValue("code")
	var req UpdateRoomRequest
	if err := httpx.DecodeJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "请求体 JSON 格式错误")
		return
	}
	res, err := h.svc.UpdateRoom(r.Context(), code, r.Header.Get("X-Manage-Token"), req)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	h.broker.Publish("draw:"+code, "room_updated", map[string]any{"reason": "room_updated"})
	httpx.WriteJSON(w, http.StatusOK, res)
}

func (h *Handler) addCandidates(w http.ResponseWriter, r *http.Request) {
	code := r.PathValue("code")
	var req AddCandidatesRequest
	if err := httpx.DecodeJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "请求体 JSON 格式错误")
		return
	}
	res, err := h.svc.AddCandidates(r.Context(), code, r.Header.Get("X-Manage-Token"), req)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	if res.AddedCount > 0 {
		h.broker.Publish("draw:"+code, "room_updated", map[string]any{"reason": "candidates_added"})
	}
	httpx.WriteJSON(w, http.StatusCreated, res)
}

func (h *Handler) deleteCandidate(w http.ResponseWriter, r *http.Request) {
	code := r.PathValue("code")
	candidateID, err := strconv.ParseInt(r.PathValue("candidateId"), 10, 64)
	if err != nil || candidateID < 1 {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_CANDIDATE_ID", "无效的候选人编号")
		return
	}
	res, err := h.svc.DeleteCandidate(r.Context(), code, r.Header.Get("X-Manage-Token"), candidateID)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	h.broker.Publish("draw:"+code, "room_updated", map[string]any{"reason": "candidate_deleted"})
	httpx.WriteJSON(w, http.StatusOK, res)
}

func (h *Handler) executeRound(w http.ResponseWriter, r *http.Request) {
	code := r.PathValue("code")
	var req ExecuteRoundRequest
	if err := httpx.DecodeJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "请求体 JSON 格式错误")
		return
	}
	res, err := h.svc.ExecuteRound(r.Context(), code, r.Header.Get("X-Manage-Token"), req)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	h.broker.Publish("draw:"+code, "room_updated", map[string]any{
		"reason":      "round_executed",
		"roundNumber": res.Round.RoundNumber,
	})
	httpx.WriteJSON(w, http.StatusCreated, res)
}

func (h *Handler) resetPool(w http.ResponseWriter, r *http.Request) {
	code := r.PathValue("code")
	res, err := h.svc.ResetPool(r.Context(), code, r.Header.Get("X-Manage-Token"))
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	h.broker.Publish("draw:"+code, "room_updated", map[string]any{"reason": "pool_reset"})
	httpx.WriteJSON(w, http.StatusOK, res)
}

func writeServiceError(w http.ResponseWriter, r *http.Request, err error) {
	var de *DomainError
	if errors.As(err, &de) {
		httpx.WriteError(w, r, de.Status, de.Code, de.Message)
		return
	}
	httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "服务器内部错误")
}
