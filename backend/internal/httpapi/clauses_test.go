package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"net/http/httptest"
	"signing-app/backend/internal/documents"
	"testing"
)

func question(n int) map[string]any {
	return map[string]any{"confirmation": fmt.Sprintf("77000000-0000-4800-8000-%012d", n), "page": 2, "x": .1, "y": .2, "width": .6, "height": .05, "label": "Point 3", "question": "Check the deposit?"}
}

func TestClausePrivacyAndPause(t *testing.T) {
	d, links := guestFixture(t)
	r, a := verified(d, links[0]), verified(d, links[1])
	_, other := d.sender()
	d.mail.notificationErr = errors.New("simulated SMTP failure")
	for _, n := range []int{1, 1, 2} {
		r.check("issues", question(n), 204)
	}
	d.call("GET", d.url+"/issues", "", other, 404)
	d.call("POST", d.url+"/issues/1/revision", "", other, 404)
	var thread struct {
		Issues []struct{ ID int64 }
		Paused bool
	}
	json.Unmarshal(r.request("GET", "issues", nil).Body.Bytes(), &thread)
	if !thread.Paused || len(thread.Issues) != 2 {
		t.Fatalf("wrong thread count: %+v", thread)
	}
	if body := a.request("GET", "issues", nil).Body.Bytes(); bytes.Contains(body, []byte("deposit")) || !bytes.Contains(body, []byte(`"paused":true`)) {
		t.Fatal("private discussion or pause incorrect")
	}
	for _, i := range thread.Issues {
		path := fmt.Sprintf("issues/%d", i.ID)
		d.call("POST", d.url+"/"+path+"/reply", `{"body":"Please review."}`, d.cookie, 204)
		a.check(path, map[string]string{"action": "resolve"}, 422)
		r.check("submit", r.answer("Ravi"), 422)
		r.check(path, map[string]string{"action": "resolve"}, 204)
	}
	r.check("submit", r.answer("Ravi"), 200)
	a.check("submit", a.answer("Asha"), 200)
	if d.detail().Status != "completed" {
		t.Fatal("clarification did not permit completion")
	}
}

func TestClauseDecisionRaceAndExpiry(t *testing.T) {
	d, links := guestFixture(t)
	r := verified(d, links[0])
	body, _ := json.Marshal(r.answer("Ravi"))
	q, _ := json.Marshal(question(1))
	start := make(chan struct{})
	out := make(chan *httptest.ResponseRecorder, 1)
	go func() { <-start; out <- r.request("POST", "issues", q) }()
	close(start)
	sign := r.request("POST", "submit", body)
	ask := <-out
	if !(ask.Code == 204 && sign.Code == 422 || ask.Code == 409 && sign.Code == 200) {
		t.Fatalf("race ask %d, submit %d", ask.Code, sign.Code)
	}
	a := verified(d, links[1])
	a.check("issues", question(2), 204)
	if _, e := d.pool.Exec(t.Context(), "UPDATE documents SET expires_at=clock_timestamp() WHERE id=$1", d.id); e != nil {
		t.Fatal(e)
	}
	a.check("submit", map[string]any{"answers": []any{}}, 403)
	if d.detail().Status != "expired" {
		t.Fatal("pause swallowed expiry")
	}
}

func TestRevisionRecovery(t *testing.T) {
	d, links := guestFixture(t)
	r := verified(d, links[0])
	a := verified(d, links[1])
	a.check("submit", a.answer("Already signed"), 200)
	r.check("issues", question(1), 204)
	var issue int64
	if err := d.pool.QueryRow(t.Context(), "SELECT id FROM clause_issues WHERE document_id=$1", d.id).Scan(&issue); err != nil {
		t.Fatal(err)
	}
	issueURL := fmt.Sprintf("%s/issues/%d", d.url, issue)
	create := func() string {
		w := d.uploadAt(issueURL+"/revision?copy=true", d.cookie, part{"file", "changed.pdf", d.pdf}, part{"summary", "", []byte("Change deposit")})
		var res struct{ ID int64 }
		if w.Code != 201 || json.Unmarshal(w.Body.Bytes(), &res) != nil || res.ID == 0 {
			t.Fatal(w.Code, w.Body)
		}
		return fmt.Sprintf("/api/documents/%d", res.ID)
	}
	child := create()
	if create() != child {
		t.Fatal("duplicate draft")
	}
	d.call("POST", child+"/revision/discard", "", d.cookie, 204)
	r.check("submit", r.answer("Ravi"), 422)
	child = create()
	d.call("POST", issueURL+"/reply", `{"body":"Correction prepared"}`, d.cookie, 204)
	r.check(fmt.Sprintf("issues/%d", issue), map[string]string{"action": "resolve"}, 204)
	r.check("submit", r.answer("Ravi"), 422) // Pending replacement is its own pause reason.
	d.call("PATCH", child, `{"expires_at":"2090-05-30T23:00:00Z"}`, d.cookie, 204)
	d.call("POST", child+"/send", "", d.cookie, 422)
	var detail documents.Detail
	if err := json.Unmarshal(d.call("GET", child, "", d.cookie, 200), &detail); err != nil {
		t.Fatal(err)
	}
	if detail.Version != 2 || len(detail.Recipients) != 2 || detail.SignedCount != 0 {
		t.Fatal("revision did not reset signer state")
	}
	// Simulate a saved box copied from a longer source version.
	if _, err := d.pool.Exec(t.Context(), "UPDATE document_fields SET page_number=4 WHERE document_id=$1", detail.ID); err != nil {
		t.Fatal(err)
	}
	confirm := `{"confirmed":true}`
	d.call("POST", child+"/revision/release", confirm, d.cookie, 422)
	if d.detail().Status == "superseded" {
		t.Fatal("failed validation closed the original")
	}
	data, _ := json.Marshal(map[string]any{"fields": detail.Fields})
	d.call("PUT", child+"/fields", string(data), d.cookie, 204)
	d.mail.fail = d.asha.Email
	_, other := d.sender()
	d.call("POST", child+"/revision/release", confirm, other, 404)
	for range 2 {
		d.call("POST", child+"/revision/release", confirm, d.cookie, 204)
	}
	if d.mail.attempts[d.ravi.Email] != 1 || d.mail.attempts[d.asha.Email] != 1 {
		t.Fatal("duplicate invitations")
	}
	var released documents.Detail
	json.Unmarshal(d.call("GET", child, "", d.cookie, 200), &released)
	if released.Recipients[1].Delivery != "failed" || released.Recipients[0].Delivery != "accepted" {
		t.Fatal("partial delivery missing")
	}
	d.mail.fail = ""
	d.call("POST", fmt.Sprintf("%s/recipients/%d/resend", child, released.Recipients[1].ID), "", d.cookie, 204)
	if d.mail.attempts[d.ravi.Email] != 1 || d.mail.attempts[d.asha.Email] != 2 {
		t.Fatal("resend affected another recipient")
	}
	r.check("decline", map[string]any{"confirm": true}, 409)
	r.check("submit", map[string]any{"answers": []any{}}, 409)
	if doc := d.detail(); doc.SignedCount != 1 || doc.Status != "superseded" || len(doc.PriorSignatures) != 1 || doc.PriorSignatures[0].Text == nil || *doc.PriorSignatures[0].Text != "Already signed" {
		t.Fatal("source progress changed")
	}
}

