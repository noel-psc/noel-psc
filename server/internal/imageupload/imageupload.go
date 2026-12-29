// Package imageupload bounds the memory used by owner image uploads.
package imageupload

import (
	"bytes"
	"image"
	_ "image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"mime"
	"net/http"
	"sync"

	"github.com/noel-psc/noel-psc/server/internal/httpx"
	_ "golang.org/x/image/webp"
)

const maxBytes = 8 << 20

// One full-resolution decode can occupy most of the container's memory.
// Share this slot across tools, from buffering through re-encoding.
var slot sync.Mutex

type Mode int

const (
	Original Mode = iota // Keep the uploaded bytes, including GIF animation.
	Static               // Emit only re-encoded pixels, without file metadata.
)

// Read runs after authentication and outside SQLite. A nil body means an
// error response has already been written.
func Read(w http.ResponseWriter, r *http.Request, mode Mode) (string, []byte) {
	if !slot.TryLock() {
		httpx.WriteError(w, r, http.StatusTooManyRequests, "RATE_LIMITED", "另一张插图正在上传，请稍后再试")
		return "", nil
	}
	defer slot.Unlock()

	mediaType, _, mediaErr := mime.ParseMediaType(r.Header.Get("Content-Type"))
	var data []byte
	var err error
	if r.ContentLength <= maxBytes && mediaErr == nil {
		r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
		data, err = io.ReadAll(r.Body)
	}
	if r.ContentLength > maxBytes || httpx.IsBodyTooLarge(err) {
		httpx.WriteError(w, r, http.StatusRequestEntityTooLarge, "IMAGE_TOO_LARGE", "单张插图不能超过 8 MiB")
		return "", nil
	}
	var pixels image.Image
	if mediaErr == nil && err == nil {
		pixels = decode(data, mediaType, mode)
	}
	if pixels == nil {
		formats := "PNG、JPEG 或 WebP"
		if mode == Original {
			formats = "PNG、JPEG、GIF 或 WebP"
		}
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_IMAGE", "请选择有效的 "+formats+" 图片，长宽不超过 8192 像素且总像素不超过 1600 万")
		return "", nil
	}
	if mode == Original {
		return mediaType, data
	}

	// The compressed input is no longer needed once the pixels are decoded.
	buf := bytes.NewBuffer(data[:0])
	if mediaType == "image/jpeg" {
		err = jpeg.Encode(buf, pixels, &jpeg.Options{Quality: 90})
	} else {
		// PNG also preserves transparency from WebP.
		mediaType = "image/png"
		err = png.Encode(buf, pixels)
	}
	if err != nil {
		httpx.WriteInternalError(w, r, err)
		return "", nil
	}
	return mediaType, buf.Bytes()
}

func decode(data []byte, mediaType string, mode Mode) image.Image {
	switch mediaType {
	case "image/gif":
		if mode != Original {
			return nil
		}
	case "image/png", "image/jpeg", "image/webp":
	default:
		return nil
	}
	// Bound memory before decompression. A GIF frame may be smaller than its
	// logical screen, so check both sizes independently.
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || mediaType != "image/"+format || !validSize(cfg.Width, cfg.Height) {
		return nil
	}
	pixels, _, err := image.Decode(bytes.NewReader(data))
	if err != nil || !validSize(pixels.Bounds().Dx(), pixels.Bounds().Dy()) {
		return nil
	}
	return pixels
}

func validSize(width, height int) bool {
	return width > 0 && height > 0 && width <= 8192 && height <= 8192 && width*height <= 16_000_000
}
