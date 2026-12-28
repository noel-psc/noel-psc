-- +goose Up
ALTER TABLE notes ADD COLUMN published_updated_at INTEGER;

-- Only a clean public draft still has a trustworthy public modification time.
UPDATE notes SET published_updated_at = updated_at
WHERE published_at > 0 AND published_revision = revision;

-- +goose Down
ALTER TABLE notes DROP COLUMN published_updated_at;
