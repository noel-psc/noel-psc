package notes

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"unicode"
)

const (
	invalidDocument = invalidNote("正文格式不受支持，请检查排版、链接和插图")
	imagePath       = "/api/v1/note-images/"
	blockSeparator  = "\n\n"
)

var (
	imageSource  = regexp.MustCompile(`^` + imagePath + `[a-z0-9]{24}$`)
	languageName = regexp.MustCompile(`^[a-zA-Z0-9_+#.-]{1,64}$`)
)

type node struct {
	Type    string         `json:"type"`
	Text    literal        `json:"text,omitzero"`
	Attrs   attributes     `json:"attrs,omitzero"`
	Marks   elements[mark] `json:"marks,omitzero"`
	Content elements[node] `json:"content,omitzero"`
}

type mark struct {
	Type  string     `json:"type"`
	Attrs attributes `json:"attrs,omitzero"`
}

// Tiptap omits unused fields. A null field is distinct from an omitted one.
type literal string
type elements[T any] []T
type attributes map[string]any

func (s *literal) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	t, err := dec.ReadToken()
	if err != nil || t.Kind() != '"' || t.String() == "" {
		return invalidDocument
	}
	*s = literal(t.String())
	return nil
}

func (e *elements[T]) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	// Each nested node adds an object and its content array. Bound recursion
	// while decoding, before allocating an arbitrarily deep tree.
	if dec.PeekKind() != '[' || dec.StackDepth() > 64 {
		return invalidDocument
	}
	return json.UnmarshalDecode(dec, (*[]T)(e))
}

func (a *attributes) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	if dec.PeekKind() != '{' {
		return invalidDocument
	}
	return json.UnmarshalDecode(dec, (*map[string]any)(a))
}

func (a attributes) only(keys ...string) bool {
	for k := range a {
		if !slices.Contains(keys, k) {
			return false
		}
	}
	return true
}

func (a attributes) integer(key string, min, max int) bool {
	v, exists := a[key]
	if !exists {
		return true
	}
	n, ok := v.(float64)
	return ok && n >= float64(min) && n <= float64(max) && float64(int(n)) == n
}

func optionalText(v any) bool {
	s, ok := v.(string)
	return v == nil || ok && !strings.ContainsRune(s, '\x00')
}

func validLink(a attributes) bool {
	if !a.only("href", "target", "rel", "class", "title") || !optionalText(a["title"]) ||
		a["class"] != nil && a["class"] != "" || a["target"] != nil && a["target"] != "_blank" && a["target"] != "_self" {
		return false
	}
	if a["rel"] != nil {
		rel, ok := a["rel"].(string)
		if !ok {
			return false
		}
		for token := range strings.FieldsSeq(rel) {
			if token != "noopener" && token != "noreferrer" && token != "nofollow" {
				return false
			}
		}
	}
	href, ok := a["href"].(string)
	if !ok || strings.ContainsRune(href, '\\') || strings.ContainsFunc(href, unicode.IsSpace) || strings.ContainsFunc(href, unicode.IsControl) {
		return false
	}
	u, err := url.Parse(href)
	if err != nil {
		return false
	}
	switch u.Scheme {
	case "http", "https":
		return u.Hostname() != ""
	case "mailto":
		return u.Opaque != ""
	}
	return false
}

func validMarks(marks []mark) bool {
	for i, m := range marks {
		for _, other := range marks[:i] {
			if other.Type == m.Type {
				return false
			}
		}
		switch m.Type {
		case "bold", "italic", "underline", "strike", "highlight", "code":
			if m.Attrs != nil || m.Type == "code" && len(marks) != 1 {
				return false
			}
		case "link":
			if !validLink(m.Attrs) {
				return false
			}
		default:
			return false
		}
	}
	return true
}

type documentText struct {
	text          strings.Builder
	started       bool
	collectImages bool
	images        map[string]struct{}
}

func readDocument(raw jsontext.Value) (string, map[string]struct{}, error) {
	return readDraftDocument(raw, 0)
}

func readDraftDocument(raw jsontext.Value, after int64) (string, map[string]struct{}, error) {
	d := documentText{collectImages: true}
	blocks, err := decodeDocument(raw, &d)
	if err != nil {
		return "", nil, err
	}
	if after < 0 || after > int64(len(blocks)) {
		return "", nil, invalidExcerptAfter
	}
	return d.text.String(), d.images, nil
}

// A nil collector validates the tree without rebuilding the published text and image index.
func decodeDocument(raw jsontext.Value, d *documentText) ([]node, error) {
	blocks, err := unmarshalDocument(raw)
	if err != nil || !d.blocks(blocks) {
		return nil, invalidDocument
	}
	return blocks, nil
}

// Callers must validate every block with documentText.block before using the document.
func unmarshalDocument(raw jsontext.Value) ([]node, error) {
	var root struct {
		Type    string         `json:"type"`
		Content elements[node] `json:"content"`
	}
	if err := json.Unmarshal(raw, &root, json.RejectUnknownMembers(true)); err != nil || root.Type != "doc" || len(root.Content) == 0 {
		return nil, invalidDocument
	}
	return root.Content, nil
}

func (d *documentText) writeText(s string) {
	if d != nil {
		d.text.WriteString(s)
	}
}

// Track empty paragraphs separately from the number of bytes written.
func (d *documentText) startBlock() {
	if d == nil {
		return
	}
	if d.started {
		d.text.WriteString(blockSeparator)
	}
	d.started = true
}

