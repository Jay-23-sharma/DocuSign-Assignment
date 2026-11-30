package documents

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"

	"github.com/jackc/pgx/v5"
)

// Hash the saved configuration in the same snapshot that supplies the sender's details.
// Signing, delivery and answers don't change which placements the sender chose.
const layoutRevision = `encode(sha256(convert_to(jsonb_build_array(
 (SELECT jsonb_agg(jsonb_build_array(r.id,r.name,r.email) ORDER BY r.id) FROM recipients r WHERE r.document_id=d.id),
 (SELECT jsonb_agg(jsonb_build_array(f.recipient_id,f.field_type,f.page_number,f.x,f.y,f.width,f.height,f.required,f.value_group_id)
 ORDER BY f.id) FROM document_fields f WHERE f.document_id=d.id))::text,'UTF8')),'hex')`

var ErrReuseMapping = errors.New("Choose a new recipient or skip each original recipient.")
var ErrStaleMapping = errors.New("The saved layout changed. Refresh the mapping before creating the draft.")
var ErrOriginalUnavailable = errors.New("The unsigned original PDF is missing or could not be verified.")

type Assignment struct {
	Source int64  `json:"source_recipient_id"`
	Action string `json:"action"`
	Name   string `json:"name"`
	Email  string `json:"email"`
}
type ReuseRequest struct {
	Confirmation string       `json:"confirmation_id"`
	Title        string       `json:"title"`
	Mode         string       `json:"mode"`
	Revision     string       `json:"layout_revision"`
	Assignments  []Assignment `json:"assignments"`
}

func (s Store) Reuse(ctx context.Context, owner, source int64, in ReuseRequest) (Draft, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return Draft{}, err
	}
	defer tx.Rollback(context.Background())
	// Serialize only confirmations for reuse during file I/O. Signing and editing do not
	// take this advisory lock. Recheck the saved layout under the document lock below.
	var owned int64
	if err = tx.QueryRow(ctx, "SELECT id FROM documents WHERE id=$1 AND owner_id=$2", source, owner).Scan(&owned); err != nil {
		return Draft{}, err
	}
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", source); err != nil {
		return Draft{}, err
	}
	var draft Draft
	err = tx.QueryRow(ctx, "SELECT id,title,status FROM documents WHERE source_document_id=$1 AND owner_id=$2 AND reuse_confirmation=$3", source, owner, in.Confirmation).Scan(&draft.ID, &draft.Title, &draft.Status)
	if err == nil {
		return draft, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return Draft{}, err
	}
	var file Original
	var key string
	var digest []byte
	err = tx.QueryRow(ctx, "SELECT storage_key,original_filename,size_bytes,page_count,sha256 FROM document_files WHERE document_id=$1 AND kind='original'", source).Scan(&key, &file.Filename, &file.Size, &file.Pages, &digest)
	if errors.Is(err, pgx.ErrNoRows) {
		return Draft{}, ErrOriginalUnavailable
	}
	if err != nil {
		return Draft{}, err
	}
	dir, err := os.MkdirTemp(s.Dir, ".reuse-")
	if err != nil {
		return Draft{}, err
	}
	defer os.RemoveAll(dir)
	staged := filepath.Join(dir, "original.pdf")
	hash, err := stageFile(s.Dir, key, staged)
	if err != nil || !bytes.Equal(hash, digest) {
		return Draft{}, ErrOriginalUnavailable
	}
	info, err := os.Stat(staged)
	if err != nil || info.Size() != file.Size {
		return Draft{}, ErrOriginalUnavailable
	}

	if err = tx.QueryRow(ctx, "SELECT id FROM documents WHERE id=$1 AND owner_id=$2 FOR UPDATE", source, owner).Scan(&owned); err != nil {
		return Draft{}, err
	}
	err = tx.QueryRow(ctx, "INSERT INTO documents(owner_id,title,source_document_id,reuse_confirmation) VALUES($1,$2,$3,$4) RETURNING id,title,status", owner, in.Title, source, in.Confirmation).Scan(&draft.ID, &draft.Title, &draft.Status)
	if err != nil {
		return Draft{}, err
	}
	switch in.Mode {
	case "blank":
		if len(in.Assignments) > 0 {
			return Draft{}, ErrReuseMapping
		}
	case "copy":
		if err = copyLayout(ctx, tx, source, draft.ID, in); err != nil {
			return Draft{}, err
		}
	default:
		return Draft{}, ErrReuseMapping
	}
	return s.publishOriginal(ctx, tx, draft, staged, file, hash)
}
func copyLayout(ctx context.Context, tx pgx.Tx, source, target int64, in ReuseRequest) error {
	var revision string
	var ids []int64
	err := tx.QueryRow(ctx, `SELECT `+layoutRevision+`,ARRAY(SELECT id FROM recipients WHERE document_id=d.id) FROM documents d WHERE d.id=$1`, source).Scan(&revision, &ids)
	if err != nil {
		return err
	}
	if revision != in.Revision {
		return ErrStaleMapping
	}
	if len(ids) != len(in.Assignments) {
		return ErrReuseMapping
	}
	remaining := map[int64]bool{}
	for _, id := range ids {
		remaining[id] = true
	}
	targets := map[string]Recipient{}
	for _, a := range in.Assignments {
		if !remaining[a.Source] {
			return ErrReuseMapping
		}
		delete(remaining, a.Source)
		if a.Action == "skip" {
			continue
		}
		if a.Action != "map" {
			return ErrReuseMapping
		}
		r, exists := targets[a.Email]
		if exists && r.Name != a.Name {
			return ErrReuseMapping
		}
		if !exists {
			r.Name = a.Name
			err = tx.QueryRow(ctx, "INSERT INTO recipients(document_id,name,email) VALUES($1,$2,$3) RETURNING id", target, a.Name, a.Email).Scan(&r.ID)
			if err != nil {
				return err
			}
			targets[a.Email] = r
		}
		err = copyPlacements(ctx, tx, source, a.Source, target, r.ID)
		if err != nil {
			return err
		}
	}
	return nil
}

func copyPlacements(ctx context.Context, tx pgx.Tx, source, oldRecipient, target, newRecipient int64) error {
	_, err := tx.Exec(ctx, `WITH placements AS MATERIALIZED (
     SELECT id,field_type,page_number,x,y,width,height,required,value_group_id
     FROM document_fields WHERE document_id=$1 AND recipient_id=$2
   ), groups AS MATERIALIZED (
     SELECT value_group_id,gen_random_uuid() AS fresh FROM placements WHERE value_group_id IS NOT NULL GROUP BY value_group_id
   ) INSERT INTO document_fields(document_id,recipient_id,field_type,page_number,x,y,width,height,required,value_group_id)
     SELECT $3,$4,p.field_type,p.page_number,p.x,p.y,p.width,p.height,p.required,g.fresh
     FROM placements p LEFT JOIN groups g USING(value_group_id) ORDER BY p.id`, source, oldRecipient, target, newRecipient)
	return err
}
