import type { SystemDefinition, SystemFormula, SystemLabels } from "@something-to-tell/contracts/game-system";
import { labels, missingField, validAmount } from "./definitionFields";

type Resource = Extract<SystemDefinition, { kind: "resource" }>;
export type ResourceDraft = {
  id: string;
  name: SystemLabels;
  minimum: string;
  initial: string;
  maximum: string;
  formula?: SystemFormula;
  recovery?: { id: string; name: SystemLabels };
};

export const exampleResources: ResourceDraft[] = [
  { id: "r1", name: { en: "Sanity", ru: "Рассудок" }, minimum: "0", initial: "80", maximum: "100",
    recovery: { id: "shrine", name: { en: "Visit the shrine", ru: "Посещение святилища" } } },
  { id: "r2", name: { en: "Mana", ru: "Мана" }, minimum: "0", initial: "40", maximum: "50",
    formula: { kind: "binary", op: "multiply", left: { kind: "field", field_id: "a3" },
      right: { kind: "constant", value: 5 } } }
];

export function newResource(formula?: SystemFormula): ResourceDraft {
  return { id: crypto.randomUUID(), name: { en: "", ru: "" }, minimum: "0", initial: "0", maximum: "100", formula };
}

// No live counter or sample input is ever serialized into the system definition.
export function toResource(row: ResourceDraft, language: keyof SystemLabels, fields: ReadonlySet<string>): Resource | null {
  if (!row.name[language].trim() || !validAmount(row.minimum) || !validAmount(row.initial) ||
      +row.initial < +row.minimum || (row.recovery && !row.recovery.name[language].trim())) return null;
  if (row.formula ? missingField(row.formula, fields) :
    !validAmount(row.maximum) || +row.initial > +row.maximum) return null;
  return { kind: "resource", id: row.id, name: labels(row.name), minimum: +row.minimum,
    initial: +row.initial, maximum: row.formula ?? { kind: "constant", value: +row.maximum },
    ...(row.recovery && { recovery_event: { id: row.recovery.id, name: labels(row.recovery.name) } }) };
}
