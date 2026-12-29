package survey

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"regexp"
	"strings"
	"unicode/utf8"
)

// Offsets refer to the unmodified text, in Unicode code points, not bytes.
type mark struct {
	Start int    `json:"start"`
	End   int    `json:"end"`
	Style string `json:"style"`
}

type marks []mark

func (m *marks) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	const invalidCount = invalid("每段文字可设置 1 至 48 段样式，不设置时请省略样式字段")
	opening, err := dec.ReadToken()
	if err != nil {
		return err
	}
	if opening.Kind() != '[' || dec.PeekKind() == ']' {
		return invalidCount
	}
	var ranges marks
	end := 0
	for dec.PeekKind() != ']' {
		if len(ranges) == 48 {
			return invalidCount
		}
		var in struct {
			Start optional[int] `json:"start"`
			End   int           `json:"end"`
			Style string        `json:"style"`
		}
		if err := json.UnmarshalDecode(dec, &in, json.RejectUnknownMembers(true)); err != nil {
			return err
		}
		if !in.Start.set || in.Start.value < end || in.End <= in.Start.value {
			return invalid("文字样式须按顺序标明起止位置，不能重叠或留空")
		}
		if in.Style != "bold" && in.Style != "italic" && in.Style != "underline" {
			return invalid("文字样式仅支持加粗、斜体和下划线")
		}
		ranges = append(ranges, mark{Start: in.Start.value, End: in.End, Style: in.Style})
		end = in.End
	}
	if _, err := dec.ReadToken(); err != nil {
		return err
	}
	*m = ranges
	return nil
}

// The decoder already checked the order, so only the last end can be maximal.
func (m marks) fit(text string, study bool) bool {
	return m == nil || study && len(m) > 0 && m[len(m)-1].End <= utf8.RuneCountInString(text)
}

type illustration struct {
	ID      string           `json:"id"`
	Alt     string           `json:"alt"`
	Caption optional[string] `json:"caption,omitzero"`
}

var illustrationID = regexp.MustCompile(`^[a-z2-9]{24}$`)

func validSingleLine(text string, limit int) bool {
	return text != "" && utf8.RuneCountInString(text) <= limit && strings.TrimSpace(text) == text &&
		!strings.ContainsAny(text, "\r\n\v\f\u0085\u2028\u2029")
}

func (img *illustration) validate() error {
	if !illustrationID.MatchString(img.ID) {
		return invalid("请使用本站上传的问卷插图")
	}
	if !validSingleLine(img.Alt, 160) {
		return invalid("插图替代文字需要 1 至 160 字，不能换行或在首尾留空白")
	}
	if img.Caption.set && !validSingleLine(img.Caption.value, 240) {
		return invalid("图注需要 1 至 240 字，不能换行或在首尾留空白")
	}
	return nil
}

// Visit placements, including repeated references. On a respondent step only
// the selected material and retained questions, options and rows remain.
func (p page) visitImages(visit func(*illustration) error) error {
	one := func(img *optional[illustration]) error {
		if img.set {
			return visit(&img.value)
		}
		return nil
	}
	for i := range p.Questions {
		q := &p.Questions[i]
		if err := one(&q.Image); err != nil {
			return err
		}
		if err := one(&q.AlternativeImage); err != nil {
			return err
		}
		for j := range q.Options {
			if err := one(&q.Options[j].Image); err != nil {
				return err
			}
		}
		for j := range q.Rows {
			r := &q.Rows[j]
			if err := one(&r.Image); err != nil {
				return err
			}
			if r.Special.set {
				if err := one(&r.Special.value.Image); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

func (q *question) materialContent(variant string) (optional[string], marks, optional[illustration]) {
	if q.Alternative.set && variant == "B" {
		return q.Alternative, q.AlternativeMarks, q.AlternativeImage
	}
	return q.Body, q.BodyMarks, q.Image
}
