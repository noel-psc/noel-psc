package survey

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/imageupload"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

const imageKeyLength = 24

func (h *Handler) uploadImage(w http.ResponseWriter, r *http.Request) {
	if !h.sameOrigin(w, r) {
		return
	}
	ctx := r.Context()
	if err := access.RequireOwner(ctx, h.q); err != nil {
		respond(w, r, nil, err)
		return
	}
	mediaType, data := imageupload.Read(w, r, imageupload.Static)
	if data == nil {
		return
	}
	id, err := httpx.GenerateCode(imageKeyLength)
	if err != nil {
		respond(w, r, nil, err)
		return
	}
	_, err = h.runAsOwner(ctx, func(q *store.Queries) (any, error) {
		return nil, q.CreateSurveyImage(ctx, store.CreateSurveyImageParams{ID: id, Mime: mediaType, Data: data})
	})
	if err != nil {
		respond(w, r, nil, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, map[string]string{"id": id})
}

func (h *Handler) ownerImage(w http.ResponseWriter, r *http.Request) {
	if !h.sameOrigin(w, r) {
		return
	}
	ctx := r.Context()
	result, err := h.runAsOwner(ctx, func(q *store.Queries) (any, error) {
		return q.GetSurveyImage(ctx, r.PathValue("image"))
	})
	if err != nil {
		respond(w, r, nil, err)
		return
	}
	row := result.(store.GetSurveyImageRow)
	writeImage(w, r, row.Mime, row.Data)
}

func (h *Handler) coverImage(w http.ResponseWriter, r *http.Request) {
	if !h.sameOrigin(w, r) {
		return
	}
	row, err := h.q.GetSurveyCoverImage(r.Context(), store.GetSurveyCoverImageParams{
		Ticket: r.PathValue("image"), NowMs: time.Now().UnixMilli(),
	})
	if err != nil {
		respond(w, r, nil, err)
		return
	}
	writeImage(w, r, row.Mime, row.Data)
}

func (h *Handler) stepImage(w http.ResponseWriter, r *http.Request) {
	if !h.sameOrigin(w, r) {
		return
	}
	row, err := h.q.GetSurveyStepImage(r.Context(), store.GetSurveyStepImageParams{
		Ticket: r.PathValue("image"), NowMs: time.Now().UnixMilli(),
	})
	if err != nil {
		respond(w, r, nil, err)
		return
	}
	writeImage(w, r, row.Mime, row.Data)
}

func writeImage(w http.ResponseWriter, r *http.Request, mediaType string, data []byte) {
	w.Header().Set("Cache-Control", "no-store, no-transform")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Content-Type", mediaType)
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	if r.Method != http.MethodHead {
		_, _ = w.Write(data)
	}
}

// Both languages, including both material variants, belong to this draft.
// The caller rolls back the revision and all references on a missing image.
func (d definition) syncImages(ctx context.Context, q *store.Queries, code string) error {
	if err := q.ClearSurveyImageRefs(ctx, code); err != nil {
		return err
	}
	if d.Format != studyFormat {
		return nil
	}
	seen := make(map[string]bool)
	reference := func(img *illustration) error {
		if seen[img.ID] {
			return nil
		}
		count, err := q.ReferenceSurveyImage(ctx, store.ReferenceSurveyImageParams{SurveyCode: code, ImageID: img.ID})
		if err != nil {
			return err
		}
		if count == 0 {
			return invalid("插图不存在，请重新上传")
		}
		seen[img.ID] = true
		return nil
	}
	for _, pages := range [][]page{d.Pages, d.English.value.Pages} {
		for _, p := range pages {
			if err := p.visitImages(reference); err != nil {
				return err
			}
		}
	}
	return d.Appearance.value.visitCovers(func(_ string, img *illustration) error { return reference(img) })
}

// Freeze every image reference first. Only the two cover placements receive
// pre-consent grants, even when both point to the same upload.
func (d definition) publishImages(ctx context.Context, q *store.Queries, surveyCode, batchID string) error {
	if err := q.PublishSurveyImages(ctx, store.PublishSurveyImagesParams{BatchID: batchID, SurveyCode: surveyCode}); err != nil {
		return err
	}
	return d.Appearance.value.visitCovers(func(language string, img *illustration) error {
		// GenerateCode excludes 'i', keeping these tickets disjoint from
		// both author keys and step tickets within the 24-character format.
		suffix, err := httpx.GenerateCode(imageKeyLength - 1)
		if err != nil {
			return err
		}
		return q.GrantSurveyCover(ctx, store.GrantSurveyCoverParams{
			BatchID: batchID, Language: language, ImageID: img.ID, Ticket: "i" + suffix,
		})
	})
}

// Only grant images left on the projected page. Resumes and repeated uses of
// one illustration share a ticket until this attempt's revision changes.
func (s surveyStep) grantImages(ctx context.Context, q *store.Queries, sessionHash string) error {
	tickets := make(map[string]string)
	return s.Page.visitImages(func(img *illustration) error {
		if ticket, ok := tickets[img.ID]; ok {
			img.ID = ticket
			return nil
		}
		ticket, err := q.SurveyImageTicket(ctx, store.SurveyImageTicketParams{
			SessionHash: sessionHash, Revision: s.Revision, ImageID: img.ID,
		})
		if errors.Is(err, sql.ErrNoRows) {
			ticket, err = httpx.GenerateCode(imageKeyLength)
			if err != nil {
				return err
			}
			err = q.GrantSurveyImage(ctx, store.GrantSurveyImageParams{
				SessionHash: sessionHash, Revision: s.Revision, ImageID: img.ID, Ticket: ticket,
			})
		}
		if err != nil {
			return err
		}
		tickets[img.ID] = ticket
		img.ID = ticket
		return nil
	})
}

// DeleteUnusedImages removes uploads and detached images after the undo window.
func (h *Handler) DeleteUnusedImages(ctx context.Context) (int64, error) {
	return h.q.DeleteUnusedSurveyImages(ctx)
}
