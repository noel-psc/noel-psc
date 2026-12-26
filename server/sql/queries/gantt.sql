-- name: CreateGanttBoard :one
INSERT INTO gantt_boards (code, data_json, expires_at)
VALUES (?, ?, ?) RETURNING *;

-- name: GetGanttBoard :one
SELECT * FROM gantt_boards WHERE code = ? AND expires_at > ?;

-- name: UpdateGanttBoard :one
UPDATE gantt_boards
SET data_json = sqlc.arg(data_json),
    archived = sqlc.arg(archived), expires_at = sqlc.arg(expires_at), revision = revision + 1
WHERE code = sqlc.arg(code) AND revision = sqlc.arg(revision) AND archived = 0 AND expires_at > sqlc.arg(now_sec)
RETURNING *;

-- name: DeleteExpiredGanttBoards :execrows
DELETE FROM gantt_boards WHERE expires_at <= ?;
