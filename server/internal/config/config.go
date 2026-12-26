package config

import (
	"fmt"
	"log/slog"
	"net/netip"
	"os"
	"strconv"
	"strings"
	"time"
)

// Config holds runtime configuration for the noel-psc server.
type Config struct {
	ListenAddr              string
	DataDir                 string
	TrustedProxies          []netip.Prefix
	RateLimitRPM            int
	RateLimitBurst          int
	CleanupInterval         time.Duration
	LogLevel                slog.Level
	WorkspacePassphraseHash string
}

// Load reads server configuration from environment variables with safe defaults.
func Load() (Config, error) {
	cfg := Config{
		ListenAddr:              envOrDefault("LISTEN_ADDR", ":8080"),
		DataDir:                 envOrDefault("DATA_DIR", "./data"),
		RateLimitRPM:            60,
		RateLimitBurst:          20,
		CleanupInterval:         time.Hour,
		LogLevel:                slog.LevelInfo,
		WorkspacePassphraseHash: strings.TrimSpace(os.Getenv("WORKSPACE_PASSPHRASE_HASH")),
	}

	if raw := strings.TrimSpace(os.Getenv("TRUSTED_PROXIES")); raw != "" {
		proxies, err := ParseTrustedProxies(raw)
		if err != nil {
			return Config{}, fmt.Errorf("invalid TRUSTED_PROXIES: %w", err)
		}
		cfg.TrustedProxies = proxies
	}

	if raw := strings.TrimSpace(os.Getenv("RATE_LIMIT_RPM")); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 0 {
			return Config{}, fmt.Errorf("invalid RATE_LIMIT_RPM %q", raw)
		}
		cfg.RateLimitRPM = n
	}

	if raw := strings.TrimSpace(os.Getenv("RATE_LIMIT_BURST")); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 0 {
			return Config{}, fmt.Errorf("invalid RATE_LIMIT_BURST %q", raw)
		}
		cfg.RateLimitBurst = n
	}

	if raw := strings.TrimSpace(os.Getenv("CLEANUP_INTERVAL")); raw != "" {
		d, err := time.ParseDuration(raw)
		if err != nil || d <= 0 {
			return Config{}, fmt.Errorf("invalid CLEANUP_INTERVAL %q", raw)
		}
		cfg.CleanupInterval = d
	}

	if raw := strings.TrimSpace(os.Getenv("LOG_LEVEL")); raw != "" {
		switch strings.ToLower(raw) {
		case "debug":
			cfg.LogLevel = slog.LevelDebug
		case "info":
			cfg.LogLevel = slog.LevelInfo
		case "warn", "warning":
			cfg.LogLevel = slog.LevelWarn
		case "error":
			cfg.LogLevel = slog.LevelError
		default:
			return Config{}, fmt.Errorf("invalid LOG_LEVEL %q", raw)
		}
	}

	return cfg, nil
}

// ParseTrustedProxies parses a comma-separated list of IP addresses or CIDRs.
func ParseTrustedProxies(raw string) ([]netip.Prefix, error) {
	parts := strings.Split(raw, ",")
	out := make([]netip.Prefix, 0, len(parts))
	for _, part := range parts {
		token := strings.TrimSpace(part)
		if token == "" {
			continue
		}
		if strings.Contains(token, "/") {
			pfx, err := netip.ParsePrefix(token)
			if err != nil {
				return nil, fmt.Errorf("parse prefix %q: %w", token, err)
			}
			out = append(out, pfx.Masked())
			continue
		}
		addr, err := netip.ParseAddr(token)
		if err != nil {
			return nil, fmt.Errorf("parse addr %q: %w", token, err)
		}
		addr = addr.Unmap()
		out = append(out, netip.PrefixFrom(addr, addr.BitLen()))
	}
	return out, nil
}

func envOrDefault(key, fallback string) string {
	if val := strings.TrimSpace(os.Getenv(key)); val != "" {
		return val
	}
	return fallback
}
