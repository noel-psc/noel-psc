// Package survey manages private drafts and frozen batches of anonymous feedback.
package survey

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"
)

const (
	maxOptions = 30
	maxFields  = 200
)

var (
	keyPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	idPattern  = regexp.MustCompile(`^[a-z][a-z0-9_]{0,63}$`)
)

type definition struct {
	Format string  `json:"format"`
	Title  *string `json:"title"`
	Pages  []page  `json:"pages"`
}

type page struct {
	Title     *string    `json:"title"`
	Questions []question `json:"questions"`
}

type question struct {
	ID            string           `json:"id"`
	Type          string           `json:"type"`
	Title         *string          `json:"title"`
	Required      *bool            `json:"required"`
	Options       options          `json:"options,omitempty"`
	Rows          rows             `json:"rows,omitempty"`
	MaxSelections optional[int]    `json:"maxSelections,omitzero"`
	Body          optional[string] `json:"body,omitzero"`
	When          condition        `json:"when,omitzero"`
}

type options []option

type option struct {
	ID        string         `json:"id"`
	Title     *string        `json:"title"`
	Exclusive optional[bool] `json:"exclusive,omitzero"`
}

type rows []row

type row struct {
	ID       string           `json:"id"`
	Title    *string          `json:"title"`
	Required optional[bool]   `json:"required,omitzero"`
	When     condition        `json:"when,omitzero"`
	Special  optional[option] `json:"special,omitzero"`
}

// An omitted row override inherits its block. Explicit false and an empty
// material body must survive saving, but explicit null is never a default.
type optional[T any] struct {
	set   bool
	value T
}

func (o *optional[T]) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	if dec.PeekKind() == 'n' {
		return invalid("请省略未设置的字段")
	}
	o.set = true
	return json.UnmarshalDecode(dec, &o.value, json.RejectUnknownMembers(true))
}

func (o optional[T]) MarshalJSON() ([]byte, error) { return json.Marshal(o.value) }

func (o *options) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	if dec.PeekKind() != '[' {
		return invalid("请提供选项列表")
	}
	return json.UnmarshalDecode(dec, (*[]option)(o), json.RejectUnknownMembers(true))
}

func (r *rows) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	if dec.PeekKind() != '[' {
		return invalid("请提供行列表")
	}
	return json.UnmarshalDecode(dec, (*[]row)(r), json.RejectUnknownMembers(true))
}

func (o options) index(id string) int {
	for i := range o {
		if o[i].ID == id {
			return i
		}
	}
	return -1
}

func validTitle(s *string, limit int, publish bool) bool {
	return s != nil && utf8.RuneCountInString(*s) <= limit && (!publish || strings.TrimSpace(*s) != "")
}

func (o options) validate(number int, publish bool) error {
	if len(o) < 2 || len(o) > maxOptions {
		return invalid(fmt.Sprintf("第 %d 题需要 2 至 %d 个选项", number, maxOptions))
	}
	ids := make(map[string]bool, len(o))
	var titles map[string]bool
	if publish {
		titles = make(map[string]bool, len(o))
	}
	for j, opt := range o {
		if !idPattern.MatchString(opt.ID) || ids[opt.ID] {
			return invalid(fmt.Sprintf("第 %d 题第 %d 个选项的标识无效或重复", number, j+1))
		}
		ids[opt.ID] = true
		if !validTitle(opt.Title, 120, publish) {
			return invalid(fmt.Sprintf("第 %d 题第 %d 个选项需要 1 至 120 字", number, j+1))
		}
		if publish {
			title := strings.TrimSpace(*opt.Title)
			if titles[title] {
				return invalid(fmt.Sprintf("第 %d 题第 %d 个选项与前面的选项文字重复", number, j+1))
			}
			titles[title] = true
		}
	}
	return nil
}

func (q *question) validateRows(number int, publish bool, previous map[string]answerField) error {
	if len(q.Rows) < 1 || len(q.Rows) > 20 {
		return invalid(fmt.Sprintf("第 %d 题需要 1 至 20 行", number))
	}
	ids := make(map[string]bool, len(q.Rows))
	titles := make(map[string]bool, len(q.Rows))
	for i := range q.Rows {
		r := &q.Rows[i]
		if !idPattern.MatchString(r.ID) || ids[r.ID] {
			return invalid(fmt.Sprintf("第 %d 题第 %d 行的标识无效或重复", number, i+1))
		}
		ids[r.ID] = true
		if !validTitle(r.Title, 300, publish) || publish && titles[strings.TrimSpace(*r.Title)] {
			return invalid(fmt.Sprintf("第 %d 题第 %d 行需要 1 至 300 字且不重复的标题", number, i+1))
		}
		if publish {
			titles[strings.TrimSpace(*r.Title)] = true
		}
		if !r.When.valid(previous, true) {
			return invalid(fmt.Sprintf("第 %d 题第 %d 行的显示条件无效，请检查前面的作答项", number, i+1))
		}
		if !r.Special.set {
			continue
		}
		s := &r.Special.value
		if q.Type == "matrix_multiple" || s.Exclusive.set || !idPattern.MatchString(s.ID) || q.Options.index(s.ID) >= 0 || !validTitle(s.Title, 120, publish) {
			return invalid(fmt.Sprintf("第 %d 题第 %d 行的特殊选项无效", number, i+1))
		}
		if publish {
			title := strings.TrimSpace(*s.Title)
			for _, opt := range q.Options {
				if title == strings.TrimSpace(*opt.Title) {
					return invalid(fmt.Sprintf("第 %d 题第 %d 行的特殊选项与共用选项文字重复", number, i+1))
				}
			}
		}
	}
	return nil
}

