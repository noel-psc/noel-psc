package app

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/noel-psc/noel-psc/server/internal/config"
	"github.com/noel-psc/noel-psc/server/internal/db"
)

func newTestServer(t *testing.T, rpm, burst int) (*httptest.Server, *App) {
	t.Helper()
	sqlDB, err := db.Open(context.Background(), ":memory:")
	if err != nil {
		t.Fatalf("open test db: %v", err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	logger := slog.New(slog.NewJSONHandler(io.Discard, nil))
	a, err := New(sqlDB, config.Config{
		RateLimitRPM:   rpm,
		RateLimitBurst: burst,
	}, logger)
	if err != nil {
		t.Fatalf("create app: %v", err)
	}
	srv := httptest.NewServer(a.Handler())
	t.Cleanup(srv.Close)
	return srv, a
}

func doJSON(t *testing.T, client *http.Client, method, url string, body any, headers map[string]string) (*http.Response, []byte) {
	t.Helper()
	var reader io.Reader
	if body != nil {
		buf, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal request: %v", err)
		}
		reader = bytes.NewReader(buf)
	}
	req, err := http.NewRequest(method, url, reader)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("http %s %s: %v", method, url, err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("read response: %v", err)
	}
	return resp, raw
}

func TestHealthzSPARoutingAndNotFoundJSON(t *testing.T) {
	srv, _ := newTestServer(t, 0, 0)
	client := srv.Client()

	resp, body := doJSON(t, client, http.MethodGet, srv.URL+"/healthz", nil, nil)
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(body), `"status":"ok"`) {
		t.Fatalf("unexpected /healthz: %d %s", resp.StatusCode, body)
	}
	if resp.Header.Get("X-Request-Id") == "" {
		t.Fatal("expected X-Request-Id header")
	}

	resp, body = doJSON(t, client, http.MethodGet, srv.URL+"/api/v1/unknown", nil, nil)
	if resp.StatusCode != http.StatusNotFound || !strings.Contains(string(body), `"NOT_FOUND"`) {
		t.Fatalf("unexpected unknown api response: %d %s", resp.StatusCode, body)
	}

	resp, body = doJSON(t, client, http.MethodGet, srv.URL+"/tools/draw/abc1234567", nil, nil)
	if resp.StatusCode != http.StatusOK || !strings.Contains(resp.Header.Get("Content-Type"), "text/html") {
		t.Fatalf("expected SPA HTML fallback, got %d %s (%s)", resp.StatusCode, resp.Header.Get("Content-Type"), body)
	}
}

func TestDrawRoomHTTPLifecycle(t *testing.T) {
	srv, _ := newTestServer(t, 0, 0)
	client := srv.Client()

	resp, body := doJSON(t, client, http.MethodPost, srv.URL+"/api/v1/draw/rooms", map[string]any{
		"title":         "HTTP 抽签测试",
		"allowSelfJoin": true,
		"candidates":    []string{"Alice", "Bob"},
	}, nil)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create room: %d %s", resp.StatusCode, body)
	}
	var created struct {
		Room        struct{ Code string } `json:"room"`
		ManageToken string                `json:"manageToken"`
	}
	if err := json.Unmarshal(body, &created); err != nil {
		t.Fatalf("unmarshal create room: %v", err)
	}

	// Self-join
	resp, body = doJSON(t, client, http.MethodPost, srv.URL+"/api/v1/draw/rooms/"+created.Room.Code+"/candidates", map[string]any{
		"names": []string{"Carol"},
	}, nil)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("self-join: %d %s", resp.StatusCode, body)
	}

	// Unauthorized round execution -> 401
	resp, _ = doJSON(t, client, http.MethodPost, srv.URL+"/api/v1/draw/rooms/"+created.Room.Code+"/rounds", map[string]any{
		"mode":  "pick",
		"count": 2,
	}, nil)
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without manage token, got %d", resp.StatusCode)
	}

	// Valid round execution -> 201
	resp, body = doJSON(t, client, http.MethodPost, srv.URL+"/api/v1/draw/rooms/"+created.Room.Code+"/rounds", map[string]any{
		"mode":  "pick",
		"count": 2,
	}, map[string]string{"X-Manage-Token": created.ManageToken})
	if resp.StatusCode != http.StatusCreated || !strings.Contains(string(body), `"winners"`) {
		t.Fatalf("execute round failed: %d %s", resp.StatusCode, body)
	}
}

