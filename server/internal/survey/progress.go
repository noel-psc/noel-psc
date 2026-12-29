package survey

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

var errProgress = &access.Error{Status: 409, Code: "SURVEY_PROGRESS_CONFLICT", Message: "填写进度已改变，请恢复最新进度"}

type progressRequest struct {
	SessionID  string                   `json:"sessionId"`
	Action     string                   `json:"action"`
	Consented  optional[bool]           `json:"consented"`
	Individual optional[bool]           `json:"individual"`
	Client     optional[string]         `json:"client"`
	Revision   optional[int64]          `json:"revision"`
	RequestID  optional[string]         `json:"requestId"`
	Answers    optional[map[string]any] `json:"answers"`
	Quote      optional[string]         `json:"quote"`
}

// Check presence as well as values. For example even an empty answers object
// is not allowed when resuming or confirming display of the material.
func (in progressRequest) prepare() (store.RecordSurveyMoveParams, error) {
	var move store.RecordSurveyMoveParams
	var moving bool
	switch in.Action {
	case "start", "resume", "shown":
	case "next", "back", "submit":
		moving = true
	default:
		return move, invalid("不支持的填写操作")
	}
	if !keyPattern.MatchString(in.SessionID) {
		return move, invalid("无效的续填凭证")
	}
	if in.Client.set && (in.Action != "start" || !validClient(in.Client.value)) {
		return move, invalid("仅在开始作答时标明网页或小程序")
	}
	if in.Consented.set != (in.Action == "start") || in.Consented.set && !in.Consented.value || in.Individual.set && in.Action != "start" {
		return move, invalid("请在开始填写时确认参与")
	}
	if in.Revision.set != (moving || in.Action == "shown") || in.Revision.set && in.Revision.value < 1 {
		return move, invalid("填写进度修订号无效")
	}
	if in.RequestID.set != moving || moving && !keyPattern.MatchString(in.RequestID.value) || in.Answers.set != moving {
		return move, invalid("请核对本次填写操作的标识和内容")
	}
	if in.Quote.set && (in.Action != "submit" || in.Quote.value != "allow" && in.Quote.value != "deny") {
		return move, invalid("请在交卷时选择是否允许匿名摘引")
	}
	move.SessionHash = httpx.HashToken(in.SessionID)
	if moving {
		// Stable key order across retries, including when a client has reloaded
		// its pending operation. Never persist either client-supplied UUID.
		body, err := json.Marshal([]any{in.Action, in.Revision.value, in.Answers.value, in.Quote.value})
		if err != nil {
			return move, err
		}
		move.RequestID = httpx.HashToken(in.RequestID.value)
		move.PayloadHash = httpx.HashToken(string(body))
	}
	return move, nil
}

func (h *Handler) progress(w http.ResponseWriter, r *http.Request) {
	var in progressRequest
	if err := httpx.DecodeJSON(w, r, &in); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	move, err := in.prepare()
	if err != nil {
		respond(w, r, nil, err)
		return
	}
	ctx := r.Context()
	result, err := h.transaction(ctx, func(q *store.Queries) (any, error) {
		now := time.Now().UnixMilli()
		inv, err := openInvitation(ctx, q, r.PathValue("batch"), now)
		if err != nil {
			return nil, err
		}
		if inv.study.Format != studyFormat {
			return nil, invalid("这份问卷不支持分页填写")
		}
		result, err := inv.advance(ctx, q, in, move, now)
		if step, ok := result.(surveyStep); ok && err == nil {
			err = step.grantImages(ctx, q, move.SessionHash)
		}
		return result, err
	})
	respond(w, r, result, err)
}

