package config

import (
	"log/slog"
	"testing"
	"time"
)

func TestParseTrustedProxies(t *testing.T) {
	got, err := ParseTrustedProxies("127.0.0.1, ::1, 10.0.0.0/8, , 172.16.0.5/12")
	if err != nil {
		t.Fatalf("ParseTrustedProxies: %v", err)
	}
	if len(got) != 4 {
		t.Fatalf("expected 4 prefixes, got %d", len(got))
	}
	if got[3].String() != "172.16.0.0/12" {
		t.Fatalf("expected masked prefix 172.16.0.0/12, got %q", got[3].String())
	}
	if _, err := ParseTrustedProxies("not-an-ip"); err == nil {
		t.Fatal("expected error for malformed IP")
	}
}

func TestLoadEnvOverridesAndValidation(t *testing.T) {
	t.Setenv("LISTEN_ADDR", "127.0.0.1:9090")
	t.Setenv("DATA_DIR", "/tmp/noel-test")
	t.Setenv("RATE_LIMIT_RPM", "120")
	t.Setenv("RATE_LIMIT_BURST", "30")
	t.Setenv("CLEANUP_INTERVAL", "15m")
	t.Setenv("LOG_LEVEL", "debug")
	t.Setenv("TRUSTED_PROXIES", "127.0.0.1/32")

	cfg, err := Load()
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if cfg.ListenAddr != "127.0.0.1:9090" || cfg.RateLimitRPM != 120 || cfg.RateLimitBurst != 30 {
		t.Fatalf("unexpected cfg: %+v", cfg)
	}
	if cfg.CleanupInterval != 15*time.Minute || cfg.LogLevel != slog.LevelDebug {
		t.Fatalf("unexpected interval/level: %+v", cfg)
	}

	t.Setenv("LOG_LEVEL", "verbose")
	if _, err := Load(); err == nil {
		t.Fatal("expected error for invalid LOG_LEVEL")
	}
}