func TestSchedulePollHTTPLifecycleAndICS(t *testing.T) {
	srv, _ := newTestServer(t, 0, 0)
	client := srv.Client()

	resp, body := doJSON(t, client, http.MethodPost, srv.URL+"/api/v1/schedule/polls", map[string]any{
		"title":       "约时间回归",
		"description": "15分钟粒度测试",
		"dateMode":    "specific_dates",
		"dates":       []string{"2026-12-16"},
		"startMinute": 1140,
		"endMinute":   1260,
		"slotMinutes": 15,
		"timezone":    "Asia/Shanghai",
	}, nil)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create poll: %d %s", resp.StatusCode, body)
	}
	var created struct {
		Poll        struct{ Code string } `json:"poll"`
		ManageToken string                `json:"manageToken"`
	}
	if err := json.Unmarshal(body, &created); err != nil {
		t.Fatalf("unmarshal create poll: %v", err)
	}
	code := created.Poll.Code

	// Alice creates availability -> 201 + participantToken
	resp, body = doJSON(t, client, http.MethodPut, srv.URL+"/api/v1/schedule/polls/"+code+"/responses", map[string]any{
		"name": "Alice",
		"slots": []map[string]any{
			{"dateKey": "2026-12-16", "minuteOfDay": 1140, "status": "available"},
			{"dateKey": "2026-12-16", "minuteOfDay": 1155, "status": "available"},
		},
	}, nil)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("Alice upsert: %d %s", resp.StatusCode, body)
	}
	var aliceResp struct {
		ParticipantToken string `json:"participantToken"`
	}
	_ = json.Unmarshal(body, &aliceResp)

	// Someone else tries Alice's name without token -> 409
	resp, _ = doJSON(t, client, http.MethodPut, srv.URL+"/api/v1/schedule/polls/"+code+"/responses", map[string]any{
		"name":  "alice",
		"slots": []map[string]any{},
	}, nil)
	if resp.StatusCode != http.StatusConflict {
		t.Fatalf("expected 409 on duplicate name without token, got %d", resp.StatusCode)
	}

	// Alice updates with token -> 200
	resp, _ = doJSON(t, client, http.MethodPut, srv.URL+"/api/v1/schedule/polls/"+code+"/responses", map[string]any{
		"name": "Alice",
		"slots": []map[string]any{
			{"dateKey": "2026-12-16", "minuteOfDay": 1140, "status": "available"},
		},
	}, map[string]string{"X-Participant-Token": aliceResp.ParticipantToken})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 with participant token, got %d", resp.StatusCode)
	}

	// Unfinalized ICS -> 409
	resp, _ = doJSON(t, client, http.MethodGet, srv.URL+"/api/v1/schedule/polls/"+code+"/calendar.ics", nil, nil)
	if resp.StatusCode != http.StatusConflict {
		t.Fatalf("expected 409 for unfinalized ICS, got %d", resp.StatusCode)
	}

	// Creator finalizes slot -> 200
	resp, _ = doJSON(t, client, http.MethodPatch, srv.URL+"/api/v1/schedule/polls/"+code, map[string]any{
		"finalizedSlot": map[string]any{
			"dateKey":     "2026-12-16",
			"startMinute": 1140,
			"endMinute":   1170,
			"note":        "Room 301",
		},
	}, map[string]string{"X-Manage-Token": created.ManageToken})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("finalize patch: %d", resp.StatusCode)
	}

	// Export ICS -> 200 text/calendar
	resp, body = doJSON(t, client, http.MethodGet, srv.URL+"/api/v1/schedule/polls/"+code+"/calendar.ics", nil, nil)
	if resp.StatusCode != http.StatusOK || !strings.Contains(resp.Header.Get("Content-Type"), "text/calendar") || !strings.Contains(string(body), "BEGIN:VEVENT") {
		t.Fatalf("unexpected ICS response: %d %s %s", resp.StatusCode, resp.Header.Get("Content-Type"), body)
	}
}

