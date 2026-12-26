package gantt

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/realtime"
)

const (
	boardPath    = "/api/v1/gantt/boards"
	viewerCookie = "gantt_view"
	manageHeader = "X-Manage-Token"
	boardUpdated = "board_updated"
)

type Handler struct {
	svc            *Service
	broker         *realtime.Broker
	trustedProxies []netip.Prefix
}

func NewHandler(svc *Service, broker *realtime.Broker, trustedProxies []netip.Prefix) *Handler {
	return &Handler{svc: svc, broker: broker, trustedProxies: trustedProxies}
}

func (h *Handler) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST "+boardPath, h.createBoard)
	mux.HandleFunc("GET "+boardPath+"/{code}", h.getBoard)
	mux.HandleFunc("PATCH "+boardPath+"/{code}", h.updateBoard)
	mux.HandleFunc("POST "+boardPath+"/{code}/session", h.unlock)
	mux.HandleFunc("DELETE "+boardPath+"/{code}/session", h.leave)
	mux.HandleFunc("GET "+boardPath+"/{code}/events", h.streamEvents)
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
	var de *DomainError
	if errors.As(err, &de) {
		httpx.WriteError(w, r, de.Status, de.Code, de.Message)
		return
	}
	httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "服务器内部错误")
}

func sessionHash(r *http.Request) string {
	cookie, err := r.Cookie(viewerCookie)
	if err != nil || cookie.Value == "" {
		return ""
	}
	return httpx.HashToken(cookie.Value)
}

func setViewerCookie(w http.ResponseWriter, r *http.Request, token string) {
	host := (&url.URL{Host: r.Host}).Hostname()
	addr, _ := netip.ParseAddr(host)
	loopback := addr.IsLoopback() || strings.EqualFold(host, "localhost")
	cookie := &http.Cookie{
		Name:     viewerCookie,
		Value:    token,
		Path:     boardPath + "/" + url.PathEscape(r.PathValue("code")),
		MaxAge:   int(sessionTTL / time.Second),
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		Secure:   r.TLS != nil || !loopback,
	}
	if token == "" {
		cookie.MaxAge = -1
	}
	http.SetCookie(w, cookie)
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
	board, token, err := h.svc.GetBoard(r.Context(), r.PathValue("code"), r.Header.Values(manageHeader), sessionHash(r))
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	if token != "" {
		setViewerCookie(w, r, token)
	}
	httpx.WriteJSON(w, http.StatusOK, board)
}

func (h *Handler) updateBoard(w http.ResponseWriter, r *http.Request) {
	var req UpdateBoardRequest
	if !decode(w, r, &req) {
		return
	}
	board, err := h.svc.UpdateBoard(r.Context(), r.PathValue("code"), r.Header.Values(manageHeader), req)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	h.broker.Publish("gantt:"+board.Code, boardUpdated, struct{}{})
	httpx.WriteJSON(w, http.StatusOK, board)
}

func (h *Handler) unlock(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Passphrase string `json:"passphrase"`
	}
	if !decode(w, r, &req) {
		return
	}
	board, token, err := h.svc.Unlock(r.Context(), r.PathValue("code"), httpx.ClientIP(r, h.trustedProxies), req.Passphrase)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	setViewerCookie(w, r, token)
	httpx.WriteJSON(w, http.StatusOK, board)
}

func (h *Handler) leave(w http.ResponseWriter, r *http.Request) {
	code := r.PathValue("code")
	revoked, err := h.svc.Leave(r.Context(), code, sessionHash(r))
	if err != nil {
		writeServiceError(w, r, err)
		return
	}
	if revoked {
		h.broker.Publish("gantt:"+code, boardUpdated, struct{}{})
	}
	setViewerCookie(w, r, "")
	w.WriteHeader(http.StatusNoContent)
}
