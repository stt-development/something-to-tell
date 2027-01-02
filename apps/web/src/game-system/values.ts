import type { SystemLabels } from "@something-to-tell/contracts/game-system";

// Shared by rule drafts and independent GM rolls.
export function validAmount(amount: string) {
  return /^-?\d+$/.test(amount) && +amount >= -(2 ** 31) && +amount < 2 ** 31;
}

export function labels({ en, ru }: SystemLabels) {
  return { en: en.trim() || ru.trim(), ru: ru.trim() || en.trim() };
}