func (q *question) validate(number int, publish, v2 bool, previous map[string]answerField) error {
	if !validTitle(q.Title, 300, publish) {
		return invalid(fmt.Sprintf("第 %d 题需要 1 至 300 字的题干", number))
	}
	if !q.When.valid(previous, v2) {
		return invalid(fmt.Sprintf("第 %d 题的显示条件无效，请检查前面的作答项", number))
	}
	grid := q.Type == "matrix" || q.Type == "matrix_multiple" || q.Type == "scale"
	multiple := q.Type == "multiple" || q.Type == "matrix_multiple"
	if !v2 && (grid || q.Type == "material") {
		return invalid("矩阵、量表和阅读材料需要使用新版问卷")
	}
	if !grid && q.Rows != nil || q.Type != "material" && q.Body.set {
		return invalid(fmt.Sprintf("第 %d 题的行或材料设置与题型不符", number))
	}
	if limit := q.MaxSelections; limit.set && (!v2 || !multiple || limit.value < 1 || limit.value > len(q.Options)) {
		return invalid(fmt.Sprintf("第 %d 题的限选数量无效", number))
	}
	if grid || multiple || q.Type == "single" {
		if err := q.Options.validate(number, publish); err != nil {
			return err
		}
		if q.Type == "scale" && len(q.Options) > 10 {
			return invalid(fmt.Sprintf("第 %d 题的量表最多设置 10 列", number))
		}
		for _, opt := range q.Options {
			if opt.Exclusive.set && (!v2 || !multiple || !opt.Exclusive.value) {
				return invalid(fmt.Sprintf("第 %d 题的互斥选项设置无效", number))
			}
		}
		if grid {
			return q.validateRows(number, publish, previous)
		}
		return nil
	}
	if q.Options != nil {
		return invalid(fmt.Sprintf("第 %d 题不是选择题，不能设置选项", number))
	}
	switch q.Type {
	case "rating", "short", "long":
	case "material":
		if *q.Required || !q.Body.set || !validTitle(&q.Body.value, 8000, publish) || strings.ContainsAny(q.Body.value, "\r\v\f\u0085\u2028\u2029") {
			return invalid(fmt.Sprintf("第 %d 项阅读材料不能设为必答，正文需要 1 至 8000 字，仅用换行符分行", number))
		}
	default:
		return invalid(fmt.Sprintf("第 %d 题的题型无效", number))
	}
	return nil
}

// Incomplete prose can be saved, but structural references must always resolve.
func (d definition) validate(publish bool) error {
	v2 := d.Format == "noel-survey/2"
	if !v2 && d.Format != "noel-survey/1" || len(d.Pages) != 1 {
		return invalid("请使用单页反馈问卷")
	}
	p := d.Pages[0]
	if !validTitle(d.Title, 100, publish) || !validTitle(p.Title, 100, publish) {
		return invalid("请填写问卷标题和页标题，各不超过 100 字")
	}
	if p.Questions == nil || len(p.Questions) > 40 {
		return invalid("请提供题目列表，题目和材料合计最多 40 项")
	}
	count := d.fieldCount()
	if count > maxFields || publish && count == 0 {
		return invalid("问卷最多有 200 个作答项，发布时至少有一个作答项")
	}
	ids := make(map[string]bool, len(p.Questions))
	previous := make(map[string]answerField, count)
	for i := range p.Questions {
		item := &p.Questions[i]
		if !idPattern.MatchString(item.ID) || ids[item.ID] || item.Required == nil {
			return invalid(fmt.Sprintf("第 %d 项的标识或必答设置无效", i+1))
		}
		ids[item.ID] = true
		if err := item.validate(i+1, publish, v2, previous); err != nil {
			return err
		}
		// All rows must validate before any sibling can become a source.
		for j := range item.fieldCount() {
			f := item.field(j)
			previous[f.key] = f
		}
	}
	return nil
}

func readDefinition(raw string) (definition, error) {
	var d definition
	if err := json.Unmarshal([]byte(raw), &d, json.RejectUnknownMembers(true)); err != nil {
		return definition{}, err
	}
	return d, d.validate(true)
}
