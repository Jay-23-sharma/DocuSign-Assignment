import { lazy, Suspense, useEffect, useState } from "react";

import { statusLabel } from "./documentDisplay";
import { ReuseOriginal } from "./ReuseOriginal";
import { SenderQuestions } from "../clauses/SenderQuestions";
import { Highlight,type Issue } from "../clauses/Clause";
import { History } from "./History";
import { DeliveryResults } from "./DeliveryResults";
import { Review } from "../prepare/Review";
import { Prepare } from "../prepare/Prepare";
import type { PrepareDetail } from "../prepare/types";

const PdfViewer = lazy(() => import("../../components/pdf/PdfViewer"));

export function Preview({
  id,
  prepare,
  review,
  onDirty,
}: {
  id: string;
  prepare?: boolean;
  review?: boolean;
  onDirty: (value: boolean) => void;
}) {
  const [doc, setDoc] = useState<PrepareDetail | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/documents/" + id, {
          signal: controller.signal,
        });
        if (response.status === 404) {
          setError("Document not found.");
          return;
        }
        if (!response.ok) throw new Error("preview unavailable");
        const data = await response.json();
        if (!controller.signal.aborted) setDoc(data);
      } catch {
        if (!controller.signal.aborted)
          setError("Could not load this document.");
      }
    }
    void load();
    return () => controller.abort();
  }, [id]);

  const [pending, setPending] = useState(false);
  const [completionError, setCompletionError] = useState("");
  async function complete() {
    setPending(true);
    setCompletionError("");
    try {
      const response = await fetch("/api/documents/" + id + "/complete", {
        method: "POST",
      });
      if (!response.ok) throw new Error();
      const latest = await fetch("/api/documents/" + id);
      if (!latest.ok) throw new Error();
      setDoc(await latest.json());
    } catch {
      setCompletionError(
        "Could not confirm the completed PDF. Retry generation or refresh this page.",
      );
    } finally {
      setPending(false);
    }
  }
  const [reusing, setReusing] = useState(false);
  const [confirmVoid, setConfirmVoid] = useState(false);
  async function voidRequest() {
    setPending(true);
    setCompletionError("");
    try {
      const response = await fetch("/api/documents/" + id + "/void", {
        method: "POST",
      });
      if (!response.ok) throw new Error((await response.json()).error);
      const latest = await fetch("/api/documents/" + id);
      if (!latest.ok) throw new Error("Refresh to check the outcome.");
      setDoc(await latest.json());
      setConfirmVoid(false);
    } catch (e) {
      setCompletionError(
        e instanceof Error ? e.message : "Refresh to check the outcome.",
      );
    } finally {
      setPending(false);
    }
  }
  const [inspection,setInspection]=useState<Issue|null>(null),[page,setPage]=useState(1);
  const completed = doc?.status === "completed";
  const [showOriginal, setShowOriginal] = useState(false);
  const fileURL =
    "/api/documents/" +
    id +
    "/files/" +
    (completed && !showOriginal ? "completed" : "original");
  const editable = doc?.status === "draft" && !!doc.original;
  if (doc && review && doc.status === "draft")
    return <Review id={id} doc={doc} />;
  if (doc && prepare && editable)
    return <Prepare id={id} doc={doc} onDirty={onDirty} />;
  return (
    <section className="preview">
      <a className="document-action-link secondary-action" href="/">
        Back to documents
      </a>
      {error ? (
        <p role="alert">{error}</p>
      ) : !doc ? (
        <p role="status">Loading document…</p>
      ) : (
        <>
          <h2>{doc.title}</h2>
          <p>Version {doc.version}{doc.change_summary && " · "+doc.change_summary}</p>
          {doc.revision_of && <a className="document-action-link secondary-action" href={"/documents/"+doc.revision_of}>Earlier version · {doc.parent_status}</a>}
          {doc.replacement && <a className="document-action-link secondary-action" href={"/documents/"+doc.replacement}>Open version {doc.version+1}</a>}
          <p>
            Status:{" "}
            <strong className="status-pill" data-status={doc.status}>{statusLabel(doc.status)}</strong>
          </p>
          {doc.status==="signed" && <button disabled={pending} onClick={()=>void complete()}>{pending?"Generating…":completionError?"Retry PDF generation":"Generate completed PDF"}</button>}
          {(doc.original || ["sent","viewed"].includes(doc.status)) && <div className="layout-actions">
            {completed && <a className="document-action-link"
                  href={"/api/documents/" + id + "/files/completed?download=1"}
                  download
                >
                  Download completed PDF
                </a>}
            {editable && <a className="document-action-link" href={"/documents/" + id + "/prepare"}>Continue preparing</a>}
            {doc.original && !reusing && <button className="secondary-action" onClick={() => setReusing(true)}>Use original again</button>}
            {["sent","viewed"].includes(doc.status) && !confirmVoid && <button className="secondary-action" onClick={() => setConfirmVoid(true)}>Void request</button>}
          </div>}
          {reusing && <ReuseOriginal id={id} doc={doc} close={() => setReusing(false)} />}
          {confirmVoid && ["sent", "viewed"].includes(doc.status) && (
            <section>

                  <p>
                    Void this request? Outstanding recipients will lose signing
                    access. Previously accepted signatures will be kept.
                  </p>
                  <div className="layout-actions"><button disabled={pending} onClick={() => void voidRequest()}>
                    Confirm void
                  </button>
                  <button
                    disabled={pending}
                    onClick={() => setConfirmVoid(false)}
                  >
                    Cancel
                  </button>
                  </div>
            </section>
          )}
          {doc.status!=="draft" && <SenderQuestions id={id} doc={doc} inspect={i=>{setInspection({...i});setShowOriginal(true);setPage(i.page)}}/>}
          {completionError && <p role="alert">{completionError}</p>}
          {doc.status !== "draft" && (
            <DeliveryResults id={id} doc={doc} onRefresh={setDoc} />
          )}
          {completed && (
            <section>
              <h3>Completed PDF</h3>
              <div className="pdf-actions">
                <button className="secondary-action" onClick={() => setShowOriginal((v) => !v)}>
                  {showOriginal
                    ? "Preview completed PDF"
                    : "Preview original PDF"}
                </button>
              </div>
              <p>
                SHA-256{" "}
                <code style={{ overflowWrap: "anywhere" }}>
                  {doc.completed_sha256}
                </code>
              </p>
            </section>
          )}
          {!!doc.prior_signatures?.length && <section>
            <h3>Signatures accepted on version {doc.version}</h3>
            {doc.prior_signatures.map(s=><figure key={s.field_id}>
              <figcaption>{s.recipient} · Page {s.page}</figcaption>
              {s.method==="typed" ? <p>{s.text}</p> : <img className="prior-signature" src={"/api/documents/"+id+"/accepted-signatures/"+s.field_id} alt={"Accepted signature of "+s.recipient}/>}
            </figure>)}
          </section>}
          <History id={id} doc={doc} />
          {!doc.original ? (
            <p>Reuse is unavailable until this draft has an original PDF.</p>
          ) : (
            <Suspense fallback={<p>Loading viewer…</p>}>
              <PdfViewer
                key={fileURL}
                url={fileURL}
                page={page} onPage={setPage} pages={doc.original.page_count}
                overlay={inspection && showOriginal ? n=>n===inspection.page && <Highlight mark={inspection} scroll/> : undefined}
              />
            </Suspense>
          )}
        </>
      )}
    </section>
  );
}
