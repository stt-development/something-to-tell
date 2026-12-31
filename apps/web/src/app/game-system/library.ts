import type { GameTemplate, SystemFormula } from "@something-to-tell/contracts/game-system";
import { finishDraft, type Draft } from "./draft";
import { type SkillDraft } from "./skills";

/** Fork the aggregate, never its scoped member IDs. No live library reference. */
export function forkDraft(draft: Draft, project = false): Draft {
  const { parent_revision_id: _parent, ...copy } = structuredClone(draft);
  return { ...copy, owner: project ? "project" : undefined,
    system_id: crypto.randomUUID(), revision_id: crypto.randomUUID(),
    origin: { system_id: draft.system_id, revision_id: draft.revision_id } };
}

export function libraryRequest(draft: Draft, copy: boolean) {
  const system = finishDraft(draft);
  if (!system) return null;
  const action = copy || draft.owner === "project" ? "copy" : draft.owner === "library" ? "revise" : "create";
  return { system, action, language: draft.language, bilingual: draft.bilingual };
}

function operand(formula: SystemFormula) {
  if (formula.kind === "constant") return { id: "", amount: String(formula.value) };
  if (formula.kind === "field") return { id: formula.field_id, amount: "0" };
  throw new Error("Unsupported check expression");
}

// Match the shortcut by structure rather than property order in serialized JSON.
function skillBase(formula: SystemFormula): Pick<SkillDraft, "mode" | "fieldId" | "custom"> {
  if (formula.kind === "field") return { mode: "raw", fieldId: formula.field_id };
  if (formula.kind === "unary" && formula.op === "floor") {
    const div = formula.operand;
    if (div.kind === "binary" && div.op === "divide" && div.right.kind === "constant" && div.right.value === 2) {
      const sub = div.left;
      if (sub.kind === "binary" && sub.op === "subtract" && sub.left.kind === "field" &&
          sub.right.kind === "constant" && sub.right.value === 10)
        return { mode: "modifier", fieldId: sub.left.field_id };
    }
  }
  return { mode: "custom", fieldId: "", custom: formula };
}

// Recognize only the reversible shortcut, never a particular system or field ID.
function editableFormula(formula: SystemFormula) {
  if (formula.kind === "binary" && formula.op === "add") {
    const term = formula.right;
    const base = skillBase(formula.left);
    if (base.mode !== "custom" && term.kind === "binary" && term.op === "multiply" &&
        term.left.kind === "field" && term.right.kind === "constant" && [0, 1].includes(term.right.value))
      return { ...base, linked: { fieldId: term.left.field_id, enabled: term.right.value === 1 } };
  }
  return skillBase(formula);
}

/** Rebuild editable fields only. Fail closed on unsupported members instead of dropping rules. */
export function editTemplate({ system, language, bilingual }: GameTemplate): Draft {
  const { definitions, ...metadata } = system;
  const draft: Draft = { ...metadata, owner: "library", language, bilingual,
    definitions: [], skills: [], resources: [], dice: [], checks: [] };
  for (const item of definitions) {
    const { id, name } = item;
    switch (item.kind) {
      case "attribute":
        draft.definitions.push({ ...item, minimum: String(item.minimum), maximum: String(item.maximum),
          default: String(item.default) });
        break;
      case "skill":
        if (item.default_check_id) throw new Error("Unsupported skill binding");
        draft.skills.push({ id, name, ...editableFormula(item.formula),
          bonuses: (item.bonuses ?? []).map(b => ({ ...b, amount: String(b.amount) })) });
        break;
      case "resource":
        draft.resources.push({ id, name, initial: String(item.initial), minimum: String(item.minimum),
          recovery: item.recovery_event ?? undefined,
          ...(item.maximum.kind === "constant" ? { maximum: String(item.maximum.value) }
            : { maximum: item.initial.toString(), formula: item.maximum }) });
        break;
      case "dice":
        draft.dice.push({ ...item, bonus: String(item.bonus ?? 0) });
        break;
      case "check": {
        const value = operand(item.value);
        const target = item.target === "caller" ? { id: "$caller", amount: "15" } : operand(item.target);
        draft.checks.push({ id, name, dice: item.dice_id ?? "", comparison: item.comparison,
          valueField: value.id, value: value.amount, targetField: target.id, target: target.amount,
          success: (item.success_faces ?? []).join(", "), failure: (item.failure_faces ?? []).join(", ") });
        break;
      }
      default: throw new Error("Unsupported definition");
    }
  }
  if (!finishDraft(draft)) throw new Error("Unsupported template");
  return draft;
}
