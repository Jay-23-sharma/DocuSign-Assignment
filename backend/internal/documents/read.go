package documents

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

type Summary struct {
	Draft
	SignedCount    int       `json:"signed_count"`
	RecipientCount int       `json:"recipient_count"`
	CreatedAt      time.Time `json:"created_at"`
}
type AcceptedSignature struct {
	FieldID   int64   `json:"field_id"`
	Recipient string  `json:"recipient"`
	Page      int     `json:"page"`
	Method    string  `json:"method"`
	Text      *string `json:"text,omitempty"`
}
type Detail struct {
	PriorSignatures []AcceptedSignature `json:"prior_signatures,omitempty"`
	Version         int                 `json:"version"`
	RevisionOf      *int64              `json:"revision_of,omitempty"`
	ParentStatus    *string             `json:"parent_status,omitempty"`
	Replacement     *int64              `json:"replacement,omitempty"`
	ChangeSummary   *string             `json:"change_summary,omitempty"`
	SourceID        *int64              `json:"source_document_id,omitempty"`
	LayoutRevision  string              `json:"layout_revision"`
	SendSettings
	CompletedAt     *time.Time `json:"completed_at"`
	CompletedSHA256 *string    `json:"completed_sha256"`
	SentAt          *time.Time `json:"sent_at"`
	Summary
	Fields     []Field     `json:"fields"`
	Recipients []Recipient `json:"recipients"`
	Original   *Original   `json:"original"`
}

type RecipientProgress struct {
	ID     int64  `json:"id"`
	Name   string `json:"name"`
	Status string `json:"status"`
}

type ReviewQuestion struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}
type ListedDocument struct {
	Question    *ReviewQuestion     `json:"question,omitempty"`
	HasOriginal bool                `json:"has_original"`
	Paused      bool                `json:"paused"`
	Version     int                 `json:"version"`
	AddressedTo []RecipientProgress `json:"addressed_to,omitempty"`
	Recipients  []RecipientProgress `json:"recipients,omitempty"`
	Summary
	Owned  bool   `json:"owned"`
	Sender string `json:"sender"`
}

func (s Store) List(ctx context.Context, userID int64, email, view, query, status string) ([]ListedDocument, error) {
	rows, err := s.Pool.Query(ctx, `SELECT d.version_no,d.id,d.title,d.status,d.created_at,counts.signed,counts.total,d.owner_id=$1,u.name,counts.progress,counts.addressed,
 EXISTS(SELECT FROM document_files WHERE document_id=d.id AND kind='original'),
 d.status IN ('sent','viewed') AND (EXISTS(SELECT FROM clause_issues WHERE document_id=d.id AND status IN ('open','answered','change_requested')) OR EXISTS(SELECT FROM documents WHERE revision_of=d.id AND status='draft')),
 CASE WHEN d.owner_id=$1 AND d.status IN ('sent','viewed') THEN (
 SELECT json_build_object('id',i.id,'name',r.name) FROM clause_issues i JOIN recipients r ON r.id=i.recipient_id
 WHERE i.document_id=d.id AND i.status IN ('open','change_requested') ORDER BY i.id LIMIT 1) END
 FROM documents d JOIN users u ON u.id=d.owner_id
 CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE r.status='signed') AS signed,count(*) AS total,
 json_agg(json_build_object('id',r.id,'name',r.name,'status',r.status) ORDER BY r.id)
 FILTER (WHERE d.owner_id=$1 AND d.sent_at IS NOT NULL) AS progress,
 json_agg(json_build_object('id',r.id,'name',r.name,'status',r.status) ORDER BY r.id)
 FILTER (WHERE lower(r.email)=lower($2) AND d.sent_at IS NOT NULL) AS addressed FROM recipients r WHERE r.document_id=d.id) counts
 WHERE ((d.owner_id=$1 AND ($3 IN ('owned','all') OR ($3='sent' AND d.sent_at IS NOT NULL)))
 OR ($3 IN ('all','received') AND d.sent_at IS NOT NULL AND counts.addressed IS NOT NULL))
 AND strpos(lower(d.title),lower($4))>0 AND ($5='' OR d.status=$5)
 ORDER BY d.created_at DESC,d.id DESC`, userID, email, view, query, status)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (ListedDocument, error) {
		var d ListedDocument
		err := row.Scan(&d.Version, &d.ID, &d.Title, &d.Status, &d.CreatedAt, &d.SignedCount, &d.RecipientCount, &d.Owned, &d.Sender, &d.Recipients, &d.AddressedTo, &d.HasOriginal, &d.Paused, &d.Question)
		return d, err
	})
}

