-- name: CreateItemAccess :exec
INSERT INTO item_access (tool, code, ownership, mode, manage_token_hash, passphrase_hash, opened_at)
VALUES (?, ?, ?, ?, ?, ?, ?);

-- name: GetItemAccess :one
SELECT * FROM item_access WHERE tool = ? AND code = ?;

-- name: GetItemExpiry :one
SELECT CAST(coalesce(expires_at, 0) AS INTEGER) AS expires_at FROM project_catalog
WHERE tool = sqlc.arg(tool) AND code = sqlc.arg(code)
  AND (expires_at > sqlc.arg(now_sec) OR (tool = 'gantt' AND expires_at IS NULL));

-- name: UpdateItemAccess :one
UPDATE item_access SET ownership = ?, mode = ?, manage_token_hash = ?, passphrase_hash = ?,
    version = version + 1, opened_at = ?
WHERE tool = ? AND code = ? AND version = ? RETURNING *;

-- name: TouchWorkspaceItem :exec
UPDATE item_access SET opened_at = ? WHERE tool = ? AND code = ? AND ownership <> 'guest';

-- name: ListWorkspaceItems :many
SELECT a.tool AS tool, a.code AS code, a.mode, a.ownership, a.opened_at AS opened_at, CAST(p.title AS TEXT) AS title,
    p.archived, CAST(coalesce(p.expires_at, 0) AS INTEGER) AS expires_at
FROM item_access a INNER JOIN project_catalog p ON p.tool = a.tool AND p.code = a.code
WHERE a.ownership <> 'guest' AND (p.expires_at > sqlc.arg(now_sec) OR (a.tool = 'gantt' AND p.expires_at IS NULL))
UNION ALL
SELECT 'survey', s.code, 'private', 'created', s.opened_at,
    CAST(json_extract(s.definition, '$.title') AS TEXT), 0, 0
FROM surveys s
ORDER BY opened_at DESC, tool, code;

-- name: CreateItemSession :execrows
INSERT INTO item_sessions (token_hash, tool, code, expires_at)
SELECT CAST(sqlc.arg(token_hash) AS TEXT), a.tool, a.code, CAST(sqlc.arg(session_expiry) AS INTEGER)
FROM item_access a WHERE a.tool = sqlc.arg(tool) AND a.code = sqlc.arg(code)
AND a.mode = 'password' AND a.version = sqlc.arg(version);

-- name: GetItemSessionExpiry :one
SELECT expires_at FROM item_sessions WHERE token_hash = ? AND tool = ? AND code = ? AND expires_at > ?;

-- name: DeleteItemSession :execrows
DELETE FROM item_sessions WHERE token_hash = ? AND tool = ? AND code = ?;

-- name: RevokeItemSessions :exec
DELETE FROM item_sessions WHERE tool = ? AND code = ?;

-- name: DeleteExpiredItemSessions :execrows
DELETE FROM item_sessions WHERE expires_at <= ?;

-- name: CreateWorkspaceSession :exec
INSERT INTO workspace_sessions(token_hash, expires_at) VALUES (?, ?);

-- name: GetWorkspaceSessionExpiry :one
SELECT expires_at FROM workspace_sessions WHERE token_hash = ? AND expires_at > ?;

-- name: DeleteWorkspaceSession :exec
DELETE FROM workspace_sessions WHERE token_hash = ?;

-- name: DeleteExpiredWorkspaceSessions :execrows
DELETE FROM workspace_sessions WHERE expires_at <= ?;
