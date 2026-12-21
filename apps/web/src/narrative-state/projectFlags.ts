import type { NarrativeStateSnapshot } from "./contracts";

/** An unset flag is still a valid authoring choice. Never use temporary playtest values. */
export function projectFlags(snapshot?: NarrativeStateSnapshot | null): string[] {
  const names = new Set<string>();
  for (const state of snapshot?.initial_states ?? []) {
    for (const name of Object.keys(state.flags)) names.add(name);
  }
  for (const effect of snapshot?.effects ?? []) {
    if (effect.operation === "set_flag" || effect.operation === "clear_flag") names.add(effect.payload.flag);
  }
  return [...names].sort();
}
