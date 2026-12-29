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
	maxOptions       = 30
	maxFields        = 200
	maxPages         = 12
	maxOptionTitle   = 240
	maxQuestionTitle = 600
	maxQuestionLabel = 24
	studyFormat      = "noel-survey/3"
)

var (
	keyPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	idPattern  = regexp.MustCompile(`^[a-z][a-z0-9_]{0,63}$`)
)

type definition struct {
	Format     string                `json:"format"`
	Title      *string               `json:"title"`
	Pages      []page                `json:"pages"`
	Dimensions optional[[]dimension] `json:"dimensions,omitzero"`
	English    optional[edition]     `json:"english,omitzero"`
	Appearance optional[*appearance] `json:"appearance,omitzero"`
}

type edition struct {
	Title      *string               `json:"title"`
	Pages      []page                `json:"pages"`
	Dimensions optional[[]dimension] `json:"dimensions,omitzero"`
}

type page struct {
	Title     *string        `json:"title"`
	Questions []question     `json:"questions"`
	LockAfter optional[bool] `json:"lockAfter,omitzero"`
}

type question struct {
	ID               string                 `json:"id"`
	Type             string                 `json:"type"`
	Title            *string                `json:"title"`
	Marks            marks                  `json:"marks,omitzero"`
	Image            optional[illustration] `json:"image,omitzero"`
	Label            optional[string]       `json:"label,omitzero"`
	Required         *bool                  `json:"required"`
	Options          options                `json:"options,omitempty"`
	Rows             rows                   `json:"rows,omitempty"`
	MaxSelections    optional[int]          `json:"maxSelections,omitzero"`
	Body             optional[string]       `json:"body,omitzero"`
	BodyMarks        marks                  `json:"bodyMarks,omitzero"`
	When             condition              `json:"when,omitzero"`
	Alternative      optional[string]       `json:"alternative,omitzero"`
	AlternativeMarks marks                  `json:"alternativeMarks,omitzero"`
	AlternativeImage optional[illustration] `json:"alternativeImage,omitzero"`
	Correct          optional[string]       `json:"correct,omitzero"`
	Reverse          optional[bool]         `json:"reverse,omitzero"`
	Quote            optional[bool]         `json:"quote,omitzero"`
	ShuffleGroup     optional[string]       `json:"shuffleGroup,omitzero"`
	ShuffleOptions   optional[[]string]     `json:"shuffleOptions,omitzero"`
}

type options []option

type option struct {
	ID        string                 `json:"id"`
	Title     *string                `json:"title"`
	Marks     marks                  `json:"marks,omitzero"`
	Image     optional[illustration] `json:"image,omitzero"`
	When      condition              `json:"when,omitzero"`
	Exclusive optional[bool]         `json:"exclusive,omitzero"`
	Code      optional[int]          `json:"code,omitzero"`
}

type rows []row

