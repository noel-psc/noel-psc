-- +goose Up
-- A cover may be read before consent. It grants no access to the form, its
-- illustration keys, a different edition, or any attempt's progress.
CREATE TABLE survey_covers (
    batch_id TEXT NOT NULL,
    language TEXT NOT NULL CHECK (language IN ('zh', 'en')),
    image_id TEXT NOT NULL,
    ticket TEXT NOT NULL UNIQUE,
    PRIMARY KEY (batch_id, language),
    FOREIGN KEY (batch_id, image_id) REFERENCES survey_batch_images(batch_id, image_id) ON DELETE CASCADE
) WITHOUT ROWID;

-- +goose Down
CREATE TEMP TABLE survey_appearance_rollback_guard (
    in_use INTEGER NOT NULL CONSTRAINT preserve_survey_appearance CHECK (in_use = 0)
);
INSERT INTO survey_appearance_rollback_guard SELECT EXISTS(SELECT 1 FROM survey_covers)
    OR EXISTS(SELECT 1 FROM surveys WHERE json_type(definition, '$.appearance') IS NOT NULL)
    OR EXISTS(SELECT 1 FROM survey_batches WHERE json_type(definition, '$.appearance') IS NOT NULL);
DROP TABLE survey_appearance_rollback_guard;
DROP TABLE survey_covers;
