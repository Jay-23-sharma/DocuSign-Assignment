import test from "node:test";
import assert from "node:assert/strict";
import {
  display,
  scheduleSearch,
  statusLabel,
} from "../src/features/documents/documentDisplay.ts";
import { nudgeBox } from "../src/components/pdf/fieldGeometry.ts";
const doc = {
  id: 1,
  owned: true,
  has_original: true,
  status: "viewed",
  recipient_count: 2,
  signed_count: 1,
  recipients: [
    { id: 1, name: "Ravi", status: "signed" },
    { id: 2, name: "Asha", status: "pending" },
  ],
};
test("summaries use the authorized perspective and actual outcome", () => {
  assert.equal(
    display(doc, false).progress,
    "1 of 2 signed · Waiting for Asha",
  );
  assert.match(
    display({ ...doc, recipient_count: 4 }, false).progress,
    /Waiting for 3 recipients/,
  );
  for (const status of [
    "completed",
    "signed",
    "expired",
    "superseded",
    "declined",
    "voided",
  ])
    assert.doesNotMatch(display({ ...doc, status }, false).progress, /Waiting/);
  assert.equal(statusLabel("signed"), "All signed · PDF pending");
  assert.equal(
    display({ ...doc, status: "completed" }, false).actions[0].download,
    true,
  );
  assert.deepEqual(display({ ...doc, status: "completed" }, true).actions, []);
  assert.equal(
    display({ ...doc, status: "draft" }, false).actions[0].text,
    "Continue preparing",
  );
  assert.equal(
    display({ ...doc, question: { id: 5, name: "Ravi" } }, false).actions[0]
      .href,
    "/documents/1?issue=5",
  );
  const inbox = display({ ...doc, addressed_to: [doc.recipients[1]] }, true);
  assert.equal(inbox.people.length, 1);
  assert.equal(inbox.titleURL, "/received/1/2");
});
test("a cancelled search cannot publish late results or failures", async () => {
  const seen = [];
  const stale = Promise.withResolvers(),
    start = Promise.withResolvers();
  const cancel = scheduleSearch(
    () => {
      start.resolve();
      return stale.promise;
    },
    0,
    (v) => seen.push(v),
    () => seen.push("error"),
  );
  await start.promise;
  cancel();
  await new Promise((resolve) =>
    scheduleSearch(
      async () => "current",
      0,
      (v) => {
        seen.push(v);
        resolve();
      },
      assert.fail,
    ),
  );
  stale.resolve("old");
  await Promise.resolve();
  assert.deepEqual(seen, ["current"]);
});
test("keyboard nudges preserve size, stay on the page, and ignore typing keys", () => {
  const b = { x: 0.899, y: 0, width: 0.1, height: 0.04 };
  assert.deepEqual(nudgeBox(b, "ArrowRight"), { ...b, x: 0.9 });
  assert.deepEqual(nudgeBox({ ...b, x: 0.9 }, "ArrowRight"), { ...b, x: 0.9 });
  assert.deepEqual(nudgeBox(b, "ArrowUp"), b);
  assert.deepEqual(nudgeBox(b, "ArrowDown"), { ...b, y: 0.001 });
  assert.equal(nudgeBox(b, "a"), null);
});
