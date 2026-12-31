package httpx

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	stdjson "encoding/json"
	"encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/netip"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	maxJSONBodyBytes  = 1 << 20 // 1 MiB
	maxRateLimitKeys  = 10_000
	bucketIdleEvict   = 30 * time.Minute
	bucketOverflowAge = 10 * time.Minute
)

type contextKey string

const (
	requestIDKey    contextKey = "request_id"
	loggerKey       contextKey = "logger"
	privateRouteKey contextKey = "private_route"
)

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

// Logger returns the per-request structured logger from context, falling back to slog.Default().
func Logger(ctx context.Context) *slog.Logger {
	if l, ok := ctx.Value(loggerKey).(*slog.Logger); ok && l != nil {
		return l
	}
	return slog.Default()
}

// WriteJSON serializes v with status code and UTF-8 JSON content type.
// Marshals before writing headers so failures never send truncated responses.
func WriteJSON(w http.ResponseWriter, status int, v any) {
	data, err := stdjson.Marshal(v)
	if err != nil {
		Logger(context.Background()).Error("json_marshal_failed", "error", err)
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(`{"error":{"code":"INTERNAL_ERROR","message":"服务器内部错误"}}`))
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(data)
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

// PrivateRoute masks invitation paths and omits identifying request attributes,
// even when routing fails before a handler has been matched.
func PrivateRoute(r *http.Request, label string) *http.Request {
	return r.WithContext(context.WithValue(r.Context(), privateRouteKey, label))
}

func logPath(r *http.Request) string {
	if label, ok := r.Context().Value(privateRouteKey).(string); ok {
		return label
	}
	return r.URL.Path
}

// WriteInternalError logs the underlying cause server-side and returns a safe generic 500 response.
func WriteInternalError(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, context.Canceled) {
		Logger(r.Context()).Debug("http_request_canceled",
			"method", r.Method,
			"path", logPath(r),
			"request_id", RequestID(r.Context()),
		)
		return
	}
	Logger(r.Context()).Error("http_internal_error",
		"method", r.Method,
		"path", logPath(r),
		"request_id", RequestID(r.Context()),
		"error", err,
	)
	WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "服务器内部错误")
}

// IsBodyTooLarge reports whether err represents an HTTP request body exceeding MaxBytesReader.
func IsBodyTooLarge(err error) bool {
	var maxBytesErr *http.MaxBytesError
	return errors.As(err, &maxBytesErr)
}

// WriteDecodeError emits 413 for oversized JSON bodies or 400 for malformed JSON.
func WriteDecodeError(w http.ResponseWriter, r *http.Request, err error) {
	if IsBodyTooLarge(err) {
		WriteError(w, r, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "请求体过大")
		return
	}
	WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "请求体 JSON 格式错误")
}

// DecodeJSON strictly decodes a single JSON object up to 1 MiB using encoding/json/v2.
func DecodeJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxJSONBodyBytes)
	return json.UnmarshalRead(r.Body, dst, json.RejectUnknownMembers(true))
}

// RequestIDMiddleware attaches or preserves a sanitized X-Request-Id header.
func RequestIDMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reqID := sanitizeRequestID(r.Header.Get("X-Request-Id"))
		if reqID == "" || r.Context().Value(privateRouteKey) != nil {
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
	status      int
	wroteHeader bool
}

func (sr *statusRecorder) WriteHeader(code int) {
	if !sr.wroteHeader {
		sr.status = code
		sr.wroteHeader = true
	}
	sr.ResponseWriter.WriteHeader(code)
}

func (sr *statusRecorder) Write(p []byte) (int, error) {
	if !sr.wroteHeader {
		sr.wroteHeader = true
	}
	return sr.ResponseWriter.Write(p)
}

func (sr *statusRecorder) Unwrap() http.ResponseWriter {
	return sr.ResponseWriter
}

