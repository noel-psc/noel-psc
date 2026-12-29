package app

import (
	"context"
	"database/sql"
	"errors"
	"io/fs"
	"log/slog"
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/config"
	"github.com/noel-psc/noel-psc/server/internal/draw"
	"github.com/noel-psc/noel-psc/server/internal/gantt"
	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/messages"
	"github.com/noel-psc/noel-psc/server/internal/notes"
	"github.com/noel-psc/noel-psc/server/internal/realtime"
	"github.com/noel-psc/noel-psc/server/internal/schedule"
	"github.com/noel-psc/noel-psc/server/internal/survey"
	"github.com/noel-psc/noel-psc/server/web"
)

// App bundles all modular-monolith tool services, HTTP routing, and background TTL cleanup.
type App struct {
	db          *sql.DB
	logger      *slog.Logger
	drawSvc     *draw.Service
	scheduleSvc *schedule.Service
	ganttSvc    *gantt.Service
	accessSvc   *access.Service
	surveys     *survey.Handler
	handler     http.Handler
}

// New wires the modular-monolith HTTP handler, tool modules, and middleware chain.
func New(sqlDB *sql.DB, cfg config.Config, logger *slog.Logger) (*App, error) {
	if logger == nil {
		logger = slog.Default()
	}

	distFS, err := fs.Sub(web.DistFS, "dist")
	if err != nil {
		return nil, err
	}

	drawSvc := draw.NewService(sqlDB)
	scheduleSvc := schedule.NewService(sqlDB)
	ganttSvc := gantt.NewService(sqlDB)
	broker := realtime.NewBroker()
	accessSvc, err := access.New(sqlDB, broker, cfg.TrustedProxies, cfg.WorkspacePassphraseHash)
	if err != nil {
		return nil, err
	}

	a := &App{
		db:          sqlDB,
		logger:      logger,
		drawSvc:     drawSvc,
		scheduleSvc: scheduleSvc,
		ganttSvc:    ganttSvc,
		accessSvc:   accessSvc,
		surveys:     survey.NewHandler(sqlDB),
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", a.handleHealthz)
	mux.HandleFunc("GET /rss.xml", a.handleRSS)
	mux.HandleFunc("GET /feed.xml", a.handleRSS)
	mux.HandleFunc("GET /robots.txt", a.handleRobots)
	mux.HandleFunc("GET /sitemap.xml", a.handleSitemap)
	mux.HandleFunc("GET /api/v1/workspace/counts", a.handleWorkspaceCounts)
	draw.NewHandler(drawSvc, broker).RegisterRoutes(mux)
	schedule.NewHandler(scheduleSvc, broker).RegisterRoutes(mux)
	gantt.NewHandler(ganttSvc, broker).RegisterRoutes(mux)
	accessSvc.RegisterRoutes(mux)
	a.surveys.RegisterOwnerRoutes(mux)
	noteSubmissions := httpx.NewRateLimiter(min(cfg.RateLimitRPM, 3), 3, cfg.TrustedProxies)
	journal := notes.NewHandler(sqlDB, cfg.WorkspacePassphraseHash != "", noteSubmissions)
	journal.RegisterRoutes(mux)
	// Guestbook and article submissions share one additional per-source budget.
	submissions := httpx.NewRateLimiter(min(cfg.RateLimitRPM, 3), 3, cfg.TrustedProxies)
	messages.NewHandler(sqlDB, cfg.WorkspacePassphraseHash != "", submissions).RegisterRoutes(mux)
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "接口不存在")
	})
	spa, err := newSPAHandler(distFS, journal)
	if err != nil {
		return nil, err
	}
	mux.Handle("/", spa)

	forms, err := newFormsHandler(distFS, a.surveys)
	if err != nil {
		return nil, err
	}
	// A burst of respondents on one campus network must not lock the owner out.
	wrap := func(routes http.Handler) http.Handler {
		limiter := httpx.NewRateLimiter(cfg.RateLimitRPM, cfg.RateLimitBurst, cfg.TrustedProxies)
		root := limiter.Middleware(routes)
		root = httpx.RecoveryMiddleware(logger)(root)
		root = httpx.LoggingMiddleware(logger, cfg.TrustedProxies)(root)
		return httpx.RequestIDMiddleware(root)
	}
	a.handler = securityHeadersMiddleware(siteHosts(wrap(accessSvc.Middleware(mux)), wrap(forms)))
	return a, nil
}

