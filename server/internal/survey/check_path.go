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
	Items      []checkItem      `json:"items"`
	Dimensions []checkDimension `json:"dimensions,omitempty"`
}

// Keep the observations in reading order, but match them only by stable key.
// The original selections belong to the request, never to this snapshot.
type checkItem struct {
	Key         string `json:"key"`
	State       string `json:"state"`
	Type        string `json:"type,omitempty"`
	Required    bool   `json:"required,omitempty"`
	OptionsHash string `json:"optionsHash,omitempty"`
	GroupHash   string `json:"groupHash,omitempty"`
	SlotsHash   string `json:"slotsHash,omitempty"`
	Special     string `json:"special,omitempty"`
	Code        int    `json:"code,omitempty"`
	Scale       int    `json:"scale,omitempty"`
	Reverse     bool   `json:"reverse,omitempty"`
	LevelsHash  string `json:"levelsHash,omitempty"`
	ItemScore   int    `json:"itemScore,omitempty"`
	Score       *int   `json:"score,omitempty"`
	LockAfter   int    `json:"lockAfter,omitempty"`
	BodyHash    string `json:"bodyHash,omitempty"`
	ContentHash string `json:"contentHash,omitempty"`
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

// Keep plain paths byte-compatible with stored checks. Bind each illustration
// and styled text to its location, retaining only a digest of what was shown.
func checkContent(previous, location, text string, styles marks, image optional[illustration]) string {
	if len(styles) == 0 && !image.set {
		return previous
	}
	var b strings.Builder
	fmt.Fprintf(&b, "%s:%s:%q", previous, location, text)
	for _, m := range styles {
		fmt.Fprintf(&b, ":%d:%d:%s", m.Start, m.End, m.Style)
	}
	if image.set {
		img := &image.value
		fmt.Fprintf(&b, ":%s:%q:%q", img.ID, img.Alt, img.Caption.value)
	}
	return httpx.HashToken(b.String())
}

func (q *question) checkQuestion(answers map[string]string) (optionsHash, contentHash string) {
	contentHash = checkContent("", "question.title", *q.Title, q.Marks, q.Image)
	if len(q.Options) == 0 {
		return "", contentHash
	}
	var available [maxOptions]*option
	n := 0
	for i := range q.Options {
		if opt := &q.Options[i]; opt.When.matches(answers) {
			available[n] = opt
			n++
		}
	}
	slices.SortFunc(available[:n], func(a, b *option) int { return strings.Compare(a.ID, b.ID) })
	var ids strings.Builder
	for i, opt := range available[:n] {
		if i > 0 {
			ids.WriteByte(',')
		}
		ids.WriteString(opt.ID)
		// Option IDs cannot contain a dot, unlike the other locations.
		contentHash = checkContent(contentHash, opt.ID, *opt.Title, opt.Marks, opt.Image)
	}
	return httpx.HashToken(ids.String()), contentHash
}

// Compare eligible slots in the frozen edition, never a trial's draw. The
// order in which the author selected options is immaterial to the rule.
func (q *question) checkShuffle(page, slot int) (groupHash, slotsHash string) {
	if q.ShuffleGroup.set {
		groupHash = httpx.HashToken(fmt.Sprintf("%d:%d:%s", page, slot, q.ShuffleGroup.value))
	}
	if q.ShuffleOptions.set {
		var slots strings.Builder
		for i := range q.Options {
			if id := q.Options[i].ID; slices.Contains(q.ShuffleOptions.value, id) {
				fmt.Fprintf(&slots, "%d:%s,", i, id)
			}
		}
		slotsHash = httpx.HashToken(slots.String())
	}
	return groupHash, slotsHash
}

func (q *question) checkMaterial(visible bool, variant string) checkItem {
	if !visible {
		return checkItem{Key: q.ID, State: "skipped"}
	}
	item := checkItem{Key: q.ID, Type: q.Type, State: "shown", Assigned: q.Alternative.set}
	if !item.Assigned || variant != "" {
		body, styles, image := q.materialContent(variant)
		item.BodyHash = httpx.HashToken(body.value)
		item.ContentHash = checkContent("", "material.title", *q.Title, q.Marks, optional[illustration]{})
		item.ContentHash = checkContent(item.ContentHash, "material.body", "", styles, image)
	}
	return item
}

func (f answerField) checkItem(number int, optionsHash, contentHash string, input map[string]any, answers map[string]string) (checkItem, error) {
	item := checkItem{Key: f.key, Type: f.Type, Required: f.required(), OptionsHash: optionsHash, ContentHash: contentHash}
	if r := f.row; r != nil {
		item.ContentHash = checkContent(item.ContentHash, "row.title", *r.Title, r.Marks, r.Image)
	}
	if special := f.special(); special != nil {
		item.Special = special.ID
		item.ContentHash = checkContent(item.ContentHash, "row.special", *special.Title, special.Marks, special.Image)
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
	scoring := d.Dimensions.set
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
			var optionsHash, contentHash string
			if visible {
				optionsHash, contentHash = q.checkQuestion(answers)
			}
			start := len(items)
			for j := range q.fieldCount() {
				f := q.field(j)
				scoring = scoring || f.reversed()
				if !visible || f.row != nil && !f.row.When.matches(answers) {
					item := checkItem{Key: f.key, State: "skipped"}
					if q.Type == "single" && q.When.matches(answers) {
						item.State = "unavailable"
					}
					items = append(items, item)
					continue
				}
				item, err := f.checkItem(number, optionsHash, contentHash, input, answers)
				if issue == nil {
					issue = err
				}
				items = append(items, item)
			}
			if q.ShuffleGroup.set || q.ShuffleOptions.set {
				group, slots := q.checkShuffle(pageIndex, i)
				for j := start; j < len(items); j++ {
					items[j].GroupHash, items[j].SlotsHash = group, slots
				}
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
	path := checkExpectation{Items: items}
	if scoring {
		path.captureScoring(d, answers)
	}
	return path, issue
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
			} else if item.Reverse {
				add("新增反向计分项，" + item.description())
			} else if item.Type != "" {
				add("新增作答项，" + item.description())
			}
			continue
		}
		delete(prior, item.Key)
		if old.Reverse != item.Reverse {
			if item.Reverse {
				add("已改为反向计分")
			} else {
				add("已取消反向计分")
			}
		}
		if old.LevelsHash != "" && item.LevelsHash != "" && old.LevelsHash != item.LevelsHash {
			add("计分量程或普通列序已改变")
		}
		if old.ItemScore != item.ItemScore && old.ItemScore != 0 && item.ItemScore != 0 {
			add(fmt.Sprintf("题项分由 %d 分改为 %d 分", old.ItemScore, item.ItemScore))
		}
		if old.GroupHash != item.GroupHash {
			add("随机题序设置已改变")
		}
		if old.SlotsHash != item.SlotsHash {
			add("随机选项设置已改变")
		}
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
			} else if old.ContentHash != item.ContentHash {
				add("本次阅读的材料插图或文字样式已改变")
			}
			continue
		}
		if old.ContentHash != item.ContentHash {
			add("题目、行或选项的图文已改变")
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
		if (old.Type != "" || old.Reverse) && prior[old.Key] != nil {
			changes = append(changes, checkChange{Field: old.Key, Message: old.description() + " → 已移除"})
		}
	}
	if len(current.Dimensions) != 0 || len(expected.Dimensions) != 0 {
		changes = append(changes, compareDimensions(d.Dimensions.value, current.Dimensions, expected.Dimensions)...)
	}
	return changes
}

func checkNumber(n int) string {
	if n == 0 {
		return "无"
	}
	return fmt.Sprint(n)
}
