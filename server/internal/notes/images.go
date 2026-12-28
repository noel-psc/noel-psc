package notes

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"mime"
	"net/http"
	"strconv"
	"strings"

	"github.com/noel-psc/noel-psc/server/internal/access"
	"github.com/noel-psc/noel-psc/server/internal/httpx"
	"github.com/noel-psc/noel-psc/server/internal/store"
	_ "golang.org/x/image/webp"
)

const maxImageBytes = 8 << 20

func (h *Handler) uploadImage(w http.ResponseWriter, r *http.Request) {
	// One full-resolution decode can occupy most of the container's memory.
	// Reserve the slot before buffering the upload, outside the SQLite transaction.
	if !h.upload.TryLock() {
		httpx.WriteError(w, r, http.StatusTooManyRequests, "RATE_LIMITED", "另一张插图正在上传，请稍后再试")
		return
	}
	defer h.upload.Unlock()
	mediaType, _, mediaErr := mime.ParseMediaType(r.Header.Get("Content-Type"))
	var data []byte
	var err error
	if r.ContentLength <= maxImageBytes && mediaErr == nil {
		r.Body = http.MaxBytesReader(w, r.Body, maxImageBytes)
		data, err = io.ReadAll(r.Body)
	}
	var tooLarge *http.MaxBytesError
	if r.ContentLength > maxImageBytes || errors.As(err, &tooLarge) {
		httpx.WriteError(w, r, http.StatusRequestEntityTooLarge, "IMAGE_TOO_LARGE", "单张插图不能超过 8 MiB")
		return
	}
	if mediaErr != nil || err != nil || !validImage(data, mediaType) {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_IMAGE", "请选择有效的 PNG、JPEG、GIF 或 WebP 图片，长宽不超过 8192 像素且总像素不超过 1600 万")
		return
	}
	id, err := httpx.GenerateCode(24)
	if err != nil {
		writeError(w, r, err)
		return
	}
	ctx := r.Context()
	tx, q, err := h.beginWrite(ctx)
	if err != nil {
		writeError(w, r, err)
		return
	}
	defer tx.Rollback()
	if err := q.CreateNoteImage(ctx, store.CreateNoteImageParams{ID: id, Mime: mediaType, Data: data}); err != nil {
		writeError(w, r, err)
		return
	}
	if err := tx.Commit(); err != nil {
		writeError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, map[string]string{"src": imagePath + id})
}

func validImage(data []byte, mediaType string) bool {
	switch mediaType {
	case "image/png", "image/jpeg", "image/gif", "image/webp":
	default:
		return false
	}
	// Bound decoded memory before decompressing. A valid header alone does
	// not prove that the file contains a decodable image.
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || mediaType != "image/"+format || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 8192 || cfg.Height > 8192 || cfg.Width*cfg.Height > 16_000_000 {
		return false
	}
	_, _, err = image.Decode(bytes.NewReader(data))
	return err == nil
}

// Read the session and publication references from a single snapshot.
func (h *Handler) readImage(ctx context.Context, id string) (store.GetNoteImageRow, error) {
	tx, err := h.db.BeginTx(ctx, nil)
	if err != nil {
		return store.GetNoteImageRow{}, err
	}
	defer tx.Rollback()
	q := h.q.WithTx(tx)
	return q.GetNoteImage(ctx, store.GetNoteImageParams{ID: id, Owner: access.RequireOwner(ctx, q) == nil})
}

func (h *Handler) image(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	row, err := h.readImage(r.Context(), id)
	if errors.Is(err, sql.ErrNoRows) {
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "插图不存在")
		return
	}
	if err != nil {
		writeError(w, r, err)
		return
	}
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	if row.IsPublished == 1 {
		etag := `"img-` + id + `"`
		w.Header().Set("Cache-Control", "public, no-cache")
		w.Header().Set("ETag", etag)
		if matchETag(r.Header.Get("If-None-Match"), etag) {
			w.WriteHeader(http.StatusNotModified)
			return
		}
	} else {
		w.Header().Set("Cache-Control", "no-store, no-transform")
	}
	w.Header().Set("Content-Type", row.Mime)
	w.Header().Set("Content-Length", strconv.Itoa(len(row.Data)))
	if r.Method != http.MethodHead {
		_, _ = w.Write(row.Data)
	}
}

func matchETag(header, etag string) bool {
	for part := range strings.SplitSeq(header, ",") {
		tag := strings.TrimSpace(part)
		if tag == "*" || tag == etag || strings.TrimPrefix(tag, "W/") == etag {
			return true
		}
	}
	return false
}

// DeleteUnusedImages removes images left unreferenced for over a day.
func DeleteUnusedImages(ctx context.Context, db *sql.DB) (int64, error) {
	return store.New(db).DeleteUnusedNoteImages(ctx)
}
