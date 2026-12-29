package survey

import (
	"context"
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
	Individual bool            `json:"individual,omitempty"`
	ExpiresAt  time.Time       `json:"expiresAt"`
}

type studyInvitation struct {
	Title      string                 `json:"title"`
	Language   string                 `json:"language"`
	PageCount  int                    `json:"pageCount"`
	Notice     string                 `json:"notice"`
	Individual bool                   `json:"individual,omitempty"`
	ExpiresAt  time.Time              `json:"expiresAt"`
	Style      surveyStyle            `json:"style,omitzero"`
	Cover      optional[illustration] `json:"cover,omitzero"`
}

// Only the invitation in the path selects the language. Both invitations
// refer to the same frozen publication and use its primary ID for writes.
type invitation struct {
	batch    store.SurveyBatch
	language string
	study    definition
}

func openInvitation(ctx context.Context, q *store.Queries, id string, now int64) (invitation, error) {
	b, err := q.GetSurveyInvitation(ctx, store.GetSurveyInvitationParams{Invitation: id, NowMs: now})
	if err != nil {
		return invitation{}, err
	}
	d, err := readDefinition(b.Definition)
	if err != nil {
		return invitation{}, err
	}
	language := "zh"
	if id == b.EnglishID {
		language = "en"
	}
	d, err = d.forLanguage(language)
	return invitation{batch: b, language: language, study: d}, err
}

func (h *Handler) form(w http.ResponseWriter, r *http.Request) {
	inv, err := openInvitation(r.Context(), h.q, r.PathValue("batch"), time.Now().UnixMilli())
	b, d := inv.batch, inv.study
	if err == nil && b.Closed != 0 {
		err = errClosed
	}
	if err != nil {
		respond(w, r, nil, err)
		return
	}
	if d.Format == studyFormat {
		notice := b.Notice
		if inv.language == "en" {
			notice = b.EnglishNotice
		}
		info := studyInvitation{Title: *d.Title, Language: inv.language, PageCount: len(d.Pages), Notice: notice,
			Individual: b.Individual != 0, ExpiresAt: timestamp(b.ExpiresAt)}
		if a := d.Appearance.value; a != nil {
			info.Style = a.surveyStyle
			if a.Cover.set {
				info.Cover = a.Cover
				info.Cover.value.ID, err = h.q.GetSurveyCoverTicket(r.Context(), store.GetSurveyCoverTicketParams{
					BatchID: b.ID, Language: inv.language,
				})
			}
		}
		respond(w, r, info, err)
		return
	}
	respond(w, r, form{Definition: json.RawMessage(b.Definition), Notice: b.Notice, Individual: b.Individual != 0, ExpiresAt: timestamp(b.ExpiresAt)}, nil)
}

// Check the notice before any replay can return a step or receipt.
func (inv invitation) checkNotice(individual optional[bool]) error {
	if individual.set != (inv.batch.Individual != 0) || individual.set && !individual.value {
		return invalid("请核对本批次的答卷使用说明并重新确认参与")
	}
	return nil
}

func validClient(client string) bool {
	return client == "web" || client == "wechat"
}

func newRecord(client optional[string]) (string, string, error) {
	id, err := httpx.GenerateToken()
	if err != nil {
		return "", "", err
	}
	source := "unknown"
	if client.set {
		source = client.value
	}
	return "r_" + id, source, nil
}

type receipt struct {
	Receipt     string    `json:"receipt"`
	SubmittedAt time.Time `json:"submittedAt"`
}

func (h *Handler) submit(w http.ResponseWriter, r *http.Request) {
	var in struct {
		SubmissionID string           `json:"submissionId"`
		Consented    bool             `json:"consented"`
		Individual   optional[bool]   `json:"individual"`
		Client       optional[string] `json:"client"`
		Answers      map[string]any   `json:"answers"`
	}
	if err := httpx.DecodeJSON(w, r, &in); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	if !in.Consented || !keyPattern.MatchString(in.SubmissionID) {
		respond(w, r, nil, invalid("请确认参与并使用有效的答卷标识"))
		return
	}
	if in.Client.set && !validClient(in.Client.value) {
		respond(w, r, nil, invalid("填写端须为网页或小程序"))
		return
	}
	ctx := r.Context()
	result, err := h.transaction(ctx, func(q *store.Queries) (any, error) {
		now := time.Now().UnixMilli()
		inv, err := openInvitation(ctx, q, r.PathValue("batch"), now)
		if err != nil {
			return nil, err
		}
		b, d := inv.batch, inv.study
		if d.Format == studyFormat {
			return nil, invalid("请按页填写这份问卷")
		}
		if err := inv.checkNotice(in.Individual); err != nil {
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
		params := store.SubmitSurveyParams{BatchID: b.ID, SubmissionHash: key, PayloadHash: digest, SubmittedAt: now}
		if b.Individual != 0 {
			params.SingleRecord, params.SingleClient, err = newRecord(in.Client)
			if err != nil {
				return nil, err
			}
		}
		result, _, err := saveResponse(ctx, q, params, answers)
		return result, err
	})
	respond(w, r, result, err)
}

// The caller's transaction also covers the move and completion of a v3 attempt.
func saveResponse(ctx context.Context, q *store.Queries, params store.SubmitSurveyParams, answers map[string]string) (receipt, int64, error) {
	code, err := httpx.GenerateCode(12)
	if err != nil {
		return receipt{}, 0, err
	}
	params.Receipt = code
	id, err := q.SubmitSurvey(ctx, params)
	if err != nil {
		return receipt{}, 0, err
	}
	for questionID, value := range answers {
		if err := q.SaveSurveyAnswer(ctx, store.SaveSurveyAnswerParams{ResponseID: id, QuestionID: questionID, Answer: value}); err != nil {
			return receipt{}, 0, err
		}
	}
	return receipt{Receipt: code, SubmittedAt: timestamp(params.SubmittedAt)}, id, nil
}
