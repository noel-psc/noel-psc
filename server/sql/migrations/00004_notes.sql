-- +goose Up
CREATE TABLE notes (
    code TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    updated_at INTEGER NOT NULL,
    published_title TEXT NOT NULL DEFAULT '',
    published_body TEXT NOT NULL DEFAULT '',
    published_at INTEGER NOT NULL DEFAULT 0,
    published_revision INTEGER NOT NULL DEFAULT 0,
    CHECK (published_revision BETWEEN 0 AND revision),
    CHECK ((published_at = 0 AND published_revision = 0 AND published_title = '' AND published_body = '')
        OR (published_at > 0 AND published_revision > 0 AND published_body <> ''))
);
CREATE INDEX idx_notes_public ON notes(published_at DESC, code DESC) WHERE published_at > 0;
CREATE INDEX idx_notes_recent ON notes(updated_at DESC, code DESC);

-- +goose Down
DROP TABLE notes;
