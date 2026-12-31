import { expect, it } from "vitest";
import { example, finishDraft, startDraft } from "./draft";
import { editTemplate, forkDraft, libraryRequest } from "./library";

it("round-trips the complete authored example without scratch state", () => {
  const draft = startDraft(example, "ru");
  draft.bilingual = true;
  draft.expression = ["incomplete"];
  draft.checks[0]!.success = "18, 19";
  draft.skills[1]!.mode = "custom";
  draft.skills[1]!.custom = { kind: "constant", value: -7 };
  const entry = libraryRequest(draft, false)!;
  expect(entry.action).toBe("create");
  expect(entry.system).not.toHaveProperty("expression");
  const restored = editTemplate(entry);
  expect(restored).toMatchObject({ language: "ru", bilingual: true, owner: "library" });
  expect(restored.skills[0]?.mode).toBe("modifier");
  expect(restored.skills[1]?.mode).toBe("custom");
  expect(finishDraft(restored)).toEqual(entry.system);
  expect(libraryRequest(restored, false)?.action).toBe("revise");
  expect(libraryRequest(restored, true)?.action).toBe("copy");
});

it("separates library, duplicate and project identities without renumbering children", () => {
  const source = editTemplate(libraryRequest(startDraft(example), false)!);
  const copy = forkDraft(source);
  const project = forkDraft(source, true);
  expect(new Set([source, copy, project].map(item => item.system_id)).size).toBe(3);
  expect(project.origin).toEqual({ system_id: source.system_id, revision_id: source.revision_id });
  expect(libraryRequest(copy, false)?.action).toBe("create");
  expect(libraryRequest(project, false)?.action).toBe("copy");
  expect(finishDraft(project)?.definitions).toEqual(finishDraft(source)?.definitions);
  project.dice.pop();
  expect(finishDraft(project)).toBeNull();
  expect(finishDraft(source)).not.toBeNull();
});

it("does not flatten unsupported definitions when reopening", () => {
  const entry = libraryRequest(startDraft(example), false)!;
  expect(() => editTemplate({ ...entry, system: { ...entry.system, definitions: [
    { id: "x", name: example.name, kind: "derived", formula: { kind: "constant", value: 1 } }
  ] } })).toThrow();
});