func (d *documentText) blocks(nodes []node) bool {
	for _, n := range nodes {
		if !d.block(n) {
			return false
		}
	}
	return len(nodes) != 0
}

func (d *documentText) block(n node) bool {
	if n.Text != "" || n.Marks != nil {
		return false
	}
	a := n.Attrs
	switch n.Type {
	case "paragraph":
		return a == nil && d.inline(n.Content, false)
	case "heading":
		return a.only("level") && (a["level"] == 2.0 || a["level"] == 3.0) && d.inline(n.Content, false)
	case "codeBlock":
		lang, _ := a["language"].(string)
		return a.only("language") && (a["language"] == nil || languageName.MatchString(lang)) && d.inline(n.Content, true)
	case "horizontalRule":
		return a == nil && n.Content == nil
	case "blockquote":
		return a == nil && d.blocks(n.Content)
	case "orderedList":
		return a.only("start", "type") && a["type"] == nil && a.integer("start", 0, 999999999) && d.list(n.Content, false)
	case "bulletList", "taskList":
		return a == nil && d.list(n.Content, n.Type == "taskList")
	case "table":
		return a == nil && d.table(n.Content)
	case "blockMath":
		d.startBlock()
		return n.Content == nil && d.math(a)
	case "image":
		d.startBlock()
		return n.Content == nil && d.image(a)
	}
	return false
}

func (d *documentText) inline(nodes []node, code bool) bool {
	d.startBlock()
	for _, n := range nodes {
		if n.Content != nil || !validMarks(n.Marks) || code && (n.Type != "text" || n.Marks != nil) {
			return false
		}
		if (n.Type == "text") != (n.Text != "") || n.Type != "inlineMath" && n.Attrs != nil {
			return false
		}
		switch n.Type {
		case "text":
			d.writeText(string(n.Text))
		case "hardBreak":
			d.writeText("\n")
		case "inlineMath":
			if !d.math(n.Attrs) {
				return false
			}
		default:
			return false
		}
	}
	return true
}

func (d *documentText) math(a attributes) bool {
	latex, _ := a["latex"].(string)
	if !a.only("latex") || strings.TrimSpace(latex) == "" {
		return false
	}
	d.writeText(latex)
	return true
}

func (d *documentText) image(a attributes) bool {
	src, _ := a["src"].(string)
	if !a.only("src", "alt", "title", "width") || !imageSource.MatchString(src) || !optionalText(a["alt"]) || !optionalText(a["title"]) {
		return false
	}
	if v, exists := a["width"]; exists {
		width, ok := v.(float64)
		if !ok || width < 25 || width > 100 {
			return false
		}
	}
	if d == nil {
		return true
	}
	if d.collectImages {
		if d.images == nil {
			d.images = make(map[string]struct{})
		}
		d.images[src[len(imagePath):]] = struct{}{}
	}
	caption, _ := a["title"].(string)
	if strings.TrimSpace(caption) == "" {
		caption, _ = a["alt"].(string)
	}
	if strings.TrimSpace(caption) == "" {
		caption = "图片"
	}
	d.text.WriteString(caption)
	return true
}

func (d *documentText) list(items []node, tasks bool) bool {
	for _, item := range items {
		if item.Text != "" || item.Marks != nil || len(item.Content) == 0 || item.Content[0].Type != "paragraph" {
			return false
		}
		if tasks {
			_, checked := item.Attrs["checked"].(bool)
			if item.Type != "taskItem" || !item.Attrs.only("checked") || !checked {
				return false
			}
		} else if item.Type != "listItem" || item.Attrs != nil {
			return false
		}
		if !d.blocks(item.Content) {
			return false
		}
	}
	return len(items) > 0
}

func (a attributes) span(key string, max int) int {
	if !a.integer(key, 1, max) {
		return 0
	}
	if n, ok := a[key].(float64); ok {
		return int(n)
	}
	return 1
}

func (d *documentText) table(rows []node) bool {
	// Record the first free row in each column. Merged cells must tile a
	// rectangle without overlaps, gaps or a huge expanded editor grid.
	var freeAt [1000]int
	width := 0
	for y, row := range rows {
		if row.Type != "tableRow" || row.Attrs != nil || row.Marks != nil || row.Text != "" {
			return false
		}
		x := 0
		for _, cell := range row.Content {
			if cell.Type != "tableCell" && cell.Type != "tableHeader" || cell.Marks != nil || cell.Text != "" {
				return false
			}
			a := cell.Attrs
			if !a.only("colspan", "rowspan", "colwidth", "align") || a["colwidth"] != nil {
				return false
			}
			for x < width && freeAt[x] > y {
				x++
			}
			cols, height := a.span("colspan", len(freeAt)-x), a.span("rowspan", len(rows)-y)
			if cols == 0 || height == 0 || x+cols > len(freeAt) {
				return false
			}
			for range cols {
				if freeAt[x] > y {
					return false
				}
				freeAt[x] = y + height
				x++
			}
			switch a["align"] {
			case nil, "left", "center", "right":
			default:
				return false
			}
			if !d.blocks(cell.Content) {
				return false
			}
		}
		if y == 0 {
			width = x
			if width == 0 || width*len(rows) > 50000 {
				return false
			}
		}
		for x < width && freeAt[x] > y {
			x++
		}
		if x != width {
			return false
		}
	}
	return len(rows) > 0
}
