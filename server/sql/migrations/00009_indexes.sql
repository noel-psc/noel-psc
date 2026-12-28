-- +goose Up
CREATE INDEX IF NOT EXISTS idx_note_submissions_note_code ON note_submissions(note_code);
CREATE INDEX IF NOT EXISTS idx_reader_messages_note_code ON reader_messages(note_code);
CREATE INDEX IF NOT EXISTS idx_note_images_touched_at ON note_images(touched_at);

-- +goose Down
DROP INDEX IF EXISTS idx_note_images_touched_at;
DROP INDEX IF EXISTS idx_reader_messages_note_code;
DROP INDEX IF EXISTS idx_note_submissions_note_code;
