package httpx

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"math/big"
	"strings"
)

const codeAlphabet = "abcdefghjkmnpqrstuvwxyz23456789"

// GenerateCode returns a cryptographically random, URL-safe room/poll identifier.
func GenerateCode(length int) (string, error) {
	if length <= 0 {
		return "", fmt.Errorf("invalid code length %d", length)
	}
	max := big.NewInt(int64(len(codeAlphabet)))
	out := make([]byte, length)
	for i := range out {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			return "", fmt.Errorf("generate random code: %w", err)
		}
		out[i] = codeAlphabet[n.Int64()]
	}
	return string(out), nil
}

// GenerateToken returns a 256-bit cryptographically random capability or participant token.
func GenerateToken() (string, error) {
	var raw [32]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", fmt.Errorf("generate random token: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(raw[:]), nil
}

// HashToken returns the lowercase SHA-256 hex digest of a raw token.
func HashToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

// VerifyToken checks raw against a stored SHA-256 hex digest in constant time.
func VerifyToken(raw, storedHash string) bool {
	if raw == "" || storedHash == "" {
		return false
	}
	candidate := HashToken(raw)
	return subtle.ConstantTimeCompare([]byte(candidate), []byte(storedHash)) == 1
}

// NormalizeName trims edges, collapses internal whitespace, and lowercases for duplicate detection.
func NormalizeName(raw string) string {
	fields := strings.Fields(strings.TrimSpace(raw))
	return strings.ToLower(strings.Join(fields, " "))
}

// CleanDisplayName trims outer spaces and collapses internal whitespace runs while preserving case.
func CleanDisplayName(raw string) string {
	return strings.Join(strings.Fields(strings.TrimSpace(raw)), " ")
}
