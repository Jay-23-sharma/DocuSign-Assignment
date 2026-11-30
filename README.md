# LocalSign

LocalSign lets a sender upload and prepare a PDF and collect signatures from multiple recipients in any order. The sender dashboard shows signing progress. Open a document to see its timeline, its original, and its completed PDF when available.

![Ravi flags point 3 of the lease, Maya reviews the highlight and sends version 2, and version 1 retains Asha’s signing history.](docs/clause-revision-demo.gif)

Ravi questions the deposit on page 2. Maya sends a corrected lease for fresh signatures. Asha’s earlier signature stays in the history of version 1.

## Start the local app

Use Docker Compose, Go with the toolchain specified in `backend/go.mod`, Node.js and npm. The local frontend was tested with Node 24. On Ubuntu the renderer and PDF test tools can be installed with:

```sh
sudo apt install python3-gi-cairo python3-cairo gir1.2-poppler-0.18 gir1.2-pango-1.0 poppler-utils
```

The renderer was tested with Python 3.12.3, PyGObject 3.48.2, Poppler 24.02.0, Cairo 1.18.0, and Pango 1.52.1. It uses `python3` by default. To choose an interpreter, set `PDF_RENDER_PYTHON=/usr/bin/python3` in the root `.env`, or supply the absolute path to your own interpreter with the same bindings.

**Terminal 1** — From the project root, start PostgreSQL and Mailpit:

```sh
cd ~/Documents/LocalSign/signing-app
docker compose up -d --wait db mailpit
docker compose ps
```

On first setup, copy `.env.example` to a private `.env` and fill in the configuration. Reuse the existing `.env` on subsequent starts. Set `DATABASE_URL` to the project's PostgreSQL connection (host setup here: `127.0.0.1:5433`, database `signing_app`). Generate the stable `SENDER_COOKIE_KEY` once with `openssl rand -base64 32`. The local mail settings are `SMTP_ADDR=127.0.0.1:1025` and `FRONTEND_BASE_URL=http://127.0.0.1:5173`.

To upgrade an existing database with migrations 001–004, first check the database and column in the local Compose service:

```sh
docker compose exec -T db psql -X -U signing_app -d signing_app -c "SELECT current_database(), current_schema(), EXISTS (SELECT FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'document_fields' AND column_name = 'value_group_id') AS already_applied"
```

If the target is `signing_app | public` and `already_applied` is false, apply migration 005 once before starting the new API:

```sh
sed '/^-- +goose Down/,$d' backend/migrations/005_field_value_groups.sql | docker compose exec -T db psql -X -1 -v ON_ERROR_STOP=1 -U signing_app -d signing_app -f -
```

For a database with migrations 001–005, verify the target is `signing_app | public` and that `source_document_id` is absent. Then apply migration 006 once:

```sh
docker compose exec -T db psql -X -U signing_app -d signing_app -c "SELECT current_database(), current_schema(), EXISTS (SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name='documents' AND column_name='source_document_id') AS already_applied"
sed '/^-- +goose Down/,$d' backend/migrations/006_document_reuse.sql | docker compose exec -T db psql -X -1 -v ON_ERROR_STOP=1 -U signing_app -d signing_app -f -
```

For a database with migrations 001–006, check the target and apply 007 only if the query returns an empty third column.

```sh
docker compose exec -T db psql -XAt -U signing_app -d signing_app -c "SELECT current_database(),current_schema(),to_regclass('public.clause_issues')"
sed '/^-- +goose Down/,$d' backend/migrations/007_clause_revisions.sql | docker compose exec -T db psql -X -1 -v ON_ERROR_STOP=1 -U signing_app -d signing_app -f -
```

For a fresh empty database, apply all forward sections in one transaction from the project root.

```sh
for migration in backend/migrations/00*.sql; do
  sed '/^-- +goose Down/,$d' "$migration"
done | docker compose exec -T db psql -X -1 -v ON_ERROR_STOP=1 -U signing_app -d signing_app -f -
```

Start the API in terminal 1:

```sh
set -a
. ./.env
set +a
cd backend
go run ./cmd/api
```

**Terminal 2** — Install dependencies on first setup or after a lockfile change, then start React:

```sh
cd ~/Documents/LocalSign/signing-app/frontend
npm ci
npm run dev
```

