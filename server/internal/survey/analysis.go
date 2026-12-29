package survey

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/noel-psc/noel-psc/server/internal/store"
)

type analysisField struct {
	Status    string `json:"status"`
	Code      int    `json:"code,omitempty"`
	Value     any    `json:"value,omitempty"`
	RawScore  int    `json:"rawScore,omitempty"`
	ItemScore int    `json:"itemScore,omitempty"`
}

type analysisRecord struct {
	ID         string                    `json:"id"`
	Language   string                    `json:"language"`
	Client     string                    `json:"client"`
	DurationMs int64                     `json:"durationMs"`
	Variant    string                    `json:"variant,omitempty"`
	AssignedMs *int64                    `json:"assignedMs,omitempty"`
	ShownMs    *int64                    `json:"shownMs,omitempty"`
	Quote      string                    `json:"quote"`
	Scores     map[string]int            `json:"scores"`
	Score      int                       `json:"score"`
	Dimensions map[string]dimensionScore `json:"dimensions,omitempty"`
	Order      *surveyOrder[string]      `json:"order,omitempty"`
	Fields     map[string]analysisField  `json:"fields"`
}

type analysisPage struct {
	Items      []analysisRecord `json:"items"`
	NextBefore int64            `json:"nextBefore,omitempty"`
}

func (f studyField) analysisValue(answer string, quotes bool, choice string) analysisField {
	if answer == "" {
		return analysisField{Status: "blank", Code: 99}
	}
	out := analysisField{Status: "answered"}
	switch f.Type {
	case "short", "long":
		if quotes && f.permitsQuote(choice) {
			out.Value = answer
		}
	case "multiple", "matrix_multiple":
		out.Value = strings.Split(answer, ",")
	case "rating":
		out.Value = answer
	case "single", "matrix", "scale":
		out.Value = answer
		out.Code = f.option(answer).Code.value
	}
	if f.scored {
		out.RawScore, out.ItemScore = f.itemScores(answer)
	}
	return out
}

func analysisRecords(d definition, rows []store.SurveyStudyRecordsRow, answers []store.SurveyAnswer, quotes bool) ([]analysisRecord, error) {
	records := make([]analysisRecord, len(rows))
	byResponse := make(map[int64]*analysisRecord, len(rows))
	byLanguage := make(map[string]map[string]studyField, 2)
	for i, row := range rows {
		fields := byLanguage[row.Language]
		if fields == nil {
			selected, err := d.forLanguage(row.Language)
			if err != nil {
				return nil, err
			}
			fields = selected.studyFields()
			byLanguage[row.Language] = fields
		}
		r := &records[i]
		byResponse[row.ID] = r
		r.ID, r.Language, r.Variant, r.Quote = row.RecordID, row.Language, row.Variant, row.QuoteChoice
		r.Client = row.Client
		r.DurationMs = row.SubmittedAt - row.StartedAt
		if row.AssignedAt != 0 {
			r.AssignedMs = new(row.AssignedAt - row.StartedAt)
		}
		if row.ShownAt != 0 {
			r.ShownMs = new(row.ShownAt - row.StartedAt)
		}
		if row.DisplayOrder != "" {
			if err := json.Unmarshal([]byte(row.DisplayOrder), &r.Order); err != nil {
				return nil, err
			}
		}
		if err := json.Unmarshal([]byte(row.Scores), &r.Scores); err != nil {
			return nil, err
		}
		for _, score := range r.Scores {
			r.Score += score
		}
		if row.DimensionScores != "" {
			if err := json.Unmarshal([]byte(row.DimensionScores), &r.Dimensions); err != nil {
				return nil, err
			}
		}
		// A saved row marks eligibility even when its answer is empty.
		r.Fields = make(map[string]analysisField, len(fields))
		for key := range fields {
			r.Fields[key] = analysisField{Status: "skipped", Code: 98}
		}
	}
	for _, answer := range answers {
		r := byResponse[answer.ResponseID]
		field := byLanguage[r.Language][answer.QuestionID]
		r.Fields[answer.QuestionID] = field.analysisValue(answer.Answer, quotes, r.Quote)
	}
	return records, nil
}

func (h *Handler) analysis(w http.ResponseWriter, r *http.Request) {
	h.owner(w, r, nil, func(q *store.Queries) (any, error) {
		d, err := batchDefinition(r, q)
		if err != nil {
			return nil, err
		}
		if d.Format != studyFormat {
			return nil, invalid("只有第三版问卷支持导出研究数据")
		}
		params, err := reportQuery(r, "language", "before", "quotes")
		if err != nil {
			return nil, err
		}
		ctx := r.Context()
		filter := store.SurveyStudyRecordsParams{BatchID: r.PathValue("batch")}
		if params.languageSet {
			if _, err := d.forLanguage(params.language); err != nil {
				return nil, err
			}
			filter.Language = params.language
		}
		filter.BeforeID.Int64, filter.BeforeID.Valid = params.before, true
		rows, err := q.SurveyStudyRecords(ctx, filter)
		if err != nil {
			return nil, err
		}
		if len(rows) == 0 {
			return analysisPage{Items: []analysisRecord{}}, nil
		}
		var page analysisPage
		if len(rows) > 50 {
			page.NextBefore = rows[49].ID
			rows = rows[:50]
		}
		ids := make([]int64, len(rows))
		for i := range rows {
			ids[i] = rows[i].ID
		}
		answers, err := q.SurveyStudyAnswers(ctx, ids)
		if err != nil {
			return nil, err
		}
		page.Items, err = analysisRecords(d, rows, answers, params.quotes)
		return page, err
	})
}
