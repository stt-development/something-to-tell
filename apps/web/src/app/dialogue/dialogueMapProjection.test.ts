import { expect, it } from "vitest";
import type { DialogueDocument, DialogueLineElement } from "../../dialogue/contracts";
import { projectDialogue } from "./dialogueMapProjection";

const line = (id: string, next: string | null = null): DialogueLineElement =>
  ({ id, next_element_id: next, text: id, kind: "line", speaker_node_id: "guard" });

const draft: DialogueDocument = {
  dialogue_version: 1, participants: ["guard"], entry_element_id: "start",
  elements: [
    line("second", "question"), line("start", "second"), line("isolated"),
    { id: "question", kind: "choice", prompt: "Which way?", options: [
      { id: "left", text: "Left", condition: "flags.open", next_element_id: "join" },
      { id: "right", text: "Right", condition: "", next_element_id: "join" }
    ] },
    line("join", "exit"), line("exit", "done"), line("done"),
    line("loop", "loop"), line("a", "b"), line("b", "a")
  ]
};

it("keeps precise identities through grouping, conditional answers, joins and outcome breaks", () => {
  const before = JSON.stringify(draft);
  const { groups, routes, byOwner } = projectDialogue(draft, new Set(["exit"]));
  expect(groups[0]?.items.map((item) => item.id)).toEqual(["start", "second"]);
  expect(byOwner.get("second")).toBe("start");
  expect(byOwner.get("right")).toBe("question");
  expect(byOwner.get("isolated")).toBe("isolated");
  expect(byOwner.get("done")).toBe("done");
  expect(routes.filter((edge) => edge.target === "join").map((edge) => edge.origin)).toEqual(["left", "right"]);
  expect(JSON.stringify(draft)).toBe(before);
});

it("retains closing links on detached loops and returns to the exact entry", () => {
  const { routes, byOwner } = projectDialogue({ ...draft, entry_element_id: "second" }, new Set());
  expect(byOwner.get("second")).toBe("second");
  expect(routes).toContainEqual({ source: "loop", origin: "loop", target: "loop" });
  expect(routes).toContainEqual({ source: "b", origin: "b", target: "a" });
  expect(routes).toContainEqual({ source: "a", origin: "a", target: "b" });
});

it("projects long localized conversations iteratively without losing exact selection", () => {
  const elements = Array.from({ length: 5000 }, (_, i) => ({
    ...line(String(i), i === 4999 ? null : String(i + 1)), text: "Длинная реплика у ворот ".repeat(20)
  }));
  const projection = projectDialogue({ ...draft, elements, entry_element_id: "0" }, new Set());
  expect(projection.groups).toHaveLength(1000);
  expect(projection.byOwner.get("4999")).toBe("4995");
});

it("keeps every line and its connector visible outside compact mode", () => {
  const projection = projectDialogue(draft, new Set(), false);
  expect(projection.groups).toHaveLength(draft.elements.length);
  expect(projection.routes).toContainEqual({ source: "start", origin: "start", target: "second" });
});
