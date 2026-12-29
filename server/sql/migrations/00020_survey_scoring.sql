-- +goose Up
-- No retroactive scoring. Existing responses and editions without dimensions
-- keep an empty string; a missing dimension score still has a fact record.
ALTER TABLE survey_attempts ADD COLUMN dimension_scores TEXT NOT NULL DEFAULT ''
    CHECK (dimension_scores = '' OR (response_id IS NOT NULL AND json_valid(dimension_scores)));

-- +goose Down
CREATE TEMP TABLE survey_scoring_rollback_guard (
    in_use INTEGER NOT NULL CONSTRAINT preserve_survey_scoring CHECK (in_use = 0)
);
INSERT INTO survey_scoring_rollback_guard SELECT EXISTS (SELECT 1 FROM survey_attempts WHERE dimension_scores <> '')
    OR EXISTS (SELECT 1 FROM surveys s, json_tree(s.definition) t WHERE t.key IN ('reverse','dimensions'))
    OR EXISTS (SELECT 1 FROM survey_batches b, json_tree(b.definition) t WHERE t.key IN ('reverse','dimensions'));
DROP TABLE survey_scoring_rollback_guard;
ALTER TABLE survey_attempts DROP COLUMN dimension_scores;
