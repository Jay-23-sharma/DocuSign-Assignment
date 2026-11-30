-- +goose Up
ALTER TABLE document_fields
    ADD COLUMN value_group_id uuid,
    ADD CONSTRAINT document_fields_groupable_type
        CHECK (value_group_id IS NULL OR field_type IN ('name', 'email', 'text'));

-- +goose Down
ALTER TABLE document_fields DROP COLUMN value_group_id;
