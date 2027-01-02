import { expect, it } from "vitest";
import { example, finishDraft, startDraft } from "./draft";
import { newResource, toResource } from "./resources";

it("keeps a named event and calculated cap without sample state", () => {
  const draft = startDraft(example);
  const defs = finishDraft(draft)?.definitions.filter(item => item.kind === "resource");
  expect(defs?.[0]).toMatchObject({
    minimum: 0, initial: 80, maximum: { kind: "constant", value: 100 },
    recovery_event: { id: "shrine", name: { en: "Visit the shrine" } }
  });
  expect(defs?.[1]).toMatchObject({ initial: 40, maximum: { op: "multiply",
    left: { field_id: "a3" }, right: { value: 5 } } });
  expect(defs?.[0]).not.toHaveProperty("current");
  draft.definitions.pop();
  expect(finishDraft(draft)).toBeNull();
});

it("validates static bounds and event labels without coercing numbers", () => {
  const row = { ...newResource(), name: { en: "Reserve", ru: "" } };
  const ids = new Set<string>();
  expect(toResource(row, "en", ids)?.initial).toBe(0);
  for (const patch of [{ minimum: "1" }, { initial: "" }, { maximum: "-1" }, { minimum: "0.5" },
    { recovery: { id: "x", name: { en: "", ru: "Храм" } } }]) {
    expect(toResource({ ...row, ...patch }, "en", ids)).toBeNull();
  }
});
