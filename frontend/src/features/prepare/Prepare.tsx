import { lazy, Suspense, useEffect, useState } from "react";
import { moveBox } from "../../components/pdf/fieldGeometry";
import { FieldOverlay } from "./FieldOverlay";
import { detachPlacement } from "./linkedFields";
import { Recipients } from "./Recipients";
import type { Box, PrepareDetail, Recipient } from "./types";

const fieldTypes = [
  "signature",
  "initials",
  "name",
  "date",
  "email",
  "text",
  "checkbox",
] as const;
const PdfViewer = lazy(() => import("../../components/pdf/PdfViewer"));
export function Prepare({
  id,
  doc,
  onDirty,
}: {
  id: string;
  doc: PrepareDetail;
  onDirty: (dirty: boolean) => void;
}) {
  const base = "/api/documents/" + id;
  const [people, setPeople] = useState(doc.recipients);
  const [person, setPerson] = useState(doc.recipients[0]?.id ?? 0);
  const [baseline, setBaseline] = useState<Box[]>(() =>
    doc.fields.map((f) => ({ ...f, key: crypto.randomUUID() })),
  );
  const [boxes, setBoxes] = useState<Box[]>(baseline);
  const dirty = JSON.stringify(boxes) !== JSON.stringify(baseline);
  const [saveError, setSaveError] = useState("");
  useEffect(() => {
    onDirty(dirty);
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      onDirty(false);
    };
  }, [dirty, onDirty]);
  const [fieldType, setFieldType] = useState("signature");
  const [selected, select] = useState<string | null>(null);
  const current = boxes.find((box) => box.key === selected);
  const [copySource, setCopySource] = useState<string | null>(null);
  const copying = !!current && current.key === copySource;
  const members = current?.value_group_id ? boxes.filter(b => b.value_group_id === current.value_group_id) : [];
  function updateSelected(
    changes: Partial<Pick<Box, "recipient_id" | "field_type" | "required">>,
  ) {
    const group = changes.required !== undefined ? current?.value_group_id : null;
    setBoxes(list => list.map(box => {
      const affected = box.key === selected || (group && group === box.value_group_id);
      return affected ? { ...box, ...changes } : box;
    }));
  }
  const [busy, setBusy] = useState(false);

  function savedRecipient(value: Recipient) {
    setPeople((list) =>
      list.some((p) => p.id === value.id)
        ? list.map((p) => (p.id === value.id ? value : p))
        : [...list, value],
    );
    if (!person) setPerson(value.id);
  }
  function deletedRecipient(rid: number) {
    setPeople((list) => list.filter((p) => p.id !== rid));
    if (person === rid) setPerson(people.find((p) => p.id !== rid)?.id ?? 0);
    setBoxes((list) => list.filter((b) => b.recipient_id !== rid));
    setBaseline((list) => list.filter((b) => b.recipient_id !== rid));
    if (boxes.some((b) => b.key === selected && b.recipient_id === rid))
      select(null);
  }

  const [openReview, setOpenReview] = useState(false);
  useEffect(() => {
    if (openReview && !dirty) window.location.assign("/documents/" + id + "/review");
  }, [openReview, dirty, id]);

  async function saveLayout() {
    setBusy(true);
    setSaveError("");
    try {
      const fields = boxes.map(({ key: _key, ...field }) => field);
      const response = await fetch(base + "/fields", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields }),
      });
      if (!response.ok)
        throw new Error(
          (await response.json()).error || "Layout could not be saved.",
        );
      setBaseline(boxes);
      return true;
    } catch (e) {
      setSaveError(
        e instanceof Error ? e.message : "Layout could not be saved.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="prepare">
      <a className="document-action-link secondary-action" href={"/documents/" + id}>Close editor</a>
      <h2>Prepare {doc.title}</h2>
      <p id="field-keyboard-help">Tab to a field and use the arrow keys to move it. Drag its lower-right corner to resize. Choose Save layout to keep your changes.</p>
      {doc.revision_of && <section><p>Version {doc.version} · {doc.change_summary}. Earlier version status · {doc.parent_status}.</p>
        <button disabled={busy} onClick={async()=>{if(!confirm("Discard this unsent revision? The original discussion will be preserved."))return;
          setBusy(true);try{const r=await fetch(base+"/revision/discard",{method:"POST"});if(!r.ok)throw new Error((await r.json()).error);
          onDirty(false);location.assign("/documents/"+doc.revision_of)}catch(e){setSaveError(e instanceof Error?e.message:"Could not discard revision.")}finally{setBusy(false)}}}>Discard revised draft</button>
        {boxes.filter(b=>b.page_number>doc.original!.page_count).map(b=><label key={b.key}>{b.field_type} for {people.find(p=>p.id===b.recipient_id)?.name} on missing page {b.page_number}
          <select value="" onChange={e=>{const page=Number(e.target.value);setBoxes(list=>list.map(box=>box.key===b.key?{...box,page_number:page}:box))}}>
            <option value="">Move to page…</option>{Array.from({length:doc.original!.page_count},(_,i)=><option key={i} value={i+1}>{i+1}</option>)}</select></label>)}
      </section>}
      {doc.source_document_id && <p>Draft request #{id} · Original from request #{doc.source_document_id}</p>}
      <div className="layout-actions">
        <button className={dirty ? "editor-primary" : undefined} disabled={busy} onClick={saveLayout}>
          Save layout
        </button>
        <button className={dirty ? undefined : "editor-primary"} disabled={busy} onClick={async () => {
          if (!dirty || await saveLayout()) setOpenReview(true);
        }}>Review and send</button>
        <span role="status">
          {dirty ? "Unsaved layout edits" : "Layout saved"}
        </span>
      </div>
      {saveError && <p role="alert">{saveError}</p>}
      <div className="prepare-grid">
        <aside>
          {doc.revision_of ? <p>Recipients · {people.map(p=>p.name).join(", ")}</p> : <Recipients
            base={base}
            recipients={people}
            busy={busy}
            setBusy={setBusy}
            onSave={savedRecipient}
            onDelete={deletedRecipient}
            deletionMessage={(rid, count) => {
              const unsaved = boxes.filter(
                (b) =>
                  b.recipient_id === rid &&
                  !baseline.some(
                    (saved) => JSON.stringify(saved) === JSON.stringify(b),
                  ),
              ).length;
              return (
                count +
                (count === 1 ? " saved field" : " saved fields") +
                " will be deleted. " +
                unsaved +
                (unsaved === 1 ? " unsaved box" : " unsaved boxes") +
                " for this recipient will also be discarded."
              );
            }}
          />}
          <h3>Place a field</h3>
          {people.length ? (
            <label>
              Placement recipient
              <select
                disabled={copying}
                aria-label="Placement recipient"
                value={person}
                onChange={(e) => setPerson(Number(e.target.value))}
              >
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p>Add a recipient before placing a field.</p>
          )}
          {people.length > 0 && (
            <>
              <label>
                Field type
                <select
                  disabled={copying}
                  aria-label="Field type"
                  value={fieldType}
                  onChange={(e) => setFieldType(e.target.value)}
                >
                  {fieldTypes.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </label>
              <p>
                Click the page to place a field. Drag the box to move it or its
                corner to resize.
              </p>
            </>
          )}
          {current && (
            <fieldset disabled={busy}>
              <legend>Selected field</legend>
              <p>
                {current.field_type} · Page {current.page_number}
              </p>
              {members.length > 0 && <p>Shared value · {members.length} locations. Pages {members.map(b => b.page_number).sort((a,b) => a-b).join(", ")}. Unlink this box to change its recipient or type.</p>}
              {["name", "email", "text"].includes(current.field_type) && <button
                onClick={() => setCopySource(copying ? null : current.key)}>
                {copying ? "Cancel linked copy" : "Place linked copy"}
              </button>}
              {copying && <p role="status">Choose a page, then click where the linked copy should appear.</p>}
              {members.length > 0 && <button onClick={() => {
                setCopySource(null);
                setBoxes(list => detachPlacement(list, current, false));
              }}>Unlink this box</button>}
              <label>Selected field type
                <select disabled={members.length > 0} value={current.field_type}
                  onChange={e => { setCopySource(null); updateSelected({ field_type: e.target.value }); }}>
                  {fieldTypes.map(type => <option key={type}>{type}</option>)}
                </select>
              </label>
              <label>
                Assigned recipient
                <select
                  disabled={members.length > 0}
                  aria-label="Assigned recipient"
                  value={current.recipient_id}
                  onChange={(e) =>
                    updateSelected({ recipient_id: Number(e.target.value) })
                  }
                >
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="required-setting">
                <input
                  type="checkbox"
                  checked={current.required}
                  onChange={(e) =>
                    updateSelected({ required: e.target.checked })
                  }
                />{" "}
                Required
              </label>
              <button
                disabled={busy}
                onClick={() => {
                  setBoxes(list => detachPlacement(list, current, true));
                  setCopySource(null);
                  select(null);
                }}
              >
                Delete field
              </button>
            </fieldset>
          )}
        </aside>
        <div className="prepare-viewer">
          <Suspense fallback={<p>Loading viewer…</p>}>
            <PdfViewer
              url={base + "/files/original"}
              pages={doc.original!.page_count}
              overlay={(page) => (
                <FieldOverlay
                  boxes={boxes.filter((b) => b.page_number === page)}
                  recipients={people}
                  selected={selected}
                  select={key => { setCopySource(null); select(key); }}
                  disabled={busy || !person}
                  add={(x, y) => {
                    const key = crypto.randomUUID();
                    if (copying && current) {
                      const group = current.value_group_id ?? crypto.randomUUID();
                      const copy = { ...current, ...moveBox(current, x, y), key, page_number: page, value_group_id: group };
                      setBoxes(list => [...list.map(b => b.key === current.key ? { ...b, value_group_id: group } : b), copy]);
                      setCopySource(null);
                      select(key);
                      return;
                    }
                    setBoxes((list) => [
                      ...list,
                      {
                        key,
                        recipient_id: person,
                        field_type: fieldType,
                        required: true,
                        page_number: page,
                        ...moveBox(
                          { x: 0, y: 0, width: 0.22, height: 0.06 },
                          x,
                          y,
                        ),
                      },
                    ]);
                    select(key);
                  }}
                  change={(key, rect) =>
                    setBoxes((list) =>
                      list.map((b) => (b.key === key ? { ...b, ...rect } : b)),
                    )
                  }
                />
              )}
            />
          </Suspense>
        </div>
      </div>
    </section>
  );
}
