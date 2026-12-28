package survey

import (
	"database/sql"
	"math"
	"net/http"
	"net/url"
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
	Definition definition  `json:"definition"`
	Total      int64       `json:"total"`
	Questions  []statistic `json:"questions"`
}

func batchDefinition(r *http.Request, q *store.Queries) (definition, error) {
	b, err := q.GetSurveyBatch(r.Context(), store.GetSurveyBatchParams{ID: r.PathValue("batch"), NowMs: time.Now().UnixMilli()})
	if err != nil {
		return definition{}, err
	}
	if b.SurveyCode != r.PathValue("code") {
		return definition{}, sql.ErrNoRows
	}
	return readDefinition(b.Definition)
}

func (h *Handler) results(w http.ResponseWriter, r *http.Request) {
	h.owner(w, r, nil, func(q *store.Queries) (any, error) {
		d, err := batchDefinition(r, q)
		if err != nil {
			return nil, err
		}
		ctx, id := r.Context(), r.PathValue("batch")
		total, err := q.CountSurveyResponses(ctx, id)
		if err != nil {
			return nil, err
		}
		rows, err := q.SurveyStatistics(ctx, id)
		if err != nil {
			return nil, err
		}
		questions := make([]statistic, d.fieldCount())
		byID := make(map[string]*statistic, len(questions))
		var choiceIDs []string
		items := d.Pages[0].Questions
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
			selections, err := q.SurveyOptionCounts(ctx, store.SurveyOptionCountsParams{BatchID: id, QuestionIds: choiceIDs})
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
		return results{Definition: d, Total: total, Questions: questions}, nil
	})
}

type comments struct {
	Items      []string `json:"items"`
	NextBefore int64    `json:"nextBefore,omitempty"`
}

func (h *Handler) comments(w http.ResponseWriter, r *http.Request) {
	h.owner(w, r, nil, func(q *store.Queries) (any, error) {
		d, err := batchDefinition(r, q)
		if err != nil {
			return nil, err
		}
		query, err := url.ParseQuery(r.URL.RawQuery)
		if err != nil || len(query["question"]) != 1 || len(query["before"]) > 1 {
			return nil, invalid("请指定题目和有效的分页位置")
		}
		before := int64(math.MaxInt64)
		if query.Has("before") {
			before, err = strconv.ParseInt(query.Get("before"), 10, 64)
			if err != nil || before < 1 {
				return nil, invalid("分页位置无效")
			}
		}
		id := query.Get("question")
		for _, item := range d.Pages[0].Questions {
			if item.ID != id || (item.Type != "short" && item.Type != "long") {
				continue
			}
			rows, err := q.SurveyComments(r.Context(), store.SurveyCommentsParams{BatchID: r.PathValue("batch"), QuestionID: id, BeforeID: before})
			if err != nil {
				return nil, err
			}
			page := comments{Items: make([]string, 0, min(len(rows), 20))}
			if len(rows) > 20 {
				page.NextBefore = rows[19].ID
				rows = rows[:20]
			}
			for _, row := range rows {
				page.Items = append(page.Items, row.Answer)
			}
			return page, nil
		}
		return nil, invalid("请选择这份问卷中的文字题")
	})
}
