import { expect, it } from "vitest";
import { example, finishDraft, startDraft } from "./draft";
import { missingBase, newBonus, newSkill, toSkill } from "./skills";
import { validAmount } from "./definitionFields";

it("copies independent bonus sources and uses stable field references", () => {
  const draft = startDraft(example);
  const skill = draft.skills[0]!;
  skill.bonuses[0] = { ...skill.bonuses[0]!, enabled: false };
  draft.definitions[1] = { ...draft.definitions[1]!, abbreviation: "CHR" };
  const copied = finishDraft(draft)?.definitions.find(field => field.id === skill.id);
  expect(copied).toMatchObject({
    kind: "skill", bonuses: [{ enabled: false, amount: 2 }],
    formula: { op: "floor", operand: { op: "divide", left: { left: { field_id: "a2" } } } }
  });
  expect(startDraft(example).skills[0]?.bonuses[0]?.enabled).toBe(true);
});

it("keeps a broken formula for repair and rejects the dependent skill", () => {
  const skill = newSkill("agi", { kind: "binary", op: "add",
    left: { kind: "field", field_id: "cha" }, right: { kind: "constant", value: 1 } });
  skill.name = { en: "Trade", ru: "" };
  expect(missingBase(skill, new Set(["agi"]))).toBe(true);
  expect(toSkill(skill, "en", new Set(["agi"]))).toBeNull();
  expect(toSkill(skill, "en", new Set(["cha"]))?.formula).toEqual(skill.custom);
});

it("validates signed amounts without coercing empty input to zero", () => {
  const skill = newSkill("agi");
  skill.name = { en: "Trade", ru: "" };
  const ids = new Set(["agi"]);
  skill.bonuses = [{ ...newBonus(), name: { en: "Fatigue", ru: "" }, amount: "" }];
  expect(toSkill(skill, "en", ids)).toBeNull();
  skill.bonuses[0]!.amount = "-3";
  expect(toSkill(skill, "en", ids)).toMatchObject({
    formula: { kind: "field", field_id: "agi" }, bonuses: [{ amount: -3, enabled: true }]
  });
  for (const value of ["1.5", "1e2", "2147483648", "-2147483649"]) expect(validAmount(value)).toBe(false);
});