// Handler returns the root HTTP handler.
func (a *App) Handler() http.Handler {
	return a.handler
}

// RunCleanupOnce deletes expired tool data, viewing sessions and unused images.
func (a *App) RunCleanupOnce(ctx context.Context) error {
	drawDeleted, err := a.drawSvc.DeleteExpired(ctx)
	if err != nil {
		return err
	}
	scheduleDeleted, err := a.scheduleSvc.DeleteExpired(ctx)
	if err != nil {
		return err
	}
	ganttDeleted, err := a.ganttSvc.DeleteExpired(ctx)
	if err != nil {
		return err
	}
	sessionsDeleted, err := a.accessSvc.DeleteExpired(ctx)
	if err != nil {
		return err
	}
	imagesDeleted, err := notes.DeleteUnusedImages(ctx, a.db)
	if err != nil {
		return err
	}
	batchesDeleted, err := a.surveys.DeleteExpired(ctx)
	if err != nil {
		return err
	}
	surveyImagesDeleted, err := a.surveys.DeleteUnusedImages(ctx)
	if err != nil {
		return err
	}
	if drawDeleted > 0 || scheduleDeleted > 0 || ganttDeleted > 0 || sessionsDeleted > 0 || imagesDeleted > 0 || batchesDeleted > 0 || surveyImagesDeleted > 0 {
		a.logger.Info("ttl_cleanup_completed",
			"draw_rooms_deleted", drawDeleted,
			"schedule_polls_deleted", scheduleDeleted,
			"gantt_boards_deleted", ganttDeleted,
			"access_sessions_deleted", sessionsDeleted,
			"note_images_deleted", imagesDeleted,
			"survey_batches_deleted", batchesDeleted,
			"survey_images_deleted", surveyImagesDeleted,
		)
	}
	return nil
}

// StartCleanupLoop periodically removes expired data until ctx is cancelled.
func (a *App) StartCleanupLoop(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = time.Hour
	}
	ticker := time.NewTicker(interval)
	go func() {
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if err := a.RunCleanupOnce(ctx); err != nil {
					a.logger.Error("ttl_cleanup_failed", "error", err.Error())
				}
			}
		}
	}()
}

func (a *App) handleHealthz(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	var one int
	if err := a.db.QueryRowContext(ctx, "SELECT 1").Scan(&one); err != nil {
		a.logger.Error("healthz_db_failed", "error", err.Error(), "request_id", httpx.RequestID(r.Context()))
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "DB_UNAVAILABLE", "数据库连接异常")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]string{
		"status": "ok",
		"db":     "ok",
	})
}

func securityHeadersMiddleware(next http.Handler) http.Handler {
	const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'"
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()")
		w.Header().Set("Content-Security-Policy", csp)
		next.ServeHTTP(w, r)
	})
}

func newSPAHandler(distFS fs.FS, journal *notes.Handler) (http.Handler, error) {
	fileServer := http.FileServer(http.FS(distFS))
	indexBytes, err := fs.ReadFile(distFS, "index.html")
	if errors.Is(err, fs.ErrNotExist) {
		// In split development Vite serves the website before the first build.
		return http.NotFoundHandler(), nil
	}
	if err != nil {
		return nil, err
	}
	index := httpx.NewPublicResponse(htmlType, indexBytes)
	reading, err := newReadingShell(indexBytes, journal)
	if err != nil {
		return nil, err
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			httpx.WriteError(w, r, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "不支持的请求方法")
			return
		}

		cleanPath := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if cleanPath == "" || cleanPath == "." {
			reading.serve(w, r, "")
			return
		}

		if strings.HasPrefix(path.Base(cleanPath), ".") || cleanPath == "survey.html" {
			http.NotFound(w, r)
			return
		}

		if info, err := fs.Stat(distFS, cleanPath); err == nil && !info.IsDir() {
			if strings.HasPrefix(cleanPath, "assets/") {
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			}
			fileServer.ServeHTTP(w, r)
			return
		}

		if strings.HasPrefix(cleanPath, "assets/") || strings.HasPrefix(cleanPath, "fonts/") {
			http.NotFound(w, r)
			return
		}

		if code, ok := strings.CutPrefix(cleanPath, "notes/"); ok && !strings.Contains(code, "/") {
			reading.serve(w, r, code)
			return
		}
		index.ServeHTTP(w, r)
	}), nil
}
