-- +goose Up
ALTER TABLE documents DROP CONSTRAINT documents_status_check,
 ADD CHECK(status IN ('draft','sent','viewed','signed','completed','declined','voided','expired','superseded')),
 ADD COLUMN revision_of bigint REFERENCES documents,
 ADD COLUMN version_no integer NOT NULL DEFAULT 1 CHECK(version_no>0),
 ADD COLUMN change_summary text;
CREATE UNIQUE INDEX one_active_revision ON documents(revision_of) WHERE status='draft';
CREATE TABLE clause_issues (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 document_id bigint NOT NULL REFERENCES documents,
 recipient_id bigint NOT NULL,
 original_file_id bigint NOT NULL REFERENCES document_files,
 confirmation uuid NOT NULL,
 page integer NOT NULL CHECK(page>=1),
 x numeric NOT NULL, y numeric NOT NULL, width numeric NOT NULL, height numeric NOT NULL,
 CHECK(x>=0 AND y>=0 AND width>0 AND height>0 AND x+width<=1 AND y+height<=1),
 label text NOT NULL, question text NOT NULL,
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','answered','change_requested','resolved','superseded')),
 UNIQUE(recipient_id,confirmation),
 FOREIGN KEY(document_id,recipient_id) REFERENCES recipients(document_id,id)
);
CREATE INDEX clause_issues_document ON clause_issues(document_id,status);
CREATE TABLE clause_messages (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 issue_id bigint NOT NULL REFERENCES clause_issues ON DELETE CASCADE,
 author text NOT NULL CHECK(author IN ('sender','recipient')),
 body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE documents ADD COLUMN revision_issue_id bigint REFERENCES clause_issues;

-- +goose Down
ALTER TABLE documents DROP COLUMN revision_issue_id;
DROP TABLE clause_messages, clause_issues;
ALTER TABLE documents DROP COLUMN revision_of, DROP COLUMN version_no, DROP COLUMN change_summary,
 DROP CONSTRAINT documents_status_check,
 ADD CHECK(status IN ('draft','sent','viewed','signed','completed','declined','voided','expired'));
