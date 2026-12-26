import { expect, it, vi } from "vitest";
import type { StoryFlowSnapshot } from "../../story-flow/contracts";
import type { ItemInput } from "./ItemContext";
import type { Node } from "@xyflow/react";
import type { NarrativeNodeData } from "../../types";
import { holderLabel, itemTransfers } from "./ItemContext";
import { eventContext, characterContext, explicitLinks, frameContext } from "./NodeContext";

function entity(id:string,kind:NarrativeNodeData["kind"]): Node<NarrativeNodeData> {
  return { id, position:{x:0,y:0}, data:{kind,title:id,label:id,summary:"",tags:[]} };
}

it("resolves current memberships and speakers once across placements", () => {
  const node = entity("a","Character"), scene = entity("s","Scene"), faction = entity("f","Faction");
  const talk = entity("d","Dialogue");
  talk.data.dialogueDocument = {dialogue_version:1,participants:["a","b"],entry_element_id:"l",
    elements:[{kind:"line",id:"l",text:"Wait",speaker_node_id:"a",next_element_id:null}]};
  const nodes = [node,scene,faction,talk,...[node,node,talk].map((n,i) => ({
    ...n, id:"linked"+i,parentId:"s",data:{...n.data,canonicalNodeId:n.id,isLinkedInstance:true}
  }))];
  const input = {node,nodes,edges:[{id:"edge",source:"a",target:"f",data:{label:"",relationshipType:"member_of" as const}}]};
  expect(characterContext(input).factions.map(link => link.node.id)).toEqual(["f"]);
  expect(characterContext(input).appearances.map(link => link.detail)).toEqual(["","Wait"]);
  talk.data.dialogueDocument.elements = [];
  const updated = characterContext({...input,edges:[]});
  expect(updated.factions).toHaveLength(0);
  expect(updated.appearances.some(link => link.detail === "Wait")).toBe(false);
});

it("does not substitute relationships or inventory for unknown custody", () => {
  const nodes = [entity("mara","Character")];
  expect(holderLabel(undefined,nodes)).toBe("Not specified");
  expect(holderLabel({holder_version:1,kind:"character",node_id:"mara"},nodes)).toBe("mara");
  expect(itemTransfers("key",{entries:[],sections:[],unreachable:[]},{effects:[],byOwner:new Map()})).toEqual([]);
});

it("keeps the actual nested placement and never infers transitions from its parent", () => {
  const node = entity("scene","Scene");
  const location = {...entity("room","Location"),parentId:"scene"};
  const hero = entity("hero","Character");
  const linked = {...hero,id:"link",parentId:"room",data:{...hero.data,canonicalNodeId:"hero",isLinkedInstance:true}};
  const input = {node,nodes:[node,location,hero,linked],edges:[]};
  const frame = frameContext(input,[]);
  expect(frame.contents.map(item => item.node.id)).toEqual(["room","link"]);
  expect(frame.incoming).toEqual([]);
  expect(frame.outgoing).toEqual([]);
  expect(frameContext({...input,node:location},[]).parents.map(item => item.node.id)).toEqual(["scene"]);
});

it("follows explicit Lore links through renames and keeps membership outside faction links", () => {
  const lore = entity("lore","Lore"), peer = entity("guild","Faction"), faction = entity("port","Faction");
  const duplicate = entity("copy","Lore");
  duplicate.data.title = lore.data.title;
  const nodes = [lore,peer,faction,duplicate];
  const edges = [
    {id:"fact",source:"guild",target:"lore"},
    {id:"allies",source:"port",target:"guild"},
    {id:"member",source:"hero",target:"guild",data:{label:"member_of",relationshipType:"member_of" as const}}
  ];
  expect(explicitLinks({node:duplicate,nodes,edges})).toEqual([]);
  expect(explicitLinks({node:peer,nodes,edges}).map(link=>link.node.id)).toEqual(["port"]);
  peer.data.title = "Renamed";
  expect(explicitLinks({node:lore,nodes,edges}).map(link=>link.node.data.title)).toEqual(["Renamed"]);
});

it("keeps event relationships separate from guarded arrivals and opens the existing route",()=>{
  const node = {...entity("appearance","Event"),parentId:"hall",data:{
    ...entity("gate","Event").data, canonicalNodeId:"gate", isLinkedInstance:true}};
  const openOwner = vi.fn();
  const input = {
    node, nodes:[node,entity("gate","Event"),entity("guard","Character"),entity("hall","Location"),entity("dock","Event")],
    edges:[{id:"guard-link",source:"guard",target:"gate",data:{label:"opens"}}],
    item:{openOwner} as unknown as ItemInput
  };
  const flow = {flow:{name:"Main",status:"active"},transitions:[
    {id:"enter",source_node_id:"dock",target_node_id:"gate",condition:"flags.permit"},
    {id:"leave",source_node_id:"gate",target_node_id:"dock"}
  ]} as StoryFlowSnapshot;
  const view = eventContext(input,[flow]);
  expect(view.people.map(link=>link.node.id)).toEqual(["guard"]);
  expect(view.places.map(link=>link.node.id)).toEqual(["hall"]);
  expect(view.incoming.map(link=>link.detail)).toEqual(["Main · flags.permit"]);
  expect(view.outgoing.map(link=>link.key)).toEqual(["leave"]);
  view.incoming[0]!.open!();
  expect(openOwner).toHaveBeenCalledWith({owner_version:1,owner_kind:"flow_transition",owner_id:"enter"});
  expect(eventContext(input,[]).incoming).toEqual([]);
});
