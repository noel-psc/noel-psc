-- name: GetSurveyInvitation :one
SELECT * FROM survey_batches WHERE expires_at > sqlc.arg(now_ms)
    AND (id = sqlc.arg(invitation) OR (english_id <> '' AND english_id = sqlc.arg(invitation)));

-- name: CreateSurveyAttempt :exec
INSERT INTO survey_attempts(session_hash, batch_id, language, record_id, started_at, client, display_order) VALUES (?, ?, ?, ?, ?, ?, ?);

-- name: GetSurveyAttempt :one
SELECT * FROM survey_attempts WHERE session_hash = ?;

-- name: GetSurveyMove :one
SELECT payload_hash FROM survey_moves WHERE session_hash = ? AND request_id = ?;

-- name: RecordSurveyMove :exec
INSERT INTO survey_moves(session_hash, request_id, payload_hash) VALUES (?, ?, ?);

-- name: MoveSurveyAttempt :execrows
UPDATE survey_attempts SET page_index = ?, revision = revision + 1, answers = ?, variant = ?, assigned_at = ?
WHERE session_hash = ? AND revision = ? AND response_id IS NULL;

-- name: ConfirmSurveyDisplay :execrows
UPDATE survey_attempts SET shown_at = ?
WHERE session_hash = ? AND revision = ? AND response_id IS NULL AND assigned_at > 0 AND shown_at = 0;

-- name: CompleteSurveyAttempt :execrows
UPDATE survey_attempts SET revision = revision + 1, answers = '{}', response_id = ?, quote_choice = ?, scores = ?, display_order = ?, dimension_scores = ?
WHERE session_hash = ? AND revision = ? AND response_id IS NULL;

-- name: SurveyStudyGroups :many
SELECT variant, count(*) AS started, count(nullif(shown_at, 0)) AS shown, count(response_id) AS submitted
FROM survey_attempts WHERE batch_id = ? AND language = ? GROUP BY variant;

-- name: SurveyStudyScores :many
SELECT scores, quote_choice, client, dimension_scores FROM survey_attempts WHERE batch_id = ? AND language = ? AND response_id IS NOT NULL;

-- name: SurveyStudyRecords :many
SELECT r.id, s.record_id, s.language, s.client, s.started_at, s.variant, s.assigned_at, s.shown_at, r.submitted_at, s.quote_choice, s.scores, s.display_order, s.dimension_scores
FROM survey_attempts s JOIN survey_responses r ON r.id = s.response_id
WHERE s.batch_id = sqlc.arg(batch_id) AND s.response_id < sqlc.arg(before_id)
    AND (CAST(sqlc.arg(language) AS TEXT) = '' OR s.language = sqlc.arg(language))
ORDER BY s.response_id DESC LIMIT 51;

-- name: SurveyStudyAnswers :many
SELECT a.response_id, a.question_id, a.answer FROM survey_answers a
WHERE a.response_id IN (sqlc.slice('ids'));
