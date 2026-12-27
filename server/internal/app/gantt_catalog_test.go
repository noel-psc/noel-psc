package app

import (
	"bytes"
	"encoding/json"
	"testing"
	"time"
)

const ganttListPath = "/api/v1/workspace/gantt"

type ganttSummary struct {
	Code, Title, Mode          string
	Archived                   bool
	Total, Completed, Revision int
	ExpiresAt                  time.Time
}

func expectGanttSummary(t *testing.T, raw []byte, want ganttSummary) {
	t.Helper()
	var got ganttSummary
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&got); err != nil || got != want {
		t.Fatalf("unexpected board summary or private details exposed: got %+v, want %+v, err %v", got, want, err)
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"code", "title", "archived", "mode", "total", "completed", "revision"} {
		if len(fields[name]) == 0 || string(fields[name]) == "null" {
			t.Fatalf("missing %s in summary", name)
		}
	}
	if want.ExpiresAt.IsZero() && fields["expiresAt"] != nil {
		t.Fatal("permanent summary included an expiration date")
	}
}

func (w *workspaceTest) expectGanttList(owner map[string]string, want ...ganttSummary) {
	w.t.Helper()
	_, raw := w.request("GET", ganttListPath, nil, owner, 200)
	var rows []json.RawMessage
	if err := json.Unmarshal(raw, &rows); err != nil || rows == nil || len(rows) != len(want) {
		w.t.Fatalf("unexpected workspace list: got %d, want %d, err %v", len(rows), len(want), err)
	}
	for i := range want {
		expectGanttSummary(w.t, rows[i], want[i])
	}
}

func (w *workspaceTest) createWorkspaceGantt(owner map[string]string, mode string, data map[string]any) ganttFixture {
	w.t.Helper()
	policy := map[string]any{"workspace": true, "mode": mode}
	if mode == "password" {
		policy["passphrase"] = testPassphrase
	}
	_, raw := w.request("POST", boardsPath, map[string]any{"data": data, "access": policy}, owner, 201)
	var f ganttFixture
	if err := json.Unmarshal(raw, &f); err != nil || f.Board.Code == "" || !f.Board.CanManage || bytes.Contains(raw, []byte(`"expiresAt"`)) || bytes.Contains(raw, []byte(`"manageToken"`)) {
		w.t.Fatalf("invalid permanent board: %v", err)
	}
	f.url = w.server.URL + boardsPath + "/" + f.Board.Code
	return f
}

