-- +goose Up
ALTER TABLE notes ADD COLUMN author TEXT NOT NULL DEFAULT '';
ALTER TABLE notes ADD COLUMN published_author TEXT NOT NULL DEFAULT '';

CREATE TABLE note_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'archived')),
    note_code TEXT REFERENCES notes(code) ON DELETE SET NULL,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    created_at INTEGER NOT NULL,
    CHECK ((status = 'accepted') OR (note_code IS NULL))
);
CREATE INDEX idx_note_submissions_inbox ON note_submissions(status, id DESC);

-- +goose Down
DROP TABLE note_submissions;
ALTER TABLE notes DROP COLUMN published_author;
ALTER TABLE notes DROP COLUMN author;
