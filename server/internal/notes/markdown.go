package notes

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

const maxBlockquoteDepth = 8

var (
	reATXHeading   = regexp.MustCompile(`^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$`)
	reHorizRule    = regexp.MustCompile(`^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$`)
	reFenceOpen    = regexp.MustCompile(`^ {0,3}((?:` + "`" + `{3,})|(?:~{3,}))(.*)$`)
	reBulletItem   = regexp.MustCompile(`^ {0,3}[-+*][ \t]+(.*)$`)
	reOrderedItem  = regexp.MustCompile(`^ {0,3}(\d{1,9})[.)][ \t]+(.*)$`)
	reBlockquote   = regexp.MustCompile(`^ {0,3}> ?(.*)$`)
	reEmptyOrSpace = regexp.MustCompile(`^[ \t]*$`)
)

type mdNode struct {
	Type    string         `json:"type"`
	Text    string         `json:"text,omitempty"`
	Attrs   map[string]any `json:"attrs,omitempty"`
	Marks   []mdMark       `json:"marks,omitempty"`
	Content []mdNode       `json:"content,omitempty"`
}

type mdMark struct {
	Type  string         `json:"type"`
	Attrs map[string]any `json:"attrs,omitempty"`
}

type mdDoc struct {
	Type    string   `json:"type"`
	Content []mdNode `json:"content"`
}

// parseSubmissionMarkdown converts a safe subset of Markdown into a validated
// NoteDocument JSON payload and its server-extracted plain text.
// Raw HTML and image syntax are kept as literal text.
func parseSubmissionMarkdown(input string) (jsontext.Value, string, error) {
	normalized := strings.ReplaceAll(strings.ReplaceAll(input, "\r\n", "\n"), "\r", "\n")
	lines := strings.Split(normalized, "\n")
	blocks := parseMDBlocks(lines, 0)
	if len(blocks) == 0 {
		blocks = []mdNode{{Type: "paragraph", Content: []mdNode{{Type: "text", Text: strings.TrimSpace(normalized)}}}}
	}
	raw, err := json.Marshal(mdDoc{Type: "doc", Content: blocks})
	if err != nil {
		return nil, "", err
	}
	plain, _, err := readDocument(jsontext.Value(raw))
	if err != nil || strings.TrimSpace(plain) == "" {
		fallbackText := strings.TrimSpace(normalized)
		fallbackRaw, ferr := json.Marshal(mdDoc{
			Type:    "doc",
			Content: []mdNode{{Type: "paragraph", Content: []mdNode{{Type: "text", Text: fallbackText}}}},
		})
		if ferr != nil {
			return nil, "", ferr
		}
		plain, _, err = readDocument(jsontext.Value(fallbackRaw))
		if err != nil {
			return nil, "", err
		}
		return jsontext.Value(fallbackRaw), plain, nil
	}
	return jsontext.Value(raw), plain, nil
}

func isBlankLine(line string) bool {
	return reEmptyOrSpace.MatchString(line)
}

func parseFenceClose(line string, markerChar byte, markerLen int) bool {
	trimmed := strings.TrimLeft(line, " ")
	leadingSpaces := len(line) - len(trimmed)
	if leadingSpaces > 3 {
		return false
	}
	count := 0
	for count < len(trimmed) && trimmed[count] == markerChar {
		count++
	}
	if count < markerLen {
		return false
	}
	return isBlankLine(trimmed[count:])
}

func isBlockStart(line string, depth int) bool {
	if isBlankLine(line) {
		return true
	}
	if reATXHeading.MatchString(line) || reHorizRule.MatchString(line) || reFenceOpen.MatchString(line) {
		return true
	}
	if depth < maxBlockquoteDepth && reBlockquote.MatchString(line) {
		return true
	}
	if reBulletItem.MatchString(line) || reOrderedItem.MatchString(line) {
		return true
	}
	return false
}

