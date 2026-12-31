import type {Node} from "@xyflow/react";
import type {NarrativeNodeData} from "../../types";
import {tr} from "../../localization/i18n";
import {checks, visualObjects, type Check, type Kind} from "./visualCondition";

export type Choices = Record<Kind, Map<string,string>> & {
  holders: Map<Check,string>;
  holderKinds: Map<string,string>;
  replies: Map<string,Map<Check,string>>;
};

/** Store stable IDs, not translated names or user-authored text, in expressions. */
export function ruleChoices(nodes: Node<NarrativeNodeData>[], paths:Map<string,string>, flags:string[], tabletop=false): Choices {
  const holders = new Map<Check,string>([
    ["holder:player",tr("narrativeState.player")], ["holder:party",tr("narrativeState.party")],
    ["holder:unowned",tr("narrativeState.unowned")]
  ]);
  const holderKinds = new Map<string,string>();
  const replies = new Map<string,Map<Check,string>>();
  for (const {id,data} of nodes) {
    if(data.isLinkedInstance)continue;
    const key=data.canonicalNodeId??id;
    if(["Character","Location","Faction"].includes(data.kind)){
      holders.set(`holder:node:${key}`,data.title);
      if(tabletop && data.kind==="Character")holders.set(`holder:equipped:${key}`,tr("gear.equipped",{name:data.title}));
      holderKinds.set(key,data.kind.toLowerCase());
    }
    if(data.dialogueDocument){
      const options=new Map<Check,string>();
      for(const element of data.dialogueDocument.elements){
        if(element.kind==="choice")for(const reply of element.options)options.set(`reply:${reply.id}`,reply.text);
      }
      replies.set(key,options);
    }
  }
  return {
    holders, holderKinds, replies, flags:visualObjects("flags",paths,flags),
    inventory:visualObjects("inventory",paths,flags), quests:visualObjects("quests",paths,flags),
    visited:visualObjects("visited",paths,flags), items:visualObjects("items",paths,flags),
    dialogue:visualObjects("dialogue",paths,flags)
  };
}

export function checkOptions(choices:Choices, kind:Kind, id:string):Map<Check,string>{
  if(kind==="items")return choices.holders;
  if(kind==="dialogue")return choices.replies.get(id)??new Map();
  return new Map(checks(kind));
}

/** A temporary holder is one selection, even though Playback reads two fields. */
export function testHolder(values:Map<string,string>, id:string): Check | "" {
  const prefix="items."+id+".holder.";
  const kind=values.get(prefix+"kind");
  const node=values.get(prefix+"node_id");
  if(node && values.get(prefix+"equipped_by")===node)return `holder:equipped:${node}`;
  return node ? `holder:node:${node}` : kind ? `holder:${kind}` : "";
}

export function withTestHolder(values: Map<string,string>, choices:Choices, id:string, option:string) {
  const next=new Map(values);
  const prefix="items."+id+".holder.";
  const equipped=option.startsWith("holder:equipped:")?option.slice(16):"";
  const node=option.startsWith("holder:node:")?option.slice(12):equipped;
  if(equipped)next.set(prefix+"equipped_by",equipped);
  else next.delete(prefix+"equipped_by");
  next.set(prefix+"node_id",node);
  next.set(prefix+"kind",node ? choices.holderKinds.get(node)??"" : option.slice(7));
  return next;
}
