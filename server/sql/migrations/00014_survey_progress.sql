-- +goose Up
ALTER TABLE survey_batches ADD COLUMN english_id TEXT NOT NULL DEFAULT '';
ALTER TABLE survey_batches ADD COLUMN english_notice TEXT NOT NULL DEFAULT '';
ALTER TABLE survey_batches ADD COLUMN purpose TEXT NOT NULL DEFAULT '' CHECK (purpose IN ('', 'pilot', 'live', 'demo'));
CREATE UNIQUE INDEX survey_english_invite ON survey_batches(english_id) WHERE english_id <> '';

-- Primary and secondary invitation IDs share one public URL namespace.
-- +goose StatementBegin
CREATE TRIGGER survey_invite_namespace BEFORE INSERT ON survey_batches
WHEN NEW.id = NEW.english_id
    OR EXISTS (SELECT 1 FROM survey_batches WHERE english_id <> '' AND english_id = NEW.id)
    OR EXISTS (SELECT 1 FROM survey_batches WHERE id = NEW.english_id)
BEGIN
    SELECT RAISE(ABORT, 'duplicate survey invitation');
END;
-- +goose StatementEnd

-- The invitation does not identify a respondent. Only the digest of the
-- browser's random continuation key can select a particular attempt.
CREATE TABLE survey_attempts (
    session_hash TEXT PRIMARY KEY NOT NULL,
    batch_id TEXT NOT NULL REFERENCES survey_batches(id) ON DELETE CASCADE,
    language TEXT NOT NULL CHECK (language IN ('zh', 'en')),
    record_id TEXT NOT NULL UNIQUE,
    started_at INTEGER NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    page_index INTEGER NOT NULL DEFAULT 0 CHECK (page_index >= 0),
    answers TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(answers)),
    variant TEXT NOT NULL DEFAULT '' CHECK (variant IN ('', 'A', 'B')),
    assigned_at INTEGER NOT NULL DEFAULT 0,
    shown_at INTEGER NOT NULL DEFAULT 0,
    response_id INTEGER UNIQUE REFERENCES survey_responses(id) ON DELETE CASCADE,
    quote_choice TEXT NOT NULL DEFAULT 'unset' CHECK (quote_choice IN ('allow', 'deny', 'unset')),
    scores TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(scores)),
    CHECK ((variant = '') = (assigned_at = 0)),
    CHECK (shown_at = 0 OR assigned_at <> 0),
    CHECK (response_id IS NULL OR answers = '{}')
);
CREATE INDEX survey_attempt_groups ON survey_attempts(batch_id, language, variant);
CREATE INDEX survey_attempt_export ON survey_attempts(batch_id, response_id);

-- A retry must return current progress, never a previous page's contents.
CREATE TABLE survey_moves (
    session_hash TEXT NOT NULL REFERENCES survey_attempts(session_hash) ON DELETE CASCADE,
    request_id TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    PRIMARY KEY (session_hash, request_id)
) WITHOUT ROWID;

-- +goose Down
-- The previous public endpoint returns the entire definition. Never roll back
-- to it with private keys or alternative passages, or discard study progress.
CREATE TEMP TABLE survey_rollback_guard (
    has_studies INTEGER NOT NULL CONSTRAINT restore_pre_study_backup CHECK (has_studies = 0)
);
INSERT INTO survey_rollback_guard
SELECT EXISTS (SELECT 1 FROM surveys WHERE json_extract(definition, '$.format') = 'noel-survey/3')
    OR EXISTS (SELECT 1 FROM survey_batches WHERE purpose <> '');
DROP TABLE survey_rollback_guard;
DROP TABLE survey_moves;
DROP TABLE survey_attempts;
DROP TRIGGER survey_invite_namespace;
DROP INDEX survey_english_invite;
ALTER TABLE survey_batches DROP COLUMN purpose;
ALTER TABLE survey_batches DROP COLUMN english_notice;
ALTER TABLE survey_batches DROP COLUMN english_id;
