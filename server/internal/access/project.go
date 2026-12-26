package access

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"net/url"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

type item struct{ tool, code string }

func (i item) topic() string { return i.tool + ":" + i.code }

func (i item) setSession(w http.ResponseWriter, r *http.Request, token string) {
	setCookie(w, r, i.tool+"_view", paths[i.tool]+"/"+url.PathEscape(i.code), token, memberTTL)
}

func (i item) load(ctx context.Context, q *store.Queries) (store.ItemAccess, int64, error) {
	expires, err := q.GetItemExpiry(ctx, store.GetItemExpiryParams{Tool: i.tool, Code: i.code})
	if errors.Is(err, sql.ErrNoRows) || err == nil && expires <= time.Now().Unix() {
		return store.ItemAccess{}, 0, errMissing
	}
	if err != nil {
		return store.ItemAccess{}, 0, err
	}
	row, err := loadPolicy(ctx, q, i.tool, i.code)
	return row, expires, err
}

type info struct {
	Mode              string `json:"mode"`
	Role              string `json:"role"`
	Version           int64  `json:"version"`
	Owned             bool   `json:"owned"`
	HasManagementLink bool   `json:"hasManagementLink"`
}

func accessInfo(row store.ItemAccess, role string) info {
	return info{Mode: row.Mode, Role: role, Version: row.Version, Owned: row.Ownership != "guest", HasManagementLink: row.ManageTokenHash != ""}
}

func (s *Service) getAccess(w http.ResponseWriter, r *http.Request, i item) {
	ctx := r.Context()
	row, _, err := i.load(ctx, s.q)
	if err != nil {
		respond(w, r, nil, err)
		return
	}
	grant, err := authorize(ctx, s.q, row, r.Header.Get(manageHeader))
	if err != nil {
		respond(w, r, nil, err)
		return
	}
	if grant.role == "owner" {
		err = s.q.TouchWorkspaceItem(ctx, store.TouchWorkspaceItemParams{Tool: i.tool, Code: i.code, OpenedAt: time.Now().UnixMilli()})
	} else if grant.role == "manager" && row.Mode == "password" {
		// EventSource and calendar links carry cookies, never a management URL.
		_, err = memberExpiry(ctx, s.q, row)
		if err == errPasswordRequired || err == errSessionExpired {
			err = s.issueSession(w, r, i, row)
		}
	}
	respond(w, r, accessInfo(row, grant.role), err)
}

func (s *Service) unlockProject(w http.ResponseWriter, r *http.Request, i item) {
	var req passphraseRequest
	if err := decode(w, r, &req); err != nil {
		respond(w, r, nil, err)
		return
	}
	row, _, err := i.load(r.Context(), s.q)
	if err != nil {
		respond(w, r, nil, err)
		return
	}
	if row.Mode != "password" {
		respond(w, r, nil, errPrivate)
		return
	}
	if err := s.passwords.verify(attempt{i.topic(), httpx.ClientIP(r, s.trustedProxies)}, req.Passphrase, row.PassphraseHash); err != nil {
		respond(w, r, nil, err)
		return
	}
	err = s.issueSession(w, r, i, row)
	respond(w, r, accessInfo(row, "member"), err)
}

// An insert succeeds only if no policy change raced password verification.
func (s *Service) issueSession(w http.ResponseWriter, r *http.Request, i item, row store.ItemAccess) error {
	token, err := httpx.GenerateToken()
	if err != nil {
		return err
	}
	created, err := s.q.CreateItemSession(r.Context(), store.CreateItemSessionParams{TokenHash: httpx.HashToken(token), SessionExpiry: time.Now().Add(memberTTL).Unix(), Tool: i.tool, Code: i.code, Version: row.Version})
	if err != nil {
		return err
	}
	if created == 0 {
		return errVersion
	}
	i.setSession(w, r, token)
	return nil
}

func (s *Service) leaveProject(w http.ResponseWriter, r *http.Request, i item) {
	if hash := credentialsFor(r.Context()).member; hash != "" {
		count, err := s.q.DeleteItemSession(r.Context(), store.DeleteItemSessionParams{TokenHash: hash, Tool: i.tool, Code: i.code})
		if err != nil {
			respond(w, r, nil, err)
			return
		}
		if count > 0 {
			s.broker.Publish(i.topic(), accessChanged, struct{}{})
		}
	}
	i.setSession(w, r, "")
	w.WriteHeader(http.StatusNoContent)
}