func (s Store) Detail(ctx context.Context, owner, id int64) (Detail, error) {
	var d Detail
	err := s.Pool.QueryRow(ctx, `SELECT CASE WHEN d.status='superseded' THEN (
 SELECT json_agg(json_build_object('field_id',sf.id,'recipient',sr.name,'page',sf.page_number,
 'method',sf.signature_method,'text',sf.text_value) ORDER BY sf.page_number,sf.id)
 FROM document_fields sf JOIN recipients sr ON sr.id=sf.recipient_id
 WHERE sf.document_id=d.id AND sf.field_type='signature' AND sf.submitted_at IS NOT NULL AND sr.status='signed'
 ) END,d.version_no,d.revision_of,(SELECT status FROM documents WHERE id=d.revision_of),
 (SELECT id FROM documents WHERE revision_of=d.id AND (status='draft' OR sent_at IS NOT NULL) LIMIT 1),
 d.change_summary,d.source_document_id,`+layoutRevision+`,d.id,d.title,d.status,d.created_at,d.email_subject,d.email_message,d.expires_at,d.sent_at,d.completed_at,
 (SELECT encode(sha256,'hex') FROM document_files WHERE document_id=d.id AND kind='completed'),
 CASE WHEN f.id IS NOT NULL THEN json_build_object('filename',f.original_filename,'size_bytes',f.size_bytes,'page_count',f.page_count) END,
 coalesce((SELECT json_agg(json_build_object('id',r.id,'name',r.name,'email',r.email,'status',r.status,
   'delivery_status',CASE WHEN d.sent_at IS NOT NULL THEN coalesce((SELECT CASE e.event_type
     WHEN 'invitation_accepted' THEN 'accepted' WHEN 'invitation_failed' THEN 'failed' ELSE 'unconfirmed' END
     FROM document_events e WHERE e.document_id=d.id AND e.recipient_id=r.id
       AND e.event_type IN ('invitation_issued','invitation_accepted','invitation_failed') ORDER BY e.id DESC LIMIT 1),'unconfirmed') END) ORDER BY r.id) FROM recipients r WHERE r.document_id=d.id),'[]'),
 coalesce((SELECT json_agg(json_build_object(
   'recipient_id',f.recipient_id,'field_type',f.field_type,'page_number',f.page_number,
   'value_group_id',f.value_group_id,'x',f.x,'y',f.y,'width',f.width,'height',f.height,'required',f.required) ORDER BY f.id)
   FROM document_fields f WHERE f.document_id=d.id),'[]')
 FROM documents d LEFT JOIN document_files f ON f.document_id=d.id AND f.kind='original'
 WHERE d.owner_id=$1 AND d.id=$2`, owner, id).Scan(&d.PriorSignatures, &d.Version, &d.RevisionOf, &d.ParentStatus, &d.Replacement, &d.ChangeSummary, &d.SourceID, &d.LayoutRevision, &d.ID, &d.Title, &d.Status, &d.CreatedAt, &d.Subject, &d.Message, &d.Deadline, &d.SentAt, &d.CompletedAt, &d.CompletedSHA256, &d.Original, &d.Recipients, &d.Fields)
	d.RecipientCount = len(d.Recipients)
	for _, r := range d.Recipients {
		if r.Status == "signed" {
			d.SignedCount++
		}
	}
	return d, err
}

func (s Store) OriginalKey(ctx context.Context, owner, id int64) (key, filename string, err error) {
	err = s.Pool.QueryRow(ctx, `SELECT f.storage_key,f.original_filename
 FROM documents d JOIN document_files f ON f.document_id=d.id AND f.kind='original'
 WHERE d.owner_id=$1 AND d.id=$2`, owner, id).Scan(&key, &filename)
	return
}

type HistoryEvent struct {
	ID        int64     `json:"id"`
	Type      string    `json:"type"`
	At        time.Time `json:"occurred_at"`
	Sender    *string   `json:"sender"`
	Recipient *string   `json:"recipient"`
}

func (s Store) History(ctx context.Context, owner, id int64) ([]HistoryEvent, error) {
	var events []HistoryEvent
	err := s.Pool.QueryRow(ctx, `SELECT coalesce((SELECT json_agg(json_build_object(
 'id',e.id,'type',e.event_type,'occurred_at',e.occurred_at,'sender',u.name,'recipient',r.name) ORDER BY e.id)
 FROM document_events e LEFT JOIN users u ON u.id=e.actor_user_id
 LEFT JOIN recipients r ON r.document_id=e.document_id AND r.id=e.recipient_id
 WHERE e.document_id=d.id),'[]') FROM documents d WHERE d.id=$1 AND d.owner_id=$2`, id, owner).Scan(&events)
	return events, err
}
