package notes

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	excerptLimit = 360
	lineBreaks   = "\r\n\v\f\u0085\u2028\u2029"
	sentenceEnds = "。！？…!?．."
	closers      = "”’」』）》】〕〉\"')]}"
)

func prefix(text string, limit int) (string, bool) {
	for i := range text {
		if limit == 0 {
			return text[:i], true
		}
		limit--
	}
	return text, false
}

func label(title, opening string) string {
	if title != "" {
		return title
	}
	line := strings.TrimSpace(opening)
	if i := strings.IndexAny(line, lineBreaks); i >= 0 {
		line = strings.TrimRightFunc(line[:i], unicode.IsSpace)
	}
	if line == "" {
		return "无题"
	}
	if short, clipped := prefix(line, 40); clipped {
		return short + "…"
	}
	return line
}

func excerpt(text string) (string, bool) {
	body, truncated := prefix(text, excerptLimit)
	if !truncated {
		return text, false
	}
	// Prefer a blank line to a later sentence. A single newline is a soft break.
	end := 0
	for i, r := range text {
		if i > len(body) {
			break
		}
		if r == '\u2029' || r == '\n' && strings.HasPrefix(strings.TrimLeft(text[i+1:], " \t\r"), "\n") {
			end = i
		}
	}
	if paragraph := strings.TrimRightFunc(body[:end], unicode.IsSpace); paragraph != "" {
		return paragraph, true
	}
	return sentencePrefix(text, body), true
}

// body is a rune-aligned prefix of text. Avoid ending just before a closing quote.
func sentencePrefix(text, body string) string {
	if next, _ := utf8.DecodeRuneInString(text[len(body):]); strings.ContainsRune(closers, next) {
		if earlier := strings.TrimRight(body, sentenceEnds+closers); earlier != "" {
			body = earlier
		}
	}
	const boundaries = sentenceEnds + lineBreaks
	for i := strings.LastIndexAny(body, boundaries); i >= 0; i = strings.LastIndexAny(body[:i], boundaries) {
		r, size := utf8.DecodeRuneInString(body[i:])
		if r == '.' {
			next, _ := utf8.DecodeRuneInString(text[i+size:])
			if !unicode.IsSpace(next) && !strings.ContainsRune(closers, next) {
				continue // A decimal point or a dot inside a URL.
			}
		}
		end := i
		if strings.ContainsRune(sentenceEnds, r) {
			end = len(body) - len(strings.TrimLeft(body[i+size:], closers))
		}
		if complete := strings.TrimRightFunc(body[:end], unicode.IsSpace); complete != "" {
			return complete
		}
	}
	return body
}
