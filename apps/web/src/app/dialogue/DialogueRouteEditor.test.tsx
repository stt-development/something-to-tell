import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { DialogueDocument } from "../../dialogue/contracts";
import { appendRoute, DialogueRouteEditor, linkRoute } from "./DialogueRouteEditor";

const draft: DialogueDocument = {
  dialogue_version: 1, participants: ["a"], entry_element_id: "gate",
  elements: [
    { id: "gate", kind: "choice", prompt: "Stop", options: [
      { id: "leave", text: "Leave", condition: "", next_element_id: null },
      { id: "stay", text: "Stay", condition: "flags.wait", next_element_id: "gate" }
    ] }
  ]
};

it("retargets only the requested answer and ignores stale origins or destinations", () => {
  const next = linkRoute(draft, "stay", null);
  expect(next.elements[0]).toMatchObject({ options: [
    { id: "leave", next_element_id: null }, { id: "stay", condition: "flags.wait", next_element_id: null }
  ] });
  expect(linkRoute(draft, "leave", "deleted")).toBe(draft);
  expect(appendRoute(draft, "gone", "line", "No")).toBe(draft);
  expect(appendRoute(draft, "stay", "choice", " ")).toBe(draft);
});

it("creates and links a choice and line without modifying the original", () => {
  const next = appendRoute(draft, "leave", "line", "Stop");
  const more = appendRoute(next, "line-1", "choice", "Which way?");
  expect(more.elements).toMatchObject([
    { options: [{ next_element_id: "line-1" }, { next_element_id: "gate" }] },
    { text: "Stop", next_element_id: "choice-1" },
    { prompt: "Which way?" }
  ]);
  expect(draft.elements).toHaveLength(1);
});

it("cancels the provisional destination without modifying the draft", () => {
  const onChange = vi.fn(), onClose = vi.fn();
  render(<DialogueRouteEditor draft={draft} origin="leave" onChange={onChange} onClose={onClose} />);
  fireEvent.click(screen.getByRole("button", { name: "Add line" }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Not yet" } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(onChange).not.toHaveBeenCalled();
});

it("edits a map prompt and creates an answer without changing the saved choice", () => {
  const change = vi.fn();
  render(<DialogueRouteEditor draft={draft} origin="gate" onChange={change} onClose={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Prompt"), { target: { value: "Where?" } });
  expect(change.mock.calls[0]![0].elements[0].prompt).toBe("Where?");
  fireEvent.click(screen.getByRole("button", { name: "Add answer" }));
  expect(change.mock.calls[1]![0].elements[0].options).toHaveLength(3);
  expect(draft.elements[0]).toMatchObject({ prompt: "Stop" });
});
