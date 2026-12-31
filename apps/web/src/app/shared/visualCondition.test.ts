import { expect, it } from "vitest";
import { ruleChoices, testHolder, withTestHolder } from "./ruleChoices";
import { expressionFor, temporaryState } from "./conditionDraft";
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

it("round-trips custody paths and quoted reply ids, leaving other operators in Expression", () => {
  const item = visualRule("items","key","holder:node:mara");
  const reply = visualRule("dialogue","guard",'reply:talk,"yes"');
  expect(expressionFor(item)).toBe('items.key.holder.node_id == "mara"');
  expect(visualParts(item)?.check).toBe("holder:node:mara");
  expect(visualParts(reply)?.check).toBe('reply:talk,"yes"');
  expect(expressionFor(reply)).toBe(JSON.stringify('talk,"yes"')+' in dialogue.guard.choices');
  expect(canRepresent({...item, operator:"!="})).toBe(false);
  expect(canRepresent({...reply, operator:"not in"})).toBe(false);
  expect(complete(visualRule("dialogue","guard"))).toBe(false);
  expect(complete(visualRule("items","key"))).toBe(false);
  expect(temporaryState(new Map([["dialogue.guard.choices", JSON.stringify(['talk,"yes"'])]]))
    .dialogue_choice_ids.guard).toEqual(['talk,"yes"']);
});

it("changes holder without leaving stale node ids or modifying a previous test state", () => {
  const choices = ruleChoices([{id:"mara",position:{x:0,y:0},data:{
    title:"Mara", kind:"Character", summary:"", label:"Mara", tags:[]
  }}],new Map(),[]);
  const initial = withTestHolder(new Map(),choices,"key","holder:node:mara");
  const next = withTestHolder(initial,choices,"key","holder:player");
  expect(testHolder(initial,"key")).toBe("holder:node:mara");
  expect(temporaryState(initial).item_holders.key).toMatchObject({kind:"character",node_id:"mara"});
  expect(temporaryState(next).item_holders.key).toEqual({holder_version:1,kind:"player"});
});

it("round-trips an equipped character and clears equipment on transfer", () => {
  const choices = ruleChoices([{ id:"lyra", position:{x:0,y:0}, data:{
    title:"Lyra", kind:"Character", summary:"", label:"Lyra", tags:[]
  }}],new Map(),[],true);
  const key = "holder:equipped:lyra";
  expect(choices.holders.get(key)).toContain("Lyra");
  const condition = visualRule("items","signet",key);
  expect(expressionFor(condition)).toBe('items.signet.holder.equipped_by == "lyra"');
  expect(visualParts(condition)?.check).toBe(key);
  const worn = withTestHolder(new Map(),choices,"signet",key);
  expect(testHolder(worn,"signet")).toBe(key);
  expect(temporaryState(worn).item_holders.signet).toMatchObject({node_id:"lyra", equipped:true});
  const party = withTestHolder(worn,choices,"signet","holder:party");
  expect(temporaryState(party).item_holders.signet).toEqual({holder_version:1,kind:"party"});
});
