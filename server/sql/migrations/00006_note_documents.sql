-- +goose Up
-- Empty document means literal legacy text. Never parse old prose as markup.
ALTER TABLE notes ADD COLUMN document TEXT NOT NULL DEFAULT '';
ALTER TABLE notes ADD COLUMN published_document TEXT NOT NULL DEFAULT '';

CREATE TABLE note_images (
    id TEXT PRIMARY KEY NOT NULL,
    mime TEXT NOT NULL,
    data BLOB NOT NULL,
    touched_at INTEGER NOT NULL
);
CREATE TABLE note_image_refs (
    code TEXT NOT NULL REFERENCES notes(code) ON DELETE CASCADE,
    published INTEGER NOT NULL CHECK (published IN (0, 1)),
    image_id TEXT NOT NULL REFERENCES note_images(id),
    PRIMARY KEY (code, published, image_id)
);
CREATE INDEX idx_note_image_refs ON note_image_refs(image_id, published);

-- +goose StatementBegin
CREATE TRIGGER detach_note_image AFTER DELETE ON note_image_refs BEGIN
    UPDATE note_images SET touched_at = unixepoch() WHERE id = OLD.image_id;
END;
-- +goose StatementEnd

-- Older programs cannot edit rich documents. Restore the pre-upgrade backup
-- only after securing any subsequent drafts, publications and their images.
