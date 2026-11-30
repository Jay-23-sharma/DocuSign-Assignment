package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"signing-app/backend/internal/auth"
	"signing-app/backend/internal/documents"
	"signing-app/backend/internal/signing"
)

func clauseText(v string) bool {
	return strings.TrimSpace(v) != "" && len(v) <= 4000 && !strings.ContainsRune(v, 0)
}
func notifyClause(m accountMailer, email, subject, text, path string) {
	if email != "" {
		if err := m.Notify(email, subject, text, path); err != nil {
			log.Print("Clause notification delivery unconfirmed.")
		}
	}
}
func (a guestAPI) guestDiscussion(w http.ResponseWriter, r *http.Request) error {
	c := a.credentials(r)
	switch r.Method {
	case "GET":
		out, e := a.service.Discussion(r.Context(), c)
		if e != nil {
			return e
		}
		return json.NewEncoder(w).Encode(out)
	case "POST":
		if r.PathValue("issue") != "" {
			var in struct{ Action string }
			if !decode(w, r, &in) {
				return nil
			}
			if in.Action != "resolve" && in.Action != "change" {
				return signing.Problem{Status: 400, Message: "Choose a response."}
			}
			id, _ := strconv.ParseInt(r.PathValue("issue"), 10, 64)
			if e := a.service.DecideIssue(r.Context(), c, id, in.Action == "resolve"); e != nil {
				return e
			}
		} else {
			var q signing.Question
			if !decode(w, r, &q) {
				return nil
			}
			doc, id, email, e := a.service.Ask(r.Context(), c, q)
			if e != nil {
				return e
			}
			notifyClause(a.mail, email, "Question about your document", "A recipient marked a clause for your review.", fmt.Sprintf("/documents/%d?issue=%d", doc, id))
		}
	}
	w.WriteHeader(204)
	return nil
}
func senderDiscussion(store documents.Store, m accountMailer) senderHandler {
	return func(w http.ResponseWriter, r *http.Request, s auth.Sender) {
		id, ok := documentID(w, r)
		if !ok {
			return
		}
		if r.Method == "GET" {
			out, e := store.Discussion(r.Context(), s.ID, id)
			if e != nil {
				documentError(w, e)
				return
			}
			json.NewEncoder(w).Encode(out)
			return
		}
		issue, _ := strconv.ParseInt(r.PathValue("issue"), 10, 64)
		var in struct{ Body string }
		if !decode(w, r, &in) {
			return
		}
		if !clauseText(in.Body) {
			registrationError(w, 400, "Enter a reply up to 4000 bytes.")
			return
		}
		email, e := store.Reply(r.Context(), s.ID, id, issue, strings.TrimSpace(in.Body))
		if e != nil {
			var problem documents.ReleaseProblem
			if errors.As(e, &problem) {
				registrationError(w, 409, problem.Error())
			} else {
				documentError(w, e)
			}
			return
		}
		notifyClause(m, email, "Reply to your clause question", "The sender replied. Reopen your personal signing invitation to review the discussion.", "")
		w.WriteHeader(204)
	}
}

// Serve only the accepted image for this owner's superseded version.
func priorSignature(store documents.Store) senderHandler {
	return func(w http.ResponseWriter, r *http.Request, s auth.Sender) {
		doc, ok := documentID(w, r)
		if !ok {
			return
		}
		field, err := strconv.ParseInt(r.PathValue("field"), 10, 64)
		if err != nil || field <= 0 {
			http.NotFound(w, r)
			return
		}
		var key string
		err = store.Pool.QueryRow(r.Context(), `SELECT f.signature_storage_key FROM document_fields f
   JOIN documents d ON d.id=f.document_id JOIN recipients p ON p.id=f.recipient_id
   WHERE d.id=$1 AND d.owner_id=$2 AND d.status='superseded' AND f.id=$3
   AND p.status='signed' AND f.submitted_at IS NOT NULL AND f.field_type='signature'
   AND f.signature_method IN ('drawn','uploaded')`, doc, s.ID, field).Scan(&key)
		if err != nil {
			documentError(w, err)
			return
		}
		image, err := os.OpenInRoot(store.Dir, key)
		if err != nil {
			documentError(w, err)
			return
		}
		defer image.Close()
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		http.ServeContent(w, r, "signature.png", time.Time{}, image)
	}
}
