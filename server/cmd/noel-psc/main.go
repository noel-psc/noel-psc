package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
	_ "time/tzdata"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/app"
	"github.com/noel-psc/noel-psc/server/internal/config"
	"github.com/noel-psc/noel-psc/server/internal/db"
)

func main() {
	os.Exit(run())
}

func run() int {
	if len(os.Args) > 1 && os.Args[1] == "hash-workspace-passphrase" {
		if err := hashPassphrase(os.Stdin, os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, err)
			return 1
		}
		return 0
	}
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		return runHealthcheck()
	}

	cfg, err := config.Load()
	if err != nil {
		slog.New(slog.NewJSONHandler(os.Stderr, nil)).Error("load_config_failed", "error", err.Error())
		return 1
	}

	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: cfg.LogLevel}))

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	sqlDB, err := db.Open(ctx, cfg.DataDir)
	if err != nil {
		logger.Error("open_database_failed", "error", err.Error())
		return 1
	}
	defer func() {
		if cfg.DataDir != ":memory:" {
			ckptCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			if _, err := sqlDB.ExecContext(ckptCtx, "PRAGMA wal_checkpoint(TRUNCATE);"); err != nil {
				logger.Warn("wal_checkpoint_failed", "error", err.Error())
			}
			cancel()
		}
		_ = sqlDB.Close()
	}()

	application, err := app.New(sqlDB, cfg, logger)
	if err != nil {
		logger.Error("init_app_failed", "error", err.Error())
		return 1
	}

	if err := application.RunCleanupOnce(ctx); err != nil {
		logger.Warn("initial_ttl_cleanup_failed", "error", err.Error())
	}
	application.StartCleanupLoop(ctx, cfg.CleanupInterval)

	srv := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           application.Handler(),
		BaseContext:       func(net.Listener) context.Context { return ctx },
		ErrorLog:          slog.NewLogLogger(logger.Handler(), slog.LevelError),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       2 * time.Minute,
	}

	errCh := make(chan error, 1)
	go func() {
		logger.Info("server_listening", "addr", cfg.ListenAddr, "data_dir", cfg.DataDir)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case err := <-errCh:
		if err != nil {
			logger.Error("server_error", "error", err.Error())
			return 1
		}
	case <-ctx.Done():
		logger.Info("server_shutting_down")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			logger.Error("server_shutdown_error", "error", err.Error())
			return 1
		}
	}
	return 0
}

// Read only from stdin: the passphrase must never appear in command history or argv.
func hashPassphrase(input io.Reader, output io.Writer) error {
	raw, err := io.ReadAll(io.LimitReader(input, 1024))
	if err != nil {
		return err
	}
	value := strings.TrimSuffix(strings.TrimSuffix(string(raw), "\n"), "\r")
	if len(raw) == 1024 || strings.ContainsAny(value, "\r\n") {
		return errors.New("请输入单行站长口令")
	}
	hash, err := access.HashWorkspacePassphrase(value)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintln(output, hash)
	return err
}

func runHealthcheck() int {
	addr := strings.TrimSpace(os.Getenv("LISTEN_ADDR"))
	if addr == "" {
		addr = ":8080"
	}
	_, port, err := net.SplitHostPort(addr)
	if err != nil || port == "" {
		port = "8080"
	}

	client := &http.Client{Timeout: 3 * time.Second}
	resp, err := client.Get("http://127.0.0.1:" + port + "/healthz")
	if err != nil {
		return 1
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}
