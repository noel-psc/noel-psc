package survey

import (
	"database/sql"
	"encoding/json"
	jsonv2 "encoding/json/v2"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/store"
)

type checkInfo struct {
	ID       string           `json:"id"`
	Name     string           `json:"name"`
	Revision int64            `json:"revision"`
	Language string           `json:"language"`
	Variant  optional[string] `json:"variant,omitzero"`
}

type checkRequest struct {
	checkInfo
	Answers map[string]any `json:"answers"`
}

type checkResult struct {
	checkInfo
	Issue   string        `json:"issue,omitempty"`
	Changes []checkChange `json:"changes"`
}

type checkReport struct {
	Revision int64         `json:"revision"`
	Items    []checkResult `json:"items"`
}

// A translation can still be in progress while the other edition is ready.
// Validate only the edition that supplied this trial, never substitute another.
func (d definition) checkEdition(language string) (definition, error) {
	selected, err := d.forLanguage(language)
	if err != nil {
		return definition{}, err
	}
	return selected, selected.validateEdition(true)
}

func (h *Handler) saveCheck(w http.ResponseWriter, r *http.Request) {
	var in checkRequest
	h.owner(w, r, &in, func(q *store.Queries) (any, error) {
		ctx, code := r.Context(), r.PathValue("code")
		if !keyPattern.MatchString(in.ID) || in.Revision < 1 || in.Answers == nil || len(in.Answers) > maxFields {
			return nil, invalid("请核对检查标识、修订号和试填内容")
		}
		if !validTitle(&in.Name, 60, true) || strings.TrimSpace(in.Name) != in.Name || strings.ContainsAny(in.Name, "\r\n\v\f\u0085\u2028\u2029") {
			return nil, invalid("检查名称限 1 至 60 字，不能换行或在首尾留空白")
		}
		if in.Variant.set && in.Variant.value != "A" && in.Variant.value != "B" {
			return nil, invalid("请指定材料 A 或 B")
		}
		// Keep a stable ordering of answer keys across retries. Recover a committed
		// write before checking the current revision or the remaining capacity.
		body, err := json.Marshal(in)
		if err != nil {
			return nil, err
		}
		previous, err := q.GetSurveyCheckRequest(ctx, store.GetSurveyCheckRequestParams{SurveyCode: code, ID: in.ID})
		if err == nil {
			if previous != string(body) {
				return nil, errRetry
			}
			return nil, nil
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
		count, err := q.CountSurveyChecks(ctx, code)
		if err != nil {
			return nil, err
		}
		if count >= 32 {
			return nil, invalid("每份问卷最多保存 32 条路径检查，请先移除不再需要的检查")
		}
		var d definition
		if err = jsonv2.Unmarshal([]byte(s.Definition), &d, jsonv2.RejectUnknownMembers(true)); err != nil {
			return nil, err
		}
		selected, err := d.checkEdition(in.Language)
		if err != nil {
			return nil, err
		}
		baseline, err := capturePath(selected, in.Variant.value, in.Answers)
		if err != nil {
			return nil, err
		}
		expected, err := json.Marshal(baseline)
		if err != nil {
			return nil, err
		}
		return nil, q.CreateSurveyCheck(ctx, store.CreateSurveyCheckParams{
			SurveyCode: code, ID: in.ID, Request: string(body), Expected: string(expected), CreatedAt: time.Now().UnixMilli(),
		})
	})
}

func (h *Handler) runChecks(w http.ResponseWriter, r *http.Request) {
	var candidate struct {
		Revision   int64      `json:"revision"`
		Definition definition `json:"definition"`
	}
	var body any
	if r.Method == http.MethodPost {
		body = &candidate
	}
	h.owner(w, r, body, func(q *store.Queries) (any, error) {
		ctx, code := r.Context(), r.PathValue("code")
		if body != nil && candidate.Revision < 1 {
			return nil, invalid("缺少问卷修订号")
		}
		s, err := q.GetSurvey(ctx, code)
		if err != nil {
			return nil, err
		}
		var selectEdition func(string) (definition, error)
		if body != nil {
			if candidate.Revision != s.Revision {
				return nil, errRevision
			}
			// A proposed replacement must be complete even without saved trials.
			if err := candidate.Definition.validate(true); err != nil {
				return nil, err
			}
			selectEdition = candidate.Definition.forLanguage
		}
		rows, err := q.ListSurveyChecks(ctx, code)
		if err != nil {
			return nil, err
		}
		report := checkReport{Revision: s.Revision, Items: make([]checkResult, len(rows))}
		if len(rows) == 0 {
			return report, nil
		}
		if selectEdition == nil {
			var d definition
			if err = jsonv2.Unmarshal([]byte(s.Definition), &d, jsonv2.RejectUnknownMembers(true)); err != nil {
				return nil, err
			}
			selectEdition = d.checkEdition
		}
		type editionCheck struct {
			form definition
			err  error
		}
		editions := make(map[string]editionCheck, 2)
		for i, row := range rows {
			var in checkRequest
			if err = jsonv2.Unmarshal([]byte(row.Request), &in, jsonv2.RejectUnknownMembers(true)); err != nil {
				return nil, err
			}
			edition, found := editions[in.Language]
			if !found {
				edition.form, edition.err = selectEdition(in.Language)
				editions[in.Language] = edition
			}
			item := &report.Items[i]
			item.checkInfo = in.checkInfo
			if edition.err != nil {
				item.Issue = edition.err.Error()
				item.Changes = []checkChange{}
				continue
			}
			var expected checkExpectation
			if err = json.Unmarshal([]byte(row.Expected), &expected); err != nil {
				return nil, err
			}
			item.Changes = comparePath(edition.form, in.Variant.value, in.Answers, expected)
		}
		return report, nil
	})
}

func (h *Handler) deleteCheck(w http.ResponseWriter, r *http.Request) {
	h.owner(w, r, nil, func(q *store.Queries) (any, error) {
		ctx, code, id := r.Context(), r.PathValue("code"), r.PathValue("check")
		if !keyPattern.MatchString(id) {
			return nil, invalid("路径检查标识无效")
		}
		if _, err := q.GetSurvey(ctx, code); err != nil {
			return nil, err
		}
		return nil, q.DeleteSurveyCheck(ctx, store.DeleteSurveyCheckParams{SurveyCode: code, ID: id})
	})
}
