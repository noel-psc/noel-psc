package gantt

import (
	"context"
	"net/http"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/realtime"
)

func (s *Service) streamDeadline(ctx context.Context, code string, manager []string, hash string) (time.Time, error) {
	if hash == "" {
		return time.Time{}, errUnauthorized
	}
	row, err := s.load(ctx, code)
	if err != nil {
		return time.Time{}, err
	}
	if len(manager) != 0 {
		if err := verifyManager(row, manager); err != nil {
			return time.Time{}, err
		}
	}
	expiry, err := s.sessionExpiry(ctx, code, hash)
	if err != nil {
		return time.Time{}, err
	}
	return time.Unix(min(row.ExpiresAt, expiry), 0), nil
}

func (h *Handler) streamEvents(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	code, hash := r.PathValue("code"), sessionHash(r)
	manager := r.Header.Values(manageHeader)
	deadline, err := h.svc.streamDeadline(ctx, code, manager, hash)
	if err != nil {
		writeServiceError(w, r, err)
		return
	}

	ch, _, unsubscribe := h.broker.Subscribe("gantt:" + code)
	defer unsubscribe()
	stream := realtime.NewStream(w)
	expiry := time.NewTimer(time.Until(deadline))
	defer expiry.Stop()
	heartbeat := time.NewTicker(25 * time.Second)
	defer heartbeat.Stop()

	for {
		var ev realtime.Event
		select {
		case <-ctx.Done():
			return
		case ev = <-ch:
		case <-heartbeat.C:
		case <-expiry.C:
		}

		// Subscribe queues the first presence. Check again before sending it
		// and every later frame, including when a full queue dropped a notice.
		if !time.Now().Before(deadline) {
			// An edit can extend the board's expiry but never the session's.
			deadline, err = h.svc.streamDeadline(ctx, code, manager, hash)
			if err == nil {
				expiry.Reset(time.Until(deadline))
			}
		} else {
			_, err = h.svc.sessionExpiry(ctx, code, hash)
		}
		if err != nil {
			_ = stream.Send(realtime.Event{Type: boardUpdated, Data: []byte("{}")})
			return
		}
		if ev.Type == "" {
			err = stream.Ping()
		} else {
			err = stream.Send(ev)
		}
		if err != nil {
			return
		}
	}
}
