-- name: CreateSchedulePoll :one
INSERT INTO schedule_polls (
    code,
    title,
    description,
    manage_token_hash,
    date_mode,
    dates_json,
    start_minute,
    end_minute,
    slot_minutes,
    timezone,
    finalized_json,
    archived,
    created_at,
    updated_at,
    expires_at
) VALUES (
    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
)
RETURNING *;

-- name: GetSchedulePollByCode :one
SELECT * FROM schedule_polls
WHERE code = ? AND expires_at > ?;

-- name: UpdateSchedulePoll :one
UPDATE schedule_polls
SET
    title = ?,
    description = ?,
    finalized_json = ?,
    archived = ?,
    updated_at = ?,
    expires_at = ?
WHERE id = ?
RETURNING *;

-- name: TouchSchedulePoll :exec
UPDATE schedule_polls
SET updated_at = ?, expires_at = ?
WHERE id = ?;

-- name: ListScheduleParticipants :many
SELECT * FROM schedule_participants
WHERE poll_id = ?
ORDER BY id ASC;

-- name: GetScheduleParticipantByNormalizedName :one
SELECT * FROM schedule_participants
WHERE poll_id = ? AND normalized_name = ?;

-- name: GetScheduleParticipantByID :one
SELECT * FROM schedule_participants
WHERE poll_id = ? AND id = ?;

-- name: CountScheduleParticipants :one
SELECT COUNT(*) FROM schedule_participants
WHERE poll_id = ?;

-- name: InsertScheduleParticipant :one
INSERT INTO schedule_participants (
    poll_id,
    name,
    normalized_name,
    token_hash,
    created_at,
    updated_at
) VALUES (
    ?, ?, ?, ?, ?, ?
)
RETURNING *;

-- name: UpdateScheduleParticipantUpdatedAt :one
UPDATE schedule_participants
SET name = ?, updated_at = ?
WHERE id = ?
RETURNING *;

-- name: DeleteScheduleParticipant :execrows
DELETE FROM schedule_participants
WHERE poll_id = ? AND id = ?;

-- name: ListScheduleAvailabilitiesByPoll :many
SELECT sa.participant_id, sa.date_key, sa.minute_of_day, sa.status
FROM schedule_availabilities sa
INNER JOIN schedule_participants sp ON sp.id = sa.participant_id
WHERE sp.poll_id = ?
ORDER BY sa.participant_id ASC, sa.date_key ASC, sa.minute_of_day ASC;

-- name: DeleteParticipantAvailabilities :exec
DELETE FROM schedule_availabilities
WHERE participant_id = ?;

-- name: InsertScheduleAvailability :exec
INSERT INTO schedule_availabilities (
    participant_id,
    date_key,
    minute_of_day,
    status
) VALUES (
    ?, ?, ?, ?
);

-- name: DeleteExpiredSchedulePolls :execrows
DELETE FROM schedule_polls
WHERE expires_at <= ?;
