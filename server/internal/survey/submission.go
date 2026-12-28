package survey

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

type form struct {
	Definition json.RawMessage `json:"definition"`
	Notice     string          `json:"notice"`
	ExpiresAt  time.Time       `json:"expiresAt"`
}

func (h *Handler) form(w http.ResponseWriter, r *http.Request) {
	b, err := h.q.GetSurveyBatch(r.Context(), store.GetSurveyBatchParams{ID: r.PathValue("batch"), NowMs: time.Now().UnixMilli()})
	if err == nil && b.Closed != 0 {
		err = errClosed
	}
	respond(w, r, form{Definition: json.RawMessage(b.Definition), Notice: b.Notice, ExpiresAt: timestamp(b.ExpiresAt)}, err)
}

type receipt struct {
	Receipt     string    `json:"receipt"`
	SubmittedAt time.Time `json:"submittedAt"`
}

func (h *Handler) submit(w http.ResponseWriter, r *http.Request) {
	var in struct {
		SubmissionID string            `json:"submissionId"`
		Consented    bool              `json:"consented"`
		Answers      map[string]string `json:"answers"`
	}
	if err := httpx.DecodeJSON(w, r, &in); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	if !in.Consented || !keyPattern.MatchString(in.SubmissionID) {
		respond(w, r, nil, invalid("请确认参与并使用有效的答卷标识"))
		return
	}
	ctx := r.Context()
	result, err := h.transaction(ctx, func(q *store.Queries) (any, error) {
		now := time.Now().UnixMilli()
		b, err := q.GetSurveyBatch(ctx, store.GetSurveyBatchParams{ID: r.PathValue("batch"), NowMs: now})
		if err != nil {
			return nil, err
		}
		key := httpx.HashToken(in.SubmissionID)
		prior, err := q.GetSurveyReceipt(ctx, store.GetSurveyReceiptParams{BatchID: b.ID, SubmissionHash: key})
		replay := err == nil
		if !replay {
			if !errors.Is(err, sql.ErrNoRows) {
				return nil, err
			}
			if b.Closed != 0 {
				return nil, errClosed
			}
		}
		d, err := readDefinition(b.Definition)
		if err != nil {
			return nil, err
		}
		answers, err := d.effectiveAnswers(in.Answers)
		if err != nil {
			return nil, err
		}
		// Marshal the effective answers in deterministic key order, not wire order.
		payload, err := json.Marshal(answers)
		if err != nil {
			return nil, err
		}
		digest := httpx.HashToken(string(payload))
		if replay {
			if digest != prior.PayloadHash {
				return nil, errRetry
			}
			return receipt{Receipt: prior.Receipt, SubmittedAt: timestamp(prior.SubmittedAt)}, nil
		}
		code, err := httpx.GenerateCode(12)
		if err != nil {
			return nil, err
		}
		id, err := q.SubmitSurvey(ctx, store.SubmitSurveyParams{BatchID: b.ID, SubmissionHash: key, PayloadHash: digest, Receipt: code, SubmittedAt: now})
		if err != nil {
			return nil, err
		}
		for questionID, value := range answers {
			if err := q.SaveSurveyAnswer(ctx, store.SaveSurveyAnswerParams{ResponseID: id, QuestionID: questionID, Answer: value}); err != nil {
				return nil, err
			}
		}
		return receipt{Receipt: code, SubmittedAt: timestamp(now)}, nil
	})
	respond(w, r, result, err)
}
