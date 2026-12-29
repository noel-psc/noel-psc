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

-- name: SurveyRecords :many
SELECT r.id, CAST(coalesce(s.record_id, r.single_record) AS TEXT) AS record_id,
    CAST(coalesce(s.language, 'zh') AS TEXT) AS language,
    CAST(coalesce(s.client, r.single_client) AS TEXT) AS client,
    CAST(coalesce(s.started_at, 0) AS INTEGER) AS started_at, CAST(coalesce(s.variant, '') AS TEXT) AS variant,
    CAST(coalesce(s.assigned_at, 0) AS INTEGER) AS assigned_at, CAST(coalesce(s.shown_at, 0) AS INTEGER) AS shown_at,
    r.submitted_at, CAST(coalesce(s.quote_choice, 'unset') AS TEXT) AS quote_choice,
    CAST(coalesce(s.scores, '{}') AS TEXT) AS scores, CAST(coalesce(s.display_order, '') AS TEXT) AS display_order,
    CAST(coalesce(s.dimension_scores, '') AS TEXT) AS dimension_scores
FROM survey_responses r LEFT JOIN survey_attempts s ON s.response_id = r.id AND s.batch_id = r.batch_id
WHERE r.batch_id = sqlc.arg(batch_id) AND r.id < sqlc.arg(before_id)
    AND (s.record_id IS NOT NULL OR r.single_record <> '')
    AND (CAST(sqlc.arg(language) AS TEXT) = '' OR coalesce(s.language, 'zh') = sqlc.arg(language))
ORDER BY r.id DESC LIMIT 51;

-- name: SurveyRecordAnswers :many
SELECT a.response_id, a.question_id, a.answer FROM survey_answers a
WHERE a.response_id IN (sqlc.slice('ids'));

-- name: SurveyOriginalAnswers :many
WITH requested AS (SELECT CAST(value AS TEXT) AS record_id FROM json_each(CAST(sqlc.arg(record_ids) AS TEXT))),
matched AS (
    SELECT s.record_id, s.language, s.response_id FROM survey_attempts s JOIN requested u ON u.record_id = s.record_id
    WHERE s.batch_id = sqlc.arg(batch_id) AND s.response_id IS NOT NULL
    UNION ALL
    SELECT r.single_record, 'zh', r.id FROM survey_responses r JOIN requested u ON u.record_id = r.single_record
    WHERE r.batch_id = sqlc.arg(batch_id) AND r.single_record <> ''
)
SELECT CAST(m.record_id AS TEXT) AS record_id, CAST(m.language AS TEXT) AS language,
    CAST(coalesce(a.question_id, '') AS TEXT) AS question_id, CAST(coalesce(a.answer, '') AS TEXT) AS answer
FROM matched m JOIN survey_responses r ON r.id=m.response_id AND r.batch_id=sqlc.arg(batch_id)
LEFT JOIN survey_answers a ON a.response_id = m.response_id AND a.answer <> '';
