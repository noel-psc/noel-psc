package access

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

type Error struct {
	Status  int
	Code    string
	Message string
}

func (e *Error) Error() string { return e.Code + ": " + e.Message }

var (
	errLocked           = &Error{401, "WORKSPACE_LOCKED", "请先解锁工作台"}
	errPrivate          = &Error{403, "PRIVATE", "仅工作台所有者可访问"}
	errManagerRequired  = &Error{401, "MANAGE_TOKEN_REQUIRED", "需要项目管理权限"}
	errInvalidManager   = &Error{403, "INVALID_MANAGER", "管理链接无效或已撤销"}
	errPasswordRequired = &Error{401, "PASSWORD_REQUIRED", "请输入项目口令"}
	errSessionExpired   = &Error{403, "SESSION_EXPIRED", "本次访问已失效，请重新输入口令"}
	errMissing          = &Error{404, "NOT_FOUND", "项目不存在或已过期"}
	errVersion          = &Error{409, "ACCESS_CONFLICT", "访问设置已更新，请重新打开后再试"}
)

func invalid(msg string) error { return &Error{400, "INVALID_ACCESS", msg} }

func WriteError(w http.ResponseWriter, r *http.Request, err error) bool {
	var e *Error
	if !errors.As(err, &e) {
		return false
	}
	httpx.WriteError(w, r, e.Status, e.Code, e.Message)
	return true
}

type Options struct {
	Mode       string `json:"mode"`
	Workspace  bool   `json:"workspace"`
	Passphrase string `json:"passphrase"`
}

type Creation struct {
	ManageToken string
	params      store.CreateItemAccessParams
}

func policyPassword(mode, password string, owned bool) (string, error) {
	switch mode {
	case "password":
		return hashPassword(password, false)
	case "private":
		if !owned {
			return "", errPrivate
		}
	case "link":
	default:
		return "", invalid("请选择访问范围")
	}
	if password != "" {
		return "", invalid("只有需要口令的项目才能设置口令")
	}
	return "", nil
}

// Prepare runs the slow hash outside SQLite's single writer. A workspace request
// never silently falls back to creating a public project if its session expired.
func Prepare(tool string, opts *Options) (Creation, error) {
	if opts == nil {
		if tool == "gantt" {
			return Creation{}, invalid("请为线上看板指定访问范围")
		}
		opts = &Options{Mode: "link"}
	}
	hash, err := policyPassword(opts.Mode, opts.Passphrase, opts.Workspace)
	if err != nil {
		return Creation{}, err
	}
	params := store.CreateItemAccessParams{Tool: tool, Ownership: "created", Mode: opts.Mode, PassphraseHash: hash}
	var token string
	if !opts.Workspace {
		token, err = httpx.GenerateToken()
		if err != nil {
			return Creation{}, err
		}
		params.Ownership = "guest"
		params.ManageTokenHash = httpx.HashToken(token)
	}
	return Creation{ManageToken: token, params: params}, nil
}

// Save belongs in the transaction that creates the underlying tool item.
func (c Creation) Save(ctx context.Context, q *store.Queries, code string) error {
	if c.params.Ownership == "created" {
		if _, err := ownerExpiry(ctx, q); err != nil {
			return err
		}
		c.params.OpenedAt = time.Now().UnixMilli()
	}
	c.params.Code = code
	return q.CreateItemAccess(ctx, c.params)
}

type Grant struct {
	CanManage bool
	role      string
	deadline  int64
}

func (g Grant) RequireManager() error {
	if !g.CanManage {
		return errManagerRequired
	}
	return nil
}

// Check receives the same query handle as the business operation; writes check
// access inside their transaction, after loading the unexpired business row.
func Check(ctx context.Context, q *store.Queries, tool, code, manager string) (Grant, error) {
	row, err := loadPolicy(ctx, q, tool, code)
	if err != nil {
		return Grant{}, err
	}
	return authorize(ctx, q, row, manager)
}

// RequireManagementLink verifies the capability itself, independently of any cookies.
func RequireManagementLink(ctx context.Context, q *store.Queries, tool, code, manager string) error {
	if manager == "" {
		return errManagerRequired
	}
	row, err := loadPolicy(ctx, q, tool, code)
	if err != nil {
		return err
	}
	if !httpx.VerifyToken(manager, row.ManageTokenHash) {
		return errInvalidManager
	}
	return nil
}

// RequirePolicyManager checks a live project's owner or guest creator under the
// caller's transaction. Delegated editors cannot change policy or delete it.
func RequirePolicyManager(ctx context.Context, q *store.Queries, tool, code, manager string) error {
	row, _, err := (item{tool: tool, code: code}).load(ctx, q)
	if err != nil {
		return err
	}
	_, err = policyManager(ctx, q, row, manager)
	return err
}

func policyManager(ctx context.Context, q *store.Queries, row store.ItemAccess, manager string) (string, error) {
	grant, err := authorize(ctx, q, row, manager)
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

func loadPolicy(ctx context.Context, q *store.Queries, tool, code string) (store.ItemAccess, error) {
	row, err := q.GetItemAccess(ctx, store.GetItemAccessParams{Tool: tool, Code: code})
	if errors.Is(err, sql.ErrNoRows) {
		return row, errMissing
	}
	return row, err
}

func authorize(ctx context.Context, q *store.Queries, row store.ItemAccess, manager string) (Grant, error) {
	if manager != "" && !httpx.VerifyToken(manager, row.ManageTokenHash) {
		return Grant{}, errInvalidManager
	}
	if row.Ownership != "guest" {
		expiry, err := ownerExpiry(ctx, q)
		if err == nil {
			return Grant{CanManage: true, role: "owner", deadline: expiry}, nil
		}
		if err != errLocked {
			return Grant{}, err
		}
	}
	if row.Mode == "private" {
		return Grant{}, errPrivate
	}
	if manager != "" {
		return Grant{CanManage: true, role: "manager"}, nil
	}
	if row.Mode == "link" {
		return Grant{role: "member"}, nil
	}
	expiry, err := memberExpiry(ctx, q, row)
	if err != nil {
		return Grant{}, err
	}
	return Grant{role: "member", deadline: expiry}, nil
}

// RequireOwner checks the current workspace session using the caller's transaction.
func RequireOwner(ctx context.Context, q *store.Queries) error {
	_, err := ownerExpiry(ctx, q)
	return err
}

func ownerExpiry(ctx context.Context, q *store.Queries) (int64, error) {
	hash := credentialsFor(ctx).owner
	if hash == "" {
		return 0, errLocked
	}
	expiry, err := q.GetWorkspaceSessionExpiry(ctx, store.GetWorkspaceSessionExpiryParams{TokenHash: hash, ExpiresAt: time.Now().Unix()})
	if errors.Is(err, sql.ErrNoRows) {
		return 0, errLocked
	}
	return expiry, err
}

func memberExpiry(ctx context.Context, q *store.Queries, row store.ItemAccess) (int64, error) {
	hash := credentialsFor(ctx).member
	if hash == "" {
		return 0, errPasswordRequired
	}
	expiry, err := q.GetItemSessionExpiry(ctx, store.GetItemSessionExpiryParams{Tool: row.Tool, Code: row.Code, TokenHash: hash, ExpiresAt: time.Now().Unix()})
	if errors.Is(err, sql.ErrNoRows) {
		return 0, errSessionExpired
	}
	return expiry, err
}