func (inv invitation) advance(ctx context.Context, q *store.Queries, in progressRequest, move store.RecordSurveyMoveParams, now int64) (any, error) {
	b, d := inv.batch, inv.study
	if in.Action == "start" {
		if err := inv.checkNotice(in.Individual); err != nil {
			return nil, err
		}
	}
	a, err := q.GetSurveyAttempt(ctx, move.SessionHash)
	if errors.Is(err, sql.ErrNoRows) {
		if b.Closed != 0 {
			return nil, errClosed
		}
		if in.Action != "start" {
			return nil, sql.ErrNoRows
		}
		id, client, err := newRecord(in.Client)
		if err != nil {
			return nil, err
		}
		order, err := d.drawOrder(rand.Reader)
		if err != nil {
			return nil, err
		}
		raw, err := order.encode()
		if err != nil {
			return nil, err
		}
		if err := q.CreateSurveyAttempt(ctx, store.CreateSurveyAttemptParams{
			SessionHash: move.SessionHash, BatchID: b.ID, Language: inv.language, RecordID: id, StartedAt: now, Client: client,
			DisplayOrder: raw,
		}); err != nil {
			return nil, err
		}
		return d.step(store.SurveyAttempt{Revision: 1}, nil, order), nil
	}
	if err != nil {
		return nil, err
	}
	if a.BatchID != b.ID || a.Language != inv.language {
		return nil, sql.ErrNoRows
	}
	if b.Closed != 0 && !a.ResponseID.Valid {
		return nil, errClosed
	}

	// An exact replay is allowed to read only the current step or receipt.
	// Never reload the old page, even if this request originally unlocked it.
	replay := false
	if move.RequestID != "" {
		prior, err := q.GetSurveyMove(ctx, store.GetSurveyMoveParams{SessionHash: a.SessionHash, RequestID: move.RequestID})
		if err == nil {
			if prior != move.PayloadHash {
				return nil, errRetry
			}
			replay = true
		} else if !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
	}
	if !replay && in.Revision.set && (in.Revision.value != a.Revision || a.ResponseID.Valid) {
		return nil, errProgress
	}
	if a.ResponseID.Valid {
		prior, err := q.GetSurveyReceipt(ctx, store.GetSurveyReceiptParams{BatchID: a.BatchID, SubmissionHash: a.SessionHash})
		if err != nil {
			return nil, err
		}
		return receipt{Receipt: prior.Receipt, SubmittedAt: timestamp(prior.SubmittedAt)}, nil
	}
	var order surveyOrder[int]
	if a.DisplayOrder != "" {
		if err := json.Unmarshal([]byte(a.DisplayOrder), &order); err != nil {
			return nil, err
		}
	}
	var answers map[string]string
	if err := json.Unmarshal([]byte(a.Answers), &answers); err != nil {
		return nil, err
	}
	if replay || in.Action == "start" || in.Action == "resume" {
		return d.step(a, answers, order), nil
	}
	if in.Action == "shown" {
		if !d.Pages[a.PageIndex].hasAssignment() {
			return nil, invalid("本页没有待确认的材料")
		}
		if a.ShownAt == 0 {
			n, err := q.ConfirmSurveyDisplay(ctx, store.ConfirmSurveyDisplayParams{ShownAt: now, SessionHash: a.SessionHash, Revision: a.Revision})
			if err := checkProgressWrite(n, err); err != nil {
				return nil, err
			}
			a.ShownAt = now
		}
		return d.step(a, answers, order), nil
	}
	if err := d.applyMove(&a, answers, in); err != nil {
		return nil, err
	}
	if err := q.RecordSurveyMove(ctx, move); err != nil {
		return nil, err
	}
	if in.Action == "submit" {
		a.DisplayOrder, err = d.finalOrder(order, answers).encode()
		if err != nil {
			return nil, err
		}
		return d.complete(ctx, q, a, answers, in.Quote.value, move.PayloadHash, now)
	}
	if in.Action == "next" && a.Variant == "" && d.Pages[a.PageIndex].hasAssignment() {
		a.Variant, err = assignVariant(ctx, q, a.BatchID, a.Language)
		if err != nil {
			return nil, err
		}
		a.AssignedAt = now
	}
	raw, err := json.Marshal(answers)
	if err != nil {
		return nil, err
	}
	n, err := q.MoveSurveyAttempt(ctx, store.MoveSurveyAttemptParams{
		SessionHash: a.SessionHash, Revision: a.Revision, PageIndex: a.PageIndex,
		Answers: string(raw), Variant: a.Variant, AssignedAt: a.AssignedAt,
	})
	if err := checkProgressWrite(n, err); err != nil {
		return nil, err
	}
	a.Revision++
	return d.step(a, answers, order), nil
}

