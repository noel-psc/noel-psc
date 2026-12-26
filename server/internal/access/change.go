package access

import (
	"database/sql"
	"errors"
	"net/http"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

type versionRequest struct {
	Version int64 `json:"version"`
}

type policyRequest struct {
	Version    int64  `json:"version"`
	Mode       string `json:"mode"`
	Passphrase string `json:"passphrase"`
}

func (s *Service) changePolicy(w http.ResponseWriter, r *http.Request, i item) {
	var req policyRequest
	if err := decode(w, r, &req); err != nil {
		respond(w, r, nil, err)
		return
	}
	// Reject unauthorized attempts before spending a key derivation slot.
	row, _, err := i.load(r.Context(), s.q)
	if err != nil {
		respond(w, r, nil, err)
		return
	}
	if _, err = policyManager(r, s.q, row); err != nil {
		respond(w, r, nil, err)
		return
	}
	if row.Version != req.Version {
		respond(w, r, nil, errVersion)
		return
	}
	hash, err := policyPassword(req.Mode, req.Passphrase, row.Ownership != "guest")
	if err != nil {
		respond(w, r, nil, err)
		return
	}
	result, err := s.mutate(r, i, req.Version, func(q *store.Queries, row *store.ItemAccess) (string, error) {
		role, err := policyManager(r, q, *row)
		if err != nil {
			return "", err
		}
		row.Mode = req.Mode
		row.PassphraseHash = hash
		if row.Mode == "private" {
			row.ManageTokenHash = ""
		}
		return role, nil
	})
	respond(w, r, result, err)
}

func policyManager(r *http.Request, q *store.Queries, row store.ItemAccess) (string, error) {
	grant, err := authorize(r.Context(), q, row, r.Header.Get(manageHeader))
	if err != nil {
		return "", err
	}
	if err = grant.RequireManager(); err != nil {
		return "", err
	}
	if row.Ownership != "guest" && grant.role != "owner" {
		return "", errPrivate
	}
	return grant.role, nil
}

func (s *Service) claimProject(w http.ResponseWriter, r *http.Request, i item) {
	var req versionRequest
	if err := decode(w, r, &req); err != nil {
		respond(w, r, nil, err)
		return
	}
	result, err := s.mutate(r, i, req.Version, func(q *store.Queries, row *store.ItemAccess) (string, error) {
		if _, err := ownerExpiry(r.Context(), q); err != nil {
			return "", err
		}
		if row.Ownership != "guest" || !httpx.VerifyToken(r.Header.Get(manageHeader), row.ManageTokenHash) {
			return "", errInvalidManager
		}
		row.Ownership = "claimed"
		row.ManageTokenHash = ""
		return "owner", nil
	})
	respond(w, r, result, err)
}

func (s *Service) managementLink(w http.ResponseWriter, r *http.Request, i item) {
	var req versionRequest
	if err := decode(w, r, &req); err != nil {
		respond(w, r, nil, err)
		return
	}
	var token string
	result, err := s.mutate(r, i, req.Version, func(q *store.Queries, row *store.ItemAccess) (string, error) {
		if _, err := ownerExpiry(r.Context(), q); err != nil {
			return "", err
		}
		if row.Ownership == "guest" || row.Mode == "private" {
			return "", errPrivate
		}
		row.ManageTokenHash = ""
		if r.Method == http.MethodPost {
			var err error
			token, err = httpx.GenerateToken()
			if err != nil {
				return "", err
			}
			row.ManageTokenHash = httpx.HashToken(token)
		}
		return "owner", nil
	})
	if r.Method == http.MethodPost {
		respond(w, r, struct {
			Access      info   `json:"access"`
			ManageToken string `json:"manageToken"`
		}{result, token}, err)
		return
	}
	respond(w, r, result, err)
}

// Authorize the exact row under the same writer lock as the update and revocation.
// A stale edit cannot reinstate the previous owner's capability or visitor sessions.
func (s *Service) mutate(r *http.Request, i item, version int64, apply func(*store.Queries, *store.ItemAccess) (string, error)) (info, error) {
	if version < 1 {
		return info{}, invalid("请提供有效的访问设置版本")
	}
	ctx := r.Context()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return info{}, err
	}
	defer tx.Rollback()
	q := s.q.WithTx(tx)
	row, _, err := i.load(ctx, q)
	if err != nil {
		return info{}, err
	}
	role, err := apply(q, &row)
	if err != nil {
		return info{}, err
	}
	if role == "owner" {
		row.OpenedAt = time.Now().UnixMilli()
	}
	updated, err := q.UpdateItemAccess(ctx, store.UpdateItemAccessParams{Tool: i.tool, Code: i.code, Version: version, Mode: row.Mode, Ownership: row.Ownership, ManageTokenHash: row.ManageTokenHash, PassphraseHash: row.PassphraseHash, OpenedAt: row.OpenedAt})
	if errors.Is(err, sql.ErrNoRows) {
		return info{}, errVersion
	}
	if err != nil {
		return info{}, err
	}
	if err = q.RevokeItemSessions(ctx, store.RevokeItemSessionsParams{Tool: i.tool, Code: i.code}); err != nil {
		return info{}, err
	}
	if err = tx.Commit(); err != nil {
		return info{}, err
	}
	s.broker.Publish(i.topic(), accessChanged, struct{}{})
	return accessInfo(updated, role), nil
}
