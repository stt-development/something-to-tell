import { describe, expect, it } from "vitest";
import { example, finishDraft, moveField, newField, startDraft, validateFields } from "./draft";

describe("attribute drafts", () => {
  it("supports a new system with one label and any number of fields within v1", () => {
    const blank = startDraft(undefined, "ru");
    expect(finishDraft(blank)).toBeNull();
    const draft = { ...blank, name: { en: "", ru: "Город" } };
    expect(finishDraft(draft)?.definitions).toEqual([]);
    const charisma = newField();
    draft.definitions.push({ ...charisma, name: { en: "", ru: "Харизма" }, abbreviation: " CHA " });
    expect(finishDraft(draft)?.definitions[0]).toMatchObject({
      id: charisma.id, name: { en: "Харизма", ru: "Харизма" }, abbreviation: "CHA", default: 10
    });
  });

  it("keeps language controls out of the contract and validates the visible primary name", () => {
    const draft = startDraft(example, "ru");
    expect(draft.bilingual).toBe(false);
    const result = finishDraft({ ...draft, bilingual: true });
    expect(result).not.toHaveProperty("language");
    expect(result).not.toHaveProperty("bilingual");
    expect(result?.definitions.filter(item => item.kind === "attribute")).toEqual(example.definitions);
    draft.definitions[0] = { ...draft.definitions[0]!, name: { en: "Agility", ru: "" } };
    expect(finishDraft(draft)).toBeNull();
    expect(finishDraft({ ...draft, language: "en" })).not.toBeNull();
  });

  it("keeps local IDs on copy, rename and reorder, not the source identity", () => {
    const copy = startDraft(example);
    expect(copy.system_id).not.toBe(example.system_id);
    expect(copy.revision_id).not.toBe(example.revision_id);
    expect(copy.origin).toEqual({ system_id: example.system_id, revision_id: example.revision_id });
    const moved = moveField(copy, 1, -1);
    const first = moved.definitions[0]!;
    moved.definitions[0] = { ...first, name: { ...first.name, en: "Charm" } };
    expect(finishDraft(moved)?.definitions[0]?.id).toBe(example.definitions[1]?.id);
    expect(example.definitions[1]?.name.en).toBe("Charisma");
    expect(copy.definitions[0]?.name.en).toBe("Agility");
    expect(moveField(moved, 0, -1)).toBe(moved);
  });

  it("marks both conflicting abbreviations and refuses incomplete fields", () => {
    const draft = startDraft(example);
    draft.definitions[1] = { ...draft.definitions[1]!, abbreviation: " agi " };
    expect(validateFields(draft.definitions).map(row => row.abbreviation)).toEqual([
      "gameSystem.abbreviation", "gameSystem.abbreviation", undefined
    ]);
    expect(finishDraft(draft)).toBeNull();
    expect(validateFields([newField()])[0]).toMatchObject({
      name: "builder.required", abbreviation: "builder.required"
    });
  });

  it.each([
    ["minimum", "21", "maximum"], ["default", "21", "default"],
    ["default", "0", "default"], ["default", "1.5", "default"],
    ["minimum", "-2147483649", "minimum"], ["maximum", "2147483648", "maximum"],
    ["default", "", "default"]
  ] as const)("rejects %s=%s at %s", (key, value, target) => {
    const draft = startDraft(example);
    draft.definitions[0]![key] = value;
    expect(validateFields(draft.definitions)[0]?.[target]).toBeTruthy();
    expect(finishDraft(draft)).toBeNull();
  });
});
