-- name: CreateSurveyImage :exec
INSERT INTO survey_images(id, mime, data, touched_at) VALUES (?, ?, ?, unixepoch());

-- name: GetSurveyImage :one
SELECT mime, data FROM survey_images WHERE id = ?;

-- name: ClearSurveyImageRefs :exec
DELETE FROM survey_draft_images WHERE survey_code = ?;

-- name: ReferenceSurveyImage :execrows
INSERT INTO survey_draft_images (survey_code, image_id)
SELECT sqlc.arg(survey_code), id FROM survey_images WHERE id = sqlc.arg(image_id);

-- name: PublishSurveyImages :exec
INSERT INTO survey_batch_images (batch_id, image_id)
SELECT sqlc.arg(batch_id), image_id FROM survey_draft_images WHERE survey_code = sqlc.arg(survey_code);

-- name: GrantSurveyCover :exec
INSERT INTO survey_covers (batch_id, language, image_id, ticket) VALUES (?, ?, ?, ?);

-- name: GetSurveyCoverTicket :one
SELECT ticket FROM survey_covers WHERE batch_id = ? AND language = ?;

-- name: GetSurveyCoverImage :one
SELECT i.mime, i.data FROM survey_covers c
JOIN survey_batches b ON b.id = c.batch_id
JOIN survey_images i ON i.id = c.image_id
WHERE c.ticket = sqlc.arg(ticket) AND b.closed = 0 AND b.expires_at > sqlc.arg(now_ms);

-- name: SurveyImageTicket :one
SELECT ticket FROM survey_step_images WHERE session_hash = ? AND revision = ? AND image_id = ?;

-- name: GrantSurveyImage :exec
INSERT INTO survey_step_images (session_hash, revision, image_id, ticket) VALUES (?, ?, ?, ?);

-- name: GetSurveyStepImage :one
SELECT i.mime, i.data FROM survey_step_images s
JOIN survey_attempts a ON s.session_hash = a.session_hash AND s.revision = a.revision
JOIN survey_batches b ON a.batch_id = b.id
JOIN survey_batch_images bi ON bi.batch_id = b.id AND bi.image_id = s.image_id
JOIN survey_images i ON i.id = s.image_id
WHERE s.ticket = sqlc.arg(ticket) AND a.response_id IS NULL AND b.closed = 0 AND b.expires_at > sqlc.arg(now_ms);

-- name: DeleteUnusedSurveyImages :execrows
DELETE FROM survey_images WHERE touched_at < unixepoch() - 86400
  AND NOT EXISTS (SELECT 1 FROM survey_draft_images WHERE image_id = survey_images.id)
  AND NOT EXISTS (SELECT 1 FROM survey_batch_images WHERE image_id = survey_images.id);
