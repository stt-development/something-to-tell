import { expect,it } from "vitest";
import type { PlaybackTraceEntry } from "../../playback/contracts";
import { slideOwners,transferredItem } from "./PlaybackImages";

it("recomputes artwork after leaving, rewinding or restarting a branch",()=>{
  const nodes=[{id:"scene",data:{kind:"Scene"}},{id:"dock",data:{kind:"Location"},parentId:"scene"},
    {id:"visit",data:{kind:"Event"},parentId:"dock"},{id:"other",data:{kind:"Scene"}}];
  const trace=[{node_id:"visit"}] as PlaybackTraceEntry[];
  const before=JSON.stringify(trace);
  expect(slideOwners(nodes,{current_node_id:"exit",trace})).toEqual({scene:"scene",location:"dock"});
  expect(slideOwners(nodes,{current_node_id:"other",trace})).toEqual({scene:"other"});
  expect(slideOwners(nodes,{current_node_id:"visit",trace:[]})).toEqual({scene:"scene",location:"dock"});
  expect(slideOwners(nodes,{current_node_id:"exit",trace:[]})).toEqual({});
  expect(JSON.stringify(trace)).toBe(before);
  expect(transferredItem("items.node-sealed-ledger.holder")).toBe("node-sealed-ledger");
  expect(transferredItem("flags.open")).toBeUndefined();
});
