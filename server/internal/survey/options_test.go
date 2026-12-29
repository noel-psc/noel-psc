package survey

import (
	"fmt"
	"strings"
	"testing"
)

func TestChoiceLimitsAndFrozenOrder(t *testing.T) {
	var choices options
	var selected []any
	var order []string
	prefix := strings.Repeat("𠮷", 238)
	for i := range 30 {
		id := fmt.Sprintf("option_%02d", 30-i)
		choices = append(choices, option{ID: id, Title: new(fmt.Sprintf("%s%02d", prefix, i))})
		order = append(order, id)
		selected = append(selected, fmt.Sprintf("option_%02d", i+1))
	}
	if err := choices.validate(1, true); err != nil {
		t.Fatal(err)
	}
	if got, ok := choices.selection(selected); !ok || got != strings.Join(order, ",") {
		t.Fatalf("lost the published selection order: %q", got)
	}
	if choices[:1].validate(1, false) == nil || append(choices, option{ID: "extra", Title: new("更多")}).validate(1, false) == nil {
		t.Fatal("draft accepted fewer than 2 or more than 30 choices")
	}
	choices[0].Title = new(strings.Repeat("𠮷", 241))
	if choices.validate(1, false) == nil {
		t.Fatal("draft accepted an overlong option label")
	}
}