func parseMDBlocks(lines []string, depth int) []mdNode {
	var blocks []mdNode
	i := 0
	for i < len(lines) {
		line := lines[i]
		if isBlankLine(line) {
			i++
			continue
		}

		// Fenced code block.
		if m := reFenceOpen.FindStringSubmatch(line); m != nil {
			marker := m[1]
			info := strings.TrimSpace(m[2])
			markerChar := marker[0]
			markerLen := len(marker)
			if markerChar == '`' && strings.ContainsRune(info, '`') {
				// Not a valid backtick info string; fall through to paragraph.
			} else {
				i++
				var codeLines []string
				for i < len(lines) && !parseFenceClose(lines[i], markerChar, markerLen) {
					codeLines = append(codeLines, lines[i])
					i++
				}
				if i < len(lines) {
					i++
				}
				node := mdNode{Type: "codeBlock"}
				if fields := strings.Fields(info); len(fields) > 0 && languageName.MatchString(fields[0]) {
					node.Attrs = map[string]any{"language": fields[0]}
				}
				if codeText := strings.Join(codeLines, "\n"); codeText != "" {
					node.Content = []mdNode{{Type: "text", Text: codeText}}
				}
				blocks = append(blocks, node)
				continue
			}
		}

		// Horizontal rule (check before bullet list so `---` or `* * *` isn't a list).
		if reHorizRule.MatchString(line) {
			blocks = append(blocks, mdNode{Type: "horizontalRule"})
			i++
			continue
		}

		// ATX heading (# and ## -> level 2, ###..###### -> level 3).
		if m := reATXHeading.FindStringSubmatch(line); m != nil {
			level := 2
			if len(m[1]) >= 3 {
				level = 3
			}
			text := strings.TrimRight(m[2], " \t")
			// Strip optional closing hashes only if preceded by whitespace.
			if idx := strings.LastIndexAny(text, " \t"); idx >= 0 {
				tail := text[idx+1:]
				if len(tail) > 0 && strings.Trim(tail, "#") == "" {
					text = strings.TrimRight(text[:idx], " \t")
				}
			}
			blocks = append(blocks, mdNode{
				Type:    "heading",
				Attrs:   map[string]any{"level": level},
				Content: parseMDInline(text),
			})
			i++
			continue
		}

		// Blockquote (bounded depth).
		if depth < maxBlockquoteDepth && reBlockquote.MatchString(line) {
			var quoted []string
			for i < len(lines) {
				m := reBlockquote.FindStringSubmatch(lines[i])
				if m == nil {
					break
				}
				quoted = append(quoted, m[1])
				i++
			}
			inner := parseMDBlocks(quoted, depth+1)
			if len(inner) == 0 {
				inner = []mdNode{{Type: "paragraph"}}
			}
			blocks = append(blocks, mdNode{
				Type:    "blockquote",
				Content: inner,
			})
			continue
		}

		// Bullet list.
		if reBulletItem.MatchString(line) {
			var items []mdNode
			for i < len(lines) {
				m := reBulletItem.FindStringSubmatch(lines[i])
				if m == nil || reHorizRule.MatchString(lines[i]) {
					break
				}
				itemLines := []string{m[1]}
				i++
				for i < len(lines) && !isBlankLine(lines[i]) && !isBlockStart(lines[i], depth) {
					itemLines = append(itemLines, strings.TrimLeft(lines[i], " \t"))
					i++
				}
				items = append(items, mdNode{
					Type:    "listItem",
					Content: []mdNode{buildParagraph(itemLines)},
				})
				// Allow single blank line only if next line continues the bullet list.
				if i+1 < len(lines) && isBlankLine(lines[i]) && reBulletItem.MatchString(lines[i+1]) && !reHorizRule.MatchString(lines[i+1]) {
					i++
				}
			}
			blocks = append(blocks, mdNode{
				Type:    "bulletList",
				Content: items,
			})
			continue
		}

		// Ordered list.
		if first := reOrderedItem.FindStringSubmatch(line); first != nil {
			startNum, err := strconv.Atoi(first[1])
			if err != nil || startNum < 0 || startNum > 999999999 {
				startNum = 1
			}
			var items []mdNode
			for i < len(lines) {
				m := reOrderedItem.FindStringSubmatch(lines[i])
				if m == nil {
					break
				}
				itemLines := []string{m[2]}
				i++
				for i < len(lines) && !isBlankLine(lines[i]) && !isBlockStart(lines[i], depth) {
					itemLines = append(itemLines, strings.TrimLeft(lines[i], " \t"))
					i++
				}
				items = append(items, mdNode{
					Type:    "listItem",
					Content: []mdNode{buildParagraph(itemLines)},
				})
				if i+1 < len(lines) && isBlankLine(lines[i]) && reOrderedItem.MatchString(lines[i+1]) {
					i++
				}
			}
			listNode := mdNode{
				Type:    "orderedList",
				Content: items,
			}
			if startNum != 1 {
				listNode.Attrs = map[string]any{"start": startNum}
			}
			blocks = append(blocks, listNode)
			continue
		}

		// Paragraph: gather consecutive non-block lines, joining single newlines as hardBreak.
		var paraLines []string
		for i < len(lines) && !isBlankLine(lines[i]) {
			if len(paraLines) > 0 && isBlockStart(lines[i], depth) {
				break
			}
			paraLines = append(paraLines, lines[i])
			i++
		}
		blocks = append(blocks, buildParagraph(paraLines))
	}
	return blocks
}

