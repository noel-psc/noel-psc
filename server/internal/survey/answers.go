package survey

import (
	"fmt"
	"strings"
	"unicode/utf8"
)

func (c condition) matches(answer string) bool {
	if answer == "" {
		return false
	}
	if c.Op == "eq" {
		return answer == c.Value
	}
	return float64(answer[0]-'0') <= c.Value.(float64)
}

// Keep one row per eligible respondent. IDs cannot contain commas, so a
// selection in frozen option order has a unique encoding for receipt retries.
func (o options) selection(raw any) (string, bool) {
	values, ok := raw.([]any)
	if !ok || len(values) == 0 || len(values) > len(o) {
		return "", false
	}
	var chosen [maxOptions]bool
	for _, v := range values {
		id, ok := v.(string)
		if !ok {
			return "", false
		}
		i := o.index(id)
		if i < 0 || chosen[i] {
			return "", false
		}
		chosen[i] = true
	}
	var ordered strings.Builder
	for i, opt := range o {
		if chosen[i] {
			if ordered.Len() != 0 {
				ordered.WriteByte(',')
			}
			ordered.WriteString(opt.ID)
		}
	}
	return ordered.String(), true
}

func (q *question) answer(raw any, number int) (string, error) {
	value, text := raw.(string)
	switch q.Type {
	case "multiple":
		selection, ok := q.Options.selection(raw)
		if !ok {
			return "", invalid(fmt.Sprintf("第 %d 题请选择有效且不重复的选项", number))
		}
		return selection, nil
	case "single":
		if !text || q.Options.index(value) < 0 {
			return "", invalid(fmt.Sprintf("第 %d 题请选择一个有效选项", number))
		}
	case "rating":
		if !text || len(value) != 1 || value[0] < '1' || value[0] > '5' {
			return "", invalid(fmt.Sprintf("第 %d 题请在 1 至 5 分中选择", number))
		}
	case "short", "long":
		if !text {
			return "", invalid(fmt.Sprintf("第 %d 题请填写文字", number))
		}
		if q.Type == "short" && (strings.ContainsAny(value, "\r\n\v\f\u0085\u2028\u2029") || utf8.RuneCountInString(value) > 200) {
			return "", invalid(fmt.Sprintf("第 %d 题请填写不超过 200 字的单行文字", number))
		}
		if q.Type == "long" && utf8.RuneCountInString(value) > 2000 {
			return "", invalid(fmt.Sprintf("第 %d 题最多填写 2000 字", number))
		}
		if strings.TrimSpace(value) == "" {
			return "", nil
		}
	}
	return value, nil
}

// Only answers already on the effective path can reveal later questions.
// Hidden values are dropped before validation, persistence and receipt hashing.
func (d definition) effectiveAnswers(input map[string]any) (map[string]string, error) {
	if input == nil {
		return nil, invalid("缺少答卷内容")
	}
	items := d.Pages[0].Questions
	answers := make(map[string]string, len(items))
	unmatched := len(input)
	for i := range items {
		item := &items[i]
		raw, supplied := input[item.ID]
		if supplied {
			unmatched--
		}
		if c := item.When; c.Question != "" && !c.matches(answers[c.Question]) {
			continue
		}
		var value string
		if supplied {
			var err error
			value, err = item.answer(raw, i+1)
			if err != nil {
				return nil, err
			}
		}
		if value == "" && *item.Required {
			return nil, invalid(fmt.Sprintf("请完成第 %d 题", i+1))
		}
		answers[item.ID] = value
	}
	if unmatched != 0 {
		return nil, invalid("答卷包含不属于本问卷的题目")
	}
	return answers, nil
}
