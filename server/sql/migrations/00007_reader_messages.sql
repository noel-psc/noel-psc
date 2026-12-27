-- +goose Up
-- Moderation and accepting comments must not create an unpublished text revision.
ALTER TABLE notes ADD COLUMN comments_enabled INTEGER NOT NULL DEFAULT 0 CHECK (comments_enabled IN (0, 1));
ALTER TABLE notes ADD COLUMN comments_revision INTEGER NOT NULL DEFAULT 1;

CREATE TABLE reader_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    note_code TEXT REFERENCES notes(code) ON DELETE CASCADE,
    nickname TEXT NOT NULL,
    email TEXT NOT NULL,
    body TEXT NOT NULL,
    private INTEGER NOT NULL CHECK (private IN (0, 1)),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'hidden')),
    reply TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    CHECK (private = 0 OR (status <> 'published' AND reply = ''))
);
CREATE INDEX idx_messages_inbox ON reader_messages(status, id DESC);
CREATE INDEX idx_messages_thread ON reader_messages(note_code, id DESC) WHERE status = 'published' AND private = 0;

-- +goose Down
DROP TABLE reader_messages;
ALTER TABLE notes DROP COLUMN comments_revision;
ALTER TABLE notes DROP COLUMN comments_enabled;
