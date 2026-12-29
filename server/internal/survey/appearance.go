package survey

// Only these settings are shared by both editions and safe to send unchanged.
type surveyStyle struct {
	Design   optional[string] `json:"design,omitzero"`
	Palette  optional[string] `json:"palette,omitzero"`
	Font     optional[string] `json:"font,omitzero"`
	Progress optional[string] `json:"progress,omitzero"`
	Layout   optional[string] `json:"layout,omitzero"`
}

type appearance struct {
	surveyStyle
	Cover        optional[illustration] `json:"cover,omitzero"`
	EnglishCover optional[illustration] `json:"englishCover,omitzero"`
}

func (a *appearance) visitCovers(visit func(string, *illustration) error) error {
	if a == nil {
		return nil
	}
	if a.Cover.set {
		if err := visit("zh", &a.Cover.value); err != nil {
			return err
		}
	}
	if a.EnglishCover.set {
		return visit("en", &a.EnglishCover.value)
	}
	return nil
}

func (a *appearance) validate(english bool) error {
	if !a.Cover.set && !a.EnglishCover.set && a.surveyStyle == (surveyStyle{}) {
		return invalid("未设置填写外观时请省略该字段")
	}
	if a.Design.set && a.Design.value != "album" && a.Design.value != "walk" && a.Design.value != "letter" {
		return invalid("请选择选片、漫步或回信版式，标准版式请省略 design")
	}
	if a.Palette.set && a.Palette.value != "cyanotype" && a.Palette.value != "letter" {
		return invalid("请选择蓝晒或信笺色板")
	}
	if a.Font.set && a.Font.value != "serif" {
		return invalid("标题字体仅可指定宋体")
	}
	if a.Progress.set && a.Progress.value != "bar" && a.Progress.value != "hidden" {
		return invalid("填写进度仅可指定进度线或隐藏已答数")
	}
	if a.Layout.set && a.Layout.value != "focus" {
		return invalid("逐题填写请指定 focus，连续填写时省略 layout")
	}
	if a.EnglishCover.set && !english {
		return invalid("请先添加英文版，再设置英文版封面")
	}
	return a.visitCovers(func(language string, img *illustration) error {
		if err := img.validate(); err != nil {
			if language == "en" {
				return invalid("英文版封面：" + err.Error())
			}
			return invalid("封面：" + err.Error())
		}
		return nil
	})
}

// A selected edition only carries its own cover, under the same field in
// either language. A translation never falls back to the other cover.
func (a *appearance) forLanguage(language string) optional[*appearance] {
	if a == nil {
		return optional[*appearance]{}
	}
	if !a.EnglishCover.set && (language == "zh" || !a.Cover.set) {
		return optional[*appearance]{set: true, value: a}
	}
	cover := a.Cover
	if language == "en" {
		cover = a.EnglishCover
	}
	if !cover.set && a.surveyStyle == (surveyStyle{}) {
		return optional[*appearance]{}
	}
	return optional[*appearance]{set: true, value: &appearance{surveyStyle: a.surveyStyle, Cover: cover}}
}
