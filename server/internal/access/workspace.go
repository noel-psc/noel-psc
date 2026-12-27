package access

import (
	"net/http"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

type workspaceStatus struct {
	Configured bool      `json:"configured"`
	Unlocked   bool      `json:"unlocked"`
	ExpiresAt  time.Time `json:"expiresAt,omitzero"`
}

type workspaceItem struct {
	Tool      string    `json:"tool"`
	Code      string    `json:"code"`
	Title     string    `json:"title"`
	Ownership string    `json:"ownership"`
	Mode      string    `json:"mode"`
	Archived  bool      `json:"archived"`
	OpenedAt  time.Time `json:"openedAt"`
	ExpiresAt time.Time `json:"expiresAt,omitzero"`
}

type passphraseRequest struct {
	Passphrase string `json:"passphrase"`
}

func (s *Service) status(w http.ResponseWriter, r *http.Request) {
	expires, err := ownerExpiry(r.Context(), s.q)
	if err == errLocked {
		respond(w, r, workspaceStatus{Configured: s.verifier != ""}, nil)
		return
	}
	respond(w, r, workspaceStatus{Configured: true, Unlocked: true, ExpiresAt: time.Unix(expires, 0).UTC()}, err)
}

func (s *Service) unlockWorkspace(w http.ResponseWriter, r *http.Request) {
	if s.verifier == "" {
		httpx.WriteError(w, r, 503, "NOT_CONFIGURED", "工作台尚未配置站长口令")
		return
	}
	var req passphraseRequest
	if err := decode(w, r, &req); err != nil {
		respond(w, r, nil, err)
		return
	}
	if err := s.passwords.verify(attempt{"workspace", httpx.ClientIP(r, s.trustedProxies)}, req.Passphrase, s.verifier); err != nil {
		respond(w, r, nil, err)
		return
	}
	token, err := httpx.GenerateToken()
	if err != nil {
		respond(w, r, nil, err)
		return
	}
	deadline := time.Now().Add(ownerTTL).Unix()
	if err := s.q.CreateWorkspaceSession(r.Context(), store.CreateWorkspaceSessionParams{TokenHash: s.ownerHash(token), ExpiresAt: deadline}); err != nil {
		respond(w, r, nil, err)
		return
	}
	setCookie(w, r, ownerCookie, apiRoot, token, ownerTTL)
	respond(w, r, workspaceStatus{Configured: true, Unlocked: true, ExpiresAt: time.Unix(deadline, 0).UTC()}, nil)
}

func (s *Service) lockWorkspace(w http.ResponseWriter, r *http.Request) {
	if hash := credentialsFor(r.Context()).owner; hash != "" {
		if err := s.q.DeleteWorkspaceSession(r.Context(), hash); err != nil {
			respond(w, r, nil, err)
			return
		}
		s.broker.Publish("workspace:"+hash, "lock", struct{}{})
	}
	setCookie(w, r, ownerCookie, apiRoot, "", 0)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) listItems(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if _, err := ownerExpiry(ctx, s.q); err != nil {
		respond(w, r, nil, err)
		return
	}
	rows, err := s.q.ListWorkspaceItems(ctx, time.Now().Unix())
	if err != nil {
		respond(w, r, nil, err)
		return
	}
	items := make([]workspaceItem, len(rows))
	for i, row := range rows {
		items[i] = workspaceItem{
			Tool: row.Tool, Code: row.Code, Title: row.Title, Mode: row.Mode, Ownership: row.Ownership,
			Archived: row.Archived != 0, OpenedAt: time.UnixMilli(row.OpenedAt).UTC(),
		}
		if row.ExpiresAt != 0 {
			items[i].ExpiresAt = time.Unix(row.ExpiresAt, 0).UTC()
		}
	}
	respond(w, r, items, nil)
}
