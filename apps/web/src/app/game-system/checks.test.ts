import { expect, it } from "vitest";
import { chance, overrides, toCheck } from "./checks";
import { example, finishDraft, startDraft } from "./draft";

it("keeps check references by ID, never by order or label", () => {
  const draft = startDraft(example);
  draft.skills.reverse();
  draft.dice.reverse();
  expect(toCheck(draft.checks[0]!, draft)).toMatchObject({
    dice_id: "d3", value: { kind: "field", field_id: "s1" }, target: { kind: "constant", value: 15 }
  });
  draft.skills.pop();
  expect(finishDraft(draft)).toBeNull();
});

it("rejects orphaned pools and missing resource targets", () => {
  const draft = startDraft(example);
  const check = draft.checks[1]!;
  expect(toCheck(check, { ...draft, dice: [] })).toBeNull();
  expect(toCheck(check, { ...draft, resources: [] })).toBeNull();
  expect(toCheck({ ...check, targetField: "$caller" }, draft)?.target).toBe("caller");
});

it("supports only distinct raw faces on a single kept die", () => {
  const draft = startDraft(example);
  const row = { ...draft.checks[0]!, success: "19, 20", failure: "1" };
  expect(overrides(row, draft.dice[0])).toEqual({ success_faces: [19, 20], failure_faces: [1] });
  expect(overrides(row, draft.dice[1])).toBeNull();
  for (const failure of ["0", "21", "1.5", "1 1", "19", "1e1"]) {
    expect(overrides({ ...row, failure }, draft.dice[0])).toBeNull();
  }
});

it("never displays a rounded rare event as impossible or certain", () => {
  expect(chance("0", "20")).toBe("0%");
  expect(chance("6", "36")).toBe("16.67%");
  expect(chance("1", "1" + "0".repeat(40))).toBe("<0.01%");
  expect(chance("9".repeat(40), "1" + "0".repeat(40))).toBe(">99.99%");
  expect(chance("20", "20")).toBe("100%");
});
