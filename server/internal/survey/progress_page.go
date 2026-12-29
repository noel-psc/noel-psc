package survey

import (
	"strings"

	"github.com/noel-psc/noel-psc/server/internal/store"
)

type surveyStep struct {
	Revision       int64          `json:"revision"`
	PageIndex      int64          `json:"pageIndex"`
	Page           page           `json:"page"`
	Answers        map[string]any `json:"answers"`
	CanBack        bool           `json:"canBack"`
	ConfirmDisplay bool           `json:"confirmDisplay,omitempty"`
	QuoteTitles    []string       `json:"quoteTitles,omitempty"`
}

func (d definition) canBack(index int64) bool {
	return index > 0 && !d.Pages[index-1].LockAfter.value
}

func (p page) hasAssignment() bool {
	for i := range p.Questions {
		if p.Questions[i].Alternative.set {
			return true
		}
	}
	return false
}

func (d definition) quoteTitles() []string {
	var titles []string
	for _, p := range d.Pages {
		for i := range p.Questions {
			if q := &p.Questions[i]; q.Quote.value {
				title := *q.Title
				if q.Label.value != "" {
					title = q.Label.value + " " + title
				}
				titles = append(titles, title)
			}
		}
	}
	return titles
}

// Only share options that need no redaction, condition folding or per-step image tickets.
func (o options) onPage(local localFields, answers map[string]string) options {
	for i := range o {
		if !o[i].Image.set && !o[i].Code.set && o[i].When.Op == "" {
			continue
		}
		kept := make(options, i, len(o))
		copy(kept, o[:i])
		for _, opt := range o[i:] {
			if rule, ok := opt.When.onPage(local, answers); ok {
				opt.When = rule
				opt.Code = optional[int]{}
				kept = append(kept, opt)
			}
		}
		return kept
	}
	return o
}

func (d definition) step(a store.SurveyAttempt, answers map[string]string) surveyStep {
	src := d.Pages[a.PageIndex]
	step := surveyStep{
		Revision:  a.Revision,
		PageIndex: a.PageIndex,
		Page:      page{Title: src.Title, LockAfter: src.LockAfter, Questions: make([]question, 0, len(src.Questions))},
		Answers:   make(map[string]any),
		CanBack:   d.canBack(a.PageIndex),
	}
	if int(a.PageIndex) == len(d.Pages)-1 {
		step.QuoteTitles = d.quoteTitles()
	}
	local := make(localFields)
	for _, item := range src.Questions {
		when, visible := item.When.onPage(local, answers)
		if !visible {
			continue
		}
		item.When = when
		if len(item.Rows) > 0 {
			kept := make(rows, 0, len(item.Rows))
			for _, row := range item.Rows {
				if rule, ok := row.When.onPage(local, answers); ok {
					row.When = rule
					row.Special.value.Code = optional[int]{}
					kept = append(kept, row)
				}
			}
			if len(kept) == 0 {
				continue
			}
			item.Rows = kept
		}
		var restricted options
		if len(item.Options) > 0 {
			kept := item.Options.onPage(local, answers)
			if len(kept) == 0 {
				continue
			}
			if len(kept) < len(item.Options) {
				restricted = kept
			}
			item.Options = kept
		}
		for j := range item.fieldCount() {
			key := item.field(j).key
			local[key] = restricted
			if value := answers[key]; value != "" {
				if item.Type == "multiple" || item.Type == "matrix_multiple" {
					step.Answers[key] = strings.Split(value, ",")
				} else {
					step.Answers[key] = value
				}
			}
		}
		if item.Alternative.set {
			item.Body, item.BodyMarks, item.Image = item.materialContent(a.Variant)
			item.Alternative = optional[string]{}
			item.AlternativeMarks = nil
			item.AlternativeImage = optional[illustration]{}
			step.ConfirmDisplay = a.ShownAt == 0
		}
		item.Quote = optional[bool]{}
		item.Correct = optional[string]{}
		step.Page.Questions = append(step.Page.Questions, item)
	}
	return step
}
