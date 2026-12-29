package survey

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"slices"
	"strings"
)

type predicate struct {
	Question string `json:"question,omitempty"`
	Op       string `json:"op"`
	Value    any    `json:"value,omitempty"`
}

type condition struct {
	predicate
	Rules []predicate `json:"rules,omitempty"`
}

func (c *condition) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	// Require exactly one shape, even for empty or explicitly null members.
	// Rules decode as predicates so nested groups cannot be represented.
	var in struct {
		Question optional[string]      `json:"question"`
		Op       string                `json:"op"`
		Value    optional[any]         `json:"value"`
		Rules    optional[[]predicate] `json:"rules"`
	}
	if err := json.UnmarshalDecode(dec, &in, json.RejectUnknownMembers(true)); err != nil {
		return err
	}
	if in.Op == "all" || in.Op == "any" {
		if in.Question.set || in.Value.set || !in.Rules.set {
			return invalid("请只提供一组显示条件")
		}
	} else if in.Op == "" || in.Rules.set || !in.Question.set || !in.Value.set {
		return invalid("请指定显示条件的来源、判断方式和取值")
	}
	c.predicate = predicate{Question: in.Question.value, Op: in.Op, Value: in.Value.value}
	c.Rules = in.Rules.value
	return nil
}

func (c *condition) valid(previous map[string]answerField, v2 bool) bool {
	switch c.Op {
	case "":
		return true
	case "any", "all":
		if !v2 || len(c.Rules) < 2 || len(c.Rules) > 8 {
			return false
		}
		for _, rule := range c.Rules {
			if !rule.validFor(previous[rule.Question], v2) {
				return false
			}
		}
		return true
	default:
		return c.validFor(previous[c.Question], v2)
	}
}

func (p predicate) validFor(source answerField, v2 bool) bool {
	if source.question == nil {
		return false
	}
	switch v := p.Value.(type) {
	case float64:
		return source.Type == "rating" && p.Op == "lte" && v >= 1 && v <= 5 && v == float64(int(v))
	case string:
		return p.Op == "eq" && (source.Type == "single" || source.Type == "matrix" || source.Type == "scale") && source.option(v) != nil
	case []any:
		if !v2 || p.Op != "in" || len(v) == 0 || len(v) > maxOptions+1 {
			return false
		}
		for i, raw := range v {
			id, ok := raw.(string)
			if !ok || source.option(id) == nil || slices.Contains(v[:i], raw) {
				return false
			}
		}
		return true
	}
	return false
}

func (c *condition) matches(answers map[string]string) bool {
	switch c.Op {
	case "":
		return true
	case "any", "all":
		all := c.Op == "all"
		for _, rule := range c.Rules {
			if rule.matches(answers[rule.Question]) != all {
				return !all
			}
		}
		return all
	default:
		return c.predicate.matches(answers[c.Question])
	}
}

// Each retained field is a possible local source. A non-nil option list
// restricts that source to choices still possible after earlier pages.
type localFields map[string]options

func (p predicate) onPage(local localFields, answers map[string]string) (predicate, bool) {
	available, ok := local[p.Question]
	if !ok {
		return predicate{}, p.matches(answers[p.Question])
	}
	if available != nil {
		switch p.Op {
		case "eq":
			if available.index(p.Value.(string)) < 0 {
				return predicate{}, false
			}
		case "in":
			ids := p.Value.([]any)
			removed := func(id any) bool { return available.index(id.(string)) < 0 }
			if slices.ContainsFunc(ids, removed) {
				ids = slices.DeleteFunc(slices.Clone(ids), removed)
				if len(ids) == 0 {
					return predicate{}, false
				}
				p.Value = ids
			}
		}
	}
	return p, true
}

// Earlier pages and fields pruned from this page cannot change in the client.
// Fold them to constants and leave only predicates on retained local fields.
func (c condition) onPage(local localFields, answers map[string]string) (condition, bool) {
	if c.Op == "" {
		return c, true
	}
	if len(c.Rules) == 0 {
		p, ok := c.predicate.onPage(local, answers)
		return condition{predicate: p}, ok
	}
	all := c.Op == "all"
	var remaining []predicate
	for _, rule := range c.Rules {
		p, ok := rule.onPage(local, answers)
		if p.Op != "" {
			remaining = append(remaining, p)
		} else if ok != all {
			return condition{}, !all
		}
	}
	switch len(remaining) {
	case 0:
		return condition{}, all
	case 1:
		return condition{predicate: remaining[0]}, true
	default:
		c.Rules = remaining
		return c, true
	}
}

func (p predicate) matches(answer string) bool {
	if answer == "" {
		return false
	}
	switch p.Op {
	case "eq":
		return answer == p.Value
	case "lte":
		return float64(answer[0]-'0') <= p.Value.(float64)
	case "in":
		for id := range strings.SplitSeq(answer, ",") {
			if slices.Contains(p.Value.([]any), any(id)) {
				return true
			}
		}
	}
	return false
}
