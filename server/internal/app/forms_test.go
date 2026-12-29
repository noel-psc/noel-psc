package app

import (
	"bytes"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/noel-psc/noel-psc/server/internal/config"
	"github.com/noel-psc/noel-psc/server/internal/db"
)

func TestSurveyHostsAndPrivateLogs(t *testing.T) {
	database, err := db.Open(t.Context(), ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	var output bytes.Buffer
	a, err := New(database, config.Config{}, slog.New(slog.NewJSONHandler(&output, nil)))
	if err != nil {
		t.Fatal(err)
	}
	const invitation = "abcdabcdabcdabcd"
	const origin = "https://q.noel-psc.cn"
	for _, tc := range []struct {
		url    string
		status int
	}{
		{origin + "/" + invitation, 200},
		{origin + "/", 404},
		{origin + "/tools/survey/example", 404},
		{origin + "/api/v1/forms/" + invitation, 404},
		{origin + "/workspace", 404},
		{origin + "/api/v1/workspace/session", 404},
		{origin + "/api/v1/notes", 404},
		{origin + "/assets/", 404},
		{origin + "/survey.html", 404},
		{origin + "/index.html", 404},
		{origin + "/theme-init.js", 200},
		{siteOrigin + "/api/v1/workspace/surveys/" + invitation, 401},
		{siteOrigin + "/api/v1/workspace/survey-images/" + invitation + "abcdefgh", 401},
		{origin + "/api/v1/forms/images/" + invitation + "abcdefgh", 404},
		{origin + "/api/v1/forms/covers/" + invitation + "abcdefgh", 404},
		{siteOrigin + "/api/v1/forms/covers/" + invitation + "abcdefgh", 404},
		{siteOrigin + "/api/v1/forms/" + invitation, 404},
		{"https://q.noel-psc.cn.invalid/" + invitation, 421},
	} {
		output.Reset()
		req := httptest.NewRequest(http.MethodGet, tc.url, nil)
		req.Header.Set("X-Request-Id", "caller-trace-id")
		req.RemoteAddr = "192.0.2.11:5678"
		rec := httptest.NewRecorder()
		a.Handler().ServeHTTP(rec, req)
		if rec.Code != tc.status {
			t.Fatalf("%s: got %d want %d", tc.url, rec.Code, tc.status)
		}
		if strings.HasPrefix(tc.url, origin+"/") {
			if rec.Header().Get("Referrer-Policy") != "no-referrer" || rec.Header().Get("Set-Cookie") != "" || rec.Header().Get("Location") != "" {
				t.Fatalf("unexpected headers for %s", tc.url)
			}
			if rec.Code == http.StatusNotFound && strings.HasPrefix(rec.Header().Get("Content-Type"), "text/html") {
				t.Fatalf("respondent request reached an HTML error page: %s", tc.url)
			}
		}
		if tc.status != 421 && (!strings.Contains(output.String(), "http_request") || !strings.Contains(output.String(), "request_id")) {
			t.Fatal("missing structured request log")
		}
		for _, value := range []string{invitation, "192.0.2.11", "client_ip", "caller-trace-id"} {
			if strings.Contains(output.String(), value) {
				t.Fatalf("survey log exposed %s", value)
			}
		}
	}
}