func buildParagraph(lines []string) mdNode {
	var content []mdNode
	for idx, line := range lines {
		if idx > 0 {
			content = append(content, mdNode{Type: "hardBreak"})
		}
		content = append(content, parseMDInline(line)...)
	}
	return mdNode{Type: "paragraph", Content: content}
}

func isMarkdownEscapable(b byte) bool {
	return strings.IndexByte("\\`*_{}[]()#+-.!~>", b) >= 0
}

func isWordRune(r rune) bool {
	return unicode.IsLetter(r) || unicode.IsDigit(r)
}

func appendText(out []mdNode, text string, marks []mdMark) []mdNode {
	if text == "" {
		return out
	}
	if len(out) > 0 && out[len(out)-1].Type == "text" && sameMarks(out[len(out)-1].Marks, marks) {
		out[len(out)-1].Text += text
		return out
	}
	var copied []mdMark
	if len(marks) > 0 {
		copied = make([]mdMark, len(marks))
		copy(copied, marks)
	}
	return append(out, mdNode{Type: "text", Text: text, Marks: copied})
}

func sameMarks(a, b []mdMark) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i].Type != b[i].Type || len(a[i].Attrs) != len(b[i].Attrs) {
			return false
		}
		for k, v := range a[i].Attrs {
			if b[i].Attrs[k] != v {
				return false
			}
		}
	}
	return true
}

func addMark(marks []mdMark, m mdMark) []mdMark {
	for _, existing := range marks {
		if existing.Type == m.Type || existing.Type == "code" {
			return marks
		}
	}
	next := make([]mdMark, len(marks)+1)
	copy(next, marks)
	next[len(marks)] = m
	return next
}

func parseMDInline(s string) []mdNode {
	return parseInlineWithMarks(s, nil, 0)
}

