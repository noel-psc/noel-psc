package survey

import (
	"fmt"
	"slices"
	"strings"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
)

type checkDimension struct {
	ID          string         `json:"id"`
	Method      string         `json:"method"`
	Minimum     int            `json:"minimum"`
	MembersHash string         `json:"membersHash"`
	Result      dimensionScore `json:"result"`
}

// The rule still applies to an unanswered item. Only the final effective
// answers contribute numbers, including when a previously valid path breaks.
func (path *checkExpectation) captureScoring(d definition, answers map[string]string) {
	fields := d.studyFields()
	var scale *question
	var levelsHash string
	for i := range path.Items {
		item := &path.Items[i]
		f := fields[item.Key]
		if !f.scored {
			continue
		}
		item.Reverse = f.reversed()
		_, item.ItemScore = f.itemScores(answers[item.Key])
		if f.Type != "scale" {
			continue
		}
		if scale != f.question {
			scale = f.question
			var levels strings.Builder
			for j := range scale.Options {
				levels.WriteString(scale.Options[j].ID)
				levels.WriteByte(',')
			}
			levelsHash = httpx.HashToken(levels.String())
		}
		item.LevelsHash = levelsHash
	}
	path.Dimensions = make([]checkDimension, len(d.Dimensions.value))
	for i, dim := range d.Dimensions.value {
		// Member order and an explicit default weight have no scoring effect.
		members := slices.Clone(dim.Items)
		slices.SortFunc(members, func(a, b dimensionItem) int { return strings.Compare(a.Field, b.Field) })
		var b strings.Builder
		for _, member := range members {
			fmt.Fprintf(&b, "%s:%d,", member.Field, member.weight())
		}
		path.Dimensions[i] = checkDimension{
			ID: dim.ID, Method: dim.Method, Minimum: dim.minimum(),
			MembersHash: httpx.HashToken(b.String()), Result: dim.score(fields, answers),
		}
	}
}

func (s dimensionScore) equal(other dimensionScore) bool {
	return s.Valid == other.Valid && s.Weight == other.Weight && s.WeightedSum == other.WeightedSum &&
		(s.Score == nil && other.Score == nil || s.Score != nil && other.Score != nil && *s.Score == *other.Score)
}

func compareDimensions(dims []dimension, current, expected []checkDimension) []checkChange {
	prior := make(map[string]*checkDimension, len(expected))
	for i := range expected {
		prior[expected[i].ID] = &expected[i]
	}
	var changes []checkChange
	for i, dim := range current {
		title := dims[i].Title
		old, ok := prior[dim.ID]
		if !ok {
			changes = append(changes, checkChange{Message: "新增计分维度「" + title + "」"})
			continue
		}
		delete(prior, dim.ID)
		var differences []string
		if dim.Method != old.Method {
			differences = append(differences, "合成方式")
		}
		if dim.Minimum != old.Minimum {
			differences = append(differences, "最低有效项数")
		}
		if dim.MembersHash != old.MembersHash {
			differences = append(differences, "成员或权重")
		}
		if !dim.Result.equal(old.Result) {
			differences = append(differences, "维度分计算结果")
		}
		if len(differences) != 0 {
			changes = append(changes, checkChange{Message: "计分维度「" + title + "」的" + strings.Join(differences, "、") + "已改变"})
		}
	}
	for _, old := range expected {
		if _, removed := prior[old.ID]; removed {
			changes = append(changes, checkChange{Message: "已移除计分维度「" + old.ID + "」"})
		}
	}
	return changes
}
