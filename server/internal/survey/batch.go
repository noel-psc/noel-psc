package survey

import (
	"database/sql"
	"errors"
	"net/http"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

type batch struct {
	ID            string    `json:"id"`
	Revision      int64     `json:"revision"`
	Title         string    `json:"title"`
	Notice        string    `json:"notice"`
	EnglishID     string    `json:"englishId,omitempty"`
	EnglishNotice string    `json:"englishNotice,omitempty"`
	Purpose       string    `json:"purpose,omitempty"`
	Individual    bool      `json:"individual,omitempty"`
	CreatedAt     time.Time `json:"createdAt"`
	ExpiresAt     time.Time `json:"expiresAt"`
	Closed        bool      `json:"closed"`
	Total         int64     `json:"total"`
}

func (h *Handler) publish(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Revision      int64            `json:"revision"`
		RequestID     string           `json:"requestId"`
		Notice        string           `json:"notice"`
		EnglishNotice optional[string] `json:"englishNotice,omitzero"`
		Purpose       optional[string] `json:"purpose,omitzero"`
		Individual    optional[bool]   `json:"individual"`
		RetentionDays int              `json:"retentionDays"`
	}
	h.owner(w, r, &in, func(q *store.Queries) (any, error) {
		ctx, code := r.Context(), r.PathValue("code")
		if !keyPattern.MatchString(in.RequestID) || in.Revision < 1 {
			return nil, invalid("缺少有效的发放标识或修订号")
		}
		const maxNotice = 2000
		if !validTitle(&in.Notice, maxNotice, true) {
			return nil, invalid("请用 2000 字以内说明用途和联系方式")
		}
		if in.EnglishNotice.set && !validTitle(&in.EnglishNotice.value, maxNotice, true) {
			return nil, invalid("请用 2000 字以内填写英文版的用途和联系方式")
		}
		purpose := in.Purpose.value
		if in.Purpose.set && purpose != "pilot" && purpose != "live" && purpose != "demo" {
			return nil, invalid("请选择预调查、正式调查或演示")
		}
		var individual int64
		if in.Individual.set {
			if !in.Individual.value {
				return nil, invalid("逐份回收须明确告知参与者")
			}
			individual = 1
		}
		if in.RetentionDays < 1 || in.RetentionDays > 365 {
			return nil, invalid("保留期限应为 1 至 365 天")
		}
		now := time.Now().UnixMilli()
		lifetime := int64(in.RetentionDays) * (24 * time.Hour).Milliseconds()
		old, err := q.GetSurveyPublication(ctx, store.GetSurveyPublicationParams{SurveyCode: code, RequestID: in.RequestID})
		if err == nil {
			if old.Revision != in.Revision || old.Notice != in.Notice || old.ExpiresAt-old.CreatedAt != lifetime ||
				old.Purpose != purpose || old.EnglishNotice != in.EnglishNotice.value || old.Individual != individual {
				return nil, errRetry
			}
			if old.ExpiresAt <= now {
				return nil, sql.ErrNoRows
			}
			d, err := readDefinition(old.Definition)
			if err != nil {
				return nil, err
			}
			total, err := q.CountSurveyResponses(ctx, old.ID)
			return batch{ID: old.ID, Revision: old.Revision, Title: *d.Title, Notice: old.Notice,
				EnglishID: old.EnglishID, EnglishNotice: old.EnglishNotice, Purpose: old.Purpose, Individual: old.Individual != 0,
				CreatedAt: timestamp(old.CreatedAt), ExpiresAt: timestamp(old.ExpiresAt), Closed: old.Closed != 0, Total: total}, err
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		s, err := q.GetSurvey(ctx, code)
		if err != nil {
			return nil, err
		}
		if s.Revision != in.Revision {
			return nil, errRevision
		}
		d, err := readDefinition(s.Definition)
		if err != nil {
			return nil, err
		}
		if (d.Format == studyFormat) != in.Purpose.set {
			return nil, invalid("只有研究卷需要指定批次用途")
		}
		if d.English.set != in.EnglishNotice.set {
			return nil, invalid("请为每个语言入口分别填写用途与联系方式")
		}
		var englishID string
		if d.English.set {
			englishID, err = httpx.GenerateCode(16)
			if err != nil {
				return nil, err
			}
		}
		id, err := httpx.GenerateCode(16)
		if err != nil {
			return nil, err
		}
		err = q.PublishSurvey(ctx, store.PublishSurveyParams{ID: id, SurveyCode: code, Revision: s.Revision, RequestID: in.RequestID,
			Definition: s.Definition, Notice: in.Notice, CreatedAt: now, ExpiresAt: now + lifetime,
			EnglishID: englishID, EnglishNotice: in.EnglishNotice.value, Purpose: purpose, Individual: individual})
		if err == nil && d.Format == studyFormat {
			err = d.publishImages(ctx, q, code, id)
		}
		return batch{ID: id, Revision: s.Revision, Title: *d.Title, Notice: in.Notice, CreatedAt: timestamp(now), ExpiresAt: timestamp(now + lifetime),
			EnglishID: englishID, EnglishNotice: in.EnglishNotice.value, Purpose: purpose, Individual: in.Individual.value}, err
	})
}

func (h *Handler) closeBatch(w http.ResponseWriter, r *http.Request) {
	h.owner(w, r, nil, func(q *store.Queries) (any, error) {
		n, err := q.CloseSurveyBatch(r.Context(), store.CloseSurveyBatchParams{SurveyCode: r.PathValue("code"), ID: r.PathValue("batch"), NowMs: time.Now().UnixMilli()})
		if err == nil && n == 0 {
			return nil, sql.ErrNoRows
		}
		return nil, err
	})
}
