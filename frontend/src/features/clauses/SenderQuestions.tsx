import { useEffect, useId, useState, type FormEvent } from "react";
import { Thread, type Issue, type Discussion } from "./Clause";
import type { PrepareDetail } from "../prepare/types";

export function SenderQuestions({
  id,
  doc,
  inspect,
}: {
  id: string;
  doc: PrepareDetail;
  inspect: (i: Issue) => void;
}) {
  const [data, setData] = useState<Discussion>(),
    [selected, select] = useState(0),
    [reply, setReply] = useState("");
  const [revising, setRevising] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const replyForm = useId();
  const base = "/api/documents/" + id + "/issues";
  const open = ["sent", "viewed"].includes(doc.status);
  async function read() {
    const response = await fetch(base, { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load clause questions.");
    return (await response.json()) as Discussion;
  }
  useEffect(() => {
    let active = true;
    read()
      .then((d) => {
        if (!active) return;
        setData(d);
        const i = d.issues.find(
          (i) =>
            String(i.id) === new URLSearchParams(location.search).get("issue"),
        );
        if (i) {
          select(i.id);
          inspect(i);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id]);
  const issue = data?.issues.find((i) => i.id === selected);
  async function submit(e: FormEvent<HTMLFormElement>, revision: boolean) {
    e.preventDefault();
    if (!issue || busy) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData(e.currentTarget),
        copy = form.has("copy");
      form.delete("copy");
      const response = await fetch(
        base +
          "/" +
          issue.id +
          (revision ? "/revision?copy=" + copy : "/reply"),
        revision
          ? { method: "POST", body: form }
          : {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ body: reply }),
            },
      );
      if (!response.ok) throw new Error((await response.json()).error);
      if (revision) {
        location.assign(
          "/documents/" + (await response.json()).id + "/prepare",
        );
        return;
      }
      setReply("");
      setData(await read());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="sender-questions" aria-label="Clause questions">
      {data && data.issues.length > 0 && (
        <>
          <h3>Clause questions</h3>
          {data.paused && open && (
            <p>Signing is paused. The original deadline still applies.</p>
          )}
          <div className="question-choices">
          {data.issues.map((i) => (
            <button
              key={i.id}
              className={open && !issue && ["open","change_requested"].includes(i.status)?"review-question":undefined}
              aria-pressed={selected === i.id}
              onClick={() => {
                select(i.id);
                setRevising(false);
                setReply("");
                inspect(i);
              }}
            >
              Review {i.name}’s question · {i.label && i.label+" · "}Page {i.page}
            </button>
          ))}
          </div>
          {issue && (
            <>
              <Thread issue={issue} />
              {open && !["resolved", "superseded"].includes(issue.status) && (
                <>
                  <form id={replyForm} onSubmit={(e) => void submit(e, false)}>
                    <label>
                      Private reply to {issue.name}
                      <textarea
                        required
                        value={reply}
                        onChange={(e) => setReply(e.target.value)}
                      />
                    </label>
                  </form>
                  <div className="question-actions">
                    <button form={replyForm} disabled={busy}>Reply to question</button>
                    {!doc.replacement && !revising && <button className="secondary-action" onClick={() => setRevising(true)}>Create revised draft</button>}
                  </div>
                  {!doc.replacement && revising && (
                      <form onSubmit={(e) => void submit(e, true)}>
                        <label>
                          Replacement PDF
                          <input
                            name="file"
                            type="file"
                            accept="application/pdf"
                            required
                          />
                        </label>
                        <label>
                          Change summary
                          <textarea name="summary" required maxLength={1024} />
                        </label>
                        <label className="copy-placement-choice">
                          <input name="copy" type="checkbox" defaultChecked />{" "}
                          Copy field placements to the new version
                        </label>
                        <div className="question-actions"><button disabled={busy}>Create draft for review</button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setRevising(false)}
                        >
                          Cancel
                        </button></div>
                      </form>
                    )}
                </>
              )}
            </>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
