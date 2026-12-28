-- name: GetHomeNote :one
SELECT code, published_title, published_author, published_font, published_body, published_document,
       published_excerpt_after, published_at
FROM notes WHERE home = 1 AND published_at > 0;

-- name: ListNoteArchive :many
SELECT code, published_title, published_author, published_at,
       CAST(CASE WHEN published_title = '' THEN substr(published_body, 1, 60) ELSE '' END AS TEXT) AS opening
FROM notes WHERE published_at > 0 AND home = 0 ORDER BY published_at DESC, code DESC;

-- name: GetHomeTarget :one
SELECT n.revision, n.published_at,
       CAST(coalesce((SELECT h.code FROM notes h WHERE h.home = 1), '') AS TEXT) AS current_home
FROM notes n WHERE n.code = ?;

-- name: ClearHomeNote :exec
UPDATE notes SET home = 0 WHERE home = 1;

-- name: SelectHomeNote :exec
UPDATE notes SET home = 1 WHERE code = ? AND published_at > 0;

-- name: GetPublishedNote :one
SELECT n.code, n.published_title, n.published_author, n.published_font, n.published_body, n.published_document, n.published_at,
       older.code AS older_code, older.published_title AS older_title,
       CAST(CASE WHEN older.published_title = '' THEN substr(older.published_body, 1, 60) ELSE '' END AS TEXT) AS older_opening,
       newer.code AS newer_code, newer.published_title AS newer_title,
       CAST(CASE WHEN newer.published_title = '' THEN substr(newer.published_body, 1, 60) ELSE '' END AS TEXT) AS newer_opening
FROM notes n
LEFT JOIN notes older ON older.code = (
    SELECT p.code FROM notes p
    WHERE p.published_at > 0 AND (p.published_at, p.code) < (n.published_at, n.code)
    ORDER BY p.published_at DESC, p.code DESC LIMIT 1
)
LEFT JOIN notes newer ON newer.code = (
    SELECT p.code FROM notes p
    WHERE p.published_at > 0 AND (p.published_at, p.code) > (n.published_at, n.code)
    ORDER BY p.published_at, p.code LIMIT 1
)
WHERE n.code = ? AND n.published_at > 0;

-- name: ListWorkspaceNotes :many
SELECT code, title, author, revision, updated_at, published_revision, home,
       CAST(CASE WHEN title = '' THEN substr(body, 1, 60) ELSE '' END AS TEXT) AS opening
FROM notes ORDER BY updated_at DESC, code DESC;

-- name: GetNoteDraft :one
SELECT code, title, author, font, body, document, excerpt_after, revision, updated_at, published_at, published_revision FROM notes WHERE code = ?;

-- name: CreateNote :one
INSERT INTO notes(code, title, author, font, body, document, excerpt_after, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
RETURNING code, title, author, font, body, document, excerpt_after, revision, updated_at, published_at, published_revision;

-- name: CreatePublishedNote :one
INSERT INTO notes(
    code, title, author, body, document, updated_at, revision,
    published_title, published_author, published_body, published_document, published_at, published_revision, published_updated_at
) VALUES (
    sqlc.arg(code), sqlc.arg(title), sqlc.arg(author), sqlc.arg(body), sqlc.arg(document), sqlc.arg(now_ms), 1,
    sqlc.arg(title), sqlc.arg(author), sqlc.arg(body), sqlc.arg(document), sqlc.arg(now_ms), 1, sqlc.arg(now_ms)
)
RETURNING code, title, author, font, body, document, excerpt_after, revision, updated_at, published_at, published_revision;

-- name: SaveNote :one
UPDATE notes SET
    title = sqlc.arg(title),
    author = CASE WHEN sqlc.arg(set_author) = 1 THEN sqlc.arg(author) ELSE author END,
    font = coalesce(sqlc.narg(font), font),
    body = sqlc.arg(body),
    document = sqlc.arg(document),
    excerpt_after = sqlc.arg(excerpt_after),
    updated_at = sqlc.arg(updated_at),
    revision = revision + 1
WHERE code = sqlc.arg(code) AND revision = sqlc.arg(revision)
RETURNING code, title, author, font, body, document, excerpt_after, revision, updated_at, published_at, published_revision;

-- name: PublishNote :one
UPDATE notes SET published_title = title, published_author = author, published_font = font, published_body = body, published_document = document,
    published_excerpt_after = excerpt_after,
    published_at = CASE WHEN published_at = 0 THEN sqlc.arg(now_ms) ELSE published_at END,
    updated_at = sqlc.arg(now_ms), published_updated_at = sqlc.arg(now_ms),
    published_revision = revision + 1, revision = revision + 1
WHERE code = sqlc.arg(code) AND revision = sqlc.arg(revision) AND published_revision < revision AND body <> ''
RETURNING code, title, author, font, body, document, excerpt_after, revision, updated_at, published_at, published_revision;

-- name: WithdrawNote :one
UPDATE notes SET published_title = '', published_author = '', published_font = 'default', published_body = '', published_document = '', published_at = 0,
    home = 0, published_excerpt_after = 0, published_revision = 0, published_updated_at = NULL, updated_at = ?, revision = revision + 1
WHERE code = ? AND revision = ? AND published_at > 0
RETURNING code, title, author, font, body, document, excerpt_after, revision, updated_at, published_at, published_revision;

-- name: DeleteNoteDraft :execrows
DELETE FROM notes WHERE code = ? AND revision = ? AND published_at = 0;

-- name: CreateNoteImage :exec
INSERT INTO note_images(id, mime, data, touched_at) VALUES (?, ?, ?, unixepoch());

-- name: GetNoteImage :one
SELECT mime, data,
       CAST(EXISTS(SELECT 1 FROM note_image_refs r WHERE r.image_id = i.id AND r.published = 1) AS INTEGER) AS is_published
FROM note_images i WHERE i.id = sqlc.arg(id)
AND (sqlc.arg(owner) = 1 OR EXISTS (
    SELECT 1 FROM note_image_refs r WHERE r.image_id = i.id AND r.published = 1
));

-- name: ClearNoteImageRefs :exec
DELETE FROM note_image_refs WHERE code = ? AND published = ?;

-- name: ReferenceNoteImage :execrows
INSERT INTO note_image_refs(code, published, image_id)
SELECT sqlc.arg(code), 0, id FROM note_images WHERE id = sqlc.arg(image_id);

-- name: PublishNoteImages :exec
INSERT INTO note_image_refs(code, published, image_id)
SELECT draft.code, 1, draft.image_id FROM note_image_refs draft
WHERE draft.code = sqlc.arg(code) AND draft.published = 0;

-- name: DeleteUnusedNoteImages :execrows
DELETE FROM note_images WHERE touched_at < unixepoch() - 86400
  AND NOT EXISTS (SELECT 1 FROM note_image_refs r WHERE r.image_id = note_images.id);

-- name: CountPendingNoteSubmissions :one
SELECT COUNT(*) FROM note_submissions WHERE status = 'pending';

-- name: ListPublishedNotesForRSS :many
SELECT code, published_title, published_author, CAST(substr(published_body, 1, 320) AS TEXT) AS excerpt, published_at
FROM notes WHERE published_at > 0 ORDER BY published_at DESC, code DESC LIMIT 20;

-- name: ListPublishedNoteSlugs :many
SELECT code, published_updated_at
FROM notes WHERE published_at > 0 ORDER BY published_at DESC, code DESC;
