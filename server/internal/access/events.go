package access

import (
	"net/http"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/realtime"
)

const AccessChanged = "access_changed"

// A native EventSource has no management header. The ordinary read cookie issued
// by GET /access is sufficient for managers and cannot authorize mutations.
func (s *Service) streamGrant(r *http.Request, i item) (Grant, int64, error) {
	row, expires, err := i.load(r.Context(), s.q)
	if err != nil {
		return Grant{}, 0, err
	}
	if manager := r.Header.Get(manageHeader); manager != "" && !httpx.VerifyToken(manager, row.ManageTokenHash) {
		return Grant{}, 0, errInvalidManager
	}
	grant, err := authorize(r.Context(), s.q, row, "")
	if expires != 0 && (grant.deadline == 0 || grant.deadline > expires) {
		grant.deadline = expires
	}
	return grant, row.Version, err
}

// Public links to permanent projects have neither a session nor an item deadline.
func streamDeadline(unix int64) <-chan time.Time {
	if unix == 0 {
		return nil
	}
	return time.After(time.Until(time.Unix(unix, 0)))
}

func (s *Service) stream(w http.ResponseWriter, r *http.Request, i item) {
	grant, version, err := s.streamGrant(r, i)
	if err != nil {
		respond(w, r, nil, err)
		return
	}
	clientIP := httpx.ClientIP(r, s.trustedProxies)
	ch, _, unsubscribe, ok := s.broker.SubscribeLimited(i.topic(), clientIP)
	if !ok {
		httpx.WriteError(w, r, http.StatusTooManyRequests, "RATE_LIMITED", "实时连接数已达上限，请稍后再试")
		return
	}
	defer unsubscribe()
	var locks <-chan realtime.Event
	if grant.role == "owner" {
		watch, _, unwatch := s.broker.Subscribe("workspace:" + credentialsFor(r.Context()).owner)
		defer unwatch()
		locks = watch
	}
	stream := realtime.NewStream(w)
	heartbeat := time.NewTicker(25 * time.Second)
	defer heartbeat.Stop()
	deadline := streamDeadline(grant.deadline)
	for {
		var ev realtime.Event
		select {
		case <-r.Context().Done():
			return
		case lock := <-locks:
			if lock.Type != "lock" {
				continue
			}
		case ev = <-ch:
		case <-heartbeat.C:
		case <-deadline:
		}
		// Recheck before the initial presence and later frames, even if the
		// non-blocking broker dropped a notification for a slow subscriber.
		next, nextVersion, err := s.streamGrant(r, i)
		if err != nil || next.role != grant.role || nextVersion != version {
			_ = stream.Send(realtime.Event{Type: AccessChanged, Data: []byte("{}")})
			return
		}
		if next.deadline != grant.deadline {
			grant = next
			deadline = streamDeadline(grant.deadline)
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
