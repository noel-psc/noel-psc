package access

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/realtime"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

const (
	apiRoot      = "/api/v1"
	ownerCookie  = "workspace_session"
	manageHeader = "X-Manage-Token"
	ownerTTL     = 12 * time.Hour
	memberTTL    = 24 * time.Hour
)

var paths = map[string]string{"draw": apiRoot + "/draw/rooms", "schedule": apiRoot + "/schedule/polls", "gantt": apiRoot + "/gantt/boards"}

type Service struct {
	db             *sql.DB
	q              *store.Queries
	broker         *realtime.Broker
	trustedProxies []netip.Prefix
	verifier       string
	passwords      passwords
}

func New(db *sql.DB, broker *realtime.Broker, trusted []netip.Prefix, verifier string) (*Service, error) {
	if verifier != "" {
		if _, err := storedSalt(verifier); err != nil {
			return nil, errors.New("invalid WORKSPACE_PASSPHRASE_HASH; generate it with hash-workspace-passphrase")
		}
	}
	return &Service{db: db, q: store.New(db), broker: broker, trustedProxies: trusted, verifier: verifier, passwords: passwords{attempts: make(map[attempt]failures)}}, nil
}

type identityKey struct{}
type credentials struct{ owner, member string }

func credentialsFor(ctx context.Context) credentials {
	c, _ := ctx.Value(identityKey{}).(credentials)
	return c
}

// Binding the random session to this verifier invalidates outstanding cookies
// when the operator replaces the workspace passphrase, without storing it in SQLite.
func (s *Service) ownerHash(token string) string { return httpx.HashToken(s.verifier + ":" + token) }

func (s *Service) Middleware(next http.Handler) http.Handler {
	origins := http.NewCrossOriginProtection()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path, api := strings.CutPrefix(r.URL.Path, apiRoot+"/")
		if !api {
			next.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-store, no-transform")
		if origins.Check(r) != nil {
			httpx.WriteError(w, r, 403, "CROSS_ORIGIN", "请从本站发起操作")
			return
		}
		if values := r.Header.Values(manageHeader); len(values) > 1 || len(values) == 1 && strings.TrimSpace(values[0]) == "" {
			WriteError(w, r, errInvalidManager)
			return
		}
		var c credentials
		if cookie, err := r.Cookie(ownerCookie); s.verifier != "" && err == nil && cookie.Value != "" {
			c.owner = s.ownerHash(cookie.Value)
		}
		tool, _, _ := strings.Cut(path, "/")
		if _, ok := paths[tool]; ok {
			if cookie, err := r.Cookie(tool + "_view"); err == nil && cookie.Value != "" {
				c.member = httpx.HashToken(cookie.Value)
			}
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), identityKey{}, c)))
	})
}

func setCookie(w http.ResponseWriter, r *http.Request, name, path, token string, ttl time.Duration) {
	host := (&url.URL{Host: r.Host}).Hostname()
	addr, _ := netip.ParseAddr(host)
	loopback := addr.IsLoopback() || strings.EqualFold(host, "localhost")
	cookie := &http.Cookie{Name: name, Value: token, Path: path, MaxAge: int(ttl / time.Second), HttpOnly: true, SameSite: http.SameSiteStrictMode, Secure: r.TLS != nil || !loopback}
	if token == "" {
		cookie.MaxAge = -1
	}
	http.SetCookie(w, cookie)
}

func decode(w http.ResponseWriter, r *http.Request, body any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	if err := json.UnmarshalRead(r.Body, body, json.RejectUnknownMembers(true)); err != nil {
		if httpx.IsBodyTooLarge(err) {
			return &Error{http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "请求体过大"}
		}
		return invalid("请求体 JSON 格式错误")
	}
	return nil
}

func respond(w http.ResponseWriter, r *http.Request, v any, err error) {
	if err != nil {
		if !WriteError(w, r, err) {
			httpx.WriteInternalError(w, r, err)
		}
		return
	}
	if v == nil {
		w.WriteHeader(204)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, v)
}

func (s *Service) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET "+apiRoot+"/workspace/session", s.status)
	mux.HandleFunc("POST "+apiRoot+"/workspace/session", s.unlockWorkspace)
	mux.HandleFunc("DELETE "+apiRoot+"/workspace/session", s.lockWorkspace)
	mux.HandleFunc("GET "+apiRoot+"/workspace/items", s.listItems)
	for tool, base := range paths {
		register := func(method, path string, handle func(http.ResponseWriter, *http.Request, item)) {
			mux.HandleFunc(method+" "+base+"/{code}/"+path, func(w http.ResponseWriter, r *http.Request) {
				handle(w, r, item{tool: tool, code: r.PathValue("code")})
			})
		}
		register("GET", "access", s.getAccess)
		register("PATCH", "access", s.changePolicy)
		register("POST", "session", s.unlockProject)
		register("DELETE", "session", s.leaveProject)
		register("POST", "claim", s.claimProject)
		register("POST", "management-link", s.managementLink)
		register("DELETE", "management-link", s.managementLink)
		register("GET", "events", s.stream)
	}
}

func (s *Service) DeleteExpired(ctx context.Context) (int64, error) {
	now := time.Now()
	s.passwords.forgetExpired(now)
	items, err := s.q.DeleteExpiredItemSessions(ctx, now.Unix())
	if err != nil {
		return 0, err
	}
	owners, err := s.q.DeleteExpiredWorkspaceSessions(ctx, now.Unix())
	return items + owners, err
}
