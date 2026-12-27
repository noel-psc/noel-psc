package gantt

import (
	"database/sql"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/noel-psc/noel-psc/server/internal/store"
)

const maxTasks = 100

// Pointers distinguish missing/null fields from valid empty strings and false.
type Task struct {
	ID          string   `json:"id"`
	Task        string   `json:"task"`
	Owner       *string  `json:"owner"`
	Start       string   `json:"start"`
	End         string   `json:"end"`
	Status      string   `json:"status"`
	Milestone   *bool    `json:"milestone"`
	DependsOn   []string `json:"dependsOn"`
	Deliverable *string  `json:"deliverable"`
}

type BoardData struct {
	Title string  `json:"title"`
	Note  *string `json:"note"`
	Tasks []Task  `json:"tasks"`
}

type Board struct {
	Code      string         `json:"code"`
	Data      jsontext.Value `json:"data"`
	CanManage bool           `json:"canManage"`
	Archived  bool           `json:"archived"`
	Revision  int64          `json:"revision"`
	ExpiresAt time.Time      `json:"expiresAt,omitzero"`
}

func expiryTime(expiry sql.NullInt64) time.Time {
	if !expiry.Valid {
		return time.Time{}
	}
	return time.Unix(expiry.Int64, 0).UTC()
}

func snapshot(row store.GanttBoard, manage bool) Board {
	return Board{
		Code:      row.Code,
		Data:      jsontext.Value(row.DataJson),
		CanManage: manage,
		Archived:  row.Archived != 0,
		Revision:  row.Revision,
		ExpiresAt: expiryTime(row.ExpiresAt),
	}
}

func (data BoardData) encode() (string, error) {
	if strings.TrimSpace(data.Title) == "" || utf8.RuneCountInString(data.Title) > 80 {
		return "", invalid("看板标题须为 1–80 个字符")
	}
	if data.Note == nil || utf8.RuneCountInString(*data.Note) > 500 {
		return "", invalid("请填写看板备注，最多 500 个字符，可以留空")
	}
	if data.Tasks == nil || len(data.Tasks) > maxTasks {
		return "", invalid("请提供任务列表，每个看板最多 100 项任务")
	}

	indices := make(map[string]int, len(data.Tasks))
	var earliest, latest time.Time
	for i := range data.Tasks {
		t := &data.Tasks[i]
		if t.ID == "" || strings.TrimSpace(t.ID) != t.ID || utf8.RuneCountInString(t.ID) > 64 {
			return "", invalid("任务 ID 须为 1–64 个字符")
		}
		if _, exists := indices[t.ID]; exists {
			return "", invalid("任务 ID 不能重复")
		}
		indices[t.ID] = i
		if strings.TrimSpace(t.Task) == "" || utf8.RuneCountInString(t.Task) > 80 {
			return "", invalid("任务标题须为 1–80 个字符")
		}
		if t.Owner == nil || utf8.RuneCountInString(*t.Owner) > 60 || t.Deliverable == nil || utf8.RuneCountInString(*t.Deliverable) > 300 {
			return "", invalid("负责人最多 60 个字符，交付物最多 300 个字符，两者均可留空")
		}
		switch t.Status {
		case "pending", "in_progress", "done", "blocked":
		default:
			return "", invalid("任务状态无效")
		}
		if t.Milestone == nil || t.DependsOn == nil || len(t.DependsOn) >= maxTasks {
			return "", invalid("请指定里程碑标记和前置依赖列表，每项任务最多 99 个前置依赖")
		}
		start, startErr := time.Parse(time.DateOnly, t.Start)
		end, endErr := time.Parse(time.DateOnly, t.End)
		if startErr != nil || endErr != nil || start.Year() == 0 || start.After(end) {
			return "", invalid("任务日期无效或开始日期晚于结束日期")
		}
		if i == 0 || start.Before(earliest) {
			earliest = start
		}
		if i == 0 || end.After(latest) {
			latest = end
		}
	}
	if latest.Sub(earliest) >= 180*24*time.Hour {
		return "", invalid("含起止日在内，看板跨度最多 180 天")
	}
	if err := validateDependencies(data.Tasks, indices); err != nil {
		return "", err
	}
	raw, err := json.Marshal(data)
	return string(raw), err
}

func validateDependencies(tasks []Task, indices map[string]int) error {
	const (
		visiting = 1
		done     = 2
	)
	state := make([]byte, len(tasks))
	var visit func(int) error
	visit = func(i int) error {
		switch state[i] {
		case visiting:
			return invalid("前置依赖不能形成循环")
		case done:
			return nil
		}
		state[i] = visiting
		var seen [maxTasks]bool
		for _, id := range tasks[i].DependsOn {
			j, ok := indices[id]
			if !ok || seen[j] {
				return invalid("前置依赖必须指向现有任务且不能重复")
			}
			seen[j] = true
			if err := visit(j); err != nil {
				return err
			}
		}
		state[i] = done
		return nil
	}
	for i := range tasks {
		if err := visit(i); err != nil {
			return err
		}
	}
	return nil
}
