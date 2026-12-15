package schedule

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/realtime"
)

// Handler exposes HTTP endpoints and SSE real-time streams for the Schedule Poll module.
type Handler struct {
	svc    *Service
	broker *realtime.Broker
}

// NewHandler constructs a schedule HTTP handler.
func NewHandler(svc *Service, broker *realtime.Broker) *Handler {
	return &Handler{svc: svc, broker: broker}
}

// RegisterRoutes mounts all schedule API endpoints on the provided ServeMux.
func (h *Handler) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/schedule/polls", h.createPoll)
	mux.HandleFunc("GET /api/v1/schedule/polls/{code}", h.getPoll)
	mux.HandleFunc("GET /api/v1/schedule/polls/{code}/events", h.streamEvents)
	mux.HandleFunc("PATCH /api/v1/schedule/polls/{code}", h.updatePoll)
	mux.HandleFunc("PUT /api/v1/schedule/polls/{code}/responses", h.upsertResponse)
	mux.HandleFunc("DELETE /api/v1/schedule/polls/{code}/participants/{participantId}", h.deleteParticipant)
	mux.HandleFunc("GET /api/v1/schedule/polls/{code}/calendar.ics", h.exportICS)
}

func (h *Handler) createPoll(w http.ResponseWriter, r *http.Request) {
	var req CreatePollRequest
	if err := httpx.DecodeJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "请求体 JSON 格式错误")
		return
	}
	res, err := h.svc.CreatePoll(r.Context(), req)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, res)
}

func (h *Handler) getPoll(w http.ResponseWriter, r *http.Request) {
	res, err := h.svc.GetPoll(
		r.Context(),
		r.PathValue("code"),
		r.Header.Get("X-Manage-Token"),
		r.Header.Get("X-Participant-Token"),
	)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, res)
}

func (h *Handler) streamEvents(w http.ResponseWriter, r *http.Request) {
	code := r.PathValue("code")
	if _, err := h.svc.GetPoll(r.Context(), code, "", ""); err != nil {
		writeServiceError(w, r, err)
		return
	}
	realtime.ServeSSE(w, r, h.broker, "schedule:"+code, 25*time.Second)
}

func (h *Handler) updatePoll(w http.ResponseWriter, r *http.Request) {
	code := r.PathValue("code")
	var req UpdatePollRequest
	if err := httpx.DecodeJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "请求体 JSON 格式错误")
		return
	}
	res, err := h.svc.UpdatePoll(r.Context(), code, r.Header.Get("X-Manage-Token"), req)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	h.broker.Publish("schedule:"+code, "poll_updated", map[string]any{"reason": "poll_updated"})
	httpx.WriteJSON(w, http.StatusOK, res)
}

func (h *Handler) upsertResponse(w http.ResponseWriter, r *http.Request) {
	code := r.PathValue("code")
	var req UpsertResponseRequest
	if err := httpx.DecodeJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "请求体 JSON 格式错误")
		return
	}
	res, err := h.svc.UpsertResponse(
		r.Context(),
		code,
		r.Header.Get("X-Participant-Token"),
		r.Header.Get("X-Manage-Token"),
		req,
	)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	status := http.StatusOK
	if res.Created {
		status = http.StatusCreated
	}
	h.broker.Publish("schedule:"+code, "poll_updated", map[string]any{"reason": "response_upserted"})
	httpx.WriteJSON(w, status, res)
}

func (h *Handler) deleteParticipant(w http.ResponseWriter, r *http.Request) {
	code := r.PathValue("code")
	participantID, err := strconv.ParseInt(r.PathValue("participantId"), 10, 64)
	if err != nil || participantID < 1 {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_PARTICIPANT_ID", "无效的参与者编号")
		return
	}
	res, err := h.svc.DeleteParticipant(
		r.Context(),
		code,
		r.Header.Get("X-Manage-Token"),
		r.Header.Get("X-Participant-Token"),
		participantID,
	)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	h.broker.Publish("schedule:"+code, "poll_updated", map[string]any{"reason": "participant_deleted"})
	httpx.WriteJSON(w, http.StatusOK, res)
}

func (h *Handler) exportICS(w http.ResponseWriter, r *http.Request) {
	code := r.PathValue("code")
	ics, err := h.svc.ExportICS(r.Context(), code)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"noel-psc-schedule-%s.ics\"", code))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(ics))
}

func writeServiceError(w http.ResponseWriter, r *http.Request, err error) {
	var de *DomainError
	if errors.As(err, &de) {
		httpx.WriteError(w, r, de.Status, de.Code, de.Message)
		return
	}
	httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "服务器内部错误")
}
