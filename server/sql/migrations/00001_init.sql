-- +goose Up
CREATE TABLE draw_rooms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    manage_token_hash TEXT NOT NULL,
    allow_self_join INTEGER NOT NULL DEFAULT 1 CHECK (allow_self_join IN (0, 1)),
    candidates_locked INTEGER NOT NULL DEFAULT 0 CHECK (candidates_locked IN (0, 1)),
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

CREATE INDEX idx_draw_rooms_expires_at ON draw_rooms (expires_at);

CREATE TABLE draw_candidates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id INTEGER NOT NULL REFERENCES draw_rooms(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    normalized_name TEXT NOT NULL,
    drawn_count INTEGER NOT NULL DEFAULT 0 CHECK (drawn_count >= 0),
    created_at TEXT NOT NULL,
    UNIQUE (room_id, normalized_name)
);

CREATE INDEX idx_draw_candidates_room_id ON draw_candidates (room_id, id);

CREATE TABLE draw_rounds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id INTEGER NOT NULL REFERENCES draw_rooms(id) ON DELETE CASCADE,
    round_number INTEGER NOT NULL CHECK (round_number >= 1),
    mode TEXT NOT NULL CHECK (mode IN ('pick', 'group', 'order')),
    without_replacement INTEGER NOT NULL DEFAULT 1 CHECK (without_replacement IN (0, 1)),
    pool_size INTEGER NOT NULL CHECK (pool_size >= 1),
    result_json TEXT NOT NULL,
    digest_sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (room_id, round_number)
);

CREATE INDEX idx_draw_rounds_room_id ON draw_rounds (room_id, round_number);

CREATE TABLE schedule_polls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    manage_token_hash TEXT NOT NULL,
    date_mode TEXT NOT NULL CHECK (date_mode IN ('specific_dates', 'weekdays')),
    dates_json TEXT NOT NULL,
    start_minute INTEGER NOT NULL CHECK (start_minute >= 0 AND start_minute <= 1425),
    end_minute INTEGER NOT NULL CHECK (end_minute >= 15 AND end_minute <= 1440 AND end_minute > start_minute),
    slot_minutes INTEGER NOT NULL CHECK (slot_minutes IN (15, 30, 60)),
    timezone TEXT NOT NULL,
    finalized_json TEXT,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

CREATE INDEX idx_schedule_polls_expires_at ON schedule_polls (expires_at);

CREATE TABLE schedule_participants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    poll_id INTEGER NOT NULL REFERENCES schedule_polls(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    normalized_name TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (poll_id, normalized_name)
);

CREATE INDEX idx_schedule_participants_poll_id ON schedule_participants (poll_id, id);

CREATE TABLE schedule_availabilities (
    participant_id INTEGER NOT NULL REFERENCES schedule_participants(id) ON DELETE CASCADE,
    date_key TEXT NOT NULL,
    minute_of_day INTEGER NOT NULL CHECK (minute_of_day >= 0 AND minute_of_day <= 1425),
    status TEXT NOT NULL CHECK (status IN ('available', 'maybe')),
    PRIMARY KEY (participant_id, date_key, minute_of_day)
);

-- +goose Down
DROP TABLE IF EXISTS schedule_availabilities;
DROP TABLE IF EXISTS schedule_participants;
DROP TABLE IF EXISTS schedule_polls;
DROP TABLE IF EXISTS draw_rounds;
DROP TABLE IF EXISTS draw_candidates;
DROP TABLE IF EXISTS draw_rooms;
