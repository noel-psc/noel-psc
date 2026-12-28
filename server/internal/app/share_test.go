package app

import (
	"bytes"
	"image/png"
	"testing"
)

func TestEditorialShareCard(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	note := changePublication(w, owner, createDraft(w, owner, "江心", "船过桥洞。"), "publish")
	draft := updateDraft(w, owner, note, "修订稿标题", "未发表的内容")
	const image = "/noel-card.png"
	const imageTag = `property="og:image" content="` + siteOrigin + image + `"`
	for _, path := range []string{"/", "/notes/" + note.Code} {
		resp, page := doJSON(t, w.server.Client(), "GET", w.server.URL+path, nil, owner)
		if resp.StatusCode != 200 || !bytes.Contains(page, []byte(imageTag)) || !bytes.Contains(page, []byte(`name="twitter:card" content="summary_large_image"`)) ||
			bytes.Contains(page, []byte(draft.Title)) || bytes.Contains(page, []byte(draft.Body)) {
			t.Fatalf("missing image preview or nonpublic metadata for %s", path)
		}
	}
	resp, data := doJSON(t, w.server.Client(), "GET", w.server.URL+image, nil, nil)
	cfg, err := png.DecodeConfig(bytes.NewReader(data))
	if resp.StatusCode != 200 || err != nil || resp.Header.Get("Content-Type") != "image/png" || cfg.Width != 1200 || cfg.Height != 630 {
		t.Fatalf("invalid share image: %dx%d, %v", cfg.Width, cfg.Height, err)
	}
	changePublication(w, owner, draft, "withdraw")
	gone, missing := doJSON(t, w.server.Client(), "GET", w.server.URL+"/notes/"+note.Code, nil, nil)
	if gone.StatusCode != 404 || bytes.Contains(missing, []byte(`property="og:`)) || bytes.Contains(missing, []byte(note.Title)) {
		t.Fatal("missing article retained its sharing metadata")
	}
}
