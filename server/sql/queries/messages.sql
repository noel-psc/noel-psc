-- name: GetCommentSettings :one
SELECT comments_enabled, comments_revision, published_at FROM notes WHERE code = ?;

-- name: SetCommentSettings :one
UPDATE notes SET comments_enabled = ?, comments_revision = comments_revision + 1
WHERE code = ? AND comments_revision = ?
RETURNING comments_enabled, comments_revision;

-- name: AddReaderMessage :execrows
INSERT INTO reader_messages(note_code, nickname, email, body, private, created_at)
SELECT sqlc.narg(note_code), sqlc.arg(nickname), sqlc.arg(email), sqlc.arg(body), sqlc.arg(private), sqlc.arg(created_at)
WHERE sqlc.narg(note_code) IS NULL OR EXISTS (
    SELECT 1 FROM notes n WHERE n.code = sqlc.narg(note_code) AND n.published_at > 0 AND n.comments_enabled = 1
);

-- name: ListPublicMessages :many
SELECT m.id, m.nickname, m.body, m.reply, m.created_at
FROM reader_messages m
WHERE m.note_code IS sqlc.narg(note_code) AND m.status = 'published' AND m.private = 0
  AND m.id < sqlc.arg(before_id)
  AND (m.note_code IS NULL OR EXISTS (
      SELECT 1 FROM notes n WHERE n.code = m.note_code AND n.published_at > 0 AND n.comments_enabled = 1
  ))
ORDER BY m.id DESC LIMIT 21;

-- name: ListInboxMessages :many
SELECT m.*, CAST(coalesce(n.published_title, '') AS TEXT) AS note_title,
    CAST(CASE WHEN n.comments_enabled = 1 AND n.published_at > 0 THEN 1 ELSE 0 END AS INTEGER) AS note_open
FROM reader_messages m LEFT JOIN notes n ON n.code = m.note_code
WHERE m.status = ? AND m.id < sqlc.arg(before_id)
ORDER BY m.id DESC LIMIT 21;

-- name: GetMessageRevision :one
SELECT revision, private FROM reader_messages WHERE id = ?;

-- name: ModerateMessage :execrows
UPDATE reader_messages SET status = ?, reply = ?, revision = revision + 1
WHERE id = ? AND revision = ?;

-- name: DeleteMessage :execrows
DELETE FROM reader_messages WHERE id = ? AND revision = ?;

-- name: CountPendingReaderMessages :one
SELECT COUNT(*) FROM reader_messages WHERE status = 'pending';
