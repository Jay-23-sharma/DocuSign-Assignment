import type { Field } from "../prepare/types";

export type Assigned = Field & { id: number };
export type Answer = {
  text?: string;
  checked?: boolean;
  method?: string;
  reference?: string;
};
export type DraftAnswers = Record<string, Answer>;

export function answerKey(f: Assigned) {
  return f.value_group_id ? "group:" + f.value_group_id : "field:" + f.id;
}

export function requiredProgress(fields: Assigned[], answers: DraftAnswers) {
  const required = new Map<string, Assigned>();
  for (const f of fields) {
    const key = answerKey(f);
    if (f.required && !required.has(key)) required.set(key, f);
  }
  const missing = [...required].filter(([key]) => {
    const answer = answers[key];
    return !(answer?.text?.trim() || answer?.checked || answer?.reference);
  });
  return { total: required.size, filled: required.size - missing.length, next: missing[0]?.[1] };
}

export function submission(fields: Assigned[], answers: DraftAnswers) {
  return fields.flatMap(f => {
    const a = answers[answerKey(f)];
    return a && (a.checked !== undefined || a.text?.trim() || a.reference)
      ? [{ ...a, id: f.id }] : [];
  });
}
