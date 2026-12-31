import type { SystemDefinition, SystemLabels } from "@something-to-tell/contracts/game-system";
import { labels, validAmount } from "./values";

export type Dice = Extract<SystemDefinition, { kind: "dice" }>;
export type DiceDraft = Omit<Dice, "bonus"> & { bonus: string };
export const sides = [4, 6, 8, 10, 12, 20, 100] as const;

export function validBonus(row: DiceDraft) {
  return validAmount(row.bonus) && +row.bonus + row.sides * (row.mode === "sum" ? row.count : 1) < 2 ** 31;
}

export function toDice(row: DiceDraft, language: keyof SystemLabels): Dice | null {
  if (!row.name[language].trim() || !validBonus(row) || !Number.isInteger(row.count) ||
      row.count < 1 || row.count > 20 || !sides.includes(row.sides)) return null;
  return { ...row, name: labels(row.name), bonus: +row.bonus };
}

/** A physical roll is never a precomputed total or an expression. */
export function validFace(text: string, size: number) {
  return /^\d+$/.test(text) && +text >= 1 && +text <= size;
}
