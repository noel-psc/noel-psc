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
	DisplayAt      string         `json:"displayAt,omitempty"`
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

func (d definition) hasQuote() bool {
	for _, p := range d.Pages {
		for i := range p.Questions {
			if p.Questions[i].Quote.value {
				return true
			}
		}
	}
	return false
}

func (q *question) quoteTitle() string {
	if q.Label.value != "" {
		return q.Label.value + " " + *q.Title
	}
	return *q.Title
}

// Only share options that need no redaction, condition folding or per-step image tickets.
func (o options) onPage(local localFields, answers map[string]string, order []int) options {
	prefix := 0
	if order == nil {
		for prefix < len(o) && !o[prefix].Image.set && !o[prefix].Code.set && o[prefix].When.Op == "" {
			prefix++
		}
		if prefix == len(o) {
			return o
		}
	}
	kept := make(options, prefix, len(o))
	copy(kept, o[:prefix])
	for i := prefix; i < len(o); i++ {
		j := i
		if order != nil {
			j = order[i]
		}
		opt := o[j]
		if rule, ok := opt.When.onPage(local, answers); ok {
			opt.When = rule
			opt.Code = optional[int]{}
			kept = append(kept, opt)
		}
	}
	return kept
}

func (d definition) step(a store.SurveyAttempt, answers map[string]string, order surveyOrder[int]) surveyStep {
	src := d.Pages[a.PageIndex]
	step := surveyStep{
		Revision:  a.Revision,
		PageIndex: a.PageIndex,
		Page:      page{Title: src.Title, LockAfter: src.LockAfter, Questions: make([]question, 0, len(src.Questions))},
		Answers:   make(map[string]any),
		CanBack:   d.canBack(a.PageIndex),
	}
	at := func(page, slot int) *question {
		if order.Pages != nil {
			slot = order.Pages[page][slot]
		}
		return &d.Pages[page].Questions[slot]
	}
	last := int(a.PageIndex) == len(d.Pages)-1
	if last {
		for i, p := range d.Pages[:a.PageIndex] {
			for j := range p.Questions {
				if q := at(i, j); q.Quote.value && q.When.matches(answers) {
					step.QuoteTitles = append(step.QuoteTitles, q.quoteTitle())
				}
			}
		}
	}
	local := make(localFields)
	for i := range src.Questions {
		item := *at(int(a.PageIndex), i)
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
					row.Reverse = optional[bool]{}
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
			kept := item.Options.onPage(local, answers, order.Options[item.ID])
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
			if step.ConfirmDisplay && d.focused() {
				step.DisplayAt = item.ID
			}
		}
		if last && item.Quote.value {
			step.QuoteTitles = append(step.QuoteTitles, item.quoteTitle())
		}
		item.ShuffleGroup = optional[string]{}
		item.ShuffleOptions = optional[[]string]{}
		item.Quote = optional[bool]{}
		item.Correct = optional[string]{}
		item.Reverse = optional[bool]{}
		step.Page.Questions = append(step.Page.Questions, item)
	}
	return step
}
