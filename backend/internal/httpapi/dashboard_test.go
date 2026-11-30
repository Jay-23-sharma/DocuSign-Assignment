package httpapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"signing-app/backend/internal/documents"
)

func TestDashboardFolders(t *testing.T) {
	d := releaseFixture(t)
	user, cookie := d.sender()
	_, stranger := d.sender()
	draft := d.draft(cookie)
	if _, err := d.pool.Exec(t.Context(), "UPDATE recipients SET email=upper((SELECT email FROM users WHERE id=$1)) WHERE id=$2", user, d.ravi.ID); err != nil {
		t.Fatal(err)
	}
	check := func(c *http.Cookie, query string, ids ...int64) {
		t.Helper()
		var rows []documents.ListedDocument
		if err := json.Unmarshal(d.call("GET", "/api/documents?"+query, "", c, 200), &rows); err != nil {
			t.Fatal(err)
		}
		expected := map[int64]bool{}
		for _, id := range ids {
			expected[id] = true
		}
		for _, row := range rows {
			if !expected[row.ID] {
				t.Fatalf("unexpected document in %s", query)
			}
			delete(expected, row.ID)
		}
		if len(expected) > 0 {
			t.Fatalf("missing document in %s", query)
		}
	}
	check(cookie, "view=all", draft)
	check(cookie, "view=received")
	d.layout(d.ravi.ID, d.asha.ID)
	if _, err := d.store.Release(t.Context(), d.owner, d.id); err != nil {
		t.Fatal(err)
	}
	check(cookie, "view=all", draft, d.id)
	check(cookie, "view=sent")
	check(cookie, "view=received", d.id)
	check(cookie, "view=all&status=draft", draft)
	check(cookie, "view=received&q=absent-title")
	check(d.cookie, "view=sent", d.id)
	check(stranger, "view=all")
	d.call("GET", d.url, "", cookie, 404)
}

func TestDashboardMixedSigningOutcomes(t *testing.T) {
	d := releaseFixture(t)
	user, received := d.sender()
	if _, err := d.pool.Exec(t.Context(), "UPDATE recipients SET email=(SELECT email FROM users WHERE id=$1) WHERE id=$2", user, d.ravi.ID); err != nil {
		t.Fatal(err)
	}
	d.layout(d.ravi.ID, d.asha.ID)
	links, err := d.store.Release(t.Context(), d.owner, d.id)
	if err != nil {
		t.Fatal(err)
	}
	ravi := verified(d, links[0])
	ravi.check("submit", ravi.answer("Ravi"), 200)
	verified(d, links[1]).check("decline", map[string]bool{"confirm": true}, 200)
	list := func(c *http.Cookie, view string) documents.ListedDocument {
		var rows []documents.ListedDocument
		if err := json.Unmarshal(d.call("GET", "/api/documents?view="+view, "", c, 200), &rows); err != nil || len(rows) != 1 {
			t.Fatal("unexpected dashboard", err, len(rows))
		}
		return rows[0]
	}
	doc := list(d.cookie, "sent")
	if doc.Status != "declined" || doc.SignedCount != 1 || len(doc.Recipients) != 2 || doc.Recipients[0].ID != d.ravi.ID || doc.Recipients[0].Status != "signed" || doc.Recipients[1].ID != d.asha.ID || doc.Recipients[1].Status != "declined" {
		t.Fatal("incorrect per-recipient outcomes", doc)
	}
	if len(list(received, "received").Recipients) != 0 {
		t.Fatal("recipient list exposed to nonowner")
	}
}

func TestReceivedDocumentSigning(t *testing.T) {
	d := releaseFixture(t)
	user, c := d.sender()
	_, stranger := d.sender()
	var email string
	if err := d.pool.QueryRow(t.Context(), "SELECT email FROM users WHERE id=$1", user).Scan(&email); err != nil {
		t.Fatal(err)
	}
	if _, err := d.pool.Exec(t.Context(), "UPDATE recipients SET email=upper($1) WHERE id=$2", email, d.ravi.ID); err != nil {
		t.Fatal(err)
	}
	d.layout(d.ravi.ID, d.asha.ID)
	route := fmt.Sprintf("/api/signing/received/%d/%d/sessions", d.id, d.ravi.ID)
	open := func(path string, cookie *http.Cookie, code int) guestClient {
		t.Helper()
		r := httptest.NewRequest("POST", path, nil)
		if cookie != nil {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		d.router.ServeHTTP(w, r)
		if w.Code != code {
			t.Fatalf("received exchange: %d want %d", w.Code, code)
		}
		if code != 200 {
			return guestClient{}
		}
		var out struct {
			ID int64 `json:"session_id"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return guestClient{d: d, id: out.ID, cookie: w.Result().Cookies()[0]}
	}
	open(route, c, 403)
	if _, err := d.store.Release(t.Context(), d.owner, d.id); err != nil {
		t.Fatal(err)
	}
	open(route, nil, 401)
	open(route, stranger, 403)
	open(fmt.Sprintf("/api/signing/received/%d/%d/sessions", d.id, d.asha.ID), c, 403)
	var listed []documents.ListedDocument
	if err := json.Unmarshal(d.call("GET", "/api/documents?view=received", "", c, 200), &listed); err != nil || len(listed) != 1 || len(listed[0].AddressedTo) != 1 || listed[0].AddressedTo[0].ID != d.ravi.ID {
		t.Fatal("incorrect received entry")
	}
	guest := open(route, c, 200)
	guest.assertStatus("GET", "files/original", 403)
	guest.account = stranger
	guest.assertStatus("GET", "files/original", 403)
	guest.account = c
	guest.assertStatus("GET", "files/original", 200)
	d.call("POST", d.resend(d.ravi.ID), "", d.cookie, 204)
	guest.assertStatus("GET", "session", 403)
	guest = open(route, c, 200)
	guest.account = c
	guest.assertStatus("GET", "document", 200)
	if len(d.mail.codes) != 0 {
		t.Fatal("unexpected signing code")
	}
	guest.check("submit", guest.answer("Ravi"), 200)
	open(route, c, 403)
}

func TestDashboardQuestionActionIsOwnerOnly(t *testing.T) {
	d := releaseFixture(t)
	user, received := d.sender()
	if _, err := d.pool.Exec(t.Context(), "UPDATE recipients SET email=(SELECT email FROM users WHERE id=$1) WHERE id=$2", user, d.asha.ID); err != nil {
		t.Fatal(err)
	}
	d.layout(d.ravi.ID, d.asha.ID)
	links, err := d.store.Release(t.Context(), d.owner, d.id)
	if err != nil {
		t.Fatal(err)
	}
	verified(d, links[0]).check("issues", question(1), 204)
	for _, tc := range []struct {
		cookie *http.Cookie
		folder string
		owner  bool
	}{{d.cookie, "sent", true}, {received, "received", false}} {
		var rows []documents.ListedDocument
		if err := json.Unmarshal(d.call("GET", "/api/documents?view="+tc.folder, "", tc.cookie, 200), &rows); err != nil || len(rows) != 1 {
			t.Fatal("expected one request", err)
		}
		doc := rows[0]
		if !doc.Paused || !doc.HasOriginal || (doc.Question != nil) != tc.owner {
			t.Fatal("incorrect pause or review action", doc)
		}
		if tc.owner && (doc.Question.Name != "Ravi" || doc.Question.ID <= 0) {
			t.Fatal("wrong question target", doc.Question)
		}
	}
}