func TestRevisionParentExpiresBeforeRelease(t *testing.T) {
	d, l := guestFixture(t)
	r := verified(d, l[0])
	r.check("issues", question(1), 204)
	var issue int64
	if err := d.pool.QueryRow(t.Context(), "SELECT id FROM clause_issues WHERE document_id=$1", d.id).Scan(&issue); err != nil {
		t.Fatal(err)
	}
	w := d.uploadAt(fmt.Sprintf("%s/issues/%d/revision?copy=true", d.url, issue), d.cookie, part{"file", "replacement.pdf", d.pdf}, part{"summary", "", []byte("Updated deposit")})
	var draft documents.Draft
	if w.Code != 201 || json.Unmarshal(w.Body.Bytes(), &draft) != nil {
		t.Fatalf("revision %d", w.Code)
	}
	url := fmt.Sprintf("/api/documents/%d", draft.ID)
	d.call("PATCH", url, `{"expires_at":"2090-09-01T00:00:00Z"}`, d.cookie, 204)
	if _, err := d.pool.Exec(t.Context(), "UPDATE documents SET expires_at=now() WHERE id=$1", d.id); err != nil {
		t.Fatal(err)
	}
	d.call("POST", url+"/revision/release", `{"confirmed":true}`, d.cookie, 422)
	r.check("submit", map[string]any{"answers": []any{}}, 403)
	if doc := d.detail(); doc.Status != "expired" {
		t.Fatal("expired original reopened")
	}
	d.call("POST", url+"/revision/release", `{"confirmed":true}`, d.cookie, 422)
	d.call("POST", url+"/revision/discard", "", d.cookie, 204)
	if doc := d.detail(); doc.Status != "expired" {
		t.Fatal("discard reopened original")
	}
	var n int
	if err := d.pool.QueryRow(t.Context(), "SELECT count(*) FROM signing_links l JOIN recipients r ON r.id=l.recipient_id WHERE r.document_id=$1", draft.ID).Scan(&n); err != nil || n != 0 {
		t.Fatal("failed release issued links", err)
	}
}

func TestSupersededImageAccess(t *testing.T) {
	d, links := guestFixture(t)
	g := verified(d, links[0])
	var pngFile bytes.Buffer
	if err := png.Encode(&pngFile, image.NewRGBA(image.Rect(0, 0, 30, 30))); err != nil {
		t.Fatal(err)
	}
	w := g.request("POST", "signatures?method=drawn", pngFile.Bytes())
	var upload struct{ Reference string }
	if w.Code != 201 || json.Unmarshal(w.Body.Bytes(), &upload) != nil || upload.Reference == "" {
		t.Fatal("image upload", w.Code)
	}
	var doc struct{ Fields []struct{ ID int64 } }
	json.Unmarshal(g.request("GET", "document", nil).Body.Bytes(), &doc)
	id := doc.Fields[0].ID
	g.check("submit", map[string]any{"answers": []any{map[string]any{"id": id, "method": "drawn", "reference": upload.Reference}}}, 200)
	url := fmt.Sprintf("%s/accepted-signatures/%d", d.url, id)
	d.call("GET", url, "", d.cookie, 404)
	if _, err := d.pool.Exec(t.Context(), "UPDATE documents SET status='superseded' WHERE id=$1", d.id); err != nil {
		t.Fatal(err)
	}
	_, other := d.sender()
	d.call("GET", url, "", other, 404)
	d.call("GET", url, "", nil, 401)
	data := d.call("GET", url, "", d.cookie, 200)
	if _, err := png.Decode(bytes.NewReader(data)); err != nil {
		t.Fatal("owner could not read accepted signature", err)
	}
}