// RecoveryMiddleware catches panics, logs stack traces as structured JSON, and emits a 500 JSON error.
func RecoveryMiddleware(logger *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			rec, ok := w.(*statusRecorder)
			if !ok {
				rec = &statusRecorder{ResponseWriter: w, status: http.StatusOK}
			}
			defer func() {
				if recovered := recover(); recovered != nil {
					if errors.Is(recoveredAsError(recovered), http.ErrAbortHandler) {
						panic(recovered)
					}
					l := logger
					if l == nil {
						l = slog.Default()
					}
					l.Error("http_panic_recovered",
						"method", r.Method,
						"path", logPath(r),
						"request_id", RequestID(r.Context()),
						"panic", fmt.Sprint(recovered),
						"stack", string(debug.Stack()),
					)
					if !rec.wroteHeader {
						WriteError(rec, r, http.StatusInternalServerError, "INTERNAL_ERROR", "服务器内部错误")
					}
				}
			}()
			next.ServeHTTP(rec, r)
		})
	}
}

func recoveredAsError(v any) error {
	if err, ok := v.(error); ok {
		return err
	}
	return nil
}

// LoggingMiddleware attaches logger to context and emits structured JSON access logs.
func LoggingMiddleware(logger *slog.Logger, trustedProxies []netip.Prefix) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			start := time.Now()
			rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
			ctx := context.WithValue(r.Context(), loggerKey, logger)
			next.ServeHTTP(rec, r.WithContext(ctx))
			if ctx.Value(privateRouteKey) != nil {
				logger.Info("http_request", "method", r.Method, "path", logPath(r), "status", rec.status,
					"duration_ms", time.Since(start).Milliseconds(), "request_id", RequestID(ctx))
				return
			}
			if r.URL.Path == "/healthz" && r.Method == http.MethodGet && rec.status == http.StatusOK {
				logger.Debug("http_request",
					"method", r.Method,
					"path", logPath(r),
					"status", rec.status,
					"duration_ms", time.Since(start).Milliseconds(),
					"request_id", RequestID(ctx),
					"client_ip", ClientIP(r, trustedProxies),
				)
				return
			}
			logger.Info("http_request",
				"method", r.Method,
				"path", logPath(r),
				"status", rec.status,
				"duration_ms", time.Since(start).Milliseconds(),
				"request_id", RequestID(ctx),
				"client_ip", ClientIP(r, trustedProxies),
			)
		})
	}
}

// ClientIP resolves the effective client IP from X-Forwarded-For only when RemoteAddr is trusted.
// X-Real-IP is intentionally ignored because Caddy appends X-Forwarded-For by default and does not strip X-Real-IP.
func ClientIP(r *http.Request, trustedProxies []netip.Prefix) string {
	remote := parseHostAddr(r.RemoteAddr)
	if !remote.IsValid() {
		return r.RemoteAddr
	}
	if isTrusted(remote, trustedProxies) {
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

// RateLimiter provides bounded per-IP token-bucket rate limiting for mutating API routes.
type RateLimiter struct {
	mu             sync.Mutex
	buckets        map[string]*ipBucket
	maxEntries     int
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
		maxEntries:     maxRateLimitKeys,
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

	if now.Sub(rl.lastCleanup) >= bucketOverflowAge {
		rl.pruneLocked(now, bucketIdleEvict)
		rl.lastCleanup = now
	}

	b, ok := rl.buckets[key]
	if !ok {
		if len(rl.buckets) >= rl.maxEntries {
			rl.pruneLocked(now, bucketOverflowAge)
		}
		if len(rl.buckets) >= rl.maxEntries {
			rl.evictOldestLocked()
		}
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

func (rl *RateLimiter) pruneLocked(now time.Time, maxAge time.Duration) {
	for k, b := range rl.buckets {
		if now.Sub(b.lastSeen) >= maxAge {
			delete(rl.buckets, k)
		}
	}
}

func (rl *RateLimiter) evictOldestLocked() {
	var oldestKey string
	var oldestTime time.Time
	first := true
	for k, b := range rl.buckets {
		if first || b.lastSeen.Before(oldestTime) {
			oldestKey = k
			oldestTime = b.lastSeen
			first = false
		}
	}
	if !first {
		delete(rl.buckets, oldestKey)
	}
}

// Middleware rejects mutating /api/ requests that exceed the per-IP rate limit.
func (rl *RateLimiter) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions && strings.HasPrefix(r.URL.Path, "/api/") {
			if !rl.Allow(r) {
				w.Header().Set("Cache-Control", "no-store, no-transform")
				WriteError(w, r, http.StatusTooManyRequests, "RATE_LIMITED", "操作过于频繁，请稍后再试")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}
