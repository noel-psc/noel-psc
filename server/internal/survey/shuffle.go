package survey

import (
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"math/big"
	"slices"
	"strings"
)

// Positions count every block in an edition, including materials. A source
// must precede its consumer even if both draw the least favorable slot.
type groupBounds struct{ first, last int }

func (d definition) validateGroupDependencies(groups map[string]groupBounds) error {
	latest := make(map[string]int)
	number := 0
	for _, p := range d.Pages {
		for i := range p.Questions {
			q := &p.Questions[i]
			number++
			first, last := number, number
			if bounds, ok := groups[q.ShuffleGroup.value]; ok {
				first, last = bounds.first, bounds.last
				if first == last {
					return invalid(fmt.Sprintf("第 %d 项所在的随机组至少需要两道题", number))
				}
			}
			check := func(c *condition) error {
				if c.Op == "" {
					return nil
				}
				rules := c.Rules
				if len(rules) == 0 {
					rules = []predicate{c.predicate}
				}
				for _, rule := range rules {
					id, _, _ := strings.Cut(rule.Question, ".")
					if latest[id] >= first {
						return invalid(fmt.Sprintf("第 %d 项最早排在第 %d 位，条件来源 %s 最晚排在第 %d 位，请调整随机组，让来源始终排在前面", number, first, rule.Question, latest[id]))
					}
				}
				return nil
			}
			if err := check(&q.When); err != nil {
				return err
			}
			for j := range q.Rows {
				if err := check(&q.Rows[j].When); err != nil {
					return err
				}
			}
			for j := range q.Options {
				if err := check(&q.Options[j].When); err != nil {
					return err
				}
			}
			latest[q.ID] = last
		}
	}
	return nil
}

// During progress, positions index the frozen edition. On submission only
// the stable IDs on the final path survive, in the same display order.
type surveyOrder[T int | string] struct {
	Pages   [][]T          `json:"pages"`
	Options map[string][]T `json:"options"`
}

func (o surveyOrder[T]) encode() (string, error) {
	if o.Pages == nil {
		return "", nil
	}
	raw, err := json.Marshal(o)
	return string(raw), err
}

func (d definition) hasShuffle() bool {
	for _, p := range d.Pages {
		for i := range p.Questions {
			q := &p.Questions[i]
			if q.ShuffleGroup.set || q.ShuffleOptions.set {
				return true
			}
		}
	}
	return false
}

func originalOrder(n int) []int {
	indices := make([]int, n)
	for i := range indices {
		indices[i] = i
	}
	return indices
}

func shuffleSlots(src io.Reader, indices, slots []int) error {
	for i := len(slots) - 1; i > 0; i-- {
		n, err := rand.Int(src, big.NewInt(int64(i+1)))
		if err != nil {
			return err
		}
		a, b := slots[i], slots[n.Int64()]
		indices[a], indices[b] = indices[b], indices[a]
	}
	return nil
}

func (d definition) drawOrder(src io.Reader) (surveyOrder[int], error) {
	var order surveyOrder[int]
	if !d.hasShuffle() {
		return order, nil
	}
	order.Pages = make([][]int, len(d.Pages))
	order.Options = make(map[string][]int)
	for index, p := range d.Pages {
		order.Pages[index] = originalOrder(len(p.Questions))
		groups := make(map[string][]int)
		for i := range p.Questions {
			q := &p.Questions[i]
			if group := q.ShuffleGroup.value; group != "" {
				groups[group] = append(groups[group], i)
			}
			if !q.ShuffleOptions.set {
				continue
			}
			var slots [maxOptions]int
			n := 0
			for j := range q.Options {
				if slices.Contains(q.ShuffleOptions.value, q.Options[j].ID) {
					slots[n] = j
					n++
				}
			}
			indices := originalOrder(len(q.Options))
			if err := shuffleSlots(src, indices, slots[:n]); err != nil {
				return surveyOrder[int]{}, err
			}
			order.Options[q.ID] = indices
		}
		for _, slots := range groups {
			if err := shuffleSlots(src, order.Pages[index], slots); err != nil {
				return surveyOrder[int]{}, err
			}
		}
	}
	return order, nil
}

// Submission has just recomputed the applicable fields, including blanks.
// A grid with no applicable rows contributes no block to the final path.
func (q *question) onFinalPath(answers map[string]string) bool {
	if q.Type == "material" {
		return q.When.matches(answers)
	}
	for i := range q.fieldCount() {
		if _, ok := answers[q.field(i).key]; ok {
			return true
		}
	}
	return false
}

func (d definition) finalOrder(order surveyOrder[int], answers map[string]string) surveyOrder[string] {
	var final surveyOrder[string]
	if order.Pages == nil {
		return final
	}
	final.Pages = make([][]string, len(order.Pages))
	final.Options = make(map[string][]string, len(order.Options))
	for index, slots := range order.Pages {
		visible := make([]string, 0, len(slots))
		for _, i := range slots {
			q := &d.Pages[index].Questions[i]
			if !q.onFinalPath(answers) {
				continue
			}
			visible = append(visible, q.ID)
			if choices := order.Options[q.ID]; choices != nil {
				ids := make([]string, 0, len(choices))
				for _, j := range choices {
					if opt := &q.Options[j]; opt.When.matches(answers) {
						ids = append(ids, opt.ID)
					}
				}
				final.Options[q.ID] = ids
			}
		}
		final.Pages[index] = visible
	}
	return final
}