func TestGanttWorkspaceIndexAndDeletion(t *testing.T) {
	w := workspaceServer(t)
	owner, otherDevice := w.unlock(), w.unlock()
	guest := createGantt(t, w.server)
	w.request("GET", ganttListPath, nil, nil, 401)
	w.request("GET", ganttListPath, nil, guest.manager(), 401)
	w.expectGanttList(owner)

	data := ganttData("同名计划")
	task := func(id, status string) map[string]any {
		return map[string]any{"id": id, "task": "内部任务", "owner": "虚构成员", "status": status,
			"start": "2028-03-10", "end": "2028-03-11", "milestone": false, "dependsOn": []string{}, "deliverable": "内部文件"}
	}
	firstTask := task("a", "blocked")
	data["tasks"] = []any{firstTask, task("b", "done")}
	shared := w.createWorkspaceGantt(owner, "password", data)
	private := w.createWorkspaceGantt(owner, "private", data)
	path := boardsPath + "/" + shared.Board.Code
	privatePath := boardsPath + "/" + private.Board.Code
	// Make the last-opened order independent of millisecond ties during creation.
	if _, err := w.app.db.Exec(`UPDATE item_access SET opened_at = 1 WHERE tool = 'gantt' AND code = ?`, private.Board.Code); err != nil {
		t.Fatal(err)
	}
	_, raw := w.request("POST", path+"/management-link", map[string]int{"version": 1}, owner, 200)
	var link struct{ ManageToken string }
	if err := json.Unmarshal(raw, &link); err != nil || link.ManageToken == "" {
		t.Fatal("missing delegated link")
	}
	delegate := map[string]string{"X-Manage-Token": link.ManageToken}
	resp, _ := w.request("POST", path+"/session", map[string]string{"passphrase": testPassphrase}, nil, 200)
	member := shared.viewer(t, resp)
	for _, headers := range []map[string]string{nil, owner, member} {
		w.request("GET", path+"/summary", nil, headers, 401)
	}
	wrong := guest.manager()
	wrong["Cookie"] = owner["Cookie"]
	w.request("GET", path+"/summary", nil, wrong, 403)
	w.request("GET", privatePath+"/summary", nil, delegate, 403)
	w.request("GET", ganttListPath, nil, delegate, 401)
	firstTask["status"] = "done"
	edit := map[string]any{"revision": 1, "data": data}
	_, raw = w.request("PATCH", path, edit, delegate, 200)
	if bytes.Contains(raw, []byte(`"expiresAt"`)) {
		t.Fatal("editing added a deadline to the workspace project")
	}
	w.request("PATCH", path, edit, owner, 409)
	sharedRow := ganttSummary{Code: shared.Board.Code, Title: "同名计划", Mode: "password", Total: 2, Completed: 2, Revision: 2}
	privateRow := ganttSummary{Code: private.Board.Code, Title: "同名计划", Mode: "private", Total: 2, Completed: 1, Revision: 1}
	w.expectGanttList(otherDevice, sharedRow, privateRow)
	resp, raw = w.request("GET", path+"/summary", nil, delegate, 200)
	expectGanttSummary(t, raw, sharedRow)
	if len(resp.Cookies()) != 0 {
		t.Fatal("reading a summary issued a member session")
	}
	_, raw = w.request("PATCH", path, map[string]any{"revision": 2, "archived": true}, delegate, 200)
	if bytes.Contains(raw, []byte(`"expiresAt"`)) {
		t.Fatal("archiving added a deadline to the workspace project")
	}
	sharedRow.Archived, sharedRow.Revision = true, 3
	w.expectGanttList(owner, sharedRow, privateRow)
	w.request("PATCH", path, map[string]any{"revision": 3, "data": data}, owner, 409)
	stream := shared.stream(t, w.server.Client(), member)
	revision := map[string]int{"revision": 3}
	w.request("DELETE", path, revision, member, 401)
	w.request("DELETE", path, revision, delegate, 403)
	w.request("DELETE", path, revision, wrong, 403)
	w.request("DELETE", path, map[string]int{"revision": 2}, owner, 409)
	w.request("GET", path, nil, member, 200)
	w.request("DELETE", path, revision, otherDevice, 204)
	expectGanttRevocation(t, stream)
	for _, suffix := range []string{"", "/summary", "/access", "/events"} {
		w.request("GET", path+suffix, nil, delegate, 404)
	}
	w.request("GET", path, nil, member, 404)
	w.request("POST", path+"/session", map[string]string{"passphrase": testPassphrase}, nil, 404)
	w.request("DELETE", path, revision, owner, 404)
	var remaining int
	if err := w.app.db.QueryRow(`SELECT (SELECT count(*) FROM item_access WHERE tool='gantt' AND code=?1)
		+ (SELECT count(*) FROM item_sessions WHERE tool='gantt' AND code=?1)`, shared.Board.Code).Scan(&remaining); err != nil || remaining != 0 {
		t.Fatalf("deleted board retained access or sessions: %v", err)
	}
	w.expectGanttList(owner, privateRow)
	w.request("GET", privatePath, nil, owner, 200)
	w.request("GET", boardsPath+"/"+guest.Board.Code, nil, guest.manager(), 200)
	w.request("DELETE", ownerPath, nil, owner, 204)
	w.request("GET", ganttListPath, nil, owner, 401)
}

