package httpx

import (
	"bytes"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
	"time"
)

func TestClientIPIgnoresSpoofedXRealIP(t *testing.T) {
	trusted := []netip.Prefix{netip.MustParsePrefix("127.0.0.1/32")}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/guestbook", nil)
	req.RemoteAddr = "127.0.0.1:43210"
	req.Header.Set("X-Real-IP", "1.2.3.4")
	req.Header.Set("X-Forwarded-For", "198.51.100.7, 127.0.0.1")

	if got := ClientIP(req, trusted); got != "198.51.100.7" {
		t.Fatalf("expected XFF untrusted client IP 198.51.100.7, got %q", got)
	}

	reqNoXFF := httptest.NewRequest(http.MethodPost, "/api/v1/guestbook", nil)
	reqNoXFF.RemoteAddr = "127.0.0.1:43210"
	reqNoXFF.Header.Set("X-Real-IP", "1.2.3.4")
	if got := ClientIP(reqNoXFF, trusted); got != "127.0.0.1" {
		t.Fatalf("expected remote addr 127.0.0.1 when XFF absent, got %q", got)
	}
}

func TestClientIPUntrustedRemoteIgnoresXFF(t *testing.T) {
	trusted := []netip.Prefix{netip.MustParsePrefix("127.0.0.1/32")}
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.RemoteAddr = "203.0.113.9:12345"
	req.Header.Set("X-Forwarded-For", "198.51.100.99")

	if got := ClientIP(req, trusted); got != "203.0.113.9" {
		t.Fatalf("expected remote addr 203.0.113.9, got %q", got)
	}
}

func TestDecodeJSONStrictAndBodyTooLarge(t *testing.T) {
	var dst struct {
		Name string `json:"name"`
	}
	reqBad := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"name":"a","extra":1}`))
	recBad := httptest.NewRecorder()
	if err := DecodeJSON(recBad, reqBad, &dst); err == nil {
		t.Fatal("expected error for unknown field")
	}

	big := `{"name":"` + strings.Repeat("a", maxJSONBodyBytes+16) + `"}`
	reqBig := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(big))
	recBig := httptest.NewRecorder()
	err := DecodeJSON(recBig, reqBig, &dst)
	if !IsBodyTooLarge(err) {
		t.Fatalf("expected IsBodyTooLarge(err)=true, got err=%v", err)
	}
}

func TestRateLimiterCapsAndRefills(t *testing.T) {
	rl := NewRateLimiter(60, 2, nil)
	rl.maxEntries = 2
	now := time.Unix(1000, 0)
	rl.now = func() time.Time { return now }

	makeReq := func(ip string) *http.Request {
		r := httptest.NewRequest(http.MethodPost, "/api/v1/test", nil)
		r.RemoteAddr = ip + ":1234"
		return r
	}

	if !rl.Allow(makeReq("10.0.0.1")) || !rl.Allow(makeReq("10.0.0.1")) {
		t.Fatal("first 2 requests should be allowed")
	}
	if rl.Allow(makeReq("10.0.0.1")) {
		t.Fatal("3rd request should be rate limited")
	}
	if !rl.Allow(makeReq("10.0.0.2")) {
		t.Fatal("independent IP should be allowed")
	}
	// Trigger cap eviction with 3rd IP.
	if !rl.Allow(makeReq("10.0.0.3")) {
		t.Fatal("3rd IP should be allowed after evicting oldest")
	}
	if len(rl.buckets) != 2 {
		t.Fatalf("expected buckets capped at 2, got %d", len(rl.buckets))
	}

	// Refill after 2 seconds (1 token/sec).
	now = now.Add(2 * time.Second)
	if !rl.Allow(makeReq("10.0.0.3")) {
		t.Fatal("token should refill after elapsed time")
	}
}

func TestRecoveryMiddlewareReturns500JSON(t *testing.T) {
	var logs bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&logs, nil))
	handler := RequestIDMiddleware(RecoveryMiddleware(logger)(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		panic("boom")
	})))

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/boom", nil)
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500, got %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "INTERNAL_ERROR") {
		t.Fatalf("expected INTERNAL_ERROR body, got %q", rec.Body.String())
	}
	if !strings.Contains(logs.String(), "http_panic_recovered") {
		t.Fatalf("expected panic log, got %q", logs.String())
	}
}

func TestSanitizeRequestID(t *testing.T) {
	if got := sanitizeRequestID("abc-123_XYZ"); got != "abc-123_XYZ" {
		t.Fatalf("expected valid request id preserved, got %q", got)
	}
	if got := sanitizeRequestID("bad\nheader"); got != "" {
		t.Fatalf("expected invalid request id cleared, got %q", got)
	}
	if got := sanitizeRequestID(strings.Repeat("a", 65)); got != "" {
		t.Fatalf("expected oversized request id cleared, got %q", got)
	}
}
