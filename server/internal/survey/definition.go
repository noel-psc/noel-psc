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

const maxOptions = 30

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
	ID       string    `json:"id"`
	Type     string    `json:"type"`
	Title    *string   `json:"title"`
	Required *bool     `json:"required"`
	Options  options   `json:"options,omitempty"`
	When     condition `json:"when,omitzero"`
}

type options []option

type option struct {
	ID    string  `json:"id"`
	Title *string `json:"title"`
}

type condition struct {
	Question string `json:"question"`
	Op       string `json:"op"`
	Value    any    `json:"value"`
}

// Missing options and conditions are allowed. Explicit null or an empty
// condition must not silently turn a conditional question into an open one.
func (o *options) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	if dec.PeekKind() != '[' {
		return invalid("请提供选项列表")
	}
	return json.UnmarshalDecode(dec, (*[]option)(o), json.RejectUnknownMembers(true))
}

func (c *condition) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	type fields condition
	if err := json.UnmarshalDecode(dec, (*fields)(c), json.RejectUnknownMembers(true)); err != nil {
		return err
	}
	if c.Question == "" {
		return invalid("请指定显示条件的来源题")
	}
	return nil
}

func (c condition) validFor(source *question) bool {
	if source == nil {
		return false
	}
	switch v := c.Value.(type) {
	case float64:
		return source.Type == "rating" && c.Op == "lte" && v >= 1 && v <= 5 && v == float64(int(v))
	case string:
		return source.Type == "single" && c.Op == "eq" && source.Options.index(v) >= 0
	}
	return false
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

// Incomplete prose can be saved, but structural references must always resolve.
func (d definition) validate(publish bool) error {
	if d.Format != "noel-survey/1" || len(d.Pages) != 1 {
		return invalid("请使用单页反馈问卷")
	}
	p := d.Pages[0]
	if !validTitle(d.Title, 100, publish) || !validTitle(p.Title, 100, publish) {
		return invalid("请填写问卷标题和页标题，各不超过 100 字")
	}
	if p.Questions == nil || len(p.Questions) > 40 || (publish && len(p.Questions) == 0) {
		return invalid("请提供题目列表，发布时需有 1 至 40 题")
	}
	previous := make(map[string]*question, len(p.Questions))
	for i := range p.Questions {
		item := &p.Questions[i]
		if !idPattern.MatchString(item.ID) || previous[item.ID] != nil || item.Required == nil {
			return invalid(fmt.Sprintf("第 %d 题的标识或必答设置无效", i+1))
		}
		if !validTitle(item.Title, 300, publish) {
			return invalid(fmt.Sprintf("第 %d 题需要 1 至 300 字的题干", i+1))
		}
		switch item.Type {
		case "single", "multiple":
			if err := item.Options.validate(i+1, publish); err != nil {
				return err
			}
		case "rating", "short", "long":
			if item.Options != nil {
				return invalid(fmt.Sprintf("第 %d 题不是选择题，不能设置选项", i+1))
			}
		default:
			return invalid(fmt.Sprintf("第 %d 题的题型无效", i+1))
		}
		if c := item.When; c.Question != "" && !c.validFor(previous[c.Question]) {
			return invalid(fmt.Sprintf("第 %d 题的显示条件须引用前面单选题的选项或评分题的 1 至 5 分", i+1))
		}
		previous[item.ID] = item
	}
	return nil
}

func readDefinition(raw string) (definition, error) {
	var d definition
	if err := json.Unmarshal([]byte(raw), &d); err != nil {
		return definition{}, err
	}
	return d, d.validate(true)
}
