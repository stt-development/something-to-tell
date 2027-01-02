import { expect, it } from "vitest";
import { example, finishDraft, startDraft } from "./draft";
import { newDice, toDice, validFace } from "./dice";

it("keeps the fixed bonus separate from physical inputs in the template", () => {
  const draft = startDraft(example, "ru");
  draft.dice[0]!.bonus = "-3";
  expect(finishDraft(draft)?.definitions.find(d => d.kind === "dice")).toEqual({
    ...example.dice![0], bonus: -3
  });
  expect(example.dice![0]!.bonus).toBe("3");
  draft.dice.push(newDice());
  expect(finishDraft(draft)).toBeNull();
});

it("validates the entire possible range before drawing", () => {
  const row = { ...newDice(), count: 20, name: { en: "Test", ru: "" } };
  expect(toDice({ ...row, count: 21 }, "en")).toBeNull();
  expect(toDice({ ...row, bonus: "" }, "en")).toBeNull();
  expect(toDice({ ...row, bonus: String(2 ** 31 - 21) }, "en")).toBeNull();
  expect(toDice({ ...row, mode: "highest", bonus: String(2 ** 31 - 21) }, "en")).not.toBeNull();
});

it("accepts d100 endpoints, not arithmetic or a zero face", () => {
  for (const value of ["", "00", "-1", "101", "1.5", "1+2", "1e2"]) expect(validFace(value, 100)).toBe(false);
  for (const value of ["1", "100"]) expect(validFace(value, 100)).toBe(true);
});
