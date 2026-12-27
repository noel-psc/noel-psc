-- name: AddNoteSubmission :exec
INSERT INTO note_submissions(title, body, author, email, created_at)
VALUES (?, ?, ?, ?, ?);

-- name: ListWorkspaceSubmissions :many
SELECT s.id, s.title, s.body, s.author, s.email, s.status, s.note_code, s.revision, s.created_at,
       CAST(coalesce(n.revision, 0) AS INTEGER) AS note_revision,
       CAST(coalesce(n.published_revision, 0) AS INTEGER) AS note_published_revision,
       CAST(CASE WHEN n.code IS NULL THEN 0 ELSE 1 END AS INTEGER) AS note_exists
FROM note_submissions s LEFT JOIN notes n ON n.code = s.note_code
WHERE s.status = ? AND s.id < sqlc.arg(before_id)
ORDER BY s.id DESC LIMIT 21;

-- name: GetNoteSubmission :one
SELECT id, title, body, author, email, status, note_code, revision, created_at
FROM note_submissions WHERE id = ?;

-- name: AcceptNoteSubmission :execrows
UPDATE note_submissions SET status = 'accepted', note_code = ?, revision = revision + 1
WHERE id = ? AND revision = ? AND status IN ('pending', 'archived') AND note_code IS NULL;

-- name: ArchiveNoteSubmission :execrows
UPDATE note_submissions SET status = 'archived', revision = revision + 1
WHERE id = ? AND revision = ? AND status = 'pending';

-- name: DeleteNoteSubmission :execrows
DELETE FROM note_submissions WHERE id = ? AND revision = ?;
