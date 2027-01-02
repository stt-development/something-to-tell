import type { CheckBinding, ProjectTabletop } from "@something-to-tell/contracts/game-system";
import { checkAuthoring, checkSummary } from "../game-system/checkAuthoring";
import type { Node } from "@xyflow/react";
import type { NarrativeNodeData } from "../../types";
import type { RuleBinding, RuleTarget as Target, RuntimeNarrativeStatePersistence } from "../../narrative-state/contracts";
import type { Rule } from "../../narrative-state/ruleContracts";
import type { StoryFlowSnapshot } from "../../story-flow/contracts";
import type { RuleAuthoring, RuleReview } from "./RuleAtStep";

type Inputs = {
  nodes: Node<NarrativeNodeData>[];
  flows: StoryFlowSnapshot[];
  bindings: RuleBinding[];
  checks?: CheckBinding[];
  tabletop?: ProjectTabletop;
  publishChecks?: (checks:CheckBinding[])=>void;
  revision: number;
  edit: NonNullable<RuntimeNarrativeStatePersistence["editRuleBinding"]>;
  project: string;
  publish: (bindings: RuleBinding[], shared?: {id:string;rule:Rule})=>void;
};

function key({flowId,owner}:Target) {
  return JSON.stringify([flowId,owner.owner_kind,owner.context_node_id ?? null,owner.owner_id]);
}

/** One index per loaded revision; Story occurrences never enumerate all bindings. */
export function ruleAuthoring({nodes,flows,bindings,revision,edit,project,publish,checks,tabletop,publishChecks}:Inputs):RuleAuthoring {
  const canonical = new Map(nodes.map(node=>[node.data.canonicalNodeId ?? node.id,node.data]));
  const inspectCheck = tabletop && publishChecks ? checkAuthoring(tabletop,canonical,flows,checks ?? [],
    async (binding,remove)=>{
      const result=await edit(project,{action:remove?"removeCheck":"setCheck",revision,binding});
      publishChecks(result.checks ?? []);
    }) : undefined;
  const routeChecks = checks?.length && inspectCheck ? new Map<string,string>() : undefined;
  const slots = new Map<string,{name:string;label:string;allowsGuard:boolean}>();
  const uses = new Map<string,string[]>();
  const attached = new Map<string,RuleBinding[]>();
  for (const {flow,transitions,nodes:members,invocations,exits} of flows) {
    function add(kind:string,id:string,label:string,allowsGuard:boolean,context:string|null=null) {
      slots.set(JSON.stringify([flow.id,kind,context,id]),{
        name:flow.name,label:flow.name+" · "+label,allowsGuard
      });
    }
    const title = (id:string)=>canonical.get(id)?.title || id;
    for (const route of transitions) {
      const label = route.label || title(route.source_node_id)+" → "+title(route.target_node_id);
      add("flow_transition",route.id,label,!route.is_default);
      const quest = canonical.get(route.source_node_id)?.questDocument;
      const stage = quest?.stages.find(s=>s.id===route.metadata.quest_stage_id);
      const branch = stage?.branches.find(b=>b.id===route.metadata.quest_branch_id);
      // The quest branch and its outgoing edge represent one roll.
      if (routeChecks && inspectCheck) {
        const scope=inspectCheck({flowId:flow.id,owner:branch
          ? {owner_version:1,owner_kind:"quest_branch",owner_id:branch.id,context_node_id:route.source_node_id}
          : {owner_version:1,owner_kind:"flow_transition",owner_id:route.id}});
        if (scope?.saved) routeChecks.set(route.id,checkSummary(scope,scope.saved));
      }
      if (stage && branch) {
        const name = title(route.source_node_id)+" · "+stage.title+" · "+branch.label;
        add("quest_branch",branch.id,name,!route.is_default,route.source_node_id);
        if (!branch.target_stage_id) add("quest_outcome",branch.id,name,false,route.source_node_id);
      }
    }
    for (const call of invocations ?? []) add("flow_invocation",call.id,call.label || title(call.source_node_id),!call.is_default);
    for (const exit of exits ?? []) add("flow_exit",exit.id,exit.label || exit.key,false);
    for (const {node_id:id} of members) {
      add("node_entry",id,title(id),true);
      for (const element of canonical.get(id)?.dialogueDocument?.elements ?? []) {
        if (element.kind==="choice") for (const option of element.options)
          add("dialogue_option",option.id,title(id)+" · "+option.text,true,id);
        else if (!element.next_element_id) add("dialogue_element",element.id,title(id)+" · "+element.text,false,id);
      }
    }
  }
  for (const binding of bindings) {
    const id = key({flowId:binding.flow_id,owner:binding.owner});
    const rows = attached.get(id) ?? [];
    rows.push(binding);
    attached.set(id,rows);
    if (binding.definition_id) {
      const labels = uses.get(binding.definition_id) ?? [];
      labels.push(slots.get(id)?.label ?? binding.flow_id+" · "+binding.owner.owner_id);
      uses.set(binding.definition_id,labels);
    }
  }
  const definitions:RuleReview["definitions"] = [];
  for (const [id,data] of canonical) {
    const rule = data.narrativeRule;
    if (rule) definitions.push({id,name:data.title,kind:rule.kind,rule,usages:uses.get(id) ?? []});
  }
  return {
    routeChecks,
    usages: id=>uses.get(id) ?? [],
    inspect(target) {
      const slot = slots.get(key(target));
      if (!slot) return null;
      const rows = attached.get(key(target)) ?? [];
      return {revision,check:inspectCheck?.(target),flowName:slot.name,allowsGuard:slot.allowsGuard,
        definitions:definitions.filter(d=>target.owner.owner_kind!=="node_entry" || d.id!==target.owner.owner_id),
        slots:rows.map(b=>b.definition_id ? {id:b.id,kind:b.kind,definitionId:b.definition_id}
          : {id:b.id,kind:b.kind,local:b.local_rule!})};
    },
    async perform(target,expected,action) {
      if (expected!==revision || !slots.has(key(target))) throw Error("stale");
      const rows = attached.get(key(target)) ?? [];
      let binding:RuleBinding|undefined;
      if (action.type==="link") {
        const definition = definitions.find(d=>d.id===action.definitionId);
        if (definition) binding={id:crypto.randomUUID(),kind:definition.kind,flow_id:target.flowId,
          owner:target.owner,definition_id:definition.id};
      } else if (action.type==="editShared") binding=rows.find(b=>b.definition_id===action.definitionId);
      else binding=rows.find(b=>b.id===action.bindingId);
      if (!binding) throw Error("missing");
      const replacement = "replacement" in action ? action.replacement : undefined;
      const result = await edit(project,{action:action.type,binding,revision,replacement});
      publish(result.bindings,action.type==="editShared" && replacement
        ? {id:action.definitionId,rule:replacement} : undefined);
    }
  };
}
