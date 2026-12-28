-- +goose Up
ALTER TABLE notes ADD COLUMN font TEXT NOT NULL DEFAULT 'default'
    CHECK (font IN ('default', 'wenkai', 'huiwen', 'marker'));
ALTER TABLE notes ADD COLUMN published_font TEXT NOT NULL DEFAULT 'default'
    CHECK (published_font IN ('default', 'wenkai', 'huiwen', 'marker'));

-- +goose Down
ALTER TABLE notes DROP COLUMN published_font;
ALTER TABLE notes DROP COLUMN font;
