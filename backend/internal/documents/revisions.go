package documents

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
)

func (s Store) CreateRevision(ctx context.Context, owner, source, issue int64, summary string, copyFields bool, temp string, file Original, hash []byte) (Draft, error) {
	tx, e := s.Pool.Begin(ctx)
	if e != nil {
		return Draft{}, e
	}
	defer tx.Rollback(context.Background())
	if e = lockOpen(ctx, tx, owner, source); e != nil {
		return Draft{}, e
	}
	var d Draft
	e = tx.QueryRow(ctx, "SELECT id,title,status FROM documents WHERE revision_of=$1 AND status='draft'", source).Scan(&d.ID, &d.Title, &d.Status)
	if e == nil {
		return d, nil
	}
	if !errors.Is(e, pgx.ErrNoRows) {
		return d, e
	}
	e = tx.QueryRow(ctx, `INSERT INTO documents(owner_id,title,version_no,revision_of,revision_issue_id,change_summary,email_subject,email_message)
 SELECT owner_id,title,version_no+1,id,$2,$3,email_subject,email_message FROM documents WHERE id=$1 AND EXISTS(SELECT 1 FROM clause_issues WHERE document_id=$1 AND id=$2 AND status IN ('open','answered','change_requested')) RETURNING id,title,status`, source, issue, summary).Scan(&d.ID, &d.Title, &d.Status)
	if errors.Is(e, pgx.ErrNoRows) {
		return d, ReleaseProblem{"Choose an unresolved question to revise this agreement."}
	}
	if e != nil {
		return d, e
	}
	rows, e := tx.Query(ctx, "SELECT id,name,email FROM recipients WHERE document_id=$1 ORDER BY id", source)
	if e != nil {
		return d, e
	}
	people, e := pgx.CollectRows(rows, func(row pgx.CollectableRow) (Recipient, error) {
		var r Recipient
		e := row.Scan(&r.ID, &r.Name, &r.Email)
		return r, e
	})
	if e != nil {
		return d, e
	}
	for _, r := range people {
		var id int64
		e = tx.QueryRow(ctx, "INSERT INTO recipients(document_id,name,email) VALUES($1,$2,$3) RETURNING id", d.ID, r.Name, r.Email).Scan(&id)
		if e != nil {
			return d, e
		}
		if copyFields {
			if e = copyPlacements(ctx, tx, source, r.ID, d.ID, id); e != nil {
				return d, e
			}
		}
	}
	_, e = tx.Exec(ctx, "INSERT INTO document_events(document_id,actor_user_id,event_type) VALUES($1,$2,'revision_prepared')", source, owner)
	if e != nil {
		return d, e
	}
	return s.publishOriginal(ctx, tx, d, temp, file, hash)
}
func (s Store) RevisionDecision(ctx context.Context, owner, id int64, discard bool) (batch []Invitation, err error) {
	err = pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		var parent int64
		if e := tx.QueryRow(ctx, "SELECT revision_of FROM documents WHERE id=$1 AND owner_id=$2 AND revision_of IS NOT NULL", id, owner).Scan(&parent); e != nil {
			return e
		}
		var parentStatus, status string
		var released bool
		if e := tx.QueryRow(ctx, "SELECT status FROM documents WHERE id=$1 AND owner_id=$2 FOR UPDATE", parent, owner).Scan(&parentStatus); e != nil {
			return e
		}
		if e := tx.QueryRow(ctx, "SELECT status,sent_at IS NOT NULL FROM documents WHERE id=$1 FOR UPDATE", id).Scan(&status, &released); e != nil {
			return e
		}
		if released && !discard {
			return nil
		}
		if status != "draft" {
			return ErrNotDraft
		}
		if discard {
			if _, e := tx.Exec(ctx, "UPDATE documents SET status='voided' WHERE id=$1", id); e != nil {
				return e
			}
			_, e := tx.Exec(ctx, "INSERT INTO document_events(document_id,actor_user_id,event_type) VALUES($1,$3,'revision_discarded'),($2,$3,'revision_discarded')", parent, id, owner)
			return e
		}
		if parentStatus != "sent" && parentStatus != "viewed" {
			return ReleaseProblem{"The earlier request is " + parentStatus + ". This revision cannot replace it."}
		}
		var key string
		var digest []byte
		if e := tx.QueryRow(ctx, "SELECT storage_key,sha256 FROM document_files WHERE document_id=$1 AND kind='original'", id).Scan(&key, &digest); e != nil {
			return e
		}
		original, e := s.openVerified(key, digest)
		if e != nil {
			return ReleaseProblem{"The replacement PDF is unavailable or failed its integrity check."}
		}
		original.Close()
		var invalid bool
		if e := tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM document_fields f JOIN document_files pdf ON pdf.document_id=f.document_id AND pdf.kind='original' WHERE f.document_id=$1 AND f.page_number>pdf.page_count)`, id).Scan(&invalid); e != nil {
			return e
		}
		if invalid {
			return ReleaseProblem{"Reposition fields from missing pages in Prepare before sending."}
		}
		batch, e = releaseLocked(ctx, tx, owner, id)
		if e != nil {
			return e
		}
		tag, e := tx.Exec(ctx, "UPDATE documents SET status='superseded' WHERE id=$1 AND expires_at>clock_timestamp()", parent)
		if e != nil {
			return e
		}
		if tag.RowsAffected() != 1 {
			return ReleaseProblem{"The earlier deadline has passed."}
		}
		if _, e = tx.Exec(ctx, "UPDATE clause_issues SET status='superseded' WHERE document_id=$1 AND status IN ('open','answered','change_requested')", parent); e != nil {
			return e
		}
		_, e = tx.Exec(ctx, "INSERT INTO document_events(document_id,actor_user_id,event_type) VALUES($1,$3,'superseded'),($2,$3,'revision_released')", parent, id, owner)
		return e
	})
	if err != nil {
		return nil, err
	}
	return
}
