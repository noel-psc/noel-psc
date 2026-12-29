-- +goose Up
CREATE TABLE survey_checks (
    survey_code TEXT NOT NULL REFERENCES surveys(code) ON DELETE CASCADE,
    id TEXT NOT NULL,
    request TEXT NOT NULL CHECK (json_valid(request)),
    expected TEXT NOT NULL CHECK (json_valid(expected)),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (survey_code, id)
) WITHOUT ROWID;

-- +goose Down
CREATE TEMP TABLE survey_check_rollback_guard (
    has_checks INTEGER NOT NULL CONSTRAINT preserve_survey_checks CHECK (has_checks = 0)
);
INSERT INTO survey_check_rollback_guard SELECT EXISTS (SELECT 1 FROM survey_checks);
DROP TABLE survey_check_rollback_guard;
DROP TABLE survey_checks;
