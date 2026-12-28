package notes

import (
	"html"
	"html/template"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

var paragraphBreak = regexp.MustCompile(`\r?\n(?:[ \t]*\r?\n)+`)

// ReadingBody contains the safe HTML and the outline produced in the same pass.
type ReadingBody struct {
	HTML       template.HTML
	Headings   []heading
	ShortQuote bool
	Minutes    int
}

type heading struct {
	ID, Text   string
	Subsection bool
}

// Match NoteArticle's whitespace and UTF-16 length when fitting the imprint.
func readerSpace(r rune) bool {
	return r == '\ufeff' || r != '\u0085' && unicode.IsSpace(r)
}

func (p *Publication) RenderBody() (ReadingBody, error) {
	var body ReadingBody
	length := 0
	for _, r := range p.Body {
		if !readerSpace(r) {
			length++
			if r > 0xffff {
				length++
			}
		}
	}
	if length >= 180 {
		body.Minutes = (length + 175) / 350
	}
	body.ShortQuote = p.Title == "" && length > 0 && length <= 120
	var dst strings.Builder
	if len(p.Document) == 0 {
		if !utf8.ValidString(p.Body) || strings.ContainsRune(p.Body, '\x00') {
			return ReadingBody{}, invalidDocument
		}
		// The reader uses pre-wrap for single line breaks, spaces and tabs.
		for _, paragraph := range paragraphBreak.Split(p.Body, -1) {
			dst.WriteString("<p>")
			dst.WriteString(html.EscapeString(paragraph))
			dst.WriteString("</p>")
		}
	} else {
		content, err := decodeDocument(p.Document, nil)
		if err != nil || !writeHTMLNodes(&dst, content, &body) {
			return ReadingBody{}, invalidDocument
		}
	}
	// Only allowlisted tags and attributes with individually escaped values reach here.
	body.HTML = template.HTML(dst.String())
	return body, nil
}

func headingText(nodes []node) string {
	var text strings.Builder
	for i := range nodes {
		if nodes[i].Type == "inlineMath" {
			text.WriteString(nodes[i].Attrs["latex"].(string))
		} else {
			text.WriteString(string(nodes[i].Text))
		}
	}
	return strings.TrimFunc(text.String(), readerSpace)
}

// Only top-level blocks can introduce sections or affect the short-quote style.
func writeHTMLNodes(dst *strings.Builder, nodes []node, body *ReadingBody) bool {
	chapter := false
	for i := range nodes {
		n := &nodes[i]
		if body != nil && n.Type != "paragraph" {
			body.ShortQuote = false
		}
		var end string
		switch n.Type {
		case "text", "hardBreak", "inlineMath":
			if !writeHTMLInline(dst, n) {
				return false
			}
			continue
		case "paragraph":
			dst.WriteString("<p>")
			if len(n.Content) == 0 {
				dst.WriteString("<br>")
			}
			end = "</p>"
		case "heading":
			if n.Attrs["level"] == 3.0 {
				dst.WriteString("<h3")
				end = "</h3>"
			} else {
				dst.WriteString("<h2")
				end = "</h2>"
			}
			if body != nil {
				if text := headingText(n.Content); text != "" {
					id := "sec-" + strconv.Itoa(len(body.Headings)+1)
					sub := n.Attrs["level"] == 3.0
					body.Headings = append(body.Headings, heading{ID: id, Text: text, Subsection: sub && chapter})
					chapter = chapter || !sub
					dst.WriteString(` id="` + id + `" tabindex="-1"`)
				}
			}
			dst.WriteByte('>')
		case "blockquote":
			dst.WriteString("<blockquote>")
			end = "</blockquote>"
		case "horizontalRule":
			dst.WriteString("<hr>")
			continue
		case "orderedList":
			dst.WriteString("<ol")
			writeIntAttr(dst, n.Attrs, "start")
			dst.WriteByte('>')
			end = "</ol>"
		case "bulletList":
			dst.WriteString("<ul>")
			end = "</ul>"
		case "listItem":
			dst.WriteString("<li>")
			end = "</li>"
		case "taskList":
			dst.WriteString(`<ul data-type="taskList">`)
			end = "</ul>"
		case "taskItem":
			if n.Attrs["checked"].(bool) {
				dst.WriteString(`<li data-checked="true"><label><input type="checkbox" disabled checked aria-label="已完成"></label><div>`)
			} else {
				dst.WriteString(`<li data-checked="false"><label><input type="checkbox" disabled aria-label="未完成"></label><div>`)
			}
			end = "</div></li>"
		case "codeBlock":
			dst.WriteString(`<div class="note-code-wrap">`)
			language, _ := n.Attrs["language"].(string)
			if language != "" || len(n.Content) != 0 {
				if language == "" || language == "plaintext" {
					language = "代码"
				}
				dst.WriteString(`<div class="note-code-bar"><span class="note-code-lang">`)
				dst.WriteString(html.EscapeString(language))
				dst.WriteString("</span></div>")
			}
			dst.WriteString(`<pre tabindex="0"><code>`)
			end = "</code></pre></div>"
		case "blockMath":
			latex := n.Attrs["latex"].(string)
			if strings.ContainsRune(latex, '\x00') {
				return false
			}
			dst.WriteString(`<div data-type="block-math">`)
			dst.WriteString(html.EscapeString(latex))
			dst.WriteString("</div>")
			continue
		case "image":
			writeHTMLImage(dst, n.Attrs)
			continue
		case "table":
			if !writeHTMLTable(dst, n.Content) {
				return false
			}
			continue
		case "tableRow":
			dst.WriteString("<tr>")
			end = "</tr>"
		case "tableHeader", "tableCell":
			if n.Type == "tableHeader" {
				dst.WriteString("<th")
				end = "</th>"
			} else {
				dst.WriteString("<td")
				end = "</td>"
			}
			writeIntAttr(dst, n.Attrs, "colspan")
			writeIntAttr(dst, n.Attrs, "rowspan")
			dst.WriteByte('>')
		default:
			return false
		}
		if !writeHTMLNodes(dst, n.Content, nil) {
			return false
		}
		dst.WriteString(end)
	}
	return true
}

var markTags = map[string]string{
	"bold": "strong", "italic": "em", "underline": "u", "strike": "s",
	"highlight": "mark", "code": "code", "link": "a",
}

func writeHTMLInline(dst *strings.Builder, n *node) bool {
	for _, m := range n.Marks {
		tag, ok := markTags[m.Type]
		if !ok {
			return false
		}
		dst.WriteByte('<')
		dst.WriteString(tag)
		if m.Type == "link" {
			dst.WriteString(` href="`)
			dst.WriteString(html.EscapeString(m.Attrs["href"].(string)))
			dst.WriteString(`" target="_blank" rel="noopener noreferrer"`)
		}
		dst.WriteByte('>')
	}
	switch n.Type {
	case "hardBreak":
		dst.WriteString("<br>")
	case "inlineMath":
		latex := n.Attrs["latex"].(string)
		if strings.ContainsRune(latex, '\x00') {
			return false
		}
		dst.WriteString(`<span data-type="inline-math">`)
		dst.WriteString(html.EscapeString(latex))
		dst.WriteString("</span>")
	case "text":
		if strings.ContainsRune(string(n.Text), '\x00') {
			return false
		}
		dst.WriteString(html.EscapeString(string(n.Text)))
	}
	for i := len(n.Marks) - 1; i >= 0; i-- {
		dst.WriteString("</")
		dst.WriteString(markTags[n.Marks[i].Type])
		dst.WriteByte('>')
	}
	return true
}

func writeIntAttr(dst *strings.Builder, a attributes, name string) {
	if value, ok := a[name].(float64); ok {
		dst.WriteByte(' ')
		dst.WriteString(name)
		dst.WriteString(`="`)
		dst.WriteString(strconv.Itoa(int(value)))
		dst.WriteByte('"')
	}
}

func writeHTMLImage(dst *strings.Builder, a attributes) {
	width, ok := a["width"].(float64)
	if !ok {
		width = 100
	}
	alt, _ := a["alt"].(string)
	dst.WriteString(`<figure style="width:`)
	dst.WriteString(strconv.FormatFloat(width, 'f', -1, 64))
	dst.WriteString(`%"><img src="`)
	dst.WriteString(html.EscapeString(a["src"].(string)))
	dst.WriteString(`" alt="`)
	dst.WriteString(html.EscapeString(alt))
	dst.WriteString(`" loading="lazy" decoding="async">`)
	if title, _ := a["title"].(string); title != "" {
		dst.WriteString("<figcaption>")
		dst.WriteString(html.EscapeString(title))
		dst.WriteString("</figcaption>")
	}
	dst.WriteString("</figure>")
}

func writeHTMLTable(dst *strings.Builder, rows []node) bool {
	header := true
	for _, cell := range rows[0].Content {
		if cell.Type != "tableHeader" {
			header = false
			break
		}
	}
	dst.WriteString(`<div class="tableWrapper" tabindex="0"><table>`)
	if header {
		dst.WriteString("<thead>")
		if !writeHTMLNodes(dst, rows[:1], nil) {
			return false
		}
		dst.WriteString("</thead>")
		rows = rows[1:]
	}
	dst.WriteString("<tbody>")
	if !writeHTMLNodes(dst, rows, nil) {
		return false
	}
	dst.WriteString("</tbody></table></div>")
	return true
}
