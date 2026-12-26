package access

import (
	"crypto/pbkdf2"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
)

const iterations = 600_000

// Preserve the encoding of existing boards. Bound expensive work across all tools.
var (
	hashPrefix     = fmt.Sprintf("pbkdf2-sha256$%d$", iterations)
	digestSlots    = make(chan struct{}, 2)
	errRateLimited = &Error{429, "RATE_LIMITED", "操作过于频繁，请稍后再试"}
)

func validatePassphrase(value string, workspace bool) error {
	minLen, maxLen := 8, 64
	if workspace {
		minLen, maxLen = 12, 128
	}
	n := utf8.RuneCountInString(value)
	if !utf8.ValidString(value) || n < minLen || n > maxLen || strings.TrimSpace(value) != value {
		return invalid(fmt.Sprintf("口令须为 %d–%d 个字符，首尾不能有空白", minLen, maxLen))
	}
	return nil
}

func derive(value, salt string) (string, error) {
	select {
	case digestSlots <- struct{}{}:
		defer func() { <-digestSlots }()
	default:
		return "", errRateLimited
	}
	key, err := pbkdf2.Key(sha256.New, value, []byte(salt), iterations, sha256.Size)
	if err != nil {
		return "", err
	}
	return hashPrefix + salt + "$" + base64.RawStdEncoding.EncodeToString(key), nil
}

func hashPassword(value string, workspace bool) (string, error) {
	if err := validatePassphrase(value, workspace); err != nil {
		return "", err
	}
	salt, err := httpx.GenerateToken()
	if err != nil {
		return "", err
	}
	return derive(value, salt)
}

// HashWorkspacePassphrase emits a verifier for runtime configuration, not an API credential.
func HashWorkspacePassphrase(value string) (string, error) { return hashPassword(value, true) }

func storedSalt(stored string) (string, error) {
	encoded, supported := strings.CutPrefix(stored, hashPrefix)
	salt, key, ok := strings.Cut(encoded, "$")
	rawSalt, saltErr := base64.RawURLEncoding.DecodeString(salt)
	rawKey, keyErr := base64.RawStdEncoding.DecodeString(key)
	if !supported || !ok || saltErr != nil || keyErr != nil || len(rawSalt) != 32 || len(rawKey) != sha256.Size {
		return "", errors.New("invalid passphrase verifier")
	}
	return salt, nil
}

type attempt struct{ topic, ip string }
type failures struct {
	count int
	until time.Time
}

type passwords struct {
	mu       sync.Mutex
	attempts map[attempt]failures
}

func (p *passwords) verify(key attempt, value, stored string) error {
	if err := validatePassphrase(value, key.topic == "workspace"); err != nil {
		return err
	}
	p.mu.Lock()
	f := p.attempts[key]
	p.mu.Unlock()
	if f.count >= 5 && time.Now().Before(f.until) {
		return errRateLimited
	}
	salt, err := storedSalt(stored)
	if err != nil {
		return err
	}
	candidate, err := derive(value, salt)
	if err != nil {
		return err
	}
	if subtle.ConstantTimeCompare([]byte(candidate), []byte(stored)) == 1 {
		return nil
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	now := time.Now()
	f = p.attempts[key]
	if !now.Before(f.until) {
		f = failures{until: now.Add(time.Minute)}
	}
	f.count++
	p.attempts[key] = f
	return &Error{403, "INVALID_PASSPHRASE", "口令不正确，请检查后重试"}
}

func (p *passwords) forgetExpired(now time.Time) {
	p.mu.Lock()
	defer p.mu.Unlock()
	for k, f := range p.attempts {
		if !now.Before(f.until) {
			delete(p.attempts, k)
		}
	}
}
