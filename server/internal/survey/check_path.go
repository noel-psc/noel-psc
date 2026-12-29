package survey

import (
	"fmt"
	"slices"
	"strings"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
)

type checkChange struct {
	Field   string `json:"field,omitempty"`
	Message string `json:"message"`
}

type checkExpectation struct {
	Items []checkItem `json:"items"`
}

// Keep the observations in reading order, but match them only by stable key.
// The original selections belong to the request, never to this snapshot.
type checkItem struct {
	Key         string `json:"key"`
	State       string `json:"state"`
	Type        string `json:"type,omitempty"`
	Required    bool   `json:"required,omitempty"`
	OptionsHash string `json:"optionsHash,omitempty"`
	Special     string `json:"special,omitempty"`
	Code        int    `json:"code,omitempty"`
	Scale       int    `json:"scale,omitempty"`
	Score       *int   `json:"score,omitempty"`
	LockAfter   int    `json:"lockAfter,omitempty"`
	BodyHash    string `json:"bodyHash,omitempty"`
	Assigned    bool   `json:"assigned,omitempty"`
}

func capturePath(d definition, variant string, input map[string]any) (checkExpectation, error) {
	if input == nil || len(input) > maxFields {
		return checkExpectation{}, invalid("请提供本次试填的有效答案")
	}
	if slices.ContainsFunc(d.Pages, page.hasAssignment) {
		if variant != "A" && variant != "B" {
			return checkExpectation{}, invalid("请选择试填时阅读的 A 或 B 版材料")
		}
	} else if variant != "" {
		return checkExpectation{}, invalid("这份问卷没有分组材料")
	}
	path, err := tracePath(d, variant, input)
	if err != nil {
		return checkExpectation{}, err
	}
	return path, nil
}

func (q *question) checkOptions(answers map[string]string) string {
	var ids [maxOptions]string
	n := 0
	for i := range q.Options {
		if opt := &q.Options[i]; opt.When.matches(answers) {
			ids[n] = opt.ID
			n++
		}
	}
	slices.Sort(ids[:n])
	return httpx.HashToken(strings.Join(ids[:n], ","))
}

func (q *question) checkMaterial(visible bool, variant string) checkItem {
	if !visible {
		return checkItem{Key: q.ID, State: "skipped"}
	}
	item := checkItem{Key: q.ID, Type: q.Type, State: "shown", Assigned: q.Alternative.set}
	switch {
	case !item.Assigned || variant == "A":
		item.BodyHash = httpx.HashToken(q.Body.value)
	case variant == "B":
		item.BodyHash = httpx.HashToken(q.Alternative.value)
	}
	return item
}

func (f answerField) checkItem(number int, optionsHash string, input map[string]any, answers map[string]string) (checkItem, error) {
	item := checkItem{Key: f.key, Type: f.Type, Required: f.required(), OptionsHash: optionsHash}
	if special := f.special(); special != nil {
		item.Special = special.ID
	}
	raw, supplied := input[f.key]
	if !supplied {
		item.State = "blank"
		if item.Required {
			return item, invalid("请完成" + f.label(number))
		}
		return item, nil
	}
	item.State = "answered"
	if f.Type == "short" || f.Type == "long" {
		if raw != true {
			item.State = "invalid"
			return item, invalid("文字题只能标记为已填写，不能提交原文")
		}
		// Text cannot be a condition source. Only its presence matters.
		answers[f.key] = "filled"
		return item, nil
	}
	value, err := f.answer(raw, number, answers)
	if err != nil {
		item.State = "invalid"
		return item, err
	}
	answers[f.key] = value
	if f.Type == "single" || f.Type == "matrix" || f.Type == "scale" {
		item.Code = f.option(value).Code.value
	}
	if f.Type == "scale" {
		item.Scale = f.Options.index(value) + 1 // Row specials have no score.
	}
	if score, ok := f.objectiveScore(answers); ok {
		item.Score = new(score)
	}
	return item, nil
}

