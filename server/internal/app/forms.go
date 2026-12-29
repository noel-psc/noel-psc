package app

import (
	"errors"
	"io/fs"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strings"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/survey"
)

// Use the actual Host, never a forwarding header or a query parameter. An
// unmatched path on the respondent origin must not fall through to the SPA.
func siteHosts(main, forms http.Handler) http.Handler {
	reject := httpx.RequestIDMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		httpx.WriteError(w, r, http.StatusMisdirectedRequest, "UNKNOWN_HOST", "请使用正确的站点地址")
	}))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host := strings.ToLower(strings.TrimSuffix((&url.URL{Host: r.Host}).Hostname(), "."))
		switch host {
		case "q.noel-psc.cn", "q.localhost":
			w.Header().Set("Referrer-Policy", "no-referrer")
			w.Header().Set("X-Robots-Tag", "noindex, nofollow")
			w.Header().Set("Cache-Control", "no-store, no-transform")
			forms.ServeHTTP(w, httpx.PrivateRoute(r, "respondent"))
			return
		case "noel-psc.cn", "www.noel-psc.cn", "localhost":
		default:
			addr, err := netip.ParseAddr(host)
			if err != nil || !addr.IsLoopback() {
				reject.ServeHTTP(w, r)
				return
			}
		}
		if strings.HasPrefix(r.URL.Path, "/api/v1/workspace/surveys") || strings.HasPrefix(r.URL.Path, "/api/v1/workspace/survey-images") ||
			strings.HasPrefix(r.URL.Path, "/api/v1/forms/") || strings.HasPrefix(r.URL.Path, "/tools/survey") {
			r = httpx.PrivateRoute(r, "survey")
		}
		main.ServeHTTP(w, r)
	})
}

var invitationPath = regexp.MustCompile(`^/[a-z2-9]{16}$`)

func newFormsHandler(dist fs.FS, surveys *survey.Handler) (http.Handler, error) {
	page, err := fs.ReadFile(dist, "survey.html")
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	mux := http.NewServeMux()
	surveys.RegisterPublicRoutes(mux)
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "接口不存在")
	})
	files := http.FileServer(http.FS(dist))
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			httpx.WriteError(w, r, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "不支持的请求方法")
			return
		}
		p := r.URL.Path
		switch {
		case invitationPath.MatchString(p) && len(page) > 0:
			w.Header().Set("Content-Type", htmlType)
			_, _ = w.Write(page)
		case p == "/theme-init.js" || strings.HasPrefix(p, "/assets/") || strings.HasPrefix(p, "/fonts/"):
			name := strings.TrimPrefix(p, "/")
			if info, err := fs.Stat(dist, name); err != nil || !info.Mode().IsRegular() {
				http.NotFound(w, r)
				return
			}
			if strings.HasPrefix(p, "/assets/") {
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			}
			files.ServeHTTP(w, r)
		default:
			http.NotFound(w, r)
		}
	})
	origins := http.NewCrossOriginProtection()
	origins.SetDenyHandler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteError(w, r, http.StatusForbidden, "CROSS_ORIGIN", "请从问卷页面提交")
	}))
	return origins.Handler(mux), nil
}
