-- +goose Up
-- Only guest schedules have a deadline. A visible workspace board must never
-- disappear because of a pre-upgrade deadline, even when already archived.
DROP VIEW project_catalog;
DROP TRIGGER remove_gantt_access;
CREATE TABLE next_gantt_boards (
    code TEXT PRIMARY KEY NOT NULL,
    data_json TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    expires_at INTEGER
);
INSERT INTO next_gantt_boards(code, data_json, revision, archived, expires_at)
SELECT b.code, b.data_json, b.revision, b.archived,
    CASE WHEN EXISTS (SELECT 1 FROM item_access a
                      WHERE a.tool = 'gantt' AND a.code = b.code AND a.ownership <> 'guest')
         THEN NULL ELSE b.expires_at END
FROM gantt_boards b;
DROP TABLE gantt_boards;
ALTER TABLE next_gantt_boards RENAME TO gantt_boards;
CREATE INDEX idx_gantt_boards_expires ON gantt_boards(expires_at) WHERE expires_at IS NOT NULL;

-- +goose StatementBegin
CREATE TRIGGER remove_gantt_access AFTER DELETE ON gantt_boards BEGIN
    DELETE FROM item_access WHERE tool = 'gantt' AND code = OLD.code;
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER retain_claimed_gantt AFTER UPDATE OF ownership ON item_access
WHEN NEW.tool = 'gantt' AND OLD.ownership = 'guest' AND NEW.ownership = 'claimed' BEGIN
    UPDATE gantt_boards SET expires_at = NULL WHERE code = NEW.code;
END;
-- +goose StatementEnd

CREATE VIEW project_catalog AS
SELECT 'draw' AS tool, code, title, archived, unixepoch(expires_at) AS expires_at FROM draw_rooms
UNION ALL SELECT 'schedule', code, title, archived, unixepoch(expires_at) FROM schedule_polls
UNION ALL SELECT 'gantt', code, json_extract(data_json, '$.title'), archived, expires_at FROM gantt_boards;

CREATE VIEW gantt_summaries AS
SELECT b.code, CAST(json_extract(b.data_json, '$.title') AS TEXT) AS title, b.archived, b.revision, b.expires_at,
       a.mode, a.opened_at, a.ownership,
       CAST(json_array_length(b.data_json, '$.tasks') AS INTEGER) AS total,
       (SELECT count(*) FROM json_each(b.data_json, '$.tasks') AS task
        WHERE json_extract(task.value, '$.status') = 'done') AS completed
FROM gantt_boards b JOIN item_access a ON a.tool = 'gantt' AND a.code = b.code;

-- Restoring an older binary requires its pre-upgrade database backup; the old
-- schema cannot represent schedules without an expiration date.