// Capture rejects an incomplete path. Replay needs the entire trace even when
// an old choice is invalid, so only valid, visible answers enter later rules.
func tracePath(d definition, variant string, input map[string]any) (checkExpectation, error) {
	answers := make(map[string]string, len(input))
	items := make([]checkItem, 0, d.fieldCount())
	var issue error
	unlocked := 0
	for pageIndex, p := range d.Pages {
		number := 0
		for i := range p.Questions {
			q := &p.Questions[i]
			visible := q.visible(answers)
			if q.Type == "material" {
				items = append(items, q.checkMaterial(visible, variant))
				continue
			}
			number++
			var optionsHash string
			if visible && len(q.Options) != 0 {
				optionsHash = q.checkOptions(answers)
			}
			for j := range q.fieldCount() {
				f := q.field(j)
				if !visible || f.row != nil && !f.row.When.matches(answers) {
					item := checkItem{Key: f.key, State: "skipped"}
					if q.Type == "single" && q.When.matches(answers) {
						item.State = "unavailable"
					}
					items = append(items, item)
					continue
				}
				item, err := f.checkItem(number, optionsHash, input, answers)
				if issue == nil {
					issue = err
				}
				items = append(items, item)
			}
		}
		// Crossing a lock also seals earlier pages back to the previous lock.
		if p.LockAfter.value {
			for j := unlocked; j < len(items); j++ {
				if items[j].Type != "" {
					items[j].LockAfter = pageIndex + 1
				}
			}
			unlocked = len(items)
		}
	}
	if issue == nil && len(answers) != len(input) {
		issue = invalid("试填包含未显示或不属于本卷的作答项")
	}
	return checkExpectation{Items: items}, issue
}

func (item checkItem) description() string {
	switch item.State {
	case "skipped":
		return "未触发"
	case "unavailable":
		return "没有可选项"
	case "shown":
		return "显示材料"
	}
	status := "已作答"
	switch item.State {
	case "blank":
		status = "留空"
	case "invalid":
		status = "原答案失效，留空"
	}
	if item.Required {
		return status + "（必答）"
	}
	return status + "（选答）"
}

func (item checkItem) lockDescription() string {
	if item.LockAfter == 0 {
		return "不锁答"
	}
	return fmt.Sprintf("第 %d 页后锁答", item.LockAfter)
}

func comparePath(d definition, variant string, input map[string]any, expected checkExpectation) []checkChange {
	current, _ := tracePath(d, variant, input)
	prior := make(map[string]*checkItem, len(expected.Items))
	for i := range expected.Items {
		item := &expected.Items[i]
		prior[item.Key] = item
	}
	changes := []checkChange{}
	for i := range current.Items {
		item := &current.Items[i]
		add := func(message string) {
			changes = append(changes, checkChange{Field: item.Key, Message: message})
		}
		old := prior[item.Key]
		if old == nil {
			if item.Type == "material" {
				add("新增阅读材料")
			} else if item.Type != "" {
				add("新增作答项，" + item.description())
			}
			continue
		}
		delete(prior, item.Key)
		if old.State != item.State || old.Required != item.Required {
			add(old.description() + " → " + item.description())
		}
		if old.Type == "" || item.Type == "" {
			continue
		}
		if old.LockAfter != item.LockAfter {
			add(old.lockDescription() + " → " + item.lockDescription())
		}
		if old.Type != item.Type {
			add("题型已改变")
			continue
		}
		if item.Type == "material" {
			if old.Assigned && !item.Assigned {
				add("分组材料已改为固定正文")
			}
			if !old.Assigned && item.Assigned {
				add("材料已改为 A/B 两版，原检查未指定版本")
			} else if old.BodyHash != item.BodyHash {
				add("本次阅读的材料正文已改变")
			}
			continue
		}
		if old.OptionsHash != item.OptionsHash || old.Special != item.Special {
			add("可选项已改变")
		}
		if item.State != "answered" {
			continue
		}
		if old.Code != item.Code {
			add(fmt.Sprintf("特殊分析码由%s改为%s", checkNumber(old.Code), checkNumber(item.Code)))
		}
		if old.Scale != item.Scale {
			add(fmt.Sprintf("量表分值由%s改为%s", checkNumber(old.Scale), checkNumber(item.Scale)))
		}
		switch {
		case old.Score == nil && item.Score != nil:
			add(fmt.Sprintf("新增客观计分，得 %d 分", *item.Score))
		case old.Score != nil && item.Score == nil:
			add("不再计入客观得分")
		case old.Score != nil && *old.Score != *item.Score:
			add(fmt.Sprintf("客观得分由 %d 分改为 %d 分", *old.Score, *item.Score))
		}
	}
	for _, old := range expected.Items {
		if old.Type != "" && prior[old.Key] != nil {
			changes = append(changes, checkChange{Field: old.Key, Message: old.description() + " → 已移除"})
		}
	}
	return changes
}

func checkNumber(n int) string {
	if n == 0 {
		return "无"
	}
	return fmt.Sprint(n)
}
