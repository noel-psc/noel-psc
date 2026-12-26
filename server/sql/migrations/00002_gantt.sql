-- +goose Up
CREATE TABLE gantt_boards (
    code TEXT PRIMARY KEY NOT NULL,
    data_json TEXT NOT NULL,
    manage_token_hash TEXT NOT NULL,
    passphrase_hash TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    expires_at INTEGER NOT NULL
);
CREATE INDEX idx_gantt_boards_expires ON gantt_boards (expires_at);

CREATE TABLE gantt_sessions (
    token_hash TEXT PRIMARY KEY NOT NULL,
    code TEXT NOT NULL REFERENCES gantt_boards(code) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
);
CREATE INDEX idx_gantt_sessions_board ON gantt_sessions (code);
CREATE INDEX idx_gantt_sessions_expires ON gantt_sessions (expires_at);

-- +goose Down
DROP TABLE gantt_sessions;
DROP TABLE gantt_boards;
