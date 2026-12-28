package httpx

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strconv"
	"strings"
)

// PublicResponse is an immutable GET/HEAD representation. Never use this for
// content selected by a session, a draft revision or a management credential.
type PublicResponse struct {
	mediaType string
	body      []byte
	etag      string
}

func NewPublicResponse(mediaType string, body []byte) PublicResponse {
	sum := sha256.Sum256(body)
	return PublicResponse{mediaType, body, `"` + hex.EncodeToString(sum[:16]) + `"`}
}

func (p PublicResponse) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if NotModified(w, r, p.etag) {
		return
	}
	w.Header().Set("Content-Type", p.mediaType)
	w.Header().Set("Content-Length", strconv.Itoa(len(p.body)))
	if r.Method != http.MethodHead {
		_, _ = w.Write(p.body)
	}
}

// NotModified must only be called after checking the resource is still public.
// GET and HEAD compare If-None-Match using the weak comparison function.
func NotModified(w http.ResponseWriter, r *http.Request, etag string) bool {
	w.Header().Set("Cache-Control", "public, no-cache")
	w.Header().Set("ETag", etag)
	for _, header := range r.Header.Values("If-None-Match") {
		for part := range strings.SplitSeq(header, ",") {
			tag := strings.TrimSpace(part)
			if tag == "*" || strings.TrimPrefix(tag, "W/") == etag {
				w.WriteHeader(http.StatusNotModified)
				return true
			}
		}
	}
	return false
}
