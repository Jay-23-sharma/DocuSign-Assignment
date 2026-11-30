package httpapi

import (
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5/pgtype"
	"net/http"
	"signing-app/backend/internal/auth"
	"signing-app/backend/internal/documents"
	"strings"
	"unicode/utf8"
)

func reuseDocument(store documents.Store) senderHandler {
	return func(w http.ResponseWriter, r *http.Request, s auth.Sender) {
		id, ok := documentID(w, r)
		if !ok {
			return
		}
		var in documents.ReuseRequest
		if !decode(w, r, &in) {
			return
		}
		var key pgtype.UUID
		if key.Scan(in.Confirmation) != nil || !key.Valid {
			registrationError(w, 400, "Invalid confirmation ID.")
			return
		}
		in.Title = strings.TrimSpace(in.Title)
		if in.Title == "" || len(in.Title) > titleBytes || strings.ContainsRune(in.Title, 0) {
			registrationError(w, 400, "Enter a title up to 1024 bytes.")
			return
		}
		for i := range in.Assignments {
			a := &in.Assignments[i]
			if a.Action == "map" {
				a.Name = strings.TrimSpace(a.Name)
				a.Email = normalizeEmail(a.Email)
				if a.Name == "" || utf8.RuneCountInString(a.Name) > 200 || strings.ContainsRune(a.Name, 0) || !validEmail(a.Email) {
					registrationError(w, 400, "Enter a valid new recipient name and email.")
					return
				}
			}
		}
		draft, err := store.Reuse(r.Context(), s.ID, id, in)
		switch {
		case errors.Is(err, documents.ErrStaleMapping), errors.Is(err, documents.ErrOriginalUnavailable):
			registrationError(w, 409, err.Error())
		case errors.Is(err, documents.ErrReuseMapping):
			registrationError(w, 400, err.Error())
		case err != nil:
			documentError(w, err)
		default:
			w.WriteHeader(http.StatusCreated)
			json.NewEncoder(w).Encode(draft)
		}
	}
}
