package httpx

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"time"
)

const maxJSONBodyBytes = 1 << 20 // 1 MiB

type contextKey string

const requestIDKey contextKey = "request_id"

// ErrorDetail matches the OpenAPI ErrorDetail schema.
type ErrorDetail struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

// ErrorResponse matches the OpenAPI ErrorResponse schema.
type ErrorResponse struct {
	Error     ErrorDetail `json:"error"`
	RequestID string      `json:"requestId,omitempty"`
}

// OptionalNullable distinguishes omitted JSON fields from explicit null or concrete values.
type OptionalNullable[T any] struct {
	Set   bool
	Null  bool
	Value T
}

// UnmarshalJSON tracks whether a field was omitted, set to null, or decoded to T.
func (o *OptionalNullable[T]) UnmarshalJSON(data []byte) error {
	o.Set = true
	if string(data) == "null" {
		o.Null = true
		var zero T
		o.Value = zero
		return nil
	}
	o.Null = false
	return json.Unmarshal(data, &o.Value)
}

// RequestID extracts the per-request trace ID from context.
func RequestID(ctx context.Context) string {
	if v, ok := ctx.Value(requestIDKey).(string); ok {
		return v
	}
	return ""
}

// WriteJSON serializes v with status code and UTF-8 JSON content type.
func WriteJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// WriteError emits a structured JSON error payload with requestId.
func WriteError(w http.ResponseWriter, r *http.Request, status int, code, message string) {
	WriteJSON(w, status, ErrorResponse{
		Error: ErrorDetail{
			Code:    code,
			Message: message,
		},
		RequestID: RequestID(r.Context()),
	})
}

// DecodeJSON strictly decodes a single JSON object up to 1 MiB with no unknown fields or trailing garbage.
func DecodeJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxJSONBodyBytes)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return err
	}
	var extra any
	if err := dec.Decode(&extra); err != io.EOF {
		if err == nil {
			return errors.New("unexpected trailing JSON token")
		}
		return err
	}
	return nil
}

// RequestIDMiddleware attaches or preserves a sanitized X-Request-Id header.
func RequestIDMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reqID := sanitizeRequestID(r.Header.Get("X-Request-Id"))
		if reqID == "" {
			reqID = newRequestID()
		}
		w.Header().Set("X-Request-Id", reqID)
		ctx := context.WithValue(r.Context(), requestIDKey, reqID)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func sanitizeRequestID(raw string) string {
	raw = strings.TrimSpace(raw)
	if len(raw) == 0 || len(raw) > 64 {
		return ""
	}
	for i := 0; i < len(raw); i++ {
		c := raw[i]
		if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_' {
			continue
		}
		return ""
	}
	return raw
}

func newRequestID() string {
	var buf [12]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return strconv.FormatInt(time.Now().UnixNano(), 36)
	}
	return hex.EncodeToString(buf[:])
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (sr *statusRecorder) WriteHeader(code int) {
	sr.status = code
	sr.ResponseWriter.WriteHeader(code)
}

func (sr *statusRecorder) Unwrap() http.ResponseWriter {
	return sr.ResponseWriter
}

// LoggingMiddleware emits structured JSON access logs without capturing auth headers or bodies.
func LoggingMiddleware(logger *slog.Logger, trustedProxies []netip.Prefix) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			start := time.Now()
			rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
			next.ServeHTTP(rec, r)
			logger.Info("http_request",
				"method", r.Method,
				"path", r.URL.Path,
				"status", rec.status,
				"duration_ms", time.Since(start).Milliseconds(),
				"request_id", RequestID(r.Context()),
				"client_ip", ClientIP(r, trustedProxies),
			)
		})
	}
}

// ClientIP resolves the effective client IP, honoring forwarded headers only from trustedProxies.
func ClientIP(r *http.Request, trustedProxies []netip.Prefix) string {
	remote := parseHostAddr(r.RemoteAddr)
	if !remote.IsValid() {
		return r.RemoteAddr
	}
	if isTrusted(remote, trustedProxies) {
		if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
			if addr, err := netip.ParseAddr(xri); err == nil {
				return addr.Unmap().String()
			}
		}
		if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
			parts := strings.Split(xff, ",")
			for i := len(parts) - 1; i >= 0; i-- {
				candidate := strings.TrimSpace(parts[i])
				addr, err := netip.ParseAddr(candidate)
				if err != nil {
					break
				}
				addr = addr.Unmap()
				if !isTrusted(addr, trustedProxies) || i == 0 {
					return addr.String()
				}
			}
		}
	}
	return remote.String()
}

func parseHostAddr(raw string) netip.Addr {
	if ap, err := netip.ParseAddrPort(raw); err == nil {
		return ap.Addr().Unmap()
	}
	if addr, err := netip.ParseAddr(strings.TrimSpace(raw)); err == nil {
		return addr.Unmap()
	}
	return netip.Addr{}
}

func isTrusted(addr netip.Addr, trusted []netip.Prefix) bool {
	for _, pfx := range trusted {
		if pfx.Contains(addr) {
			return true
		}
	}
	return false
}

// RateLimiter provides per-IP token-bucket rate limiting for mutating API routes.
type RateLimiter struct {
	mu             sync.Mutex
	buckets        map[string]*ipBucket
	ratePerSec     float64
	burst          float64
	trustedProxies []netip.Prefix
	now            func() time.Time
	lastCleanup    time.Time
}

type ipBucket struct {
	tokens   float64
	lastSeen time.Time
}

// NewRateLimiter constructs a per-IP rate limiter. rpm <= 0 disables limiting.
func NewRateLimiter(rpm, burst int, trustedProxies []netip.Prefix) *RateLimiter {
	if burst <= 0 {
		burst = 1
	}
	rl := &RateLimiter{
		buckets:        make(map[string]*ipBucket),
		ratePerSec:     float64(rpm) / 60.0,
		burst:          float64(burst),
		trustedProxies: trustedProxies,
		now:            time.Now,
		lastCleanup:    time.Now(),
	}
	if rpm <= 0 {
		rl.ratePerSec = 0
	}
	return rl
}

// Allow consumes one token for the request's client IP.
func (rl *RateLimiter) Allow(r *http.Request) bool {
	if rl == nil || rl.ratePerSec <= 0 {
		return true
	}
	key := ClientIP(r, rl.trustedProxies)
	now := rl.now()

	rl.mu.Lock()
	defer rl.mu.Unlock()

	if now.Sub(rl.lastCleanup) >= 10*time.Minute {
		for k, b := range rl.buckets {
			if now.Sub(b.lastSeen) >= 30*time.Minute {
				delete(rl.buckets, k)
			}
		}
		rl.lastCleanup = now
	}

	b, ok := rl.buckets[key]
	if !ok {
		rl.buckets[key] = &ipBucket{
			tokens:   rl.burst - 1,
			lastSeen: now,
		}
		return true
	}

	elapsed := now.Sub(b.lastSeen).Seconds()
	if elapsed > 0 {
		b.tokens += elapsed * rl.ratePerSec
		if b.tokens > rl.burst {
			b.tokens = rl.burst
		}
	}
	b.lastSeen = now
	if b.tokens < 1 {
		return false
	}
	b.tokens -= 1
	return true
}

// Middleware rejects mutating /api/ requests that exceed the per-IP rate limit.
func (rl *RateLimiter) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions && strings.HasPrefix(r.URL.Path, "/api/") {
			if !rl.Allow(r) {
				WriteError(w, r, http.StatusTooManyRequests, "RATE_LIMITED", "操作过于频繁，请稍后再试")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}
