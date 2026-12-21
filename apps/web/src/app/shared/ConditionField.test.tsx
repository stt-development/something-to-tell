import { projectFlags } from "../../narrative-state/projectFlags";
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

it("includes disabled initial flags and clear-only effects, deduplicated and sorted", () => {
  const effect = { effect_version: 1, project_id: "p", repeat_policy: "once", explanation: "test" } as const;
  expect(projectFlags(null)).toEqual([]);
  expect(projectFlags({
    project_id: "p", bindings: [], integrity: { project_id: "p", facts: [] },
    initial_states: [{ id: "s", project_id: "p", state_version: 1, flow_id: "f", flags: { permit: false, pass: true },
      item_custody: [], quest_statuses: {}, created_at: "", updated_at: "" }],
    effects: [
      { ...effect, id: "1", operation: "clear_flag", payload: { flag: "alert" } },
      { ...effect, id: "2", operation: "set_flag", payload: { flag: "pass" } }
    ]
  })).toEqual(["alert", "pass", "permit"]);
});

it("changes only the selected grouped operand and keeps authoring separate from flag tests", () => {
  const change = vi.fn();
  render(<ConditionSource.Provider value={{ preview: undefined, nodes: [], flags: ["permit","alert"] }}>
    <ConditionBuilder value="" onChange={change}/>
  </ConditionSource.Provider>);
  fireEvent.change(screen.getByLabelText("Choose a project flag"), { target: { value: "permit" } });
  fireEvent.click(screen.getByRole("button", { name: "Add condition" }));
  fireEvent.change(screen.getAllByLabelText("Choose a project flag")[1]!, { target: { value: "alert" } });
  fireEvent.change(screen.getAllByLabelText("Check")[1]!, { target: { value: "off" } });
  expect(screen.getByRole("checkbox", { name: "permit" })).not.toBeChecked();
  expect(screen.queryByText(/flags\.permit/)).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Expression"}));
  expect(screen.getByRole("textbox",{name:"Expression"})).toHaveValue("(flags.permit and flags.alert == false)");
  fireEvent.click(screen.getByRole("button",{name:"Visual"}));
  expect(screen.getAllByLabelText("Check")[1]).toHaveValue("off");
  expect(change).not.toHaveBeenCalled();
});
