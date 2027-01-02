import type { SystemDefinition, SystemLabels } from "@something-to-tell/contracts/game-system";
import { labels, validAmount } from "./definitionFields";
import type { DiceDraft } from "./dice";

type Check = Extract<SystemDefinition, { kind: "check" }>;
export type CheckDraft = {
  id: string; name: SystemLabels; dice: string; valueField: string; value: string;
  comparison: Check["comparison"]; targetField: string; target: string;
  success: string; failure: string;
};
type Sources = { language: keyof SystemLabels; dice: DiceDraft[];
  definitions: {id: string}[]; resources: {id: string}[]; skills: {id: string}[] };

const defaults: CheckDraft = {
  id: "", name: { en: "", ru: "" }, dice: "", valueField: "", value: "0", comparison: ">=",
  targetField: "", target: "15", success: "", failure: ""
};

export function newCheck(): CheckDraft {
  return { ...defaults, id: crypto.randomUUID() };
}

export const exampleChecks: CheckDraft[] = [
  { ...defaults, id: "c1", name: { en: "Convince the guard", ru: "Убедить стражника" }, dice: "d3", valueField: "s1" },
  { ...defaults, id: "c2", name: { en: "Stay calm", ru: "Сохранить спокойствие" }, dice: "d4", comparison: "<=", targetField: "r1" },
  { ...defaults, id: "c3", name: { en: "Lucky escape", ru: "Удачный побег" }, dice: "d2", target: "10" },
  { ...defaults, id: "c4", name: { en: "Balance", ru: "Равновесие" }, valueField: "a1" }
];

export function singleFace(pool?: DiceDraft) {
  return pool && (pool.mode !== "sum" || pool.count === 1);
}

// Zero-based indices belong to roll records, never to authored face overrides.
export function overrides(row: CheckDraft, pool?: DiceDraft) {
  const parse = (text: string) => text.trim() ? text.trim().split(/[,;\s]+/).map(s => /^\d+$/.test(s) ? +s : NaN) : [];
  const success_faces = parse(row.success), failure_faces = parse(row.failure);
  const all = [...success_faces, ...failure_faces];
  if (all.length && (!pool || !singleFace(pool) || new Set(all).size !== all.length ||
      all.some(n => !(n >= 1 && n <= pool.sides)))) return null;
  return { success_faces, failure_faces };
}

export function toCheck(row: CheckDraft, draft: Sources): Check | null {
  const pool = draft.dice.find(d => d.id === row.dice);
  const rules = overrides(row, pool);
  if (!rules || (row.dice && !pool) || !row.name[draft.language].trim()) return null;
  const fields = [...draft.definitions, ...draft.skills, ...draft.resources];
  const expression = (id: string, value: string) => id
    ? fields.some(field => field.id === id) ? { kind: "field", field_id: id } as const : null
    : validAmount(value) ? { kind: "constant", value: +value } as const : null;
  const value = expression(row.valueField, row.value);
  const target = row.targetField === "$caller" ? "caller" : expression(row.targetField, row.target);
  if (!value || !target) return null;
  return { kind: "check", id: row.id, name: labels(row.name), dice_id: row.dice || null,
    comparison: row.comparison, value, target, ...rules };
}

/** Keep rare but possible outcomes distinct from impossible or certain results. */
export function chance(favorable: string, possible: string) {
  if (favorable === "0") return "0%";
  if (favorable === possible) return "100%";
  const percent = Number((Number(favorable) / Number(possible) * 100).toFixed(2));
  return percent === 0 ? "<0.01%" : percent === 100 ? ">99.99%" : percent + "%";
}
