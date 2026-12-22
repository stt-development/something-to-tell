import { expect, it } from "vitest";
import { requirementLabel } from "./RuleSource";

const names = new Map([["book","Ledger"],["mara","Mara"],["gate","Gate"]]);

it("describes referenced story objects without interpreting truth",()=>{
  expect(requirementLabel('items.book.holder.node_id == "mara"',names)).toBe("Mara must hold Ledger");
  expect(requirementLabel("inventory.book",names)).toBe("In inventory: Ledger");
  expect(requirementLabel('quests.gate.status == "completed"',names)).toBe("Gate: Completed");
  expect(requirementLabel("flags.permit == false",names)).toBe("“permit” must be off");
});

it("does not partially rewrite unfamiliar expressions",()=>{
  const text = 'some_function("flags.permit")';
  expect(requirementLabel(text,names)).toBe(text);
});
