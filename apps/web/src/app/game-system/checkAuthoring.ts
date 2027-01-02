import type { CheckBinding, CheckDestination, ProjectTabletop } from "@something-to-tell/contracts/game-system";
import type { StoryFlowSnapshot } from "../../story-flow/contracts";
import type { NarrativeNodeData } from "../../types";
import { tr } from "../../localization/i18n";
import type { RuleTarget as Target } from "../../narrative-state/contracts";
import { describe } from "./definitionFields";

type Identity = Pick<CheckBinding,"flow_id"|"owner_id"|"owner_kind"|"context_node_id">;
type Choices = Map<string,string>;
export interface CheckScope {
  identity: Identity;
  saved?: CheckBinding;
  rules: ProjectTabletop;
  actors: Choices;
  items: Choices;
  fields: Choices;
  resources: Choices;
  checks: Choices;
  destinations: Choices;
  destinationKind: Exclude<CheckDestination["kind"],"end">;
  allowed: boolean;
  nodes: Map<string,NarrativeNodeData>;
  commit: (binding:CheckBinding, remove:boolean)=>Promise<void>;
}

const key = (b:Identity) => JSON.stringify([b.flow_id,b.owner_kind,b.context_node_id ?? null,b.owner_id]);
const named = (row:NarrativeNodeData) => row.title || row.label;

/** Build option lists once per accepted snapshot. No preview calls while enumerating Story. */
export function checkAuthoring(rules:ProjectTabletop, nodes:Map<string,NarrativeNodeData>,
  flows:StoryFlowSnapshot[], bindings:CheckBinding[], commit:CheckScope["commit"]) {
  const saved = new Map(bindings.map(row=>[key(row),row]));
  const actors:Choices=new Map(), items:Choices=new Map(), fields:Choices=new Map(),
    checks:Choices=new Map(), resources:Choices=new Map();
  for (const [id,row] of nodes) {
    if (row.kind==="Character") actors.set(id,named(row));
    if (row.kind==="Item") items.set(id,named(row));
  }
  for (const d of rules.system.definitions) {
    const name=d.name[rules.language];
    if (d.kind==="check") checks.set(d.id,name);
    else if (d.kind!=="dice") fields.set(d.id,name);
    if (d.kind==="resource") resources.set(d.id,name);
  }
  const byFlow=new Map(flows.map(flow=>[flow.flow.id,flow]));
  const routes=new Map(flows.flatMap(flow=>flow.transitions.map(route=>[route.id,route] as const)));
  const destinations=new Map<string,Choices>();
  return ({flowId,owner}:Target):CheckScope|undefined=>{
    const kind=owner.owner_kind, context=owner.context_node_id, id=owner.owner_id;
    if (kind!=="flow_transition" && kind!=="dialogue_option" && kind!=="quest_branch") return;
    const flow=byFlow.get(flowId);
    if (!flow) return;
    const identity:Identity={flow_id:flowId,owner_kind:kind,owner_id:id,context_node_id:context};
    const existing=saved.get(key(identity));
    const route=routes.get(id);
    const token=JSON.stringify([flowId,kind,context,kind==="quest_branch"?id:null]);
    let options=destinations.get(token);
    const title=(id:string)=>nodes.get(id)?.title || id;
    if (!options) {
      options=new Map();
      if (kind==="flow_transition") {
        for (const n of flow.nodes) options.set(n.node_id,title(n.node_id));
      } else if (kind==="dialogue_option" && context) {
        for (const e of nodes.get(context)?.dialogueDocument?.elements ?? [])
          options.set(e.id,e.kind==="line"?e.text:e.prompt);
      } else if (kind==="quest_branch" && context) {
        const stage=nodes.get(context)?.questDocument?.stages.find(s=>s.branches.some(b=>b.id===id));
        for (const r of flow.transitions) {
          if (stage && r.source_node_id===context && r.metadata.quest_stage_id===stage.id &&
              r.metadata.quest_branch_id===id && !r.is_default && !r.metadata.automatic && r.kind!=="return")
            options.set(r.id,[r.label,title(r.target_node_id)].filter(Boolean).join(" → "));
        }
      }
      destinations.set(token,options);
    }
    const allowed=kind==="flow_transition" ? !!route && !route.is_default && !route.metadata.automatic &&
      !route.metadata.quest_branch_id && (route.kind==="branch" || route.kind==="optional") : options.size>0;
    if (!allowed && !existing) return;
    return {identity,saved:existing,rules,actors,items,fields,resources,checks,nodes,commit,allowed,
      destinationKind:kind==="flow_transition"?"node":kind==="dialogue_option"?"element":"route",
      destinations:options};
  };
}

export function threshold(scope:CheckScope, row:CheckBinding) {
  const check=scope.rules.system.definitions.find(d=>d.id===row.check_id);
  if (check?.kind!=="check") return "";
  return check.comparison+" "+(check.target==="caller"?row.target ?? "?":describe(check.target,scope.fields));
}

/** Unresolved references remain visible and removable instead of silently choosing another ID. */
export function resolved(scope:CheckScope, row:CheckBinding) {
  const check=scope.rules.system.definitions.find(d=>d.id===row.check_id);
  return scope.allowed && check?.kind==="check" && (check.target==="caller")===(row.target!=null)
    && (row.actor_id===null || scope.actors.has(row.actor_id))
    && row.requires.every(p=>p.kind==="party" || (p.kind==="item"?scope.items.has(p.item_id):scope.fields.has(p.field_id)))
    && [row.success,row.failure].every(dest=>(dest.kind==="end" ||
      (dest.kind===scope.destinationKind && scope.destinations.has(dest.id ?? "")))
      && dest.effects.every(e=>scope.resources.has(e.resource_id) && (!e.recorded || !!check.dice_id)));
}

export function checkSummary(scope:CheckScope, row:CheckBinding) {
  const missing=tr("stepCheck.missing");
  const dest=(d:CheckDestination)=>d.kind==="end"?tr("stepCheck.end"):scope.destinations.get(d.id ?? "") || missing;
  const actor=row.actor_id===null?tr("stepCheck.party"):scope.actors.get(row.actor_id) || missing;
  return [actor,(scope.checks.get(row.check_id) || missing)+" "+threshold(scope,row),
    tr("checks.pass")+": "+dest(row.success),tr("checks.fail")+": "+dest(row.failure)].join(" · ");
}
