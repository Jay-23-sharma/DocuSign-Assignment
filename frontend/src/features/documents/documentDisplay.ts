export const label = (value: string) =>
  value.charAt(0).toUpperCase() + value.slice(1);
export const statusLabel = (status: string) =>
  status === "signed" ? "All signed · PDF pending" : label(status);
type Person = { id: number; name: string; status: string };
export type Summary = {
  id: number;
  title: string;
  version: number;
  status: string;
  owned: boolean;
  sender: string;
  created_at: string;
  signed_count: number;
  recipient_count: number;
  recipients?: Person[];
  addressed_to?: Person[];
  question?: { id: number; name: string };
  has_original: boolean;
  paused: boolean;
};
export function display(doc: Summary, received: boolean) {
  const owner = doc.owned && !received;
  const people = (owner ? doc.recipients : doc.addressed_to) ?? [];
  const open = ["sent", "viewed"].includes(doc.status);
  const pending = people.filter((p) =>
    ["pending", "viewed"].includes(p.status),
  );
  const count = doc.recipient_count - doc.signed_count;
  let progress =
    doc.status === "draft"
      ? ""
      : doc.signed_count + " of " + doc.recipient_count + " signed";
  if (open && doc.paused) progress += " · Signing paused";
  else if (open && count > 0)
    progress +=
      " · Waiting for " +
      (count === 1 && pending.length === 1
        ? pending[0].name
        : count + " recipient" + (count === 1 ? "" : "s"));
  const base = "/documents/" + doc.id;
  let actions: { text: string; href: string; download?: boolean }[] = [];
  if (owner) {
    if (doc.status === "draft" && doc.has_original)
      actions = [{ text: "Continue preparing", href: base + "/prepare" }];
    else if (doc.status === "completed")
      actions = [
        {
          text: "Download completed PDF",
          href: "/api" + base + "/files/completed?download=1",
          download: true,
        },
      ];
    else if (open && doc.question)
      actions = [
        {
          text: "Review " + doc.question.name + "’s question",
          href: base + "?issue=" + doc.question.id,
        },
      ];
  } else if (open) {
    actions = pending.map((p) => ({
      text: pending.length === 1 ? "Open signing area" : "Sign as " + p.name,
      href: "/received/" + doc.id + "/" + p.id,
    }));
  }
  return {
    people,
    progress,
    actions,
    titleURL: owner ? base : actions.length === 1 ? actions[0].href : undefined,
  };
}

// Ignore a result even when its transport finishes after cancellation.
export function scheduleSearch<T>(
  load: (signal: AbortSignal) => Promise<T>,
  delay: number,
  accept: (data: T) => void,
  fail: () => void,
) {
  const controller = new AbortController();
  async function run() {
    try {
      const value = await load(controller.signal);
      if (!controller.signal.aborted) accept(value);
    } catch {
      if (!controller.signal.aborted) fail();
    }
  }
  const timer = setTimeout(run, delay);
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}
