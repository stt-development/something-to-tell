import { expect, it } from "vitest";
import { example, startDraft } from "./draft";
import { bindText, reference, renderText, segment, tokens } from "./formulaText";

it("keeps local references stable across renames and detects deleted fields", () => {
  const fields = startDraft(example).definitions;
  const source = "floor(([CHA] - 10) / 2)";
  const parts = bindText(source, fields);
  const renamed = { ...fields[1]!, abbreviation: "ХАР" };
  expect(renderText(parts, [renamed]).text).toBe("floor(([ХАР] - 10) / 2)");
  expect(renderText(parts, [{ ...fields[1]!, id: "replacement" }])).toEqual({ text: source, missing: true });
});

it("keeps invalid expressions, spacing and escaped delimiters unchanged", () => {
  const field = { ...startDraft(example).definitions[0]!, abbreviation: "A]B" };
  expect(reference(field)).toBe("[A]]B]");
  const text = " floor([A]]B] + \n [unknown] / ";
  expect(renderText(bindText(text, [field]), [field]).text).toBe(text);
  expect(tokens(text).map(part => part.text).join("")).toBe(text);
  expect(tokens(text).some(part => part.text === "[A]]B]")).toBe(true);
});

it("matches runtime positions by code point rather than UTF-16 unit", () => {
  expect(segment("[𝒜] + 42", { start: 6, end: 8 })).toBe("42");
});