func TestGanttGuestSummaryDeletionAndClaim(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	guest := createGanttWithAccess(t, w.server, map[string]string{"mode": "link"})
	second := createGantt(t, w.server)
	path := boardsPath + "/" + guest.Board.Code
	nearExpiry := time.Now().Add(time.Hour).Unix()
	if _, err := w.app.db.Exec(`UPDATE gantt_boards SET expires_at = ? WHERE code = ?`, nearExpiry, guest.Board.Code); err != nil {
		t.Fatal(err)
	}
	w.request("GET", path+"/summary", nil, nil, 401)
	w.request("GET", path+"/summary", nil, second.manager(), 403)
	_, raw := w.request("GET", path+"/summary", nil, guest.manager(), 200)
	expectGanttSummary(t, raw, ganttSummary{Code: guest.Board.Code, Title: "虚构计划", Mode: "link", Revision: 1, ExpiresAt: time.Unix(nearExpiry, 0).UTC()})
	_, raw = w.request("GET", path, nil, nil, 200)
	var current struct{ ExpiresAt time.Time }
	if json.Unmarshal(raw, &current) != nil || current.ExpiresAt.Unix() != nearExpiry {
		t.Fatal("summary extended a guest deadline")
	}
	for _, invalid := range []any{nil, map[string]int{}, map[string]int{"revision": -1}, map[string]int{"revision": 1, "version": 1}} {
		w.request("DELETE", path, invalid, guest.manager(), 400)
	}
	revision := map[string]int{"revision": 1}
	w.request("DELETE", path, revision, owner, 401)
	w.request("DELETE", path, revision, second.manager(), 403)
	w.request("DELETE", path, map[string]int{"revision": 2}, guest.manager(), 409)
	w.request("DELETE", path, revision, guest.manager(), 204)
	w.request("GET", path, nil, nil, 404)
	w.request("GET", path+"/summary", nil, guest.manager(), 404)

	path = boardsPath + "/" + second.Board.Code
	w.request("PATCH", path, map[string]any{"revision": 1, "archived": true}, second.manager(), 200)
	viewer := second.managerView(t, w.server.Client())
	stream := second.stream(t, w.server.Client(), viewer)
	both := second.manager()
	both["Cookie"] = owner["Cookie"]
	w.request("POST", path+"/claim", map[string]int{"version": 1}, both, 200)
	expectGanttRevocation(t, stream)
	w.request("GET", path+"/summary", nil, both, 403)
	w.request("GET", path, nil, viewer, 403)
	w.request("DELETE", path, map[string]int{"revision": 2}, second.manager(), 403)
	w.expectGanttList(owner, ganttSummary{Code: second.Board.Code, Title: "虚构计划", Mode: "password", Archived: true, Revision: 2})
	for _, url := range []string{itemsPath, path} {
		_, raw = w.request("GET", url, nil, owner, 200)
		if bytes.Contains(raw, []byte(`"expiresAt"`)) || !bytes.Contains(raw, []byte(second.Board.Code)) {
			t.Fatal("claim failed to remove guest deadline")
		}
	}
	w.request("DELETE", path, map[string]int{"revision": 2}, owner, 204)
	w.expectGanttList(owner)
}

func TestGanttPermanentStreamDeadlines(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	public := w.createWorkspaceGantt(owner, "link", ganttData("公开项目"))
	client := w.server.Client()
	anonymous := public.stream(t, client, nil)
	path := boardsPath + "/" + public.Board.Code
	w.request("PATCH", path, map[string]any{"revision": 1, "data": ganttData("修改后的公开项目")}, owner, 200)
	expectGanttEvent(t, anonymous, "board_updated")
	w.request("DELETE", path, map[string]int{"revision": 2}, owner, 204)
	expectGanttRevocation(t, anonymous)

	private := w.createWorkspaceGantt(owner, "private", ganttData("个人项目"))
	protected := w.createWorkspaceGantt(owner, "password", ganttData("受保护项目"))
	resp, _ := w.request("POST", boardsPath+"/"+protected.Board.Code+"/session", map[string]string{"passphrase": testPassphrase}, nil, 200)
	member := protected.viewer(t, resp)
	deadline := time.Now().Unix() + 2
	if _, err := w.app.db.Exec(`UPDATE workspace_sessions SET expires_at = ?`, deadline); err != nil {
		t.Fatal(err)
	}
	if _, err := w.app.db.Exec(`UPDATE item_sessions SET expires_at = ?`, deadline); err != nil {
		t.Fatal(err)
	}
	ownerStream := private.stream(t, client, owner)
	memberStream := protected.stream(t, client, member)
	expectGanttRevocation(t, ownerStream)
	expectGanttRevocation(t, memberStream)
}
