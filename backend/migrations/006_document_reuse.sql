-- +goose Up
ALTER TABLE documents
    ADD COLUMN source_document_id bigint REFERENCES documents(id) ON DELETE SET NULL,
    ADD COLUMN reuse_confirmation uuid,
    ADD UNIQUE (source_document_id, reuse_confirmation);

-- +goose Down
ALTER TABLE documents DROP COLUMN reuse_confirmation, DROP COLUMN source_document_id;
