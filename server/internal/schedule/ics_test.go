package schedule

import (
	"strings"
	"testing"
)

func TestEscapeICSTextStripsBareCarriageReturn(t *testing.T) {
	got := escapeICSText("第一行\r第二行\r\n第三行\n第四行;逗号,反斜杠\\")
	if strings.ContainsAny(got, "\r\n") {
		t.Fatalf("escaped ICS text must not contain raw CR/LF: %q", got)
	}
	want := `第一行\n第二行\n第三行\n第四行\;逗号\,反斜杠\\`
	if got != want {
		t.Fatalf("expected %q, got %q", want, got)
	}
}
