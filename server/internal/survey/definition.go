// Package survey manages private drafts and frozen batches of anonymous feedback.
package survey

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"
)

var (
	keyPattern      = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	questionPattern = regexp.MustCompile(`^[a-z][a-z0-9_]{0,63}$`)
)

type definition struct {
	Format string `json:"format"`
	Title  string `json:"title"`
	Pages  []page `json:"pages"`
}

type page struct {
	Title     string     `json:"title"`
	Questions []question `json:"questions"`
}

type question struct {
	ID       string     `json:"id"`
	Type     string     `json:"type"`
	Title    string     `json:"title"`
	Required *bool      `json:"required"`
	When     *condition `json:"when,omitempty"`
}

type condition struct {
	Question string `json:"question"`
	Op       string `json:"op"`
	Value    int    `json:"value"`
}

// Incomplete prose can be saved, but structural references must always resolve.
func (d definition) validate(publish bool) error {
	if d.Format != "noel-survey/1" || len(d.Pages) != 1 {
		return invalid("请使用单页反馈问卷")
	}
	p := d.Pages[0]
	if utf8.RuneCountInString(d.Title) > 100 || utf8.RuneCountInString(p.Title) > 100 {
		return invalid("问卷标题和页标题各不能超过 100 字")
	}
	if p.Questions == nil || len(p.Questions) > 40 {
		return invalid("请提供题目列表，最多 40 题")
	}
	if publish && (strings.TrimSpace(d.Title) == "" || strings.TrimSpace(p.Title) == "" || len(p.Questions) == 0) {
		return invalid("请填写问卷标题、页标题并添加至少一道题")
	}
	types := make(map[string]string, len(p.Questions))
	for i, item := range p.Questions {
		if !questionPattern.MatchString(item.ID) || types[item.ID] != "" || item.Required == nil || (item.Type != "rating" && item.Type != "long") {
			return invalid(fmt.Sprintf("第 %d 题的标识、题型或必答设置无效", i+1))
		}
		if utf8.RuneCountInString(item.Title) > 300 || (publish && strings.TrimSpace(item.Title) == "") {
			return invalid(fmt.Sprintf("第 %d 题需要 1 至 300 字的题干", i+1))
		}
		if c := item.When; c != nil && (types[c.Question] != "rating" || c.Op != "lte" || c.Value < 1 || c.Value > 5) {
			return invalid(fmt.Sprintf("第 %d 题的显示条件须引用前面的评分题，阈值为 1 至 5", i+1))
		}
		types[item.ID] = item.Type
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

// Walk forward using only effective answers. A hidden rating cannot activate a
// later branch, even if an old browser still sends the value it used to have.
func (d definition) effectiveAnswers(input map[string]string) (map[string]string, error) {
	if input == nil {
		return nil, invalid("缺少答卷内容")
	}
	answers := make(map[string]string, len(d.Pages[0].Questions))
	unmatched := len(input)
	for i, item := range d.Pages[0].Questions {
		raw, supplied := input[item.ID]
		if supplied {
			unmatched--
		}
		if c := item.When; c != nil {
			value := answers[c.Question]
			if value == "" || int(value[0]-'0') > c.Value {
				continue
			}
		}
		if strings.TrimSpace(raw) == "" {
			if *item.Required {
				return nil, invalid(fmt.Sprintf("请完成第 %d 题", i+1))
			}
			raw = ""
		} else if item.Type == "rating" && (len(raw) != 1 || raw[0] < '1' || raw[0] > '5') {
			return nil, invalid(fmt.Sprintf("第 %d 题请在 1 至 5 分中选择", i+1))
		} else if utf8.RuneCountInString(raw) > 2000 {
			return nil, invalid(fmt.Sprintf("第 %d 题最多填写 2000 字", i+1))
		}
		answers[item.ID] = raw
	}
	if unmatched != 0 {
		return nil, invalid("答卷包含不属于本问卷的题目")
	}
	return answers, nil
}
