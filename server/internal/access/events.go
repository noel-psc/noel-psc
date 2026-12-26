package access

import (
	"net/http"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/realtime"
)

const accessChanged = "access_changed"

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
	if grant.deadline == 0 || grant.deadline > expires {
		grant.deadline = expires
	}
	return grant, row.Version, err
}

func (s *Service) stream(w http.ResponseWriter, r *http.Request, i item) {
	grant, version, err := s.streamGrant(r, i)
	if err != nil {
		respond(w, r, nil, err)
		return
	}
	ch, _, unsubscribe := s.broker.Subscribe(i.topic())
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
	deadline := time.NewTimer(time.Until(time.Unix(grant.deadline, 0)))
	defer deadline.Stop()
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
		case <-deadline.C:
		}
		// Recheck before the initial presence and later frames, even if the
		// non-blocking broker dropped a notification for a slow subscriber.
		next, nextVersion, err := s.streamGrant(r, i)
		if err != nil || next.role != grant.role || nextVersion != version {
			_ = stream.Send(realtime.Event{Type: accessChanged, Data: []byte("{}")})
			return
		}
		if next.deadline != grant.deadline {
			grant = next
			deadline.Reset(time.Until(time.Unix(grant.deadline, 0)))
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