type row struct {
	ID       string                 `json:"id"`
	Title    *string                `json:"title"`
	Marks    marks                  `json:"marks,omitzero"`
	Image    optional[illustration] `json:"image,omitzero"`
	Required optional[bool]         `json:"required,omitzero"`
	When     condition              `json:"when,omitzero"`
	Special  optional[option]       `json:"special,omitzero"`
	Reverse  optional[bool]         `json:"reverse,omitzero"`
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
		if !validTitle(opt.Title, maxOptionTitle, publish) {
			return invalid(fmt.Sprintf("第 %d 题第 %d 个选项需要 1 至 %d 字", number, j+1, maxOptionTitle))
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
		if q.Type == "matrix_multiple" || s.Exclusive.set || s.When.Op != "" || !idPattern.MatchString(s.ID) ||
			q.Options.index(s.ID) >= 0 || !validTitle(s.Title, maxOptionTitle, publish) {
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
	if !validTitle(q.Title, maxQuestionTitle, publish) {
		return invalid(fmt.Sprintf("第 %d 题需要 1 至 %d 字的题干", number, maxQuestionTitle))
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
		if *q.Required || !q.Body.set || !validBody(q.Body.value, publish) {
			return invalid(fmt.Sprintf("第 %d 项阅读材料不能设为必答，正文需要 1 至 8000 字，仅用换行符分行", number))
		}
	default:
		return invalid(fmt.Sprintf("第 %d 题的题型无效", number))
	}
	return nil
}

func validBody(body string, publish bool) bool {
	return validTitle(&body, 8000, publish) && !strings.ContainsAny(body, "\r\v\f\u0085\u2028\u2029")
}

func (d *definition) useEnglish() {
	en := &d.English.value
	d.Title, d.Pages, d.Dimensions = en.Title, en.Pages, en.Dimensions
}

func (d definition) forLanguage(language string) (definition, error) {
	if language == "en" && d.English.set {
		d.useEnglish()
	} else if language != "zh" {
		return definition{}, invalid("这份问卷没有所选语言的入口")
	}
	d.English = optional[edition]{}
	d.Appearance = d.Appearance.value.forLanguage(language)
	return d, nil
}

func (d definition) questions() []question {
	if len(d.Pages) == 1 {
		return d.Pages[0].Questions
	}
	count := 0
	for _, p := range d.Pages {
		count += len(p.Questions)
	}
	items := make([]question, 0, count)
	for _, p := range d.Pages {
		items = append(items, p.Questions...)
	}
	return items
}

func (o option) validCode(enabled bool) bool {
	return !o.Code.set || enabled && (o.Code.value == 96 || o.Code.value == 97)
}

func (q *question) validateStudy(study, publish bool, previous map[string]answerField) error {
	if q.ShuffleGroup.set && (!study || q.Type == "material" || !idPattern.MatchString(q.ShuffleGroup.value)) {
		return invalid("随机组仅用于第 3 版的作答题，请核对组标识")
	}
	if q.ShuffleOptions.set {
		ids := q.ShuffleOptions.value
		if !study || q.Type != "single" && q.Type != "multiple" || len(ids) < 2 || len(ids) > len(q.Options) {
			return invalid("随机选项仅用于第 3 版单选或多选题，至少选择两个普通选项")
		}
		var seen [maxOptions]bool
		for _, id := range ids {
			i := q.Options.index(id)
			if i < 0 || seen[i] || q.Options[i].Exclusive.value || q.Options[i].Code.set {
				return invalid("随机选项必须属于本题且不能重复，互斥项和带分析码的选项须保留原位")
			}
			seen[i] = true
		}
	}
	if q.BodyMarks != nil && !q.Body.set || !q.Alternative.set && (q.AlternativeMarks != nil || q.AlternativeImage.set) {
		return invalid("请先填写对应的材料正文，再设置正文样式或第二份插图")
	}
	if !q.Marks.fit(*q.Title, study) || !q.BodyMarks.fit(q.Body.value, study) || !q.AlternativeMarks.fit(q.Alternative.value, study) {
		return invalid("文字样式仅用于第 3 版问卷，范围不能超出题干或对应的正文")
	}
	if q.Label.set {
		label := q.Label.value
		if !study || q.Type == "material" {
			return invalid("原卷题号只能用于第 3 版问卷的作答题")
		}
		if !validSingleLine(label, maxQuestionLabel) {
			return invalid(fmt.Sprintf("原卷题号需要 1 至 %d 字，不能换行或在首尾留空白", maxQuestionLabel))
		}
	}
	if q.Alternative.set && (!study || q.Type != "material" || q.When.Op != "" || !validBody(q.Alternative.value, publish) ||
		publish && strings.TrimSpace(q.Body.value) == strings.TrimSpace(q.Alternative.value)) {
		return invalid("第二份正文只用于无条件展示的研究材料，两份正文须不同")
	}
	if q.Quote.set && (!study || !q.Quote.value || q.Type != "short" && q.Type != "long") {
		return invalid("只有研究卷的文字题可以列入摘引范围")
	}
	if q.Reverse.set && (!study || !q.Reverse.value || q.Type != "rating") {
		return invalid("题目反向计分仅用于第 3 版评分题，量表请逐行设置")
	}
	if q.Correct.set {
		i := q.Options.index(q.Correct.value)
		if !study || q.Type != "single" || !*q.Required || q.When.Op != "" || i < 0 || q.Options[i].Code.set {
			return invalid("正确选项须属于无条件展示的必答单选题，不能带特殊分析码")
		}
	}
	for i := range q.Options {
		opt := &q.Options[i]
		if !opt.Marks.fit(*opt.Title, study) {
			return invalid(fmt.Sprintf("第 %d 个选项的文字样式需要第 3 版问卷，范围不能超出选项文字", i+1))
		}
		if opt.When.Op != "" {
			if !study || q.Type != "single" || q.Correct.set {
				return invalid("选项显示条件只用于第 3 版问卷的非计分单选题")
			}
			if !opt.When.valid(previous, true) {
				return invalid(fmt.Sprintf("第 %d 个选项的显示条件无效，请检查前面的作答项", i+1))
			}
		}
		if !opt.validCode(study && (q.Type == "single" || q.Type == "matrix")) {
			return invalid("普通选项仅在研究卷的单选题或单选矩阵中可标为 96 或 97")
		}
	}
	for i := range q.Rows {
		r := &q.Rows[i]
		if !r.Marks.fit(*r.Title, study) || r.Special.set && !r.Special.value.Marks.fit(*r.Special.value.Title, study) {
			return invalid(fmt.Sprintf("第 %d 行的文字样式需要第 3 版问卷，范围不能超出行标题或特殊选项文字", i+1))
		}
		if r.Reverse.set && (!study || !r.Reverse.value || q.Type != "scale") {
			return invalid(fmt.Sprintf("第 %d 行的反向计分仅用于第 3 版量表行", i+1))
		}
		if !r.Special.value.validCode(study) {
			return invalid("行特殊选项只可在研究卷中标为 96 或 97")
		}
	}
	return nil
}

// Each edition has its own namespace. Earlier pages can be condition sources,
// but neither matching page numbers nor translated text imply a shared field.
func (d definition) validate(publish bool) error {
	study := d.Format == studyFormat
	if !study && (d.Format != "noel-survey/1" && d.Format != "noel-survey/2" || d.English.set) {
		return invalid("请使用支持的问卷版本，双语问卷需要第 3 版")
	}
	if d.Appearance.set {
		if !study {
			return invalid("填写外观需要第 3 版问卷")
		}
		if err := d.Appearance.value.validate(d.English.set); err != nil {
			return err
		}
	}
	if err := d.validateEdition(publish); err != nil {
		return err
	}
	if d.English.set {
		// Keep both cover IDs in scope while validating the English illustrations.
		d.useEnglish()
		if err := d.validateEdition(publish); err != nil {
			return invalid("英文版：" + err.Error())
		}
	}
	return nil
}

func (d definition) validateEdition(publish bool) error {
	study := d.Format == studyFormat
	if len(d.Pages) < 1 || len(d.Pages) > maxPages || !study && len(d.Pages) != 1 {
		return invalid("普通问卷限 1 页，研究卷每个语言版本可有 1 至 12 页")
	}
	if !validTitle(d.Title, 100, publish) {
		return invalid("请填写不超过 100 字的问卷标题")
	}
	ids := make(map[string]bool)
	previous := make(map[string]answerField)
	allocated := false
	images := 0
	groups := make(map[string]groupBounds)
	for index, p := range d.Pages {
		segment := len(ids) + 1
		if !validTitle(p.Title, 100, publish) || p.Questions == nil || publish && len(p.Questions) == 0 {
			return invalid(fmt.Sprintf("请核对第 %d 页，页名最多 100 字，发布时不能留空页", index+1))
		}
		if p.LockAfter.set && (!study || !p.LockAfter.value || index == len(d.Pages)-1) {
			return invalid("锁答点只能设在研究卷的非末页")
		}
		if len(ids)+len(p.Questions) > 40 {
			return invalid("每版题目和材料合计最多 40 项")
		}
		for i := range p.Questions {
			item := &p.Questions[i]
			number := len(ids) + 1
			if !idPattern.MatchString(item.ID) || ids[item.ID] || item.Required == nil {
				return invalid(fmt.Sprintf("第 %d 项的标识或必答设置无效或重复", number))
			}
			ids[item.ID] = true
			if err := item.validate(number, publish, d.Format != "noel-survey/1", previous); err != nil {
				return err
			}
			if err := item.validateStudy(study, publish, previous); err != nil {
				return invalid(fmt.Sprintf("第 %d 项：%s", number, err))
			}
			if item.Type == "material" {
				segment = number + 1
			}
			if group := item.ShuffleGroup.value; group != "" {
				bounds, found := groups[group]
				if !found {
					bounds.first = number
				} else if bounds.first < segment {
					return invalid(fmt.Sprintf("第 %d 项与第 %d 项的随机组不能跨页或跨过阅读材料", bounds.first, number))
				}
				bounds.last = number
				groups[group] = bounds
			}
			if item.Alternative.set {
				if allocated || publish && index == 0 {
					return invalid("每版最多一处随机分配材料，请放在第二页或之后")
				}
				allocated = true
			}
			// A row cannot depend on a sibling in this same block.
			for j := range item.fieldCount() {
				f := item.field(j)
				previous[f.key] = f
			}
		}
		if err := p.visitImages(func(img *illustration) error {
			if !study {
				return invalid("插图需要第 3 版问卷")
			}
			images++
			if images > 40 {
				return invalid("每个语言版本最多插入 40 处图片，重复使用也计入次数")
			}
			if err := img.validate(); err != nil {
				return err
			}
			if a := d.Appearance.value; a != nil && (img.ID == a.Cover.value.ID || img.ID == a.EnglishCover.value.ID) {
				return invalid("正文插图不能与任一语言的封面使用同一张图片")
			}
			return nil
		}); err != nil {
			return invalid(fmt.Sprintf("第 %d 页：%s", index+1, err))
		}
	}
	if len(previous) > maxFields || publish && len(previous) == 0 {
		return invalid("每版最多有 200 个作答项，发布时至少有一个作答项")
	}
	if d.Dimensions.set {
		if err := d.validateDimensions(previous); err != nil {
			return err
		}
	}
	if len(groups) != 0 {
		return d.validateGroupDependencies(groups)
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
