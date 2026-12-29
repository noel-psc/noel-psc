package survey

import (
	"database/sql"
	"encoding/json"
	"math"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/store"
)

type statistic struct {
	ID           string           `json:"id"`
	Eligible     int64            `json:"eligible"`
	Answered     int64            `json:"answered"`
	Distribution *[5]int64        `json:"distribution,omitempty"`
	OptionCounts map[string]int64 `json:"optionCounts,omitempty"`
}

type results struct {
	AsOf       time.Time   `json:"asOf"`
	Definition definition  `json:"definition"`
	Total      int64       `json:"total"`
	Questions  []statistic `json:"questions"`
	Study      *studyStats `json:"study,omitempty"`
}

type variantStats struct {
	Variant   string `json:"variant"`
	Assigned  int64  `json:"assigned"`
	Shown     int64  `json:"shown"`
	Submitted int64  `json:"submitted"`
}

type studyStats struct {
	Started       int64                     `json:"started"`
	Variants      []variantStats            `json:"variants"`
	CorrectCounts map[string]int            `json:"correctCounts"`
	ScoreTotal    int                       `json:"scoreTotal"`
	Dimensions    map[string]dimensionStats `json:"dimensions,omitempty"`
	QuoteCounts   map[string]int            `json:"quoteCounts"`
	ClientCounts  map[string]int            `json:"clientCounts"`
}

type dimensionStats struct {
	Scored    int      `json:"scored"`
	Missing   int      `json:"missing"`
	Mean      *float64 `json:"mean,omitempty"`
	Median    *float64 `json:"median,omitempty"`
	Deviation *float64 `json:"deviation,omitempty"`
}

func summarizeDimension(scores []float64, submitted int) dimensionStats {
	n := len(scores)
	result := dimensionStats{Scored: n, Missing: submitted - n}
	if n == 0 {
		return result
	}
	slices.Sort(scores)
	result.Median = new((scores[(n-1)/2] + scores[n/2]) / 2)
	// Welford's update avoids cancellation for nearly identical scores.
	var mean, squares float64
	for i, score := range scores {
		delta := score - mean
		mean += delta / float64(i+1)
		squares += delta * (score - mean)
	}
	result.Mean = &mean
	if n > 1 {
		result.Deviation = new(math.Sqrt(squares / float64(n-1)))
	}
	return result
}

func summarizeStudy(items []question, dims []dimension, groups []store.SurveyStudyGroupsRow, submissions []store.SurveyStudyScoresRow) (*studyStats, error) {
	stats := &studyStats{
		Variants:      []variantStats{},
		CorrectCounts: make(map[string]int),
		QuoteCounts:   map[string]int{"allow": 0, "deny": 0, "unset": 0},
		ClientCounts:  map[string]int{"web": 0, "wechat": 0, "unknown": 0},
	}
	for i := range items {
		if items[i].Alternative.set {
			stats.Variants = []variantStats{{Variant: "A"}, {Variant: "B"}}
		}
		if items[i].Correct.set {
			stats.CorrectCounts[items[i].ID] = 0
		}
	}
	for _, group := range groups {
		// Attempts that stopped before the material only count as started.
		stats.Started += group.Started
		for i := range stats.Variants {
			v := &stats.Variants[i]
			if v.Variant == group.Variant {
				v.Assigned, v.Shown, v.Submitted = group.Started, group.Shown, group.Submitted
			}
		}
	}
	var scores map[string]int
	var dimensions map[string]dimensionScore
	var observations map[string][]float64
	if len(dims) != 0 {
		observations = make(map[string][]float64, len(dims))
		stats.Dimensions = make(map[string]dimensionStats, len(dims))
	}
	for _, row := range submissions {
		stats.QuoteCounts[row.QuoteChoice]++
		stats.ClientCounts[row.Client]++
		if len(dims) != 0 && row.DimensionScores != "" {
			clear(dimensions)
			if err := json.Unmarshal([]byte(row.DimensionScores), &dimensions); err != nil {
				return nil, err
			}
			for id, result := range dimensions {
				if result.Score != nil {
					observations[id] = append(observations[id], *result.Score)
				}
			}
		}
		if len(stats.CorrectCounts) == 0 {
			continue
		}
		clear(scores)
		if err := json.Unmarshal([]byte(row.Scores), &scores); err != nil {
			return nil, err
		}
		for id, score := range scores {
			stats.CorrectCounts[id] += score
			stats.ScoreTotal += score
		}
	}
	for _, dim := range dims {
		stats.Dimensions[dim.ID] = summarizeDimension(observations[dim.ID], len(submissions))
	}
	return stats, nil
}

type reportParams struct {
	language    string
	languageSet bool
	question    string
	before      int64
	quotes      bool
}

func reportQuery(r *http.Request, allowed ...string) (reportParams, error) {
	params := reportParams{language: "zh", before: math.MaxInt64}
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		return params, invalid("查询参数无效")
	}
	for key, values := range query {
		if !slices.Contains(allowed, key) || len(values) != 1 {
			return params, invalid("查询参数无效或重复")
		}
		switch key {
		case "language":
			params.language, params.languageSet = values[0], true
		case "question":
			params.question = values[0]
		case "before":
			n, err := strconv.ParseUint(values[0], 10, 63)
			if err != nil || n == 0 {
				return params, invalid("分页位置无效")
			}
			params.before = int64(n)
		case "quotes":
			if values[0] != "true" && values[0] != "false" {
				return params, invalid("请指定是否包含获准摘引的文字")
			}
			params.quotes = values[0] == "true"
		}
	}
	return params, nil
}

