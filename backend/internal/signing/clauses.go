package signing

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"signing-app/backend/internal/documents"
	"strings"
)

type Question struct {
	Confirmation        string
	Label, Question     string
	Page                int
	X, Y, Width, Height float64
}

func (s Service) Discussion(ctx context.Context, c Credentials) (out documents.Discussion, err error) {
	err = s.withSession(ctx, c, true, func(tx pgx.Tx, g session) error {
		if !g.open() {
			return closed
		}
		var e error
		out, e = documents.ReadDiscussion(ctx, tx, g.doc, &g.recipient)
		return e
	})
	return
}
func (s Service) Ask(ctx context.Context, c Credentials, q Question) (doc, id int64, email string, err error) {
	q.Label = strings.TrimSpace(q.Label)
	q.Question = strings.TrimSpace(q.Question)
	var uuid pgtype.UUID
	if uuid.Scan(q.Confirmation) != nil || !uuid.Valid || q.Question == "" || len(q.Question) > 4000 || len(q.Label) > 200 || strings.ContainsRune(q.Label+q.Question, 0) {
		err = Problem{400, "Enter a valid question (up to 4000 bytes) and optional label."}
		return
	}
	err = s.withSession(ctx, c, true, func(tx pgx.Tx, g session) error {
		if !g.open() {
			return closed
		}
		doc = g.doc
		e := tx.QueryRow(ctx, "SELECT id FROM clause_issues WHERE recipient_id=$1 AND confirmation=$2", g.recipient, q.Confirmation).Scan(&id)
		if e == nil {
			return nil
		}
		if !errors.Is(e, pgx.ErrNoRows) {
			return e
		}
		e = tx.QueryRow(ctx, `INSERT INTO clause_issues(document_id,recipient_id,original_file_id,confirmation,page,x,y,width,height,label,question)
 SELECT $1,$2,id,$3,$4,$5,$6,$7,$8,$9,$10 FROM document_files WHERE document_id=$1 AND kind='original' AND $4 BETWEEN 1 AND page_count AND $5::numeric>=0 AND $6::numeric>=0 AND $7::numeric>0 AND $8::numeric>0 AND $5+$7<=1 AND $6+$8<=1 RETURNING id`, doc, g.recipient, q.Confirmation, q.Page, q.X, q.Y, q.Width, q.Height, q.Label, q.Question).Scan(&id)
		if errors.Is(e, pgx.ErrNoRows) {
			return Problem{422, "Mark a location inside a PDF page."}
		}
		if e != nil {
			return e
		}
		_, e = tx.Exec(ctx, "INSERT INTO document_events(document_id,recipient_id,event_type) VALUES($1,$2,'clause_question')", doc, g.recipient)
		if e != nil {
			return e
		}
		return tx.QueryRow(ctx, "SELECT u.email FROM users u JOIN documents d ON d.owner_id=u.id WHERE d.id=$1", doc).Scan(&email)
	})
	return
}
func (s Service) DecideIssue(ctx context.Context, c Credentials, id int64, resolve bool) error {
	return s.withSession(ctx, c, true, func(tx pgx.Tx, g session) error {
		if !g.open() {
			return closed
		}
		state, msg := "change_requested", "I still need a change."
		if resolve {
			state, msg = "resolved", "Resolved — continue signing."
		}
		tag, e := tx.Exec(ctx, `UPDATE clause_issues SET status=$1 WHERE id=$2 AND document_id=$3 AND recipient_id=$4 AND status='answered'`, state, id, g.doc, g.recipient)
		if e != nil {
			return e
		}
		if tag.RowsAffected() != 1 {
			return Problem{422, "Only the author may respond to an answered question."}
		}
		_, e = tx.Exec(ctx, "INSERT INTO clause_messages(issue_id,author,body) VALUES($1,'recipient',$2)", id, msg)
		return e
	})
}
