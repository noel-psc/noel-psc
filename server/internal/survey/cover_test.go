package survey

import (
	"encoding/json"
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/db"
	"github.com/noel-psc/noel-psc/server/internal/store"
)

func TestSurveyCoverInvitation(t *testing.T) {
	ctx := t.Context()
	database, err := db.Open(ctx, ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = database.Close() })
	h := NewHandler(database)
	mux := http.NewServeMux()
	h.RegisterPublicRoutes(mux)
	get := func(path string, want int) string {
		t.Helper()
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequestWithContext(ctx, "GET", "/api/v1/forms/"+path, nil))
		if w.Code != want {
			t.Fatalf("%s returned %d, want %d: %s", path, w.Code, want, w.Body.String())
		}
		if want == 200 && strings.HasPrefix(path, "covers/") &&
			(w.Header().Get("Cross-Origin-Resource-Policy") != "same-origin" || !strings.Contains(w.Header().Get("Cache-Control"), "no-store")) {
			t.Fatal("public cover did not retain image origin and cache protections")
		}
		return w.Body.String()
	}
	style := map[string]string{"palette": "letter", "font": "serif", "progress": "bar"}
	hidden := map[string]string{"progress": "hidden"}
	now := time.Now()
	publish := func(code, settings string) {
		t.Helper()
		raw := withAppearance(studyWalk, settings)
		d, err := readDefinition(raw)
		if err != nil {
			t.Fatal(err)
		}
		draftCode := "draft-" + code
		if err := h.q.CreateSurvey(ctx, store.CreateSurveyParams{Code: draftCode, Definition: raw, NowMs: now.UnixMilli()}); err != nil {
			t.Fatal(err)
		}
		if err := d.syncImages(ctx, h.q, draftCode); err != nil {
			t.Fatal(err)
		}
		_, err = h.transaction(ctx, func(q *store.Queries) (any, error) {
			if err := q.PublishSurvey(ctx, store.PublishSurveyParams{ID: code, EnglishID: code + "-en", SurveyCode: draftCode,
				Revision: 1, Definition: raw, CreatedAt: now.UnixMilli(), ExpiresAt: now.Add(time.Hour).UnixMilli()}); err != nil {
				return nil, err
			}
			return nil, d.publishImages(ctx, q, draftCode, code)
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	for id, data := range map[string]string{photoID: "north", "bbbbbbbbbbbbbbbbbbbbbbbb": "south"} {
		if err := h.q.CreateSurveyImage(ctx, store.CreateSurveyImageParams{ID: id, Mime: "image/png", Data: []byte(data)}); err != nil {
			t.Fatal(err)
		}
	}
	publish("shared", `{"cover":`+photoA+`,"englishCover":{"id":"`+photoID+`","alt":"Map"}}`)
	publish("separate", `{"cover":`+photoA+`,"englishCover":`+photoB+`}`)
	publish("plain", `{"palette":"letter","font":"serif","progress":"bar"}`)
	publish("onlyzh", `{"cover":`+photoA+`}`)
	publish("onlyen", `{"progress":"hidden","englishCover":`+photoB+`}`)
	seen := make(map[string]string)
	for _, tc := range []struct {
		path               string
		style              map[string]string
		alt, caption, data string
	}{
		{"shared", nil, "北岸地图", "北岸码头", "north"},
		{"shared-en", nil, "Map", "", "north"},
		{"separate", nil, "北岸地图", "北岸码头", "north"},
		{"separate-en", nil, "南岸地图", "", "south"},
		{"plain", style, "", "", ""},
		{"plain-en", style, "", "", ""},
		{"onlyzh", nil, "北岸地图", "北岸码头", "north"},
		{"onlyzh-en", nil, "", "", ""},
		{"onlyen", hidden, "", "", ""},
		{"onlyen-en", hidden, "南岸地图", "", "south"},
	} {
		raw := get(tc.path, 200)
		var info struct {
			Style map[string]string
			Cover *struct{ ID, Alt, Caption string }
		}
		if err := json.Unmarshal([]byte(raw), &info); err != nil || !maps.Equal(info.Style, tc.style) ||
			(tc.style == nil && strings.Contains(raw, `"style"`)) || strings.Contains(raw, photoID) ||
			strings.Contains(raw, "bbbbbbbbbbbbbbbbbbbbbbbb") || strings.Contains(raw, "englishCover") {
			t.Fatalf("%s disclosed private data or changed style: %s, %v", tc.path, raw, err)
		}
		if tc.alt == "" {
			if strings.Contains(raw, `"cover"`) {
				t.Fatalf("%s inherited a cover: %s", tc.path, raw)
			}
			continue
		}
		if info.Cover == nil || info.Cover.Alt != tc.alt || info.Cover.Caption != tc.caption ||
			!illustrationID.MatchString(info.Cover.ID) || seen[info.Cover.ID] != "" {
			t.Fatalf("%s lost metadata or reused a ticket: %s", tc.path, raw)
		}
		ticket := info.Cover.ID
		seen[ticket] = tc.path
		if get(tc.path, 200) != raw || get("covers/"+ticket, 200) != tc.data {
			t.Fatalf("%s changed its invitation or returned another image", tc.path)
		}
		get("images/"+ticket, 404)
		get(ticket, 404)
	}
	for _, key := range []string{photoID, "bbbbbbbbbbbbbbbbbbbbbbbb", "shared", "shared-en"} {
		get("covers/"+key, 404)
	}
	if _, err := h.q.CloseSurveyBatch(ctx, store.CloseSurveyBatchParams{SurveyCode: "draft-shared", ID: "shared", NowMs: now.UnixMilli()}); err != nil {
		t.Fatal(err)
	}
	for ticket, path := range seen {
		if path == "shared" || path == "shared-en" {
			get("covers/"+ticket, 404)
		} else {
			get("covers/"+ticket, 200)
		}
	}
}
