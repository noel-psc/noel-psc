package app

import (
	"bytes"
	"encoding/json"
	"net/http"
	"testing"
)

func TestAccessModesAndDelegation(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	_, raw := w.request("POST", drawPath, map[string]any{"title": "跨设备抽签", "allowSelfJoin": true, "access": map[string]any{"workspace": true, "mode": "private"}}, owner, 201)
	var created struct{ Room struct{ Code string } }
	if json.Unmarshal(raw, &created) != nil || created.Room.Code == "" {
		t.Fatal("missing draw code")
	}
	url := drawPath + "/" + created.Room.Code
	join := map[string]any{"names": []string{"匿名成员"}}
	w.request("POST", url+"/candidates", join, nil, 403)
	w.request("POST", url+"/management-link", map[string]int{"version": 1}, owner, 403)
	w.request("PATCH", url+"/access", map[string]any{"mode": "link", "version": 1}, owner, 200)
	w.request("POST", url+"/candidates", join, nil, 201)
	w.request("PATCH", url+"/access", map[string]any{"mode": "password", "version": 1, "passphrase": testPassphrase}, owner, 409)
	w.request("PATCH", url+"/access", map[string]any{"mode": "password", "version": 2, "passphrase": testPassphrase}, owner, 200)
	w.request("POST", url+"/candidates", join, nil, 401)
	w.request("GET", url+"/events", nil, nil, 401)
	w.request("GET", url, nil, nil, 401)
	_, raw = w.request("POST", url+"/management-link", map[string]int{"version": 3}, owner, 200)
	var delegated struct{ ManageToken string }
	if json.Unmarshal(raw, &delegated) != nil || delegated.ManageToken == "" {
		t.Fatal("expected a delegated management link")
	}
	manager := map[string]string{"X-Manage-Token": delegated.ManageToken}
	w.request("PATCH", url, map[string]any{"title": "已授权管理"}, manager, 200)
	w.request("PATCH", url+"/access", map[string]any{"mode": "link", "version": 4}, manager, 403)
	w.request("GET", itemsPath, nil, manager, 401)
	w.request("DELETE", url+"/management-link", map[string]int{"version": 4}, owner, 200)
	w.request("GET", url, nil, manager, 403)
	_, raw = w.request("POST", url+"/management-link", map[string]int{"version": 5}, owner, 200)
	if json.Unmarshal(raw, &delegated) != nil || delegated.ManageToken == manager["X-Manage-Token"] {
		t.Fatal("new manager token not rotated")
	}
	manager["X-Manage-Token"] = delegated.ManageToken
	w.request("GET", url, nil, manager, 200)
	resp, _ := w.request("POST", url+"/session", map[string]string{"passphrase": testPassphrase}, nil, 200)
	member := map[string]string{"Cookie": requestCookie(t, resp)}
	w.request("POST", url+"/candidates", map[string]any{"names": []string{"已解锁成员"}}, member, 201)
	w.request("PATCH", url, map[string]any{"title": "不应改名"}, member, 401)
	w.request("PATCH", url+"/access", map[string]any{"mode": "private", "version": 6}, owner, 200)
	w.request("GET", url, nil, member, 403)
	w.request("GET", url, nil, manager, 403)
	w.request("PATCH", url+"/access", map[string]any{"mode": "link", "version": 7}, owner, 200)
	w.request("GET", url, nil, manager, 403)
	_, raw = w.request("GET", url, nil, nil, 200)
	if !bytes.Contains(raw, []byte("已授权管理")) || !bytes.Contains(raw, []byte(`"canManage":false`)) {
		t.Fatal("reopened link should not restore management rights")
	}
}

func requestCookie(t *testing.T, resp *http.Response) string {
	t.Helper()
	cookies := resp.Cookies()
	if len(cookies) != 1 || !cookies[0].HttpOnly || cookies[0].Value == "" {
		t.Fatal("expected one project session cookie")
	}
	return cookies[0].Name + "=" + cookies[0].Value
}

func TestProtectedCalendarAndParticipation(t *testing.T) {
	w := workspaceServer(t)
	owner := w.unlock()
	_, raw := w.request("POST", pollPath, map[string]any{"title": "非公开时间", "dateMode": "specific_dates", "dates": []string{"2027-03-15"}, "startMinute": 600, "endMinute": 660, "slotMinutes": 30, "timezone": "Asia/Shanghai", "access": map[string]any{"workspace": true, "mode": "password", "passphrase": testPassphrase}}, owner, 201)
	var created struct{ Poll struct{ Code string } }
	if json.Unmarshal(raw, &created) != nil || created.Poll.Code == "" {
		t.Fatal("missing poll code")
	}
	url := pollPath + "/" + created.Poll.Code
	for _, suffix := range []string{"", "/calendar.ics", "/events"} {
		w.request("GET", url+suffix, nil, nil, 401)
	}
	entry := map[string]any{"name": "示例成员", "slots": []any{map[string]any{"dateKey": "2027-03-15", "minuteOfDay": 600, "status": "available"}}}
	w.request("PUT", url+"/responses", entry, nil, 401)
	resp, _ := w.request("POST", url+"/session", map[string]string{"passphrase": testPassphrase}, nil, 200)
	member := map[string]string{"Cookie": requestCookie(t, resp)}
	_, raw = w.request("PUT", url+"/responses", entry, member, 201)
	var saved struct{ ParticipantToken string }
	if json.Unmarshal(raw, &saved) != nil || saved.ParticipantToken == "" {
		t.Fatal("missing participant token")
	}
	participant := map[string]string{"X-Participant-Token": saved.ParticipantToken}
	w.request("PUT", url+"/responses", entry, participant, 401)
	w.request("DELETE", url+"/participants/1", nil, participant, 401)
	member["X-Participant-Token"] = saved.ParticipantToken
	w.request("PUT", url+"/responses", entry, member, 200)
	w.request("PATCH", url, map[string]any{"finalizedSlot": map[string]any{"dateKey": "2027-03-15", "startMinute": 600, "endMinute": 630}}, owner, 200)
	w.request("GET", url+"/calendar.ics", nil, nil, 401)
	_, raw = w.request("GET", url+"/calendar.ics", nil, member, 200)
	if !bytes.Contains(raw, []byte("SUMMARY:非公开时间")) {
		t.Fatal("unlocked calendar missing event")
	}
	w.request("PATCH", url+"/access", map[string]any{"mode": "password", "version": 1, "passphrase": "更换过的团队项目口令"}, owner, 200)
	w.request("GET", url+"/calendar.ics", nil, member, 403)
	w.request("PUT", url+"/responses", entry, member, 403)
	w.request("GET", url+"/events", nil, member, 403)
}