func parseInlineWithMarks(s string, marks []mdMark, depth int) []mdNode {
	if depth > 12 || s == "" {
		return appendText(nil, s, marks)
	}
	var out []mdNode
	var buf strings.Builder
	flush := func() {
		if buf.Len() > 0 {
			out = appendText(out, buf.String(), marks)
			buf.Reset()
		}
	}

	i := 0
	for i < len(s) {
		ch := s[i]

		// Backslash escape for punctuation.
		if ch == '\\' && i+1 < len(s) && isMarkdownEscapable(s[i+1]) {
			buf.WriteByte(s[i+1])
			i += 2
			continue
		}

		// Inline code span (exclusive mark; cannot nest other marks).
		if ch == '`' {
			ticks := 0
			for i+ticks < len(s) && s[i+ticks] == '`' {
				ticks++
			}
			delim := s[i : i+ticks]
			if end := findCodeSpanEnd(s, i+ticks, ticks); end >= 0 {
				code := s[i+ticks : end]
				if len(code) >= 2 && code[0] == ' ' && code[len(code)-1] == ' ' && strings.Trim(code, " ") != "" {
					code = code[1 : len(code)-1]
				}
				if code != "" {
					flush()
					out = appendText(out, code, []mdMark{{Type: "code"}})
					i = end + ticks
					continue
				}
			}
			buf.WriteString(delim)
			i += ticks
			continue
		}

		// Neutralize Markdown image syntax ![alt](url): emit leading '!' and keep literal.
		if ch == '!' && i+1 < len(s) && s[i+1] == '[' {
			if _, _, end, ok := parseMDLink(s, i+1); ok {
				buf.WriteString(s[i:end])
				i = end
				continue
			}
		}

		// Links: [label](url). Only accept URLs validated by validLink.
		if ch == '[' && !hasMark(marks, "link") {
			if label, href, end, ok := parseMDLink(s, i); ok {
				linkAttrs := attributes{"href": href}
				if validLink(linkAttrs) {
					flush()
					nextMarks := addMark(marks, mdMark{
						Type:  "link",
						Attrs: map[string]any{"href": href},
					})
					if label == "" {
						out = appendText(out, href, nextMarks)
					} else {
						out = append(out, parseInlineWithMarks(label, nextMarks, depth+1)...)
					}
					i = end
					continue
				}
				buf.WriteString(s[i:end])
				i = end
				continue
			}
		}

		// Strikethrough: ~~text~~
		if ch == '~' && i+1 < len(s) && s[i+1] == '~' {
			if end := findClosingDelim(s, i+2, "~~", false); end > i+2 {
				inner := s[i+2 : end]
				flush()
				out = append(out, parseInlineWithMarks(inner, addMark(marks, mdMark{Type: "strike"}), depth+1)...)
				i = end + 2
				continue
			}
		}

		// Strong + emphasis: ***text*** or ___text___
		if (ch == '*' || ch == '_') && i+2 < len(s) && s[i+1] == ch && s[i+2] == ch {
			delim := s[i : i+3]
			wordGuarded := ch == '_'
			if !wordGuarded || !prevIsWord(s, i) {
				if end := findClosingDelim(s, i+3, delim, wordGuarded); end > i+3 {
					inner := s[i+3 : end]
					flush()
					nextMarks := addMark(addMark(marks, mdMark{Type: "bold"}), mdMark{Type: "italic"})
					out = append(out, parseInlineWithMarks(inner, nextMarks, depth+1)...)
					i = end + 3
					continue
				}
			}
		}

		// Strong: **text** or __text__
		if (ch == '*' || ch == '_') && i+1 < len(s) && s[i+1] == ch {
			delim := s[i : i+2]
			wordGuarded := ch == '_'
			if !wordGuarded || !prevIsWord(s, i) {
				if end := findClosingDelim(s, i+2, delim, wordGuarded); end > i+2 {
					inner := s[i+2 : end]
					flush()
					out = append(out, parseInlineWithMarks(inner, addMark(marks, mdMark{Type: "bold"}), depth+1)...)
					i = end + 2
					continue
				}
			}
		}

		// Emphasis: *text* or _text_
		if ch == '*' || ch == '_' {
			delim := s[i : i+1]
			wordGuarded := ch == '_'
			if !wordGuarded || !prevIsWord(s, i) {
				if end := findClosingDelim(s, i+1, delim, wordGuarded); end > i+1 {
					inner := s[i+1 : end]
					flush()
					out = append(out, parseInlineWithMarks(inner, addMark(marks, mdMark{Type: "italic"}), depth+1)...)
					i = end + 1
					continue
				}
			}
		}

		buf.WriteByte(ch)
		i++
	}
	flush()
	return out
}

