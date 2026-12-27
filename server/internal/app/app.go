package app

import (
	"context"
	"database/sql"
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
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", a.handleHealthz)
	draw.NewHandler(drawSvc, broker).RegisterRoutes(mux)
	schedule.NewHandler(scheduleSvc, broker).RegisterRoutes(mux)
	gantt.NewHandler(ganttSvc, broker).RegisterRoutes(mux)
	accessSvc.RegisterRoutes(mux)
	noteSubmissions := httpx.NewRateLimiter(min(cfg.RateLimitRPM, 3), 3, cfg.TrustedProxies)
	notes.NewHandler(sqlDB, cfg.WorkspacePassphraseHash != "", noteSubmissions).RegisterRoutes(mux)
	// Guestbook and article submissions share one additional per-source budget.
	submissions := httpx.NewRateLimiter(min(cfg.RateLimitRPM, 3), 3, cfg.TrustedProxies)
	messages.NewHandler(sqlDB, cfg.WorkspacePassphraseHash != "", submissions).RegisterRoutes(mux)
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "接口不存在")
	})
	mux.Handle("/", newSPAHandler(distFS))

	limiter := httpx.NewRateLimiter(cfg.RateLimitRPM, cfg.RateLimitBurst, cfg.TrustedProxies)
	var root http.Handler = mux
	root = limiter.Middleware(root)
	root = accessSvc.Middleware(root)
	root = httpx.LoggingMiddleware(logger, cfg.TrustedProxies)(root)
	root = securityHeadersMiddleware(root)
	root = httpx.RequestIDMiddleware(root)

	a.handler = root
	return a, nil
}

// Handler returns the root HTTP handler.
func (a *App) Handler() http.Handler {
	return a.handler
}

// RunCleanupOnce deletes expired tool data, viewing sessions and unused note images.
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
	if drawDeleted > 0 || scheduleDeleted > 0 || ganttDeleted > 0 || sessionsDeleted > 0 || imagesDeleted > 0 {
		a.logger.Info("ttl_cleanup_completed",
			"draw_rooms_deleted", drawDeleted,
			"schedule_polls_deleted", scheduleDeleted,
			"gantt_boards_deleted", ganttDeleted,
			"access_sessions_deleted", sessionsDeleted,
			"note_images_deleted", imagesDeleted,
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
	if err := a.db.PingContext(ctx); err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "DB_UNAVAILABLE", "数据库连接异常")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]string{
		"status": "ok",
		"db":     "ok",
	})
}

func securityHeadersMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("X-Frame-Options", "DENY")
		next.ServeHTTP(w, r)
	})
}

func newSPAHandler(distFS fs.FS) http.Handler {
	fileServer := http.FileServer(http.FS(distFS))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			httpx.WriteError(w, r, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "不支持的请求方法")
			return
		}

		cleanPath := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if cleanPath == "" || cleanPath == "." {
			serveIndexHTML(w, r, distFS)
			return
		}

		if info, err := fs.Stat(distFS, cleanPath); err == nil && !info.IsDir() {
			if strings.HasPrefix(cleanPath, "assets/") {
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			}
			fileServer.ServeHTTP(w, r)
			return
		}

		serveIndexHTML(w, r, distFS)
	})
}

func serveIndexHTML(w http.ResponseWriter, r *http.Request, distFS fs.FS) {
	data, err := fs.ReadFile(distFS, "index.html")
	if err != nil {
		http.Error(w, "index.html not found", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(data)
	}
}
