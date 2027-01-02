import type { EditableCondition } from "../../playback/contracts";
import { tr } from "../../localization/i18n";

export type Operand = Extract<EditableCondition, { kind:"operand" }>;
export const types = ["flags","inventory","quests","visited","items","dialogue"] as const;
export type Kind = typeof types[number];
export const statuses = ["inactive","active","completed","failed"] as const;
export type Check = "on" | "off" | typeof statuses[number] | `holder:${string}` | `reply:${string}`;

export function kinds() {
  return { flags:tr("narrativeState.flag"), inventory:tr("node.item"), quests:tr("node.quest"), visited:tr("rules.visit"), items:tr("rules.holder"), dialogue:tr("rules.reply") };
}

export function checks(kind:Kind): [Check,string][] {
  if (kind === "items" || kind === "dialogue") return [];
  if (kind === "quests") return statuses.map(status=>[status,tr(`narrativeState.quest.${status}`)]);
  if (kind === "inventory") return [["on",tr("rules.inBag")],["off",tr("rules.notInBag")]];
  if (kind === "visited") return [["on",tr("rules.visited")],["off",tr("rules.notVisited")]];
  return [["on",tr("rules.flagSet")],["off",tr("rules.flagClear")]];
}

/** Project only supported Playback operands. Never approximate a complex comparison. */
export function visualParts(rule:Operand): {kind:Kind; id:string; check:Check} | null {
  const [scope,id=""] = rule.path.split(".");
  const kind = types.find(t=>t===(scope||"flags"));
  if(!kind)return null;
  if(kind==="items" || kind==="dialogue"){
    let value: unknown;
    try { value=JSON.parse(rule.literal); } catch { return null; }
    if(typeof value!=="string")return null;
    if(kind==="dialogue"){
      return rule.operator==="in" && rule.path==="dialogue."+id+".choices"
        ? {kind,id,check:`reply:${value}`} : null;
    }
    if(rule.operator!=="==")return null;
    if(rule.path==="items."+id+".holder.node_id")return {kind,id,check:`holder:node:${value}`};
    if(rule.path==="items."+id+".holder.equipped_by" && value)return {kind,id,check:`holder:equipped:${value}`};
    if(rule.path==="items."+id+".holder.kind" && ["player","party","unowned"].includes(value)){
      return {kind,id,check:`holder:${value}`};
    }
    return null;
  }
  if(kind==="quests"){
    const check=statuses.find(status=>JSON.stringify(status)===rule.literal);
    return check && rule.operator==="==" && rule.path===`quests.${id}.status` ? {kind,id,check} : null;
  }
  if(rule.path && rule.path!==kind+"."+id)return null;
  if(!rule.operator)return {kind,id,check:"on"};
  if(!["==","!="].includes(rule.operator)||!["true","false"].includes(rule.literal))return null;
  const enabled=(rule.operator==="==")===(rule.literal==="true");
  return {kind,id,check:enabled?"on":"off"};
}

export function visualRule(kind:Kind,id:string,check:Check=kind==="quests"?"active":"on"):Operand{
  if(kind==="dialogue")return {kind:"operand",path:"dialogue."+id+".choices",operator:"in",
    literal:JSON.stringify(check.startsWith("reply:")?check.slice(6):"")};
  if(kind==="items"){
    const value=check.startsWith("holder:")?check.slice(7):"node:";
    if(value.startsWith("equipped:"))return {kind:"operand",path:"items."+id+".holder.equipped_by",
      operator:"==",literal:JSON.stringify(value.slice(9))};
    const node=value.startsWith("node:");
    return {kind:"operand",path:"items."+id+".holder."+(node?"node_id":"kind"),
      operator:"==",literal:JSON.stringify(node?value.slice(5):value)};
  }
  const path=kind+"."+id+(kind==="quests"?".status":"");
  return {kind:"operand",path,operator:check==="on"?"":"==",
    literal:check==="off"?"false":check==="on"?"":JSON.stringify(check)};
}

export function canRepresent(rule:EditableCondition):boolean{
  return rule.kind==="operand" ? visualParts(rule)!==null : rule.children.every(canRepresent);
}

export function complete(rule:EditableCondition):boolean{
  if(rule.kind!=="operand")return rule.children.length > 0 && rule.children.every(complete);
  const parts=visualParts(rule);
  return Boolean(parts?.id && parts.check!=="reply:" && parts.check!=="holder:node:");
}

/** Source labels come from the current project. Preserve orphaned references on open. */
export function visualObjects(kind:Kind, paths:Map<string,string>, flags:string[]){
  if(kind==="flags") return new Map(flags.map(flag=>[flag,flag]));
  const options=new Map<string,string>();
  for(const [path,title] of paths){
    const [scope,id]=path.split(".");
    if(scope===kind && id)options.set(id,title || id);
  }
  return options;
}
