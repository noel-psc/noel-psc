-- name: CreateGanttBoard :one
INSERT INTO gantt_boards (code, data_json, expires_at)
VALUES (?, ?, ?) RETURNING *;

-- name: GetGanttBoard :one
SELECT * FROM gantt_boards WHERE code = sqlc.arg(code) AND (expires_at IS NULL OR expires_at > sqlc.arg(now_sec));

-- name: UpdateGanttBoard :one
UPDATE gantt_boards
SET data_json = sqlc.arg(data_json),
    archived = sqlc.arg(archived), revision = revision + 1,
    expires_at = CASE WHEN expires_at IS NOT NULL THEN sqlc.arg(guest_expiry) END
WHERE code = sqlc.arg(code) AND revision = sqlc.arg(revision) AND archived = 0
  AND (expires_at IS NULL OR expires_at > sqlc.arg(now_sec))
RETURNING *;

-- name: ListWorkspaceGantt :many
SELECT * FROM gantt_summaries WHERE ownership <> 'guest' ORDER BY opened_at DESC, code;

-- name: GetManagedGanttSummary :one
SELECT * FROM gantt_summaries WHERE code = sqlc.arg(code)
  AND (expires_at IS NULL OR expires_at > sqlc.arg(now_sec));

-- name: DeleteGanttBoard :execrows
DELETE FROM gantt_boards WHERE code = sqlc.arg(code) AND revision = sqlc.arg(revision)
  AND (expires_at IS NULL OR expires_at > sqlc.arg(now_sec));

-- name: DeleteExpiredGanttBoards :execrows
DELETE FROM gantt_boards WHERE expires_at <= ?;
