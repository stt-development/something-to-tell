import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ConditionBuilder, ConditionSource } from "./ConditionField";
import { expressionFor, suggestOperands, temporaryState } from "./conditionDraft";

it("preserves nested precedence and the direction of membership tests", () => {
  expect(expressionFor({ kind: "and", children: [
    { kind: "operand", operator: "", path: "flags.open", literal: "" },
    { kind: "or", children: [
      { kind: "operand", operator: "not in", path: "dialogue.gate.choices", literal: '"walk"' },
      { kind: "operand", operator: "!=", path: "quests.pass.status", literal: '"inactive"' }
    ] }
  ] })).toBe('(flags.open and ("walk" not in dialogue.gate.choices or quests.pass.status != "inactive"))');
});

it("constructs an independent state and looks up operands by node title", () => {
  const values = new Map([["flags.permit", "true"], ["inventory.key", "true"], ["visited.gate", "true"],
    ["quests.gate.status", "completed"], ["dialogue.guard.choices", "accept,leave"],
    ["items.key.holder.kind", "character"], ["items.key.holder.node_id", "guard"]]);
  expect(temporaryState(values)).toMatchObject({
    flags: { permit: true }, inventory_node_ids: ["key"], visited_node_ids: ["gate"],
    item_holders: { key: { kind: "character", node_id: "guard" } }, quest_states: { gate: "completed" },
    dialogue_choice_ids: { guard: ["accept", "leave"] }
  });
  expect(temporaryState(new Map()).inventory_node_ids).toEqual([]);
  expect(suggestOperands([{ id: "key", position: { x: 0, y: 0 }, data: {
    title: "Gate key", kind: "Item", summary: "", label: "Key", tags: []
  } }]).get("inventory.key")).toBe("Gate key");
});

it("does not apply an unavailable preview or rewrite the raw condition", async () => {
  const change = vi.fn();
  const preview = vi.fn().mockRejectedValue(new Error("offline"));
  render(<ConditionSource.Provider value={{ preview, nodes: [] }}>
    <ConditionBuilder value="  ledger_verified " onChange={change} />
  </ConditionSource.Provider>);
  expect(await screen.findByText(/Preview unavailable/)).toBeVisible();
  expect(preview.mock.calls[0]?.[0].condition.expression).toBe("  ledger_verified ");
  fireEvent.click(screen.getByRole("button", { name: "Apply condition" }));
  expect(change).not.toHaveBeenCalled();
});
