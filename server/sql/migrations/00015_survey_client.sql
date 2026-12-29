-- +goose Up
ALTER TABLE survey_attempts ADD COLUMN client TEXT NOT NULL DEFAULT 'unknown'
    CHECK (client IN ('unknown', 'web', 'wechat'));

-- +goose Down
ALTER TABLE survey_attempts DROP COLUMN client;
