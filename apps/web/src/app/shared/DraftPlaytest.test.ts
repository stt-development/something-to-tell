import { guardLabel, trialRules } from "./trialPresentation";
import { expect, it } from "vitest";
import { trialEntries } from "./DraftPlaytest";

it("starts at the owner of the selected answer without changing the entry", () => {
  const draft = { dialogue_version: 1 as const, participants: ["a"], entry_element_id: "one", elements: [
    { kind: "line" as const, id: "one", text: "Hello", speaker_node_id: "a", next_element_id: "two" },
    { kind: "choice" as const, id: "two", prompt: "Next?", options: [
      { id: "reply", condition: "", text: "Yes", next_element_id: null }
    ] }
  ] };
  expect(trialEntries(draft, "reply").start).toBe("two");
  expect(trialEntries(draft, "missing").start).toBe("one");
});

it("suggests actual guard flags once, not quoted strings or tags", () => {
  const { flags } = trialRules({ quest_version: 1, entry_stage_id: "s", quest_giver_node_id: null,
    objective: "Enter", prerequisite_node_ids: [], reward_node_ids: [], stages: [
      { id: "s", title: "Gate", description: "", branches: [{ id: "b", label: "Pass",
        condition: 'flags.pass and (flags.pass or "flags.other" in dialogue.gate.choices)', target_stage_id: null }] }
    ] });
  expect(flags).toEqual(["pass"]);
  expect(guardLabel('items.book.holder.node_id == "hero"', new Map([["book", "Ledger"], ["hero", "Mara"]]))).toContain("Mara");
});
