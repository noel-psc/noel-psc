-- name: CreateDrawRoom :one
INSERT INTO draw_rooms (
    code,
    title,
    manage_token_hash,
    allow_self_join,
    candidates_locked,
    archived,
    created_at,
    updated_at,
    expires_at
) VALUES (
    ?, ?, ?, ?, ?, ?, ?, ?, ?
)
RETURNING *;

-- name: GetDrawRoomByCode :one
SELECT * FROM draw_rooms
WHERE code = ? AND expires_at > ?;

-- name: UpdateDrawRoom :one
UPDATE draw_rooms
SET
    title = ?,
    allow_self_join = ?,
    candidates_locked = ?,
    archived = ?,
    updated_at = ?,
    expires_at = ?
WHERE id = ?
RETURNING *;

-- name: TouchDrawRoom :exec
UPDATE draw_rooms
SET updated_at = ?, expires_at = ?
WHERE id = ?;

-- name: ResetDrawRoomPool :exec
UPDATE draw_candidates
SET drawn_count = 0
WHERE room_id = ?;

-- name: ListDrawCandidates :many
SELECT * FROM draw_candidates
WHERE room_id = ?
ORDER BY id ASC;

-- name: CountDrawCandidates :one
SELECT COUNT(*) FROM draw_candidates
WHERE room_id = ?;

-- name: InsertDrawCandidate :one
INSERT OR IGNORE INTO draw_candidates (
    room_id,
    name,
    normalized_name,
    drawn_count,
    created_at
) VALUES (
    ?, ?, ?, 0, ?
)
RETURNING *;

-- name: IncrementCandidateDrawnCount :exec
UPDATE draw_candidates
SET drawn_count = drawn_count + 1
WHERE room_id = ? AND id = ?;

-- name: DeleteDrawCandidate :execrows
DELETE FROM draw_candidates
WHERE room_id = ? AND id = ?;

-- name: ListDrawRounds :many
SELECT * FROM draw_rounds
WHERE room_id = ?
ORDER BY round_number DESC;

-- name: CountDrawRounds :one
SELECT COUNT(*) FROM draw_rounds
WHERE room_id = ?;

-- name: GetNextDrawRoundNumber :one
SELECT COALESCE(MAX(round_number), 0) + 1 FROM draw_rounds
WHERE room_id = ?;

-- name: InsertDrawRound :one
INSERT INTO draw_rounds (
    room_id,
    round_number,
    mode,
    without_replacement,
    pool_size,
    result_json,
    digest_sha256,
    created_at
) VALUES (
    ?, ?, ?, ?, ?, ?, ?, ?
)
RETURNING *;

-- name: DeleteExpiredDrawRooms :execrows
DELETE FROM draw_rooms
WHERE expires_at <= ?;
