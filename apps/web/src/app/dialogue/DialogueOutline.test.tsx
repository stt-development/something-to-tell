import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { DialogueDocument } from "../../dialogue/contracts";
import { DialogueOutline, dialogueOutline } from "./DialogueOutline";

// Both successful answers rejoin; the detached exchange loops back to itself.
const gate: DialogueDocument = {
  dialogue_version: 1, entry_element_id: "gate", participants: ["guard"],
  elements: [
    { id: "gate", kind: "choice", prompt: "Your business?", options: [
      { id: "permit", text: "Show permit", condition: "flags.permit", next_element_id: "pass" },
      { id: "convince", text: "Persuade", condition: "", next_element_id: "pass" },
      { id: "leave", text: "Walk away", condition: "", next_element_id: null }
    ] },
    { id: "pass", kind: "line", text: "Go ahead", speaker_node_id: "guard", next_element_id: null },
    { id: "cycle", kind: "line", text: "Wait", speaker_node_id: "guard", next_element_id: "cycle" }
  ]
};

it("terminates loops with jump links and flags disconnected conversations", () => {
  const rows = dialogueOutline(gate);
  expect(rows.filter((row) => row.kind === "jump").map((row) => row.target)).toEqual(["pass", "cycle"]);
  expect(rows.filter((row) => row.detached).map((row) => row.kind)).toEqual(["line", "jump"]);
  expect(dialogueOutline({ ...gate, entry_element_id: null }).every((row) => row.detached)).toBe(true);
});

it("previews each answer without selecting a player default or rewriting the draft", () => {
  const before = JSON.stringify(gate);
  const onSelect = vi.fn();
  const view = render(<DialogueOutline draft={gate} selected={null} onSelect={onSelect} />);
  for (const [label, id, target] of [
    ["Show permit", "permit", "pass"], ["Persuade", "convince", "pass"], ["Walk away", "leave", "leave"]
  ] as const) {
    fireEvent.click(screen.getByRole("button", { name: label }));
    expect(onSelect).toHaveBeenLastCalledWith(id, target);
    view.rerender(<DialogueOutline draft={gate} selected={id} onSelect={onSelect} />);
    expect(screen.getByText(target === "pass" ? "Next: Go ahead" : "Next: End conversation")).toBeVisible();
  }
  expect(JSON.stringify(gate)).toBe(before);
});
