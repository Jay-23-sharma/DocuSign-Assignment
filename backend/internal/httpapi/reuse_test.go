package httpapi

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"signing-app/backend/internal/documents"
)

func TestReuseOriginal(t *testing.T) {
	f := fixture(t)
	owner, c := f.sender()
	_, other := f.sender()
	source := f.draft(c)
	url := fmt.Sprintf("/api/documents/%d", source)
	in := documents.ReuseRequest{Title: "Independent lease", Mode: "blank"}
	operation := 0
	fresh := func() { operation++; in.Confirmation = fmt.Sprintf("def70000-1234-4321-abcd-%012d", operation) }
	call := func(cookie *http.Cookie, code int) documents.Draft {
		t.Helper()
		body, _ := json.Marshal(in)
		out := f.call("POST", url+"/reuse", string(body), cookie, code)
		var d documents.Draft
		if code == 201 {
			if err := json.Unmarshal(out, &d); err != nil || d.ID == 0 {
				t.Fatal(err)
			}
		}
		return d
	}
	fresh()
	call(other, 404)
	call(nil, 401)
	ctx := t.Context()
	for _, status := range []string{"draft", "sent", "viewed", "signed", "completed", "declined", "voided", "expired"} {
		fresh()
		if _, err := f.pool.Exec(ctx, "UPDATE documents SET status=$1 WHERE id=$2", status, source); err != nil {
			t.Fatal(err)
		}
		d := call(c, 201)
		detail, err := f.store.Detail(ctx, owner, d.ID)
		if err != nil || detail.Status != "draft" || detail.SourceID == nil || *detail.SourceID != source || len(detail.Recipients)+len(detail.Fields) != 0 || detail.Deadline != nil || detail.SentAt != nil || detail.CompletedAt != nil || detail.Subject != nil || detail.Message != nil {
			t.Fatal("incorrect blank draft", detail, err)
		}
		var same, different bool
		err = f.pool.QueryRow(ctx, `SELECT a.sha256=b.sha256 AND a.size_bytes=b.size_bytes,a.storage_key<>b.storage_key FROM document_files a,document_files b WHERE a.document_id=$1 AND b.document_id=$2 AND a.kind='original' AND b.kind='original'`, source, d.ID).Scan(&same, &different)
		if err != nil || !same || !different {
			t.Fatal("incorrect storage", err)
		}
		data, err := os.ReadFile(filepath.Join(f.store.Dir, fmt.Sprint(d.ID), "original.pdf"))
		if err != nil || !bytes.Equal(data, f.pdf) {
			t.Fatal("wrong published bytes", err)
		}
	}
	fresh()
	// Two simultaneous confirmations get one new identity, and retry opens that same request.
	out := make(chan int64, 2)
	body, _ := json.Marshal(in)
	for range 2 {
		go func() {
			var d documents.Draft
			resp, err := f.store.Reuse(ctx, owner, source, in)
			if err == nil {
				d = resp
			}
			out <- d.ID
		}()
	}
	first, second := <-out, <-out
	if first == 0 || second != first || call(c, 201).ID != first {
		t.Fatal("duplicate confirmation", first, second, string(body))
	}
	fresh()
	count := func() int {
		var n int
		if err := f.pool.QueryRow(ctx, "SELECT count(*) FROM documents WHERE source_document_id=$1", source).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	before := count()
	filename := filepath.Join(f.store.Dir, fmt.Sprint(source), "original.pdf")
	if err := os.WriteFile(filename, []byte("different file"), 0600); err != nil {
		t.Fatal(err)
	}
	call(c, 409)
	if err := os.Remove(filename); err != nil {
		t.Fatal(err)
	}
	call(c, 409)
	if _, err := f.pool.Exec(ctx, "DELETE FROM document_files WHERE document_id=$1", source); err != nil {
		t.Fatal(err)
	}
	call(c, 409)
	dirs, err := os.ReadDir(f.store.Dir)
	if err != nil || count() != before || len(dirs) != before+1 {
		t.Fatal("failed copy left rows or files", err)
	}
}

func TestReuseMappedLayout(t *testing.T) {
	d := releaseFixture(t)
	ctx := t.Context()
	group := "ea252157-c9ad-4323-9ac6-8c67f969a039"
	fields := []documents.Field{{RecipientID: d.asha.ID, Type: "signature", Page: 1, Width: .2, Height: .1, Required: true}}
	for i := 1; i <= 3; i++ {
		fields = append(fields, documents.Field{RecipientID: d.ravi.ID, Type: "name", Page: i, X: .25, Y: .45, Width: .2, Height: .1, Required: true, Group: &group})
	}
	body, _ := json.Marshal(map[string]any{"fields": fields})
	d.call("PUT", d.url+"/fields", string(body), d.cookie, 204)
	in := documents.ReuseRequest{Title: "Mapped", Confirmation: "ff222222-1234-4321-abcd-abcdef890001", Mode: "copy", Revision: d.detail().LayoutRevision, Assignments: []documents.Assignment{{Source: d.ravi.ID, Action: "map", Name: "Neha", Email: "neha@example.test"}, {Source: d.asha.ID, Action: "skip"}}}
	submit := func(status int) documents.Draft {
		t.Helper()
		b, _ := json.Marshal(in)
		result := d.call("POST", d.url+"/reuse", string(b), d.cookie, status)
		var draft documents.Draft
		if status == 201 {
			json.Unmarshal(result, &draft)
		}
		return draft
	}
	d.call("PATCH", fmt.Sprintf("%s/recipients/%d", d.url, d.ravi.ID), `{"name":"Ravi Kumar"}`, d.cookie, 200)
	submit(409)
	in.Revision = d.detail().LayoutRevision
	in.Assignments = in.Assignments[:1]
	submit(400)
	in.Assignments = append(in.Assignments, documents.Assignment{Source: d.asha.ID, Action: "skip"})
	if _, err := d.pool.Exec(ctx, "UPDATE document_fields SET text_value='private',submitted_at=now() WHERE document_id=$1", d.id); err != nil {
		t.Fatal(err)
	}
	draft := submit(201)
	detail, err := d.store.Detail(ctx, d.owner, draft.ID)
	if err != nil || len(detail.Fields) != 3 || len(detail.Recipients) != 1 || detail.Recipients[0].Name != "Neha" || detail.Recipients[0].Status != "pending" {
		t.Fatal("bad mapping", detail, err)
	}
	for i, f := range detail.Fields {
		if f.Group == nil || *f.Group == group || *f.Group != *detail.Fields[0].Group || f.RecipientID != detail.Recipients[0].ID || f.RecipientID == d.ravi.ID || f.Page != i+1 || f.X != .25 || f.Y != .45 || f.Width != .2 || f.Height != .1 || f.Type != "name" || !f.Required {
			t.Fatal("bad copied field", f)
		}
	}
	var answers, events, links int
	err = d.pool.QueryRow(ctx, `SELECT count(*) FILTER(WHERE coalesce(text_value,checked_value::text,signature_method,signature_storage_key,submitted_at::text) IS NOT NULL),
 (SELECT count(*) FROM document_events WHERE document_id=$1),(SELECT count(*) FROM signing_links l JOIN recipients r ON r.id=l.recipient_id WHERE r.document_id=$1) FROM document_fields WHERE document_id=$1`, draft.ID).Scan(&answers, &events, &links)
	if err != nil || answers+events+links != 0 || len(d.mail.attempts) != 0 {
		t.Fatal("unexpected signing state", err)
	}
}
