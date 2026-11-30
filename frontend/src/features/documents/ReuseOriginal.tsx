import { useState, type FormEvent } from "react";
import type { PrepareDetail } from "../prepare/types";

type Mapping = { action: "" | "map" | "skip"; name: string; email: string };
const empty: Mapping = { action: "", name: "", email: "" };

export function ReuseOriginal({ id, doc, close }: { id: string; doc: PrepareDetail; close: () => void }) {
  const [confirmation] = useState(() => crypto.randomUUID());
  const [title, setTitle] = useState(doc.title);
  const [mode, setMode] = useState("blank");
  const [mapping, setMapping] = useState<Record<number, Mapping>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  function change(person: number, update: Partial<Mapping>) {
    setMapping(previous => ({ ...previous, [person]: { ...(previous[person] ?? empty), ...update } }));
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || stale) return;
    setBusy(true);
    setError("");
    try {
      const assignments = mode === "copy" ? doc.recipients.map(p => ({
        source_recipient_id: p.id, ...mapping[p.id],
      })) : [];
      const response = await fetch("/api/documents/" + id + "/reuse", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation_id: confirmation, title, mode, assignments, layout_revision: doc.layout_revision }),
      });
      const result = await response.json();
      if (!response.ok) {
        setStale(response.status === 409 && mode === "copy");
        throw new Error(result.error || "Could not create the draft.");
      }
      window.location.assign("/documents/" + result.id + "/prepare");
    } catch (e) {
      setError(e instanceof TypeError ? "Could not confirm creation. Retry to open the same draft." :
        e instanceof Error ? e.message : "Could not confirm creation.");
      setBusy(false);
    }
  }
  return <section className="reuse-panel" aria-labelledby="reuse-heading">
    <h3 id="reuse-heading">Use original again</h3>
    <p>Both options create a new draft from the unsigned PDF. You can review it before sending invitations.</p>
    <form onSubmit={submit}>
      <fieldset disabled={busy || stale}>
        <label>New request title<input required value={title} onChange={e => setTitle(e.target.value)} /></label>
        <label>Fields for the new draft
          <select aria-label="Fields for the new draft" value={mode} onChange={e => setMode(e.target.value)}>
            <option value="blank">Start with blank fields</option>
            <option value="copy">Copy field layout</option>
          </select>
        </label>
        {mode === "copy" && doc.recipients.map(p => {
          const fields = doc.fields.filter(f => f.recipient_id === p.id);
          const entry = mapping[p.id] ?? empty;
          return <fieldset key={p.id}>
            <legend>{p.name} ({p.email}) · {fields.length} {fields.length === 1 ? "field" : "fields"}</legend>
            <label>Assignment
              <select aria-label="Assignment" required value={entry.action} onChange={e => change(p.id, { action: e.target.value as Mapping["action"] })}>
                <option value="">Choose an assignment</option>
                <option value="map">Map to a new recipient</option><option value="skip">Skip</option>
              </select>
            </label>
            {entry.action === "map" && <>
              <label>New recipient name<input required maxLength={200} value={entry.name} onChange={e => change(p.id,{ name:e.target.value })} /></label>
              <label>New recipient email<input required type="email" value={entry.email} onChange={e => change(p.id,{ email:e.target.value })} /></label>
            </>}
          </fieldset>;
        })}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="layout-actions">
        {stale ? <button type="button" onClick={() => window.location.reload()}>Refresh source document</button> :
          <button disabled={busy}>{busy ? "Creating draft…" : "Create new draft"}</button>}
        <button type="button" disabled={busy} onClick={close}>Cancel</button>
      </div>
    </form>
  </section>;
}
