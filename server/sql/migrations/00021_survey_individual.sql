-- +goose Up
-- Existing batches keep their exact disclosure. No backfill of response identities.
ALTER TABLE survey_batches ADD COLUMN individual INTEGER NOT NULL DEFAULT 0 CHECK (individual IN (0, 1));
ALTER TABLE survey_responses ADD COLUMN single_record TEXT NOT NULL DEFAULT '';
ALTER TABLE survey_responses ADD COLUMN single_client TEXT NOT NULL DEFAULT '' CHECK (single_client IN ('', 'unknown', 'web', 'wechat'));
CREATE UNIQUE INDEX survey_single_record ON survey_responses(single_record) WHERE single_record <> '';
CREATE INDEX survey_record_page ON survey_responses(batch_id, id);

-- +goose Down
CREATE TEMP TABLE survey_individual_guard (
    in_use INTEGER NOT NULL CONSTRAINT preserve_disclosed_record_access CHECK (in_use = 0)
);
INSERT INTO survey_individual_guard SELECT EXISTS (SELECT 1 FROM survey_batches WHERE individual <> 0)
    OR EXISTS (SELECT 1 FROM survey_responses WHERE single_record <> '');
DROP TABLE survey_individual_guard;
DROP INDEX survey_record_page;
DROP INDEX survey_single_record;
ALTER TABLE survey_responses DROP COLUMN single_client;
ALTER TABLE survey_responses DROP COLUMN single_record;
ALTER TABLE survey_batches DROP COLUMN individual;
