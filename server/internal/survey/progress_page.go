package survey

import (
	"slices"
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
				titles = append(titles, *q.Title)
			}
		}
	}
	return titles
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
	local := make(map[string]bool)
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
		for j := range item.fieldCount() {
			key := item.field(j).key
			local[key] = true
			if value := answers[key]; value != "" {
				if item.Type == "multiple" || item.Type == "matrix_multiple" {
					step.Answers[key] = strings.Split(value, ",")
				} else {
					step.Answers[key] = value
				}
			}
		}
		if item.Alternative.set {
			if a.Variant == "B" {
				item.Body = item.Alternative
			}
			item.Alternative = optional[string]{}
			step.ConfirmDisplay = a.ShownAt == 0
		}
		item.Quote = optional[bool]{}
		item.Correct = optional[string]{}
		for i := range item.Options {
			if item.Options[i].Code.set {
				item.Options = slices.Clone(item.Options)
				for j := i; j < len(item.Options); j++ {
					item.Options[j].Code = optional[int]{}
				}
				break
			}
		}
		step.Page.Questions = append(step.Page.Questions, item)
	}
	return step
}
