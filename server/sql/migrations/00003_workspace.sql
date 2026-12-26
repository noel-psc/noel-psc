-- +goose Up
CREATE TABLE item_access (
    tool TEXT NOT NULL CHECK (tool IN ('draw','schedule','gantt')),
    code TEXT NOT NULL,
    ownership TEXT NOT NULL CHECK (ownership IN ('guest','created','claimed')),
    mode TEXT NOT NULL CHECK (mode IN ('private','link','password')),
    manage_token_hash TEXT NOT NULL,
    passphrase_hash TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    opened_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (tool, code),
    CHECK ((mode = 'password') = (passphrase_hash <> '')),
    CHECK (mode <> 'private' OR manage_token_hash = ''),
    CHECK (ownership <> 'guest' OR manage_token_hash <> '')
);
CREATE INDEX idx_workspace_recent ON item_access(opened_at DESC) WHERE ownership <> 'guest';
CREATE TABLE item_sessions (
    token_hash TEXT PRIMARY KEY NOT NULL,
    tool TEXT NOT NULL,
    code TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (tool, code) REFERENCES item_access(tool, code) ON DELETE CASCADE
);
CREATE INDEX idx_item_sessions_item ON item_sessions(tool, code);
CREATE INDEX idx_item_sessions_expiry ON item_sessions(expires_at);
CREATE TABLE workspace_sessions (
    token_hash TEXT PRIMARY KEY NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE INDEX idx_workspace_sessions_expiry ON workspace_sessions(expires_at);

-- A historical capability proves management, never workspace ownership.
INSERT INTO item_access(tool, code, ownership, mode, manage_token_hash, passphrase_hash)
SELECT 'draw', code, 'guest', 'link', manage_token_hash, '' FROM draw_rooms
UNION ALL SELECT 'schedule', code, 'guest', 'link', manage_token_hash, '' FROM schedule_polls
UNION ALL SELECT 'gantt', code, 'guest', 'password', manage_token_hash, passphrase_hash FROM gantt_boards;
INSERT INTO item_sessions(token_hash, tool, code, expires_at)
SELECT token_hash, 'gantt', code, expires_at FROM gantt_sessions;
DROP TABLE gantt_sessions;
ALTER TABLE gantt_boards DROP COLUMN passphrase_hash;
ALTER TABLE gantt_boards DROP COLUMN manage_token_hash;
ALTER TABLE draw_rooms DROP COLUMN manage_token_hash;
ALTER TABLE schedule_polls DROP COLUMN manage_token_hash;

-- +goose StatementBegin
CREATE TRIGGER remove_draw_access AFTER DELETE ON draw_rooms BEGIN
    DELETE FROM item_access WHERE tool = 'draw' AND code = OLD.code;
END;
-- +goose StatementEnd
-- +goose StatementBegin
CREATE TRIGGER remove_schedule_access AFTER DELETE ON schedule_polls BEGIN
    DELETE FROM item_access WHERE tool = 'schedule' AND code = OLD.code;
END;
-- +goose StatementEnd
-- +goose StatementBegin
CREATE TRIGGER remove_gantt_access AFTER DELETE ON gantt_boards BEGIN
    DELETE FROM item_access WHERE tool = 'gantt' AND code = OLD.code;
END;
-- +goose StatementEnd

CREATE VIEW project_catalog AS
SELECT 'draw' AS tool, code, title, archived, unixepoch(expires_at) AS expires_at FROM draw_rooms
UNION ALL SELECT 'schedule', code, title, archived, unixepoch(expires_at) FROM schedule_polls
UNION ALL SELECT 'gantt', code, json_extract(data_json, '$.title'), archived, expires_at FROM gantt_boards;

-- No down migration: older versions cannot represent private draws or polls.
-- Restore the database backup taken before migration together with the old binary.