func TestRateLimiterAndExpiredCleanup(t *testing.T) {
	srv, a := newTestServer(t, 60, 2)
	client := srv.Client()

	for i := 0; i < 2; i++ {
		resp, _ := doJSON(t, client, http.MethodPost, srv.URL+"/api/v1/draw/rooms", map[string]any{
			"title":         "Burst",
			"allowSelfJoin": true,
		}, nil)
		if resp.StatusCode != http.StatusCreated {
			t.Fatalf("request %d failed: %d", i+1, resp.StatusCode)
		}
	}

	resp, body := doJSON(t, client, http.MethodPost, srv.URL+"/api/v1/draw/rooms", map[string]any{
		"title":         "RateLimited",
		"allowSelfJoin": true,
	}, nil)
	if resp.StatusCode != http.StatusTooManyRequests || !strings.Contains(string(body), `"RATE_LIMITED"`) {
		t.Fatalf("expected 429 RATE_LIMITED, got %d %s", resp.StatusCode, body)
	}

	// Force-expire rows directly in DB and verify RunCleanupOnce deletes them
	past := time.Now().UTC().Add(-time.Hour).Format(time.RFC3339)
	if _, err := a.db.Exec(`UPDATE draw_rooms SET expires_at = ?`, past); err != nil {
		t.Fatalf("expire rooms: %v", err)
	}
	if err := a.RunCleanupOnce(context.Background()); err != nil {
		t.Fatalf("cleanup failed: %v", err)
	}
	var count int
	if err := a.db.QueryRow(`SELECT COUNT(*) FROM draw_rooms`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("expected 0 remaining draw_rooms, got %d (err=%v)", count, err)
	}
}

func TestSSERealtimeSyncStreams(t *testing.T) {
	srv, _ := newTestServer(t, 0, 0)
	client := srv.Client()

	// Create draw room
	resp, body := doJSON(t, client, http.MethodPost, srv.URL+"/api/v1/draw/rooms", map[string]any{
		"title":         "SSE 联机测试",
		"allowSelfJoin": true,
		"candidates":    []string{"A", "B"},
	}, nil)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create room: %d %s", resp.StatusCode, body)
	}
	var created struct {
		Room        struct{ Code string } `json:"room"`
		ManageToken string                `json:"manageToken"`
	}
	_ = json.Unmarshal(body, &created)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	sseReq, err := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL+"/api/v1/draw/rooms/"+created.Room.Code+"/events", nil)
	if err != nil {
		t.Fatalf("new sse request: %v", err)
	}
	sseResp, err := client.Do(sseReq)
	if err != nil {
		t.Fatalf("connect sse: %v", err)
	}
	defer sseResp.Body.Close()
	if sseResp.StatusCode != http.StatusOK || !strings.Contains(sseResp.Header.Get("Content-Type"), "text/event-stream") {
		t.Fatalf("unexpected sse response: %d %s", sseResp.StatusCode, sseResp.Header.Get("Content-Type"))
	}

	linesCh := make(chan string, 32)
	go func() {
		scanner := bufio.NewScanner(sseResp.Body)
		for scanner.Scan() {
			linesCh <- scanner.Text()
		}
		close(linesCh)
	}()

	waitForSSEText(t, linesCh, "event: presence")

	// Trigger concurrent mutation and confirm live room_updated frame arrives
	resp, _ = doJSON(t, client, http.MethodPost, srv.URL+"/api/v1/draw/rooms/"+created.Room.Code+"/candidates", map[string]any{
		"names": []string{"C"},
	}, nil)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("self-join failed: %d", resp.StatusCode)
	}

	waitForSSEText(t, linesCh, "event: room_updated")
	cancel()
}

func waitForSSEText(t *testing.T, lines <-chan string, needle string) {
	t.Helper()
	deadline := time.After(3 * time.Second)
	for {
		select {
		case line, ok := <-lines:
			if !ok {
				t.Fatalf("SSE stream closed before receiving %q", needle)
			}
			if strings.Contains(line, needle) {
				return
			}
		case <-deadline:
			t.Fatalf("timed out waiting for SSE line %q", needle)
		}
	}
}
