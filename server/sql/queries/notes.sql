-- name: GetLatestNote :one
SELECT code, published_title, CAST(substr(published_body, 1, 361) AS TEXT) AS excerpt, published_at
FROM notes WHERE published_at > 0 ORDER BY published_at DESC, code DESC LIMIT 1;

-- name: ListEarlierNotes :many
SELECT code, published_title, published_at,
       CAST(CASE WHEN published_title = '' THEN substr(published_body, 1, 60) ELSE '' END AS TEXT) AS opening
FROM notes WHERE published_at > 0 ORDER BY published_at DESC, code DESC LIMIT -1 OFFSET 1;

-- name: GetPublishedNote :one
SELECT code, published_title, published_body, published_at FROM notes WHERE code = ? AND published_at > 0;

-- name: ListWorkspaceNotes :many
SELECT code, title, revision, updated_at, published_revision,
       CAST(CASE WHEN title = '' THEN substr(body, 1, 60) ELSE '' END AS TEXT) AS opening
FROM notes ORDER BY updated_at DESC, code DESC;

-- name: GetNoteDraft :one
SELECT code, title, body, revision, updated_at, published_at, published_revision FROM notes WHERE code = ?;

-- name: CreateNote :one
INSERT INTO notes(code, title, body, updated_at) VALUES (?, ?, ?, ?)
RETURNING code, title, body, revision, updated_at, published_at, published_revision;

-- name: SaveNote :one
UPDATE notes SET title = ?, body = ?, updated_at = ?, revision = revision + 1
WHERE code = ? AND revision = ?
RETURNING code, title, body, revision, updated_at, published_at, published_revision;

-- name: PublishNote :one
UPDATE notes SET published_title = title, published_body = body,
    published_at = CASE WHEN published_at = 0 THEN sqlc.arg(now_ms) ELSE published_at END,
    updated_at = sqlc.arg(now_ms), published_revision = revision + 1, revision = revision + 1
WHERE code = sqlc.arg(code) AND revision = sqlc.arg(revision) AND published_revision < revision AND body <> ''
RETURNING code, title, body, revision, updated_at, published_at, published_revision;

-- name: WithdrawNote :one
UPDATE notes SET published_title = '', published_body = '', published_at = 0,
    published_revision = 0, updated_at = ?, revision = revision + 1
WHERE code = ? AND revision = ? AND published_at > 0
RETURNING code, title, body, revision, updated_at, published_at, published_revision;

-- name: DeleteNoteDraft :execrows
DELETE FROM notes WHERE code = ? AND revision = ? AND published_at = 0;
