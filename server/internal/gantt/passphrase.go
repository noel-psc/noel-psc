package gantt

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

const (
	iterations     = 600_000
	maxFailures    = 5
	failureWindow  = time.Minute
	concurrentKeys = 2
)

var hashPrefix = fmt.Sprintf("pbkdf2-sha256$%d$", iterations)

type attemptKey struct{ code, ip string }
type failures struct {
	count int
	until time.Time
}

// The app's global per-IP bucket covers all writes. Only failed unlocks count
// towards this stricter per-board limit, so teammates can share an address.
type passphrases struct {
	slots chan struct{}
	mu    sync.Mutex
	tries map[attemptKey]failures
}

func validatePassphrase(value string) error {
	if n := utf8.RuneCountInString(value); n < 8 || n > 64 || strings.TrimSpace(value) != value {
		return invalid("查看口令须为 8–64 个字符，首尾不能有空白")
	}
	return nil
}

func (p *passphrases) derive(value, salt string) (string, error) {
	select {
	case p.slots <- struct{}{}:
		defer func() { <-p.slots }()
	default:
		return "", errRateLimited
	}
	key, err := pbkdf2.Key(sha256.New, value, []byte(salt), iterations, sha256.Size)
	if err != nil {
		return "", err
	}
	return hashPrefix + salt + "$" + base64.RawStdEncoding.EncodeToString(key), nil
}

func (p *passphrases) hash(value string) (string, error) {
	if err := validatePassphrase(value); err != nil {
		return "", err
	}
	salt, err := httpx.GenerateToken()
	if err != nil {
		return "", err
	}
	return p.derive(value, salt)
}

func (p *passphrases) verify(key attemptKey, value, stored string) error {
	p.mu.Lock()
	f := p.tries[key]
	p.mu.Unlock()
	if f.count >= maxFailures && time.Now().Before(f.until) {
		return errRateLimited
	}

	encoded, supported := strings.CutPrefix(stored, hashPrefix)
	salt, _, ok := strings.Cut(encoded, "$")
	if !supported || !ok || salt == "" {
		return errors.New("invalid stored Gantt passphrase hash")
	}
	candidate, err := p.derive(value, salt)
	if err != nil {
		return err
	}
	if subtle.ConstantTimeCompare([]byte(candidate), []byte(stored)) == 1 {
		return nil
	}

	p.mu.Lock()
	defer p.mu.Unlock()
	now := time.Now()
	f = p.tries[key]
	if !now.Before(f.until) {
		f = failures{until: now.Add(failureWindow)}
	}
	f.count++
	p.tries[key] = f
	return &DomainError{403, "INVALID_PASSPHRASE", "查看口令错误"}
}

func (p *passphrases) forgetExpired(now time.Time) {
	p.mu.Lock()
	defer p.mu.Unlock()
	for key, f := range p.tries {
		if !now.Before(f.until) {
			delete(p.tries, key)
		}
	}
}
