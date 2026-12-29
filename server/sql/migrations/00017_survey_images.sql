-- +goose Up
CREATE TABLE survey_images (
    id TEXT PRIMARY KEY NOT NULL,
    mime TEXT NOT NULL CHECK (mime IN ('image/png', 'image/jpeg')),
    data BLOB NOT NULL,
    touched_at INTEGER NOT NULL
);
CREATE TABLE survey_draft_images (
    survey_code TEXT NOT NULL REFERENCES surveys(code) ON DELETE CASCADE,
    image_id TEXT NOT NULL REFERENCES survey_images(id),
    PRIMARY KEY (survey_code, image_id)
) WITHOUT ROWID;
CREATE INDEX survey_draft_image_owners ON survey_draft_images(image_id);
CREATE TABLE survey_batch_images (
    batch_id TEXT NOT NULL REFERENCES survey_batches(id) ON DELETE CASCADE,
    image_id TEXT NOT NULL REFERENCES survey_images(id),
    PRIMARY KEY (batch_id, image_id)
) WITHOUT ROWID;
CREATE INDEX survey_batch_image_owners ON survey_batch_images(image_id);
CREATE TABLE survey_step_images (
    session_hash TEXT NOT NULL REFERENCES survey_attempts(session_hash) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    image_id TEXT NOT NULL REFERENCES survey_images(id),
    ticket TEXT NOT NULL UNIQUE,
    PRIMARY KEY (session_hash, revision, image_id)
) WITHOUT ROWID;

-- +goose StatementBegin
CREATE TRIGGER survey_drop_step_images AFTER UPDATE OF revision ON survey_attempts
WHEN OLD.revision <> NEW.revision BEGIN
    DELETE FROM survey_step_images WHERE session_hash = OLD.session_hash;
END;
-- +goose StatementEnd
-- +goose StatementBegin
CREATE TRIGGER survey_detach_draft_image AFTER DELETE ON survey_draft_images BEGIN
    UPDATE survey_images SET touched_at = unixepoch() WHERE id = OLD.image_id;
END;
-- +goose StatementEnd
-- +goose StatementBegin
CREATE TRIGGER survey_detach_batch_image AFTER DELETE ON survey_batch_images BEGIN
    UPDATE survey_images SET touched_at = unixepoch() WHERE id = OLD.image_id;
END;
-- +goose StatementEnd

-- +goose Down
-- The old reader cannot safely interpret image or text mark fields.
CREATE TEMP TABLE survey_image_rollback_guard (
    in_use INTEGER NOT NULL CONSTRAINT preserve_survey_content CHECK (in_use = 0)
);
INSERT INTO survey_image_rollback_guard SELECT EXISTS(SELECT 1 FROM survey_images)
    OR EXISTS(SELECT 1 FROM surveys s, json_tree(s.definition) t WHERE t.key IN ('marks','bodyMarks','alternativeMarks','image','alternativeImage'))
    OR EXISTS(SELECT 1 FROM survey_batches b, json_tree(b.definition) t WHERE t.key IN ('marks','bodyMarks','alternativeMarks','image','alternativeImage'));
DROP TABLE survey_image_rollback_guard;
DROP TRIGGER survey_detach_batch_image;
DROP TRIGGER survey_detach_draft_image;
DROP TRIGGER survey_drop_step_images;
DROP TABLE survey_step_images;
DROP TABLE survey_batch_images;
DROP TABLE survey_draft_images;
DROP TABLE survey_images;
