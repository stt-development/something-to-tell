import type { EditableCondition } from "../../playback/contracts";
import { tr } from "../../localization/i18n";

export type Operand = Extract<EditableCondition, { kind:"operand" }>;
export const types = ["flags","inventory","quests","visited"] as const;
type Kind = typeof types[number];
export const statuses = ["inactive","active","completed","failed"] as const;
export type Check = "on" | "off" | typeof statuses[number];

export function kinds() {
  return { flags:tr("narrativeState.flag"), inventory:tr("node.item"), quests:tr("node.quest"), visited:tr("rules.visit") };
}

export function checks(kind:Kind): [Check,string][] {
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
  const path=kind+"."+id+(kind==="quests"?".status":"");
  return {kind:"operand",path,operator:check==="on"?"":"==",
    literal:check==="off"?"false":check==="on"?"":JSON.stringify(check)};
}

export function canRepresent(rule:EditableCondition):boolean{
  return rule.kind==="operand" ? visualParts(rule)!==null : rule.children.every(canRepresent);
}

export function complete(rule:EditableCondition):boolean{
  return rule.kind==="operand" ? Boolean(visualParts(rule)?.id) : rule.children.length > 0 && rule.children.every(complete);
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