func (d definition) focused() bool {
	return d.Appearance.set && d.Appearance.value.Layout.value == "focus"
}

func (d definition) applyMove(a *store.SurveyAttempt, answers map[string]string, in progressRequest) error {
	// A focus reader can turn back before the assigned passage comes into
	// view. The assignment stays reserved; passing its page still needs shown.
	if a.AssignedAt != 0 && a.ShownAt == 0 && (!d.focused() || (in.Action != "back" && d.Pages[a.PageIndex].hasAssignment())) {
		return invalid("请先确认材料已显示")
	}
	index := int(a.PageIndex)
	switch in.Action {
	case "back":
		if !d.canBack(a.PageIndex) {
			return invalid("不能返回上一页")
		}
		a.PageIndex--
	case "next":
		if index == len(d.Pages)-1 {
			return invalid("已到最后一页")
		}
		a.PageIndex++
	case "submit":
		if index != len(d.Pages)-1 {
			return invalid("请在最后一页交卷")
		}
		if in.Quote.set && !d.hasQuote() {
			return invalid("这份问卷没有可摘引的题目")
		}
	}
	return d.updatePage(answers, index, in.Answers.value, in.Action)
}

func checkProgressWrite(n int64, err error) error {
	if err == nil && n == 0 {
		return errProgress
	}
	return err
}

// The allocation and page move share a write transaction. An unfinished
// attempt retains its place, including while revisiting an earlier page.
func assignVariant(ctx context.Context, q *store.Queries, batchID, language string) (string, error) {
	groups, err := q.SurveyStudyGroups(ctx, store.SurveyStudyGroupsParams{BatchID: batchID, Language: language})
	if err != nil {
		return "", err
	}
	var balance int64
	for _, g := range groups {
		switch g.Variant {
		case "A":
			balance += g.Started
		case "B":
			balance -= g.Started
		}
	}
	if balance == 0 {
		var bit [1]byte
		if _, err := rand.Read(bit[:]); err != nil {
			return "", err
		}
		balance = int64(bit[0] & 1)
	}
	if balance > 0 {
		return "B", nil
	}
	return "A", nil
}

func (q *question) objectiveScore(answers map[string]string) (int, bool) {
	if !q.Correct.set {
		return 0, false
	}
	if answers[q.ID] == q.Correct.value {
		return 1, true
	}
	return 0, true
}

func (d definition) complete(ctx context.Context, q *store.Queries, a store.SurveyAttempt, answers map[string]string, quote, digest string, now int64) (receipt, error) {
	scores := make(map[string]int)
	for _, p := range d.Pages {
		for i := range p.Questions {
			item := &p.Questions[i]
			if score, ok := item.objectiveScore(answers); ok {
				scores[item.ID] = score
			}
		}
	}
	raw, err := json.Marshal(scores)
	if err != nil {
		return receipt{}, err
	}
	var dimensionScores string
	if dimensions := d.dimensionScores(answers); dimensions != nil {
		encoded, err := json.Marshal(dimensions)
		if err != nil {
			return receipt{}, err
		}
		dimensionScores = string(encoded)
	}
	if quote == "" {
		quote = "unset"
	}
	result, id, err := saveResponse(ctx, q, store.SubmitSurveyParams{
		BatchID: a.BatchID, SubmissionHash: a.SessionHash, PayloadHash: digest, SubmittedAt: now,
	}, answers)
	if err != nil {
		return receipt{}, err
	}
	n, err := q.CompleteSurveyAttempt(ctx, store.CompleteSurveyAttemptParams{
		SessionHash: a.SessionHash, Revision: a.Revision, ResponseID: sql.NullInt64{Int64: id, Valid: true},
		QuoteChoice: quote, Scores: string(raw), DisplayOrder: a.DisplayOrder, DimensionScores: dimensionScores,
	})
	return result, checkProgressWrite(n, err)
}
