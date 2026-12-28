-- +goose Up
ALTER TABLE notes ADD COLUMN home INTEGER NOT NULL DEFAULT 0
    CHECK (home = 0 OR (home = 1 AND published_at > 0));
CREATE UNIQUE INDEX idx_notes_home ON notes(home) WHERE home = 1;
ALTER TABLE notes ADD COLUMN excerpt_after INTEGER NOT NULL DEFAULT 0 CHECK (excerpt_after >= 0);
ALTER TABLE notes ADD COLUMN published_excerpt_after INTEGER NOT NULL DEFAULT 0 CHECK (published_excerpt_after >= 0);

-- +goose Down
DROP INDEX idx_notes_home;
ALTER TABLE notes DROP COLUMN published_excerpt_after;
ALTER TABLE notes DROP COLUMN excerpt_after;
ALTER TABLE notes DROP COLUMN home;
