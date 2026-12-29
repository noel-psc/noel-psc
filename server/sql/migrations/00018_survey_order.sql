-- +goose Up
-- Empty for fixed-order editions. At submission the full draw is replaced
-- by the final eligible path, with no discarded branches or answer text.
ALTER TABLE survey_attempts ADD COLUMN display_order TEXT NOT NULL DEFAULT ''
    CHECK (display_order = '' OR json_valid(display_order));

-- +goose Down
CREATE TEMP TABLE survey_order_rollback_guard (
    in_use INTEGER NOT NULL CONSTRAINT preserve_survey_order CHECK (in_use = 0)
);
INSERT INTO survey_order_rollback_guard SELECT EXISTS(SELECT 1 FROM survey_attempts WHERE display_order <> '')
    OR EXISTS(SELECT 1 FROM surveys s, json_tree(s.definition) t WHERE t.key IN ('shuffleGroup', 'shuffleOptions'))
    OR EXISTS(SELECT 1 FROM survey_batches b, json_tree(b.definition) t WHERE t.key IN ('shuffleGroup', 'shuffleOptions'));
DROP TABLE survey_order_rollback_guard;
ALTER TABLE survey_attempts DROP COLUMN display_order;
