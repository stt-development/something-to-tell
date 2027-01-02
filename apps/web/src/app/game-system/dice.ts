import type { DiceDraft } from "../../game-system/dice";
export { sides, toDice, validBonus, validFace, type Dice, type DiceDraft } from "../../game-system/dice";

export function newDice(): DiceDraft {
  return { id: crypto.randomUUID(), kind: "dice", name: { en: "", ru: "" },
    count: 1, sides: 20, mode: "sum", bonus: "0", manual_allowed: true };
}

// Fixed IDs make a copied example independent of the test-roll state.
export const exampleDice: DiceDraft[] = [
  { id: "d1", name: { en: "Advantage", ru: "Преимущество" }, kind: "dice",
    count: 2, sides: 20, mode: "highest", bonus: "3", manual_allowed: true },
  { id: "d2", name: { en: "Luck", ru: "Удача" }, kind: "dice",
    count: 2, sides: 6, mode: "sum", bonus: "0", manual_allowed: true },
  { id: "d3", name: { en: "Standard", ru: "Обычный" }, kind: "dice",
    count: 1, sides: 20, mode: "sum", bonus: "0", manual_allowed: true },
  { id: "d4", name: { en: "Percentile", ru: "Процентный" }, kind: "dice",
    count: 1, sides: 100, mode: "sum", bonus: "0", manual_allowed: true }
];

/** Only offer trial variants when the system defines both equivalent two-die pools. */
export function trialVariants(rows: DiceDraft[], base?: DiceDraft) {
  if (!base || base.count !== 1 || base.mode !== "sum") return;
  const pair = rows.filter(row => row.count === 2 && row.sides === base.sides &&
    row.manual_allowed === base.manual_allowed && +row.bonus === +base.bonus);
  const high = pair.find(row => row.mode === "highest");
  const low = pair.find(row => row.mode === "lowest");
  return high && low ? { high, low } : undefined;
}
