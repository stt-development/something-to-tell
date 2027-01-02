import type { SkillBonus, SystemDefinition, SystemFormula, SystemLabels } from "@something-to-tell/contracts/game-system";
import { labels, missingField, validAmount } from "./definitionFields";

type Skill = Extract<SystemDefinition, { kind: "skill" }>;
export type BonusDraft = Omit<SkillBonus, "amount"> & { amount: string };
export type SkillDraft = {
  id: string;
  name: SystemLabels;
  fieldId: string;
  mode: "raw" | "modifier" | "custom";
  custom?: SystemFormula;
  linked?: { fieldId: string; enabled: boolean };
  bonuses: BonusDraft[];
};

export const exampleSkills: SkillDraft[] = [
  { id: "s1", name: { en: "Persuasion", ru: "Убеждение" }, fieldId: "a2", mode: "modifier",
    bonuses: [{ id: "p1", name: { en: "Proficiency", ru: "Владение" }, amount: "2", enabled: true }] },
  { id: "s2", name: { en: "Stealth", ru: "Скрытность" }, fieldId: "a1", mode: "modifier", bonuses: [] }
];

export function newSkill(fieldId: string, custom?: SystemFormula): SkillDraft {
  return { id: crypto.randomUUID(), name: { en: "", ru: "" }, fieldId,
    mode: custom ? "custom" : "raw", custom, bonuses: [] };
}

export function newBonus(): BonusDraft {
  return { id: crypto.randomUUID(), name: { en: "", ru: "" }, amount: "0", enabled: true };
}

// The d20 shortcut emits ordinary v1 data, not a second calculation engine.
function foundation(skill: SkillDraft): SystemFormula {
  if (skill.mode === "custom" && skill.custom) return skill.custom;
  const field = { kind: "field", field_id: skill.fieldId } as const;
  if (skill.mode === "raw") return field;
  return { kind: "unary", op: "floor", operand: {
    kind: "binary", op: "divide", right: { kind: "constant", value: 2 },
    left: { kind: "binary", op: "subtract", left: field, right: { kind: "constant", value: 10 } }
  } };
}

// A zero multiplier retains the selected attribute when the bonus is off.
export function baseFormula(skill: SkillDraft): SystemFormula {
  const left = foundation(skill);
  if (!skill.linked) return left;
  return { kind: "binary", op: "add", left, right: {
    kind: "binary", op: "multiply", left: { kind: "field", field_id: skill.linked.fieldId },
    right: { kind: "constant", value: Number(skill.linked.enabled) }
  } };
}

export function missingBase(skill: SkillDraft, fields: ReadonlySet<string>) {
  return (skill.mode === "custom" && !skill.custom) || missingField(baseFormula(skill), fields);
}

export function toSkill(skill: SkillDraft, language: keyof SystemLabels, fields: ReadonlySet<string>): Skill | null {
  if (!skill.name[language].trim() || missingBase(skill, fields) ||
      skill.bonuses.some(b => !b.name[language].trim() || !validAmount(b.amount))) return null;
  return { kind: "skill", id: skill.id, name: labels(skill.name), formula: baseFormula(skill),
    bonuses: skill.bonuses.map(b => ({ ...b, name: labels(b.name), amount: +b.amount })) };
}
