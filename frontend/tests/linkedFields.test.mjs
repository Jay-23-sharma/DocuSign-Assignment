import test from "node:test";
import assert from "node:assert/strict";
import { detachPlacement } from "../src/features/prepare/linkedFields.ts";

test("unlinking and deleting affect only one location and dissolve singletons", () => {
  const boxes = [1,3,6].map(page => ({ key:String(page), page_number:page, value_group_id:"lease" }));
  const unrelated = { key:"other", value_group_id:null };
  const all = [...boxes, unrelated];
  const unlinked = detachPlacement(all, boxes[1], false);
  assert.deepEqual(unlinked.map(b => b.value_group_id), ["lease",null,"lease",null]);
  assert.equal(unlinked[1].page_number,3);
  const removed = detachPlacement(unlinked, boxes[0], true);
  assert.deepEqual(removed.map(b => b.key), ["3","6","other"]);
  assert.ok(removed.every(b => b.value_group_id === null));
  assert.equal(removed[2], unrelated);
});

import { answerKey, requiredProgress, submission } from "../src/features/signing/answers.ts";

test("shared progress, clearing and expansion use one logical answer; independent names stay distinct", () => {
  const fields = [1,2,3,4,5].map(id => ({id, required:true, field_type:"name", value_group_id:id <= 3 ? "shared" : null}));
  const answers = {};
  for (const [index,text] of [[0,"Ravi K."],[1,"Ravi Kumar"],[3,"Other"],[4,"Another"]]) {
    answers[answerKey(fields[index])] = {text};
  }
  assert.deepEqual(requiredProgress(fields,answers),{filled:3,total:3,next:undefined});
  assert.deepEqual(submission(fields,answers).map(a => [a.id,a.text]),[[1,"Ravi Kumar"],[2,"Ravi Kumar"],[3,"Ravi Kumar"],[4,"Other"],[5,"Another"]]);
  answers[answerKey(fields[2])] = {text:""};
  assert.deepEqual(requiredProgress(fields,answers),{filled:2,total:3,next:fields[0]});
  assert.equal(submission(fields,answers).length,2);
});
