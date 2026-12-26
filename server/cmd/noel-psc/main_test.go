package main

import (
	"bytes"
	"strings"
	"testing"
)

func TestHashPassphraseInput(t *testing.T) {
	for _, value := range []string{"", strings.Repeat("界", 11), strings.Repeat("界", 129), " first-passphrase", "trailing-spaces ", "multiple\nlines-of-input"} {
		var out bytes.Buffer
		if err := hashPassphrase(strings.NewReader(value), &out); err == nil || out.Len() != 0 {
			t.Fatal("invalid input produced a workspace verifier")
		}
	}
	for _, value := range []string{strings.Repeat("界", 12), strings.Repeat("界", 128)} {
		var first, second bytes.Buffer
		if err := hashPassphrase(strings.NewReader(value+"\r\n"), &first); err != nil {
			t.Fatal(err)
		}
		if err := hashPassphrase(strings.NewReader(value), &second); err != nil {
			t.Fatal(err)
		}
		if bytes.Equal(first.Bytes(), second.Bytes()) || strings.Contains(first.String(), value) || strings.Contains(second.String(), value) {
			t.Fatal("verifier must be independently salted and not disclose the passphrase")
		}
	}
}
