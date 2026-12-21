import { expect, it } from "vitest";
import { expressionFor } from "./conditionDraft";
import { canRepresent, complete, statuses, visualObjects, visualParts, visualRule } from "./visualCondition";

it("round-trips flag, item and visit checks without parsing display names", () => {
  for (const kind of ["flags", "inventory", "visited"] as const) {
    for (const check of ["on", "off"] as const) {
      const rule = visualRule(kind, "gate-key", check);
      expect(visualParts(rule)).toEqual({ kind, id: "gate-key", check });
      expect(expressionFor(rule)).toBe(kind + ".gate-key" + (check === "off" ? " == false" : ""));
    }
    expect(complete(visualRule(kind, ""))).toBe(false);
    expect(visualParts({ ...visualRule(kind, "key"), operator: "!=", literal: "false" })?.check).toBe("on");
  }
});

it("requires a quest before applying the status and keeps unsupported groups textual", () => {
  for (const status of statuses) {
    const rule = visualRule("quests", "route", status);
    expect(expressionFor(rule)).toBe('quests.route.status == "' + status + '"');
    expect(visualParts(rule)?.check).toBe(status);
    expect(canRepresent({ kind: "or", children: [visualRule("flags", "permit"), { ...rule, operator: "!=" }] })).toBe(false);
  }
  expect(complete(visualRule("quests", ""))).toBe(false);
  expect(canRepresent(visualRule("flags", "gate.extra"))).toBe(false);
});

it("keeps duplicate titles selectable by id and isolates project flags", () => {
  const paths = new Map([["inventory.a", "Key"], ["inventory.b", "Key"], ["visited.gate", "Gate"]]);
  expect([...visualObjects("inventory", paths, []).keys()]).toEqual(["a", "b"]);
  expect([...visualObjects("flags", paths, ["permit"]).keys()]).toEqual(["permit"]);
});
