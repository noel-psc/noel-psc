package notes

import (
	"encoding/json"
	"encoding/json/jsontext"
	"strings"
	"unicode/utf8"
)

const invalidExcerptAfter = invalidNote("首页分界超出正文范围")

type notePreview struct {
	Body      string         `json:"body"`
	Document  jsontext.Value `json:"document,omitempty"`
	Truncated bool           `json:"truncated"`
}

func makeExcerpt(body string, raw jsontext.Value, after int64) (notePreview, error) {
	if len(raw) == 0 {
		if after != 0 {
			return notePreview{}, invalidExcerptAfter
		}
		text, clipped := excerpt(body)
		return notePreview{Body: text, Truncated: clipped}, nil
	}
	blocks, err := unmarshalDocument(raw)
	if err != nil {
		return notePreview{}, err
	}
	if after < 0 || after > int64(len(blocks)) {
		return notePreview{}, invalidExcerptAfter
	}

	var out notePreview
	var d documentText
	keep, remaining := 0, excerptLimit
	for i, block := range blocks {
		if out.Truncated {
			// Validate the hidden tail without copying its text or collecting images.
			var discard *documentText
			if !discard.blocks(blocks[i:]) {
				return notePreview{}, invalidDocument
			}
			break
		}
		start, joined := d.text.Len(), d.started
		if !d.block(block) {
			return notePreview{}, invalidDocument
		}
		text := d.text.String()
		if after > 0 {
			if int64(i+1) == after {
				keep, out.Body = i+1, text
				out.Truncated = keep < len(blocks)
			}
			continue
		}

		cost := utf8.RuneCountInString(text[start:])
		if cost > remaining && keep > 0 {
			out.Truncated = true
			continue
		}
		// A heading or divider belongs with the following content. Delay
		// committing it so that stopping before that content omits both.
		if block.Type == "heading" || block.Type == "horizontalRule" ||
			block.Type == "paragraph" && strings.TrimSpace(text[start:]) == "" {
			remaining -= cost
			continue
		}
		keep, out.Body = i+1, text
		if cost > remaining {
			// The first substantial block always appears, even if indivisible.
			if block.Type == "paragraph" {
				if joined {
					start += len(blockSeparator)
					remaining -= len(blockSeparator)
				}
				end := clipParagraph(&blocks[i], text[start:], remaining)
				out.Body = text[:start+end]
			}
			out.Truncated = len(out.Body) < len(text) || keep < len(blocks)
		}
		remaining -= cost
	}
	if !out.Truncated {
		return notePreview{Body: d.text.String(), Document: raw}, nil
	}
	out.Document, err = json.Marshal(node{Type: "doc", Content: blocks[:keep]})
	if err != nil {
		return notePreview{}, err
	}
	return out, nil
}

// Map the sentence boundary back to inline nodes by byte offset, so a sentence
// and its closing quotes may span multiple marks. Only text nodes can split.
func clipParagraph(p *node, text string, limit int) int {
	if limit <= 0 {
		// Opening headings already consumed the budget.
		limit = excerptLimit
	}
	part, clipped := prefix(text, limit)
	if !clipped {
		return len(text)
	}
	end := len(sentencePrefix(text, part))
	pos := 0
	for i, inline := range p.Content {
		size := len(inline.Text)
		switch inline.Type {
		case "hardBreak":
			size = 1
		case "inlineMath":
			size = len(inline.Attrs["latex"].(string))
		}
		if pos+size < end {
			pos += size
			continue
		}
		if pos+size > end {
			if inline.Type == "text" {
				p.Content[i].Text = inline.Text[:end-pos]
			} else if strings.TrimSpace(text[:pos]) != "" {
				p.Content = p.Content[:i]
				return pos
			} else {
				end = pos + size
			}
		}
		p.Content = p.Content[:i+1]
		return end
	}
	return len(text)
}