Open the [sender app](http://127.0.0.1:5173) and the [Mailpit inbox](http://127.0.0.1:8025). Check backend connectivity with `curl -fsS http://127.0.0.1:5173/api/health`. Mailpit captures the local verification, invitation, and email-code messages.

## Demonstrate the four outcomes

1. Register Maya at the sender app, verify her email using Mailpit, and log in. Upload a PDF, open **Prepare**, and add Ravi and Asha with distinct email addresses.
2. Place a **required signature** for each recipient. Open **Review and send**, set the subject, message, and future deadline, then choose **Send invitations**.
3. Open each personal invitation from Mailpit in a separate browser profile. Choose **Open document**, read the six-digit code in that recipient's inbox, and verify it.
4. Use a fresh draft for each ending:

| Ending | Action | What Maya sees after refresh |
|---|---|---|
| Completed | Ravi chooses **Finish and sign**, then Asha does the same. | **1 of 2** advances to **2 of 2**. Open **Completed** to view history, preview either PDF, or download the final file. |
| Declined | Ravi signs. Asha chooses **Decline**, then **Confirm decline**. | **Declined**, Ravi's accepted signature, and both decisions in history. |
| Voided | Leave Ravi's verified page open. In the sender document screen, choose **Void request** and **Confirm void**. Try signing from Ravi's old tab. | **Voided**, a history entry naming Maya, and no new signature. |
| Expired | Use a deadline a few minutes ahead. Leave a recipient page open past the deadline and try to sign, or leave the request untouched. | **Expired** and one system expiration event. The API checks immediately on startup and every five seconds while running. |

If PDF generation fails after all decisions were accepted, the document stays **Signed**. Maya can choose **Generate completed PDF** even after the deadline. The completed file's SHA-256 is displayed on its page; compare a downloaded copy with `sha256sum path/to/completed-document.pdf`.

## Restart and verify persistence

Stop the API and Vite with Ctrl-C in their terminals. From the project root run `docker compose restart db mailpit`, then repeat the terminal startup commands above (existing frontend dependencies can be reused). Sign in again and reopen the documents.

The Compose `postgres_data` volume holds accounts, document states, signing decisions, file hashes, and history. Originals, signature images, and completed PDFs are private files under `storage/documents` by default. Keep that directory and the database volume together across restarts. If you configure `DOCUMENT_STORAGE_DIR`, use the same directory on each start. The default relative path assumes the API runs from `backend/`.

## Tests

From `backend/` with the root `.env` exported as in terminal 1, set `TEST_DATABASE_URL` to a separately migrated local test database before running the database suite. Lifecycle tests exercise the expiration worker throughout that test database.

```sh
go vet ./...
go build ./...
go test -count=1 ./...
```

From `frontend/` run `npm test` and `npm run build`.

## Fill repeated fields once

1. Maya uploads the six-page lease, opens **Prepare**, adds Ravi and Asha, and places a required signature for each person. She places Ravi’s **name** on page 1, selects that box, and clicks **Place linked copy**. On page 3, she clicks the desired position. She repeats this for page 6 and clicks **Save layout**.
2. A selected linked box lists its pages. Moving or resizing affects that box. **Required** applies to every member. **Unlink this box** keeps its placement and makes its answer independent. Place Asha’s name and Ravi’s emergency contact normally for separate answers. Maya uses **Review and send** to release the lease.
3. In his emailed invitation Ravi chooses **Open document**, verifies his email code, and enters his name once. **Assigned field** lets him visit each placement and correct the shared answer. The progress count treats the linked placements as one required answer. Ravi enters the emergency contact, signs, and chooses **Finish and sign**.
4. After Asha signs, Maya downloads the completed PDF from the document screen. The accepted name appears at all three linked positions.

## Use original again

Open an owned request with an uploaded PDF and choose **Use original again**. Review the new title. **Start with blank fields** starts an empty recipient list and layout. **Copy field layout** lets you enter a new name and email or choose **Skip** for each source recipient. Confirm with **Create new draft**. The editor shows the new request number and its source number. Add or adjust fields, then use **Review and send** when ready. Each request uses its own unsigned original, invitations, answers, history, and final file.

## Clarify a clause or send a revision

1. Send a two-page lease to Ravi and Asha. Use separate browser profiles for each recipient and the sender. Have Asha sign first.
2. In Ravi’s verified invitation, choose **Ask about a clause**. Go to page 2, drag across the clause or tap a spot, enter a question, and choose **Send question**. Outstanding signers are paused and the deadline continues.
3. In Mailpit, open Maya’s question notification and follow the link in Maya’s browser. The document opens on the marked page. Choose **Reply to question**. Ravi can reopen his invitation or choose **Refresh discussion**.
4. To clarify v1, Ravi selects **Resolved — continue signing** and signs. With every question resolved and no draft replacement pending, the original request can complete.
5. To try replacement, repeat steps 1–3 on a fresh request. Ravi chooses **I still need a change**. Maya opens the question, chooses **Create revised draft**, attaches the corrected PDF, enters the change summary, and chooses whether to copy field placements. The draft uses the original recipient list. Review every placement and move any boxes assigned to missing pages.
6. Maya opens **Review and send**, sets a new deadline, chooses **Send revised version**, and confirms. Both recipients open their new invitations. The dashboard shows separate versions. The earlier document retains its history, discussion, and accepted signatures.
7. To abandon an unsent revision, choose **Discard revised draft** in its editor. Maya can continue the earlier discussion while its request is open. A discarded revision is retained as a voided, unsent record.
