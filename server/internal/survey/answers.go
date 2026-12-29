package survey

import (
	"fmt"
	"strings"
	"unicode/utf8"
)

// Conditions, submissions and statistics share this view of the frozen block.
// A row borrows the shared options and owns only its override and special choice.
type answerField struct {
	*question
	key       string
	row       *row
	rowNumber int
}

func (q *question) fieldCount() int {
	if q.Type == "material" {
		return 0
	}
	return max(1, len(q.Rows))
}

func (d definition) fieldCount() int {
	count := 0
	for _, p := range d.Pages {
		for i := range p.Questions {
			count += p.Questions[i].fieldCount()
		}
	}
	return count
}

func (q *question) field(i int) answerField {
	f := answerField{question: q, key: q.ID}
	if len(q.Rows) != 0 {
		f.row = &q.Rows[i]
		f.rowNumber = i + 1
		f.key = q.ID + "." + f.row.ID
	}
	return f
}

func (f answerField) required() bool {
	if f.row != nil && f.row.Required.set {
		return f.row.Required.value
	}
	return *f.Required
}

func (f answerField) special() *option {
	if f.row != nil && f.row.Special.set {
		return &f.row.Special.value
	}
	return nil
}

func (f answerField) option(id string) *option {
	if i := f.Options.index(id); i >= 0 {
		return &f.Options[i]
	}
	if special := f.special(); special != nil && special.ID == id {
		return special
	}
	return nil
}

func (f answerField) selectable(id string, answers map[string]string) bool {
	opt := f.option(id)
	return opt != nil && opt.When.matches(answers)
}

func (q *question) visible(answers map[string]string) bool {
	if !q.When.matches(answers) {
		return false
	}
	if q.Type != "single" {
		return true
	}
	for i := range q.Options {
		if q.Options[i].When.matches(answers) {
			return true
		}
	}
	return false
}

func (f answerField) label(number int) string {
	label := f.Label.value
	if label == "" {
		label = fmt.Sprintf("第 %d 题", number)
	}
	if f.row != nil {
		return fmt.Sprintf("%s第 %d 行", label, f.rowNumber)
	}
	return label
}

// IDs cannot contain commas, so a selection in frozen option order has a
// unique encoding for receipt retries and for matching individual options.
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
		if i < 0 || chosen[i] || len(values) > 1 && o[i].Exclusive.value {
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

func (f answerField) answer(raw any, number int, answers map[string]string) (string, error) {
	value, text := raw.(string)
	switch f.Type {
	case "multiple", "matrix_multiple":
		if choices, ok := raw.([]any); ok && f.MaxSelections.set && len(choices) > f.MaxSelections.value {
			return "", invalid(fmt.Sprintf("%s最多选 %d 项", f.label(number), f.MaxSelections.value))
		}
		selection, ok := f.Options.selection(raw)
		if !ok {
			return "", invalid(f.label(number) + "请选择有效且不重复的选项，互斥项只能单独选择")
		}
		return selection, nil
	case "single", "matrix", "scale":
		if !text || !f.selectable(value, answers) {
			return "", invalid(f.label(number) + "请选择一个有效选项")
		}
	case "rating":
		if !text || len(value) != 1 || value[0] < '1' || value[0] > '5' {
			return "", invalid(f.label(number) + "请在 1 至 5 分中选择")
		}
	case "short", "long":
		if !text {
			return "", invalid(f.label(number) + "请填写文字")
		}
		if f.Type == "short" && (strings.ContainsAny(value, "\r\n\v\f\u0085\u2028\u2029") || utf8.RuneCountInString(value) > 200) {
			return "", invalid(f.label(number) + "请填写不超过 200 字的单行文字")
		}
		if f.Type == "long" && utf8.RuneCountInString(value) > 2000 {
			return "", invalid(f.label(number) + "最多填写 2000 字")
		}
		if strings.TrimSpace(value) == "" {
			return "", nil
		}
	}
	return value, nil
}

func (d definition) effectiveAnswers(input map[string]any) (map[string]string, error) {
	if input == nil {
		return nil, invalid("缺少答卷内容")
	}
	answers := make(map[string]string, d.fieldCount())
	if err := d.updatePage(answers, -1, input, "submit"); err != nil {
		return nil, err
	}
	return answers, nil
}

// The whole-form endpoint (current == -1) accepts stale hidden values and
// discards them. Page moves only accept visible fields on the current page.
// Revisit downstream fields in order so a removed answer can never trigger
// another field. Only final responses need an entry for each applicable blank.
func (d definition) updatePage(answers map[string]string, current int, input map[string]any, action string) error {
	unmatched := len(input)
	for i, p := range d.Pages {
		if i < current && action != "submit" {
			continue
		}
		edit := current < 0 || current == i
		require := action == "submit" || edit && action == "next"
		number := 0
		for j := range p.Questions {
			item := &p.Questions[j]
			if item.Type == "material" {
				if _, supplied := input[item.ID]; edit && supplied {
					return invalid("阅读材料不能提交答案")
				}
				continue
			}
			number++
			if _, supplied := input[item.ID]; edit && supplied && len(item.Rows) != 0 {
				return invalid(fmt.Sprintf("第 %d 题请按行作答", number))
			}
			visible := item.visible(answers)
			for k := range item.fieldCount() {
				field := item.field(k)
				if !visible || field.row != nil && !field.row.When.matches(answers) {
					delete(answers, field.key)
					if _, supplied := input[field.key]; current < 0 && d.Format != studyFormat && supplied {
						unmatched--
					}
					continue
				}
				value := answers[field.key]
				if edit {
					value = ""
					if raw, supplied := input[field.key]; supplied {
						unmatched--
						var err error
						value, err = field.answer(raw, number, answers)
						if err != nil {
							return err
						}
					}
				} else if item.Type == "single" && value != "" && !field.selectable(value, answers) {
					// Editing an earlier page can invalidate just the saved option.
					value = ""
				}
				if value == "" && require && field.required() {
					return invalid("请完成" + field.label(number))
				}
				if value == "" && action != "submit" {
					delete(answers, field.key)
				} else {
					answers[field.key] = value
				}
			}
		}
	}
	if unmatched != 0 {
		return invalid("答卷包含不属于本问卷的题目或行")
	}
	return nil
}
