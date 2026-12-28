-- +goose Up
CREATE TABLE surveys (
    code TEXT PRIMARY KEY NOT NULL,
    definition TEXT NOT NULL CHECK (json_valid(definition)),
    revision INTEGER NOT NULL CHECK (revision > 0),
    updated_at INTEGER NOT NULL,
    opened_at INTEGER NOT NULL
);

-- Each invitation owns the definition as it was approved, not a pointer to a mutable draft.
CREATE TABLE survey_batches (
    id TEXT PRIMARY KEY NOT NULL,
    survey_code TEXT NOT NULL REFERENCES surveys(code) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    request_id TEXT NOT NULL,
    definition TEXT NOT NULL CHECK (json_valid(definition)),
    notice TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
    closed INTEGER NOT NULL DEFAULT 0 CHECK (closed IN (0, 1)),
    UNIQUE (survey_code, request_id)
);
CREATE INDEX survey_expiry ON survey_batches(expires_at);

CREATE TABLE survey_responses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    batch_id TEXT NOT NULL REFERENCES survey_batches(id) ON DELETE CASCADE,
    submission_hash TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    receipt TEXT NOT NULL,
    submitted_at INTEGER NOT NULL,
    UNIQUE (batch_id, submission_hash)
);

-- One row per applicable question. Empty means left blank; skipped questions have no row.
CREATE TABLE survey_answers (
    response_id INTEGER NOT NULL REFERENCES survey_responses(id) ON DELETE CASCADE,
    question_id TEXT NOT NULL,
    answer TEXT NOT NULL,
    PRIMARY KEY (response_id, question_id)
) WITHOUT ROWID;

-- +goose Down
DROP TABLE survey_answers;
DROP TABLE survey_responses;
DROP TABLE survey_batches;
DROP TABLE surveys;
