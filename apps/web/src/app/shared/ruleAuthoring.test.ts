import { expect, it, vi } from "vitest";
import { ruleAuthoring } from "./ruleAuthoring";
import type { StoryFlowSnapshot } from "../../story-flow/contracts";
import type { RuleBinding } from "../../narrative-state/contracts";

const owner = {owner_version:1,owner_kind:"node_entry",owner_id:"gate"} as const;
const rule = {version:1 as const,kind:"Condition" as const,expression:"flags.permit",clause_ids:["permit"]};
const binding:RuleBinding = {id:"b",kind:"Condition",definition_id:"check",owner,flow_id:"main"};
const nodes = [{id:"check",position:{x:0,y:0},data:{kind:"Condition" as const,title:"Permit",label:"Permit",
  summary:"",tags:[],narrativeRule:rule}}];
const flows = ["main","side"].map(id=>({flow:{id,name:id},nodes:[{node_id:"gate"}],
  transitions:[{id:"fallback",is_default:true,metadata:{}}]} as unknown as StoryFlowSnapshot));

it("indexes usages independently of local copies and blocks stale sends",async()=>{
  const edit = vi.fn().mockResolvedValue({bindings:[binding]});
  const publish = vi.fn();
  const api = ruleAuthoring({project:"p",nodes,flows,revision:8,edit,publish,bindings:[
    binding,{...binding,id:"local",definition_id:null,local_rule:rule,flow_id:"side"}
  ]});
  const main={flowId:"main",owner};
  expect(api.usages?.("check")).toEqual(["main · gate"]);
  expect(api.inspect(main)?.definitions[0]?.usages).toEqual(["main · gate"]);
  expect(api.inspect({flowId:"side",owner})?.slots[0]).toMatchObject({local:rule});
  expect(api.inspect({flowId:"main",owner:{...owner,owner_kind:"flow_transition",owner_id:"fallback"}})?.allowsGuard).toBe(false);
  await expect(api.perform(main,7,{type:"unlink",bindingId:"b"})).rejects.toThrow("stale");
  expect(edit).not.toHaveBeenCalled();
  await api.perform(main,8,{type:"editShared",definitionId:"check",replacement:rule});
  expect(edit).toHaveBeenCalledWith("p",{action:"editShared",binding,revision:8,replacement:rule});
  expect(publish).toHaveBeenCalledWith([binding],{id:"check",rule});
});

it("links a canonical definition at the requested flow only",async()=>{
  const edit=vi.fn().mockResolvedValue({bindings:[]});
  const api=ruleAuthoring({project:"p",nodes,flows,revision:1,edit,publish:vi.fn(),bindings:[]});
  await api.perform({flowId:"side",owner},1,{type:"link",definitionId:"check"});
  expect(edit.mock.calls[0]?.[1].binding).toMatchObject({flow_id:"side",owner,definition_id:"check"});
});
