package survey

import "fmt"

type dimension struct {
	ID      string          `json:"id"`
	Title   string          `json:"title"`
	Method  string          `json:"method"`
	Minimum optional[int]   `json:"minimum,omitzero"`
	Items   []dimensionItem `json:"items"`
}

type dimensionItem struct {
	Field  string        `json:"field"`
	Weight optional[int] `json:"weight,omitzero"`
}

type dimensionScore struct {
	Valid       int      `json:"valid"`
	Weight      int      `json:"weight"`
	WeightedSum int      `json:"weightedSum"`
	Score       *float64 `json:"score,omitempty"`
}

func (dim dimension) minimum() int {
	if dim.Minimum.set {
		return dim.Minimum.value
	}
	return len(dim.Items)
}

func (item dimensionItem) weight() int {
	if item.Weight.set {
		return item.Weight.value
	}
	return 1
}

func (f answerField) reversed() bool {
	if f.row != nil {
		return f.row.Reverse.value
	}
	return f.Reverse.value
}

func (f answerField) levels() int {
	switch f.Type {
	case "rating":
		return 5
	case "scale":
		return len(f.Options)
	default:
		return 0
	}
}

// Only validated, effective answers enter scoring. Zero means no number, even
// for a reverse item or a special choice with no analysis code.
func (f answerField) itemScores(answer string) (raw, adjusted int) {
	if answer == "" {
		return 0, 0
	}
	if f.Type == "rating" {
		raw = int(answer[0] - '0')
	} else {
		raw = f.Options.index(answer) + 1
	}
	if raw > 0 && f.reversed() {
		return raw, f.levels() + 1 - raw
	}
	return raw, raw
}

type studyField struct {
	answerField
	scored bool
}

// Keep the field index local to one frozen edition. Identical IDs in a
// translation can have completely different types, levels and directions.
func (d definition) studyFields() map[string]studyField {
	fields := make(map[string]studyField, d.fieldCount())
	for _, p := range d.Pages {
		for i := range p.Questions {
			q := &p.Questions[i]
			for j := range q.fieldCount() {
				f := q.field(j)
				fields[f.key] = studyField{answerField: f, scored: f.reversed()}
			}
		}
	}
	for _, dim := range d.Dimensions.value {
		for _, member := range dim.Items {
			f := fields[member.Field]
			f.scored = true
			fields[member.Field] = f
		}
	}
	return fields
}

func (dim dimension) score(fields map[string]studyField, answers map[string]string) dimensionScore {
	var result dimensionScore
	for _, member := range dim.Items {
		_, points := fields[member.Field].itemScores(answers[member.Field])
		if points == 0 {
			continue
		}
		weight := member.weight()
		result.Valid++
		result.Weight += weight
		result.WeightedSum += points * weight
	}
	if result.Valid >= dim.minimum() {
		score := float64(result.WeightedSum)
		if dim.Method == "mean" {
			score /= float64(result.Weight)
		}
		result.Score = &score
	}
	return result
}

func (d definition) dimensionScores(answers map[string]string) map[string]dimensionScore {
	if !d.Dimensions.set {
		return nil
	}
	fields := d.studyFields()
	scores := make(map[string]dimensionScore, len(d.Dimensions.value))
	for _, dim := range d.Dimensions.value {
		scores[dim.ID] = dim.score(fields, answers)
	}
	return scores
}

func (d definition) validateDimensions(fields map[string]answerField) error {
	dims := d.Dimensions.value
	if d.Format != studyFormat || len(dims) < 1 || len(dims) > 32 {
		return invalid("计分维度仅用于第 3 版问卷，每个语言版本可设置 1 至 32 个维度")
	}
	ids := make(map[string]bool, len(dims))
	titles := make(map[string]bool, len(dims))
	total := 0
	for i, dim := range dims {
		if !idPattern.MatchString(dim.ID) || ids[dim.ID] {
			return invalid(fmt.Sprintf("第 %d 个计分维度的标识无效或重复", i+1))
		}
		ids[dim.ID] = true
		if !validSingleLine(dim.Title, 80) || titles[dim.Title] {
			return invalid(fmt.Sprintf("第 %d 个计分维度需要 1 至 80 字的单行名称，不能重复或在首尾留空白", i+1))
		}
		titles[dim.Title] = true
		if len(dim.Items) < 2 || len(dim.Items) > maxFields {
			return invalid(fmt.Sprintf("第 %d 个计分维度需要 2 至 %d 个作答项", i+1, maxFields))
		}
		total += len(dim.Items)
		if total > 400 {
			return invalid("每个语言版本的计分维度合计最多引用 400 次作答项")
		}
		if dim.Method != "mean" && dim.Method != "sum" {
			return invalid(fmt.Sprintf("第 %d 个计分维度请选择均分或总分", i+1))
		}
		if m := dim.Minimum; m.set && (dim.Method != "mean" || m.value < 1 || m.value > len(dim.Items)) {
			return invalid(fmt.Sprintf("第 %d 个计分维度仅在计算均分时可设置最低有效项数，范围为 1 至 %d", i+1, len(dim.Items)))
		}
		seen := make(map[string]bool, len(dim.Items))
		levels := 0
		for j, member := range dim.Items {
			field, ok := fields[member.Field]
			if !ok || seen[member.Field] || field.levels() == 0 {
				return invalid(fmt.Sprintf("第 %d 个计分维度的第 %d 项须引用本版的评分题或量表行，且不能重复", i+1, j+1))
			}
			seen[member.Field] = true
			if j == 0 {
				levels = field.levels()
			} else if levels != field.levels() {
				return invalid(fmt.Sprintf("第 %d 个计分维度的作答项量程必须相同", i+1))
			}
			if w := member.Weight; w.set && (w.value < 1 || w.value > 100) {
				return invalid(fmt.Sprintf("第 %d 个计分维度的第 %d 项权重须为 1 至 100 的整数", i+1, j+1))
			}
		}
	}
	return nil
}
