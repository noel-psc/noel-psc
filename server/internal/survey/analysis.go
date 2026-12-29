package survey

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/noel-psc/noel-psc/server/internal/store"
)

const recordPageSize = 50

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
	DurationMs *int64                    `json:"durationMs,omitempty"`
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
	AsOf       time.Time        `json:"asOf"`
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

func analysisRecords(d definition, rows []store.SurveyRecordsRow, answers []store.SurveyAnswer, quotes bool) ([]analysisRecord, error) {
	records := make([]analysisRecord, len(rows))
	byResponse := make(map[int64]*analysisRecord, len(rows))
	byLanguage := make(recordFields, 2)
	for i, row := range rows {
		fields, err := byLanguage.forEdition(d, row.Language)
		if err != nil {
			return nil, err
		}
		r := &records[i]
		byResponse[row.ID] = r
		r.ID, r.Language, r.Variant, r.Quote = row.RecordID, row.Language, row.Variant, row.QuoteChoice
		r.Client = row.Client
		if d.Format == studyFormat {
			r.DurationMs = new(row.SubmittedAt - row.StartedAt)
		}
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

// Question IDs can denote different kinds of answers in the two editions.
type recordFields map[string]map[string]studyField

func (byLanguage recordFields) forEdition(d definition, language string) (map[string]studyField, error) {
	if fields := byLanguage[language]; fields != nil {
		return fields, nil
	}
	selected, err := d.forLanguage(language)
	if err != nil {
		return nil, err
	}
	fields := selected.studyFields()
	byLanguage[language] = fields
	return fields, nil
}

func (h *Handler) analysis(w http.ResponseWriter, r *http.Request) {
	h.owner(w, r, nil, func(q *store.Queries) (any, error) {
		page := analysisPage{AsOf: time.Now().UTC(), Items: []analysisRecord{}}
		d, individual, err := batchDefinition(r, q)
		if err != nil {
			return nil, err
		}
		if !individual && d.Format != studyFormat {
			return nil, invalid("本批次仅支持查看汇总和逐题原话")
		}
		params, err := reportQuery(r, "language", "before", "quotes")
		if err != nil {
			return nil, err
		}
		ctx := r.Context()
		filter := store.SurveyRecordsParams{BatchID: r.PathValue("batch"), BeforeID: params.before}
		if params.languageSet {
			if _, err := d.forLanguage(params.language); err != nil {
				return nil, err
			}
			filter.Language = params.language
		}
		rows, err := q.SurveyRecords(ctx, filter)
		if err != nil || len(rows) == 0 {
			return page, err
		}
		if len(rows) > recordPageSize {
			page.NextBefore = rows[recordPageSize-1].ID
			rows = rows[:recordPageSize]
		}
		ids := make([]int64, len(rows))
		for i := range rows {
			ids[i] = rows[i].ID
		}
		answers, err := q.SurveyRecordAnswers(ctx, ids)
		if err != nil {
			return nil, err
		}
		page.Items, err = analysisRecords(d, rows, answers, params.quotes)
		return page, err
	})
}

func (h *Handler) originals(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Records []string `json:"records"`
	}
	h.owner(w, r, &in, func(q *store.Queries) (any, error) {
		if r.URL.RawQuery != "" || len(in.Records) == 0 || len(in.Records) > recordPageSize {
			return nil, invalid("请指定本批次的 1 至 50 份答卷")
		}
		// A nil entry is unmatched. A completed record with no text gets {}.
		out := make(map[string]map[string]string, len(in.Records))
		for _, id := range in.Records {
			if _, seen := out[id]; seen || strings.TrimSpace(id) == "" || utf8.RuneCountInString(id) > 128 {
				return nil, invalid("答卷编号无效或重复")
			}
			out[id] = nil
		}
		d, individual, err := batchDefinition(r, q)
		if err != nil {
			return nil, err
		}
		if !individual {
			return nil, invalid("本批次未告知可逐份查阅原话")
		}
		ids, err := json.Marshal(in.Records)
		if err != nil {
			return nil, err
		}
		rows, err := q.SurveyOriginalAnswers(r.Context(), store.SurveyOriginalAnswersParams{BatchID: r.PathValue("batch"), RecordIds: string(ids)})
		if err != nil {
			return nil, err
		}
		byLanguage := make(recordFields, 2)
		for _, row := range rows {
			if out[row.RecordID] == nil {
				out[row.RecordID] = make(map[string]string)
			}
			fields, err := byLanguage.forEdition(d, row.Language)
			if err != nil {
				return nil, err
			}
			if field, ok := fields[row.QuestionID]; ok && (field.Type == "short" || field.Type == "long") && strings.TrimSpace(row.Answer) != "" {
				out[row.RecordID][row.QuestionID] = row.Answer
			}
		}
		for _, text := range out {
			if text == nil {
				return nil, sql.ErrNoRows
			}
		}
		return out, nil
	})
}