func hasMark(marks []mdMark, markType string) bool {
	for _, m := range marks {
		if m.Type == markType {
			return true
		}
	}
	return false
}

func prevIsWord(s string, idx int) bool {
	if idx <= 0 {
		return false
	}
	r, _ := utf8.DecodeLastRuneInString(s[:idx])
	return isWordRune(r)
}

func nextIsWord(s string, idx int) bool {
	if idx >= len(s) {
		return false
	}
	r, _ := utf8.DecodeRuneInString(s[idx:])
	return isWordRune(r)
}

func findCodeSpanEnd(s string, start int, ticks int) int {
	i := start
	for i < len(s) {
		if s[i] == '`' {
			count := 0
			for i+count < len(s) && s[i+count] == '`' {
				count++
			}
			if count == ticks {
				return i
			}
			i += count
			continue
		}
		i++
	}
	return -1
}

func findClosingDelim(s string, start int, delim string, wordGuarded bool) int {
	if start >= len(s) {
		return -1
	}
	firstRune, _ := utf8.DecodeRuneInString(s[start:])
	if unicode.IsSpace(firstRune) {
		return -1
	}
	// Do not match a delimiter immediately repeated at start.
	if strings.HasPrefix(s[start:], delim[:1]) && len(delim) == 1 {
		return -1
	}
	i := start
	for i <= len(s)-len(delim) {
		if s[i] == '\\' && i+1 < len(s) {
			i += 2
			continue
		}
		if s[i] == '`' {
			ticks := 0
			for i+ticks < len(s) && s[i+ticks] == '`' {
				ticks++
			}
			if end := findCodeSpanEnd(s, i+ticks, ticks); end >= 0 {
				i = end + ticks
				continue
			}
			i += ticks
			continue
		}
		if strings.HasPrefix(s[i:], delim) {
			if i == start {
				i += len(delim)
				continue
			}
			prevRune, _ := utf8.DecodeLastRuneInString(s[:i])
			if unicode.IsSpace(prevRune) {
				i++
				continue
			}
			after := i + len(delim)
			if len(delim) == 1 && after < len(s) && s[after] == delim[0] {
				i += 2
				continue
			}
			if wordGuarded && nextIsWord(s, after) {
				i++
				continue
			}
			return i
		}
		i++
	}
	return -1
}

func parseMDLink(s string, start int) (label string, href string, end int, ok bool) {
	if start >= len(s) || s[start] != '[' {
		return "", "", 0, false
	}
	depth := 0
	closeBracket := -1
	for i := start; i < len(s); i++ {
		if s[i] == '\\' && i+1 < len(s) {
			i++
			continue
		}
		if s[i] == '[' {
			depth++
		} else if s[i] == ']' {
			depth--
			if depth == 0 {
				closeBracket = i
				break
			}
		}
	}
	if closeBracket < 0 || closeBracket+1 >= len(s) || s[closeBracket+1] != '(' {
		return "", "", 0, false
	}
	label = s[start+1 : closeBracket]
	pDepth := 0
	urlStart := closeBracket + 2
	closeParen := -1
	for i := urlStart; i < len(s); i++ {
		if s[i] == '\\' && i+1 < len(s) {
			i++
			continue
		}
		if s[i] == '(' {
			pDepth++
		} else if s[i] == ')' {
			if pDepth == 0 {
				closeParen = i
				break
			}
			pDepth--
		}
	}
	if closeParen < 0 {
		return "", "", 0, false
	}
	href = strings.TrimSpace(s[urlStart:closeParen])
	// Strip optional angle brackets around URL.
	if len(href) >= 2 && href[0] == '<' && href[len(href)-1] == '>' {
		href = href[1 : len(href)-1]
	}
	if href == "" {
		return "", "", 0, false
	}
	return label, href, closeParen + 1, true
}
