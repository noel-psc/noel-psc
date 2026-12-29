-- name: ListSurveys :many
SELECT s.code, s.revision, CAST(json_extract(s.definition, '$.title') AS TEXT) AS title, s.updated_at,
    CAST(EXISTS (SELECT 1 FROM survey_batches b WHERE b.survey_code = s.code
        AND b.expires_at > sqlc.arg(now_ms) AND b.closed = 0) AS INTEGER) AS collecting,
    (SELECT count(*) FROM survey_batches b JOIN survey_responses r ON r.batch_id = b.id
        WHERE b.survey_code = s.code AND b.expires_at > sqlc.arg(now_ms)) AS total
FROM surveys s ORDER BY s.updated_at DESC, s.code;

-- name: GetSurvey :one
SELECT * FROM surveys WHERE code = ?;

-- name: TouchSurvey :exec
UPDATE surveys SET opened_at = ? WHERE code = ?;

-- name: CreateSurvey :exec
INSERT INTO surveys(code, definition, revision, updated_at, opened_at) VALUES (?, ?, 1, sqlc.arg(now_ms), sqlc.arg(now_ms));

-- name: UpdateSurvey :execrows
UPDATE surveys SET definition = sqlc.arg(definition), revision = revision + 1,
    updated_at = sqlc.arg(now_ms), opened_at = sqlc.arg(now_ms)
WHERE code = sqlc.arg(code) AND revision = sqlc.arg(revision);

-- name: DeleteSurvey :execrows
DELETE FROM surveys WHERE code = ? AND revision = ?;

-- name: ListSurveyBatches :many
SELECT b.id, b.revision, CAST(json_extract(b.definition, '$.title') AS TEXT) AS title, b.notice,
    b.english_id, b.english_notice, b.purpose, b.individual, b.created_at, b.expires_at, b.closed,
    (SELECT count(*) FROM survey_responses r WHERE r.batch_id = b.id) AS total
FROM survey_batches b WHERE b.survey_code = ? AND b.expires_at > sqlc.arg(now_ms)
ORDER BY b.created_at DESC, b.id;

-- name: GetSurveyBatch :one
SELECT * FROM survey_batches WHERE id = ? AND expires_at > sqlc.arg(now_ms);

-- name: GetSurveyPublication :one
SELECT * FROM survey_batches WHERE survey_code = ? AND request_id = ?;

-- name: PublishSurvey :exec
INSERT INTO survey_batches(id, survey_code, revision, request_id, definition, notice, created_at, expires_at, english_id, english_notice, purpose, individual)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: CloseSurveyBatch :execrows
UPDATE survey_batches SET closed = 1 WHERE survey_code = ? AND id = ? AND expires_at > sqlc.arg(now_ms);

-- name: DeleteExpiredSurveyBatches :execrows
DELETE FROM survey_batches WHERE expires_at <= ?;

-- name: GetSurveyReceipt :one
SELECT payload_hash, receipt, submitted_at FROM survey_responses WHERE batch_id = ? AND submission_hash = ?;

-- name: SubmitSurvey :one
INSERT INTO survey_responses (batch_id, submission_hash, payload_hash, receipt, submitted_at, single_record, single_client)
VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id;

-- name: SaveSurveyAnswer :exec
INSERT INTO survey_answers (response_id, question_id, answer) VALUES (?, ?, ?);

-- name: CountSurveyResponses :one
SELECT count(*) FROM survey_responses WHERE batch_id = ?;

-- name: SurveyStatistics :many
SELECT a.question_id, count(*) AS eligible, count(nullif(a.answer, '')) AS answered,
    count(nullif(a.answer = '1', 0)) AS stars_one, count(nullif(a.answer = '2', 0)) AS stars_two,
    count(nullif(a.answer = '3', 0)) AS stars_three, count(nullif(a.answer = '4', 0)) AS stars_four,
    count(nullif(a.answer = '5', 0)) AS stars_five
FROM survey_responses r JOIN survey_answers a ON a.response_id = r.id
LEFT JOIN survey_attempts s ON s.response_id = r.id
WHERE r.batch_id = ? AND coalesce(s.language, 'zh') = CAST(sqlc.arg(language) AS TEXT) GROUP BY a.question_id;

-- Group only the frozen batch's choice questions, once per distinct selection.
-- name: SurveyOptionCounts :many
SELECT a.question_id, a.answer, count(*) AS votes
FROM survey_responses r JOIN survey_answers a ON a.response_id = r.id
LEFT JOIN survey_attempts s ON s.response_id = r.id
WHERE r.batch_id = ? AND coalesce(s.language, 'zh') = CAST(sqlc.arg(language) AS TEXT)
    AND a.question_id IN (sqlc.slice('question_ids')) AND a.answer <> ''
GROUP BY a.question_id, a.answer;

-- name: SurveyComments :many
SELECT r.id, a.answer, CAST(coalesce(s.quote_choice, 'unset') AS TEXT) AS quote_choice
FROM survey_responses r JOIN survey_answers a ON a.response_id = r.id
LEFT JOIN survey_attempts s ON s.response_id = r.id
WHERE r.batch_id = sqlc.arg(batch_id) AND coalesce(s.language, 'zh') = CAST(sqlc.arg(language) AS TEXT)
    AND a.question_id = sqlc.arg(question_id) AND a.answer <> '' AND r.id < sqlc.arg(before_id)
ORDER BY r.id DESC LIMIT 21;
