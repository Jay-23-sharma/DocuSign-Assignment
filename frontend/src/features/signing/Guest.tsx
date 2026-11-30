import { lazy, Suspense, useEffect, useState } from "react";
import { boxStyle } from "../../components/pdf/fieldGeometry";
import { SignatureInput } from "./SignatureInput";
import { answerKey, requiredProgress, submission, type Assigned, type Answer, type DraftAnswers } from "./answers";

import { Highlight, MarkPage, Thread, type Mark, type Discussion } from "../clauses/Clause";

const PdfViewer = lazy(() => import("../../components/pdf/PdfViewer"));
type GuestDoc = {
  version:number; change_summary?:string;
  title: string;
  recipient_name: string;
  page_count: number;
  fields: Assigned[];
};
class ClosedAccess extends Error {}

async function request(path: string, session: number, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (session) headers.set("X-Signing-Session", String(session));
  const result = await fetch("/api/signing/" + path, {
    ...init,
    headers,
    cache: "no-store",
  });
  if (!result.ok) {
    const message = (await result.json()).error || "Request failed. Try again.";
    if (result.status === 403 || result.status === 409)
      throw new ClosedAccess(message);
    throw new Error(message);
  }
  return result;
}
function post(data: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  };
}
export function Guest({ received }: { received?: { document: string; recipient: string } }) {
  const token = location.hash.slice(1);
  const [session, setSession] = useState<number>(
    token || received ? 0 : history.state?.guestSession || 0,
  );
  const [state, setState] = useState(session || received ? "loading" : "landing");
  const [doc, setDoc] = useState<GuestDoc | null>(null),
    [code, setCode] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [page, setPage] = useState(1),
    [selected, select] = useState(0);
  const [answers, setAnswers] = useState<DraftAnswers>({});
  const [confirmDecline, setConfirmDecline] = useState(false);
  const [discussion,setDiscussion]=useState<Discussion>({issues:[],paused:false});
  const [asking,setAsking]=useState(false),[mark,setMark]=useState<Mark|null>(null);
  const [question,setQuestion]=useState(""),[label,setLabel]=useState(""),[confirmation,setConfirmation]=useState("");
  async function refreshQuestions(){setDiscussion(await (await request("issues",session)).json())}
  useEffect(()=>{
    if(state!=="verified")return;
    let active=true;
    async function poll(){try{
      const data=await (await request("issues",session)).json();if(active)setDiscussion(data);
    }catch(e){if(active && e instanceof ClosedAccess){setState("closed");setDoc(null);setError(e.message)}}}
    void poll();const timer=setInterval(poll,8000);return ()=>{active=false;clearInterval(timer)};
  },[state,session]);
  async function ask(){
    if(!mark)throw new Error("Mark the clause on the PDF first.");
    await request("issues",session,post({...mark,confirmation,question,label}));
    setAsking(false);setQuestion("");setLabel("");await refreshQuestions();
  }
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      if (e instanceof ClosedAccess && state === "verified") {
        setState("closed");
        setDoc(null);
        setAnswers({});
        setNotice("");
      }
      setError(
        e instanceof Error ? e.message : "Unable to connect. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function load(id: number) {
    const response = await request("session", id);
    const { state: phase } = await response.json();
    if (phase === "verified") {
      const data: GuestDoc = await (await request("document", id)).json();
      setDoc(data);
      select(data.fields[0]?.id || 0);
      setPage(data.fields[0]?.page_number || 1);
    }
    setState(phase);
    setNotice("");
    return phase;
  }
  useEffect(() => {
    if (session) void run(async () => { await load(session); });
    else if (received) void run(open);
  }, []);
  async function sendCode(id: number) {
    await request("session/email-code", id, post({}));
    setNotice("Check your email for a six-digit code.");
  }
  async function open() {
    const { session_id } = await (
      await (received
        ? request(`received/${received.document}/${received.recipient}/sessions`, 0, post({}))
        : request("sessions", 0, post({ token })))
    ).json();
    history.replaceState({ guestSession: session_id, received: !!received }, "", "/sign");
    setSession(session_id);
    setState("loading");
    if (await load(session_id) === "code") await sendCode(session_id);
  }
  async function verify() {
    await request("session/verify-code", session, post({ code }));
    setCode("");
    await load(session);
  }
  function choose(f: Assigned) {
    select(f.id);
    setPage(f.page_number);
  }
  function update(f: Assigned, a: Answer) {
    setAnswers((old) => ({ ...old, [answerKey(f)]: a }));
  }
  async function upload(f: Assigned, method: string, file: Blob) {
    if (file.size > 2 * 1024 * 1024)
      throw new Error("Choose an image up to 2 MiB.");
    const result = await request("signatures?method=" + method, session, {
      method: "POST",
      body: file,
    });
    const { reference } = await result.json();
    update(f, { method, reference });
  }
  const field = doc?.fields.find((f) => f.id === selected);
  const progress = requiredProgress(doc?.fields ?? [], answers);
  function next() {
    if (progress.next) {
      choose(progress.next);
      setNotice("Complete the selected required field.");
    } else setNotice("All required fields are filled.");
  }
  async function finish(decline: boolean) {
    const filled = submission(doc?.fields ?? [], answers);
    await request(
      decline ? "decline" : "submit",
      session,
      post(decline ? { confirm: true } : { answers: filled }),
    );
    setState(decline ? "declined" : "signed");
    setAnswers({});
    setDoc(null);
  }
  return (
    <main className={doc ? "workspace" : "invitation-card"}>
      {(received || history.state?.received) && <a className="invitation-back" href="/?view=received"
        aria-label="Back to received documents" title="Back to received documents">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 12H4m7-7-7 7 7 7" />
        </svg>
      </a>}
      <h1>{doc?.title || "Document invitation"}</h1>
      {state === "landing" &&
        (token || received ? (
          <button disabled={busy} onClick={() => void run(open)}>
            Open document
          </button>
        ) : (
          <p>Open the personal invitation from your email.</p>
        ))}
      {state === "loading" &&
        (busy ? (
          <p>Loading signing session…</p>
        ) : (
          <button onClick={() => void run(async () => { if (session) await load(session); else await open(); })}>Retry</button>
        ))}
      {state === "code" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(verify);
          }}
        >
          <label>
            Email code{" "}
            <input
              autoComplete="one-time-code"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
          <button disabled={busy}>Verify code</button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => sendCode(session))}
          >
            Send another code
          </button>
        </form>
      )}
      {state === "verified" && doc && (
        <>
          <p>Signing as {doc.recipient_name} · Version {doc.version}</p>
          {doc.change_summary && <p>{doc.change_summary}</p>}
          <section className="clause-panel">
            {discussion.paused && <p role="status">Signing is paused while the sender and recipient review a clause. The deadline still applies.</p>}
            {discussion.issues.map(i=><article key={i.id}><Thread issue={i}/>
              <button onClick={()=>{setPage(i.page);setMark(i)}}>Show marked clause</button>
              {i.status==="answered" && ["resolve","change"].map(action=><button key={action} disabled={busy}
                onClick={()=>void run(async()=>{await request("issues/"+i.id,session,post({action}));await refreshQuestions()})}>
                {action==="resolve"?"Resolved — continue signing":"I still need a change"}</button>)}
            </article>)}
            {asking?<form onSubmit={e=>{e.preventDefault();void run(ask)}}>
              <p>Drag a rectangle or tap the clause on the PDF below. Your question pauses signing for everyone who still needs to sign.</p>
              {mark && <p>Selected location on page {mark.page}</p>}
              <label>Clause label (optional)<input value={label} onChange={e=>setLabel(e.target.value)}/></label>
              <label>Your private question<textarea required value={question} onChange={e=>setQuestion(e.target.value)}/></label>
              <button disabled={busy || !mark}>Send question</button>
              <button type="button" disabled={busy} onClick={()=>{setAsking(false);setMark(null)}}>Cancel</button>
            </form>:<button onClick={()=>{setMark(null);setConfirmation(crypto.randomUUID());setAsking(true)}}>Ask about a clause</button>}
            <button disabled={busy} onClick={()=>void run(refreshQuestions)}>Refresh discussion</button>
          </section>
          <div className="prepare-grid">
            <aside>
              <p>{progress.filled} of {progress.total} required answers filled</p>
              <button onClick={next}>Next required field</button>
              <label>
                Assigned field{" "}
                <select
                  value={selected}
                  onChange={(e) =>
                    choose(
                      doc.fields.find((f) => f.id === Number(e.target.value))!,
                    )
                  }
                >
                  {doc.fields.map((f, i) => (
                    <option key={f.id} value={f.id}>
                      {i + 1}. {f.field_type} · page {f.page_number}
                      {f.required ? " · required" : ""}
                    </option>
                  ))}
                </select>
              </label>
              {field && (
                <fieldset key={field.id} disabled={busy}>
                  <legend>
                    {field.field_type}
                    {field.required ? " (required)" : ""}
                  </legend>
                  {field.value_group_id && <p>Your answer appears in {doc.fields.filter(f => f.value_group_id === field.value_group_id).length} places.</p>}
                  {field.field_type === "signature" ? (
                    <SignatureInput
                      value={answers[answerKey(field)] || {}}
                      busy={busy}
                      onChange={(v) => update(field, v)}
                      upload={(method, file) =>
                        void run(() => upload(field, method, file))
                      }
                    />
                  ) : field.field_type === "checkbox" ? (
                    <label>
                      <input
                        type="checkbox"
                        checked={answers[answerKey(field)]?.checked || false}
                        onChange={(e) =>
                          update(field, { checked: e.target.checked })
                        }
                      />{" "}
                      Check this box
                    </label>
                  ) : (
                    <label>
                      {field.field_type}
                      <input
                        type={
                          ["email", "date"].includes(field.field_type)
                            ? field.field_type
                            : "text"
                        }
                        maxLength={2000}
                        value={answers[answerKey(field)]?.text || ""}
                        onChange={(e) =>
                          update(field, { text: e.target.value })
                        }
                      />
                    </label>
                  )}
                </fieldset>
              )}
            </aside>
            <section className="prepare-viewer">
              <Suspense fallback={<p>Loading PDF…</p>}>
                <PdfViewer
                  url="/api/signing/files/original"
                  session={session}
                  page={page}
                  onPage={setPage}
                  pages={doc.page_count}
                  overlay={(n) => (
                    <div className="field-overlay">
                      {asking && <MarkPage page={n} mark={mark} onMark={setMark}/>}
                      {!asking && mark?.page===n && <Highlight mark={mark}/>}
                      {doc.fields
                        .filter((f) => f.page_number === n)
                        .map((f) => (
                          <button
                            type="button"
                            key={f.id}
                            className={
                              "guest-box" +
                              (selected === f.id ? " selected" : "")
                            }
                            style={boxStyle(f)}
                            onClick={() => choose(f)}
                          >
                            {answers[answerKey(f)]?.text || f.field_type}
                            {f.required ? " *" : ""}
                          </button>
                        ))}
                    </div>
                  )}
                />
              </Suspense>
            </section>
          </div>
          <div className="layout-actions">
            <button
              disabled={busy || confirmDecline || discussion.paused || asking}
              onClick={() => void run(() => finish(false))}
            >
              Finish and sign
            </button>
            {confirmDecline ? (
              <>
                <p>Declining closes signing for everyone on this document.</p>
                <button
                  disabled={busy}
                  onClick={() => void run(() => finish(true))}
                >
                  Confirm decline
                </button>
                <button
                  disabled={busy}
                  onClick={() => setConfirmDecline(false)}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button disabled={busy} onClick={() => setConfirmDecline(true)}>
                Decline
              </button>
            )}
          </div>
        </>
      )}
      {state === "signed" && <p role="status">Your signature was recorded.</p>}
      {state === "declined" && <p role="status">You declined this document.</p>}
      {notice && ["code", "verified"].includes(state) && (
        <p role="status">{notice}</p>
      )}
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