func batchDefinition(r *http.Request, q *store.Queries) (definition, bool, error) {
	b, err := q.GetSurveyBatch(r.Context(), store.GetSurveyBatchParams{ID: r.PathValue("batch"), NowMs: time.Now().UnixMilli()})
	if err != nil {
		return definition{}, false, err
	}
	if b.SurveyCode != r.PathValue("code") {
		return definition{}, false, sql.ErrNoRows
	}
	d, err := readDefinition(b.Definition)
	return d, b.Individual != 0, err
}

func (h *Handler) results(w http.ResponseWriter, r *http.Request) {
	h.owner(w, r, nil, func(q *store.Queries) (any, error) {
		asOf := time.Now().UTC()
		d, _, err := batchDefinition(r, q)
		if err != nil {
			return nil, err
		}
		params, err := reportQuery(r, "language")
		if err != nil {
			return nil, err
		}
		selected, err := d.forLanguage(params.language)
		if err != nil {
			return nil, err
		}
		ctx, id := r.Context(), r.PathValue("batch")
		rows, err := q.SurveyStatistics(ctx, store.SurveyStatisticsParams{BatchID: id, Language: params.language})
		if err != nil {
			return nil, err
		}
		questions := make([]statistic, selected.fieldCount())
		byID := make(map[string]*statistic, len(questions))
		var choiceIDs []string
		items := selected.questions()
		for i := range items {
			item := &items[i]
			for j := range item.fieldCount() {
				field := item.field(j)
				stat := &questions[len(byID)]
				stat.ID = field.key
				byID[field.key] = stat
				if field.Type == "rating" {
					stat.Distribution = &[5]int64{}
				}
				if len(field.Options) != 0 {
					choiceIDs = append(choiceIDs, field.key)
					stat.OptionCounts = make(map[string]int64, len(field.Options))
					for _, opt := range field.Options {
						stat.OptionCounts[opt.ID] = 0
					}
					if special := field.special(); special != nil {
						stat.OptionCounts[special.ID] = 0
					}
				}
			}
		}
		for _, row := range rows {
			stat := byID[row.QuestionID]
			stat.Eligible, stat.Answered = row.Eligible, row.Answered
			if stat.Distribution != nil {
				*stat.Distribution = [5]int64{row.StarsOne, row.StarsTwo, row.StarsThree, row.StarsFour, row.StarsFive}
			}
		}
		if len(choiceIDs) != 0 {
			selections, err := q.SurveyOptionCounts(ctx, store.SurveyOptionCountsParams{BatchID: id, Language: params.language, QuestionIds: choiceIDs})
			if err != nil {
				return nil, err
			}
			for _, row := range selections {
				counts := byID[row.QuestionID].OptionCounts
				for optionID := range strings.SplitSeq(row.Answer, ",") {
					counts[optionID] += row.Votes
				}
			}
		}
		out := results{AsOf: asOf, Definition: d, Questions: questions}
		if d.Format != studyFormat {
			out.Total, err = q.CountSurveyResponses(ctx, id)
			return out, err
		}
		groups, err := q.SurveyStudyGroups(ctx, store.SurveyStudyGroupsParams{BatchID: id, Language: params.language})
		if err != nil {
			return nil, err
		}
		submissions, err := q.SurveyStudyScores(ctx, store.SurveyStudyScoresParams{BatchID: id, Language: params.language})
		if err != nil {
			return nil, err
		}
		out.Total = int64(len(submissions))
		out.Study, err = summarizeStudy(items, selected.Dimensions.value, groups, submissions)
		return out, err
	})
}

type comments struct {
	Items      []string `json:"items"`
	NextBefore int64    `json:"nextBefore,omitempty"`
	Permitted  []bool   `json:"permitted,omitzero"`
}

func (q *question) permitsQuote(choice string) bool {
	return q.Quote.value && choice == "allow"
}

func (h *Handler) comments(w http.ResponseWriter, r *http.Request) {
	h.owner(w, r, nil, func(q *store.Queries) (any, error) {
		d, _, err := batchDefinition(r, q)
		if err != nil {
			return nil, err
		}
		params, err := reportQuery(r, "language", "question", "before")
		if err != nil {
			return nil, err
		}
		selected, err := d.forLanguage(params.language)
		if err != nil {
			return nil, err
		}
		items := selected.questions()
		for i := range items {
			item := &items[i]
			if item.ID != params.question || (item.Type != "short" && item.Type != "long") {
				continue
			}
			rows, err := q.SurveyComments(r.Context(), store.SurveyCommentsParams{
				BatchID: r.PathValue("batch"), Language: params.language, QuestionID: item.ID, BeforeID: params.before,
			})
			if err != nil {
				return nil, err
			}
			page := comments{Items: make([]string, min(len(rows), 20))}
			if len(rows) > 20 {
				page.NextBefore = rows[19].ID
				rows = rows[:20]
			}
			if d.Format == studyFormat {
				page.Permitted = make([]bool, len(rows))
			}
			for j, row := range rows {
				page.Items[j] = row.Answer
				if page.Permitted != nil {
					page.Permitted[j] = item.permitsQuote(row.QuoteChoice)
				}
			}
			return page, nil
		}
		return nil, invalid("请选择这份问卷中的文字题")
	})
}
