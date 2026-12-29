-- name: ListSurveyChecks :many
SELECT request, expected FROM survey_checks
WHERE survey_code = ? ORDER BY created_at DESC, id;

-- name: GetSurveyCheckRequest :one
SELECT request FROM survey_checks WHERE survey_code = ? AND id = ?;

-- name: CountSurveyChecks :one
SELECT count(*) FROM survey_checks WHERE survey_code = ?;

-- name: CreateSurveyCheck :exec
INSERT INTO survey_checks (survey_code, id, request, expected, created_at) VALUES (?, ?, ?, ?, ?);

-- name: DeleteSurveyCheck :exec
DELETE FROM survey_checks WHERE survey_code = ? AND id = ?;
