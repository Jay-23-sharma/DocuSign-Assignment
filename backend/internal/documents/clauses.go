package documents

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
)

const PauseSQL = `EXISTS(SELECT 1 FROM clause_issues WHERE document_id=$1 AND status IN ('open','answered','change_requested'))
 OR EXISTS(SELECT 1 FROM documents WHERE revision_of=$1 AND status='draft')`

type Discussion struct {
	Issues json.RawMessage `json:"issues"`
	Paused bool            `json:"paused"`
}

func ReadDiscussion(ctx context.Context, tx pgx.Tx, doc int64, recipient *int64) (out Discussion, err error) {
	err = tx.QueryRow(ctx, `SELECT `+PauseSQL+`,coalesce((SELECT json_agg(json_build_object('id',i.id,'name',r.name,'page',i.page,'x',i.x,'y',i.y,'width',i.width,'height',i.height,'label',i.label,'question',i.question,'status',i.status,'messages',coalesce((SELECT json_agg(json_build_object('author',author,'body',body) ORDER BY id) FROM clause_messages WHERE issue_id=i.id),'[]')) ORDER BY i.id)
 FROM clause_issues i JOIN recipients r ON r.id=i.recipient_id WHERE i.document_id=$1 AND ($2::bigint IS NULL OR i.recipient_id=$2)),'[]')`, doc, recipient).Scan(&out.Paused, &out.Issues)
	return
}
func (s Store) Discussion(ctx context.Context, owner, doc int64) (out Discussion, err error) {
	err = pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		var id int64
		if e := tx.QueryRow(ctx, "SELECT id FROM documents WHERE id=$1 AND owner_id=$2", doc, owner).Scan(&id); e != nil {
			return e
		}
		var e error
		out, e = ReadDiscussion(ctx, tx, doc, nil)
		return e
	})
	return
}
func lockOpen(ctx context.Context, tx pgx.Tx, owner, doc int64) error {
	var status string
	if e := tx.QueryRow(ctx, "SELECT status FROM documents WHERE id=$1 AND owner_id=$2 FOR UPDATE", doc, owner).Scan(&status); e != nil {
		return e
	}
	var future bool
	if e := tx.QueryRow(ctx, "SELECT coalesce(expires_at>clock_timestamp(),false) FROM documents WHERE id=$1", doc).Scan(&future); e != nil {
		return e
	}
	if !future || (status != "sent" && status != "viewed") {
		return ReleaseProblem{"The earlier request has closed or expired. Refresh to see its status."}
	}
	return nil
}
func (s Store) Reply(ctx context.Context, owner, doc, issue int64, body string) (email string, err error) {
	err = pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		if e := lockOpen(ctx, tx, owner, doc); e != nil {
			return e
		}
		e := tx.QueryRow(ctx, `UPDATE clause_issues i SET status='answered' FROM recipients r WHERE i.document_id=$1 AND i.id=$2 AND i.recipient_id=r.id AND i.status IN ('open','answered','change_requested') RETURNING r.email`, doc, issue).Scan(&email)
		if errors.Is(e, pgx.ErrNoRows) {
			return ReleaseProblem{"This question is closed or unavailable."}
		}
		if e != nil {
			return e
		}
		_, e = tx.Exec(ctx, "INSERT INTO clause_messages(issue_id,author,body) VALUES($1,'sender',$2)", issue, body)
		return e
	})
	return
}
