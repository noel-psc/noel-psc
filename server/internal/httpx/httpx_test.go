package httpx

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"
)

func TestTokenAndNormalizeHelpers(t *testing.T) {
	tok, err := GenerateToken()
	if err != nil || len(tok) < 32 {
		t.Fatalf("GenerateToken failed: %q %v", tok, err)
	}
	hash := HashToken(tok)
	if !VerifyToken(tok, hash) {
		t.Fatal("VerifyToken should accept matching token")
	}
	if VerifyToken("", hash) || VerifyToken(tok+"x", hash) {
		t.Fatal("VerifyToken should reject empty or mismatched token")
	}

	code, err := GenerateCode(10)
	if err != nil || len(code) != 10 {
		t.Fatalf("GenerateCode failed: %q %v", code, err)
	}

	if got := NormalizeName("  Alice   Bob  "); got != "alice bob" {
		t.Fatalf("NormalizeName got %q", got)
	}
}

func TestClientIPTrustedProxy(t *testing.T) {
	trusted := []netip.Prefix{netip.MustParsePrefix("127.0.0.1/32")}

	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.RemoteAddr = "127.0.0.1:43210"
	req.Header.Set("X-Forwarded-For", "203.0.113.9, 127.0.0.1")
	if got := ClientIP(req, trusted); got != "203.0.113.9" {
		t.Fatalf("expected 203.0.113.9 from trusted proxy, got %q", got)
	}

	untrustedReq := httptest.NewRequest(http.MethodGet, "/", nil)
	untrustedReq.RemoteAddr = "198.51.100.7:1234"
	untrustedReq.Header.Set("X-Real-IP", "203.0.113.9")
	if got := ClientIP(untrustedReq, trusted); got != "198.51.100.7" {
		t.Fatalf("expected direct RemoteAddr when untrusted, got %q", got)
	}
}

func TestOptionalNullableUnmarshal(t *testing.T) {
	type payload struct {
		Slot OptionalNullable[string] `json:"slot"`
	}

	var omitted payload
	if err := json.Unmarshal([]byte(`{}`), &omitted); err != nil || omitted.Slot.Set {
		t.Fatalf("omitted check failed: %+v %v", omitted, err)
	}

	var nulled payload
	if err := json.Unmarshal([]byte(`{"slot":null}`), &nulled); err != nil || !nulled.Slot.Set || !nulled.Slot.Null {
		t.Fatalf("null check failed: %+v %v", nulled, err)
	}

	var valued payload
	if err := json.Unmarshal([]byte(`{"slot":"ok"}`), &valued); err != nil || !valued.Slot.Set || valued.Slot.Null || valued.Slot.Value != "ok" {
		t.Fatalf("value check failed: %+v %v", valued, err)
	}
}
