-- name: CreateGanttBoard :one
INSERT INTO gantt_boards (code, data_json, manage_token_hash, passphrase_hash, expires_at)
VALUES (?, ?, ?, ?, ?) RETURNING *;

-- name: GetGanttBoard :one
SELECT * FROM gantt_boards WHERE code = ? AND expires_at > ?;

-- name: UpdateGanttBoard :one
UPDATE gantt_boards
SET data_json = sqlc.arg(data_json), passphrase_hash = sqlc.arg(passphrase_hash),
    archived = sqlc.arg(archived), expires_at = sqlc.arg(expires_at), revision = revision + 1
WHERE code = sqlc.arg(code) AND revision = sqlc.arg(revision) AND archived = 0 AND expires_at > sqlc.arg(now_sec)
RETURNING *;

-- name: CreateGanttSession :execrows
INSERT INTO gantt_sessions (token_hash, code, expires_at)
SELECT CAST(sqlc.arg(token_hash) AS TEXT), b.code, CAST(sqlc.arg(session_expiry) AS INTEGER)
FROM gantt_boards b
WHERE b.code = sqlc.arg(code) AND b.passphrase_hash = sqlc.arg(passphrase_hash) AND b.expires_at > sqlc.arg(now_sec);

-- name: GetGanttSessionExpiry :one
SELECT expires_at FROM gantt_sessions WHERE token_hash = ? AND code = ? AND expires_at > ?;

-- name: DeleteGanttSession :exec
DELETE FROM gantt_sessions WHERE token_hash = ? AND code = ?;

-- name: RevokeGanttSessions :exec
DELETE FROM gantt_sessions WHERE code = ?;

-- name: DeleteExpiredGanttSessions :execrows
DELETE FROM gantt_sessions WHERE expires_at <= ?;

-- name: DeleteExpiredGanttBoards :execrows
DELETE FROM gantt_boards WHERE expires_at <= ?;
