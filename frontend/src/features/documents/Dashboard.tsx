import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";

import {
  display,
  label,
  statusLabel,
  scheduleSearch,
  type Summary,
} from "./documentDisplay";
const statuses = [
  "draft",
  "sent",
  "viewed",
  "signed",
  "completed",
  "declined",
  "voided",
  "expired",
  "superseded",
];

function DocumentRow({ doc, received }: { doc: Summary; received: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const { people, progress, actions, titleURL } = display(doc, received);
  const date = new Date(doc.created_at).toLocaleDateString();
  return (
    <>
      <tr className="request-row">
        <td>
          {titleURL ? <a href={titleURL}>{doc.title}</a> : doc.title}
          {doc.version > 1 && <small> · Version {doc.version}</small>}
        </td>
        <td className="wide-detail">{doc.owned ? "You" : doc.sender}</td>
        <td>
          <span className="status-pill" data-status={doc.status}>
            {statusLabel(doc.status)}
          </span>
          {progress && <small className="progress-line">{progress}</small>}
        </td>
        <td className="wide-detail">{date}</td>
        <td>
          <div className="row-actions">
            {actions.map((a) => (
              <a
                key={a.href}
                className="row-primary"
                href={a.href}
                download={a.download}
              >
                {a.text}
              </a>
            ))}
            <button
              aria-label={
                (expanded ? "Hide" : "Show") + " details for " + doc.title
              }
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              Details
            </button>
          </div>
        </td>
      </tr>
      {expanded && (
        <tr className="expanded-request">
          <td colSpan={5}>
            <p className="mobile-meta">
              Sender · {doc.sender}　 Uploaded · {date}
            </p>
            {people.length ? (
              <ul className="recipient-progress">
                {people.map((p) => (
                  <li key={p.id}>
                    {p.name} · {label(p.status)}
                  </li>
                ))}
              </ul>
            ) : (
              <p>Recipient details are unavailable for this request.</p>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function UploadForm({ uploaded }: { uploaded: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || pending) return;
    const form = event.currentTarget;
    const data = new FormData();
    data.append("file", file);
    data.append("title", title);
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/documents", {
        method: "POST",
        body: data,
      });
      if (response.status !== 201) {
        const body = await response.json().catch(() => null);
        setError(body?.error || "Upload failed. Please try again.");
        return;
      }
      form.reset();
      setFile(null);
      setTitle("");
      uploaded();
    } catch {
      setError(
        "Could not confirm the upload. Check your documents before retrying.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="upload-panel">
      <h2>Upload a PDF</h2>
      <form onSubmit={submit}>
        <label htmlFor="pdf">PDF file</label>
        <input
          id="pdf"
          type="file"
          accept=".pdf,application/pdf"
          required
          disabled={pending}
          onChange={(event) => {
            const next = event.target.files?.[0] ?? null;
            setFile(next);
            setTitle(
              next
                ? next.name.replace(/\.pdf$/i, "").trim() || "Untitled document"
                : "",
            );
            setError("");
          }}
        />
        <label htmlFor="document-title">Document title</label>
        <input
          id="document-title"
          value={title}
          disabled={pending}
          onChange={(event) => setTitle(event.target.value)}
        />
        {error && <p role="alert">{error}</p>}
        <button disabled={!file || pending}>
          {pending ? "Uploading…" : "Upload PDF"}
        </button>
      </form>
    </section>
  );
}

const views = {
  all: "All documents",
  sent: "Sent by me",
  received: "Received by me",
} as const;
type View = keyof typeof views;

export function Dashboard({
  name,
  logoutControl,
}: {
  name: string;
  logoutControl: ReactNode;
}) {
  const [view, setView] = useState<View>(() =>
    new URLSearchParams(location.search).get("view") === "received"
      ? "received"
      : "all",
  );
  const [uploading, setUploading] = useState(false);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [revision, setRevision] = useState(0);
  const [list, setList] = useState<Summary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [updating, setUpdating] = useState(false);
  const previous = useRef({ view, status, revision, query });
  useEffect(() => {
    const prior = previous.current;
    previous.current = { view, status, revision, query };
    const typing =
      prior.view === view &&
      prior.status === status &&
      prior.revision === revision &&
      prior.query !== query;
    setFailed(false);
    setUpdating(true);
    return scheduleSearch(
      async (signal) => {
        const params = new URLSearchParams({ view, q: query, status });
        const response = await fetch("/api/documents?" + params, { signal });
        if (!response.ok) throw new Error("list unavailable");
        return (await response.json()) as Summary[];
      },
      typing ? 250 : 0,
      (data) => {
        setList(data);
        setUpdating(false);
      },
      () => {
        setFailed(true);
        setUpdating(false);
      },
    );
  }, [view, query, status, revision]);

  return (
    <main className="workspace dashboard">
      <aside className="dashboard-sidebar">
        <div className="dashboard-profile">
          <span aria-hidden="true">{Array.from(name)[0]?.toUpperCase()}</span>
          <strong>{name}</strong>
        </div>
        <nav aria-label="Document folders">
          {(Object.keys(views) as View[]).map((key) => (
            <button
              key={key}
              aria-current={view === key ? "page" : undefined}
              onClick={() => {
                if (key !== view) setList(null);
                setView(key);
                if (key === view) setRevision((n) => n + 1);
              }}
            >
              {views[key]}
            </button>
          ))}
        </nav>
        <div className="dashboard-account">{logoutControl}</div>
      </aside>
      <section className="document-list" aria-labelledby="documents-heading">
        <div className="document-heading">
          <h1 id="documents-heading">{views[view]}</h1>
          <button
            aria-expanded={uploading}
            onClick={() => setUploading((v) => !v)}
          >
            {uploading ? "Close upload" : "Upload a PDF"}
          </button>
        </div>
        {uploading && (
          <UploadForm
            uploaded={() => {
              setUploading(false);
              if (view !== "all") setList(null);
              setView("all");
              setQuery("");
              setStatus("");
              setRevision((n) => n + 1);
            }}
          />
        )}
        <div className="document-filters">
          <label>
            Search by title
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div>
            <label htmlFor="document-status">Status</label>
            <select
              id="document-status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">All statuses</option>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {label(s)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="search-feedback">
          <span role="status">
            {updating && list !== null ? "Updating…" : ""}
          </span>
        </div>
        {failed ? (
          <div role="alert">
            Documents could not be loaded.{" "}
            <button onClick={() => setRevision((n) => n + 1)}>Retry</button>
          </div>
        ) : list === null ? (
          <p role="status">Loading documents…</p>
        ) : !list.length ? (
          <div>
            <p>
              {query || status ? "No matching documents" : "No documents yet."}
            </p>
            {(query || status) && (
              <button
                onClick={() => {
                  setQuery("");
                  setStatus("");
                  setRevision((n) => n + 1);
                }}
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="document-table">
            <table aria-label="Documents">
              <thead>
                <tr>
                  <th>Title</th>
                  <th className="wide-detail">Sender</th>
                  <th>Progress</th>
                  <th className="wide-detail">Upload date</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {list.map((doc) => (
                  <DocumentRow
                    key={doc.id}
                    doc={doc}
                    received={view === "received"}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
