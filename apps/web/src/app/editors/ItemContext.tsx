import type { NarrativeEffectOwnerRef, StateHolderRef } from "@something-to-tell/contracts/narrative-state";
import type { Node } from "@xyflow/react";
import { tr } from "../../localization/i18n";
import type { NarrativeStateSnapshot } from "../../narrative-state/contracts";
import { temporalEffectsForOwner, type TemporalStateProjection, type TemporalEffectPresentation } from "../../narrative-state/projection";
import type { StoryDocumentProjection } from "../../story-flow/storyDocument";
import type { NarrativeNodeData } from "../../types";
import { TemporalEffectSummary } from "../story/StoryDocumentView";
import type { CopyField } from "../story/storyCopy";

type Entity = Node<NarrativeNodeData>;
export interface ItemInput {
  snapshot: NarrativeStateSnapshot | null;
  flowId?: string;
  flowName?: string;
  story: StoryDocumentProjection;
  projection: TemporalStateProjection;
  openOwner: (owner: NarrativeEffectOwnerRef) => void;
}

export function holderLabel(holder: StateHolderRef | undefined, nodes: Entity[]) {
  if (!holder) return tr("narrativeState.notSpecified");
  if (holder.equipped) return tr("gear.equipped", { name: nodes.find(n => n.id === holder.node_id)?.data.title ?? holder.node_id });
  if (holder.node_id !== undefined) return nodes.find(n => n.id === holder.node_id)?.data.title ?? tr("narrativeState.notSpecified");
  return tr(({ player:"narrativeState.player", party:"narrativeState.party", unowned:"narrativeState.unowned" } as const)[holder.kind]);
}

/** Follow authored Story order, not creation timestamps. Alternatives are not a running balance. */
export function itemTransfers(id:string, story:StoryDocumentProjection, projection:TemporalStateProjection) {
  const transfers: { effect: TemporalEffectPresentation; label:string; source?:Entity; field?:CopyField }[] = [];
  function add(owner:NarrativeEffectOwnerRef, label:string, source?:Entity, field?:CopyField) {
    for (const effect of temporalEffectsForOwner(projection, owner)) {
      if (effect.effect.operation === "transfer_item" && effect.effect.payload.item_node_id === id) {
        transfers.push({effect, label, source, field});
      }
    }
  }
  for (const entry of story.entries) {
    if (entry.kind === "call") {
      add({owner_version:1,owner_kind:"flow_invocation",owner_id:entry.invocation.id},entry.sourceNode.data.title);
      continue;
    }
    if (entry.kind === "exit") {
      add({owner_version:1,owner_kind:"flow_exit",owner_id:entry.flowExit.id},entry.flowExit.label);
      continue;
    }
    const source = entry.node;
    const {title,dialogueDocument,questDocument} = source.data;
    const prefix = [...entry.breadcrumbs.map(b => b.name),entry.via?.label,title].filter(Boolean).join(" · ");
    if (entry.via) add({owner_version:1,owner_kind:"flow_transition",owner_id:entry.via.id},prefix);
    if (entry.reference) continue;
    add({owner_version:1,owner_kind:"node_entry",owner_id:source.id},prefix,source);
    const context = {owner_version:1,context_node_id:source.id} as const;
    const answers = new Map<string,string[]>();
    for (const row of dialogueDocument?.elements ?? []) {
      if (row.kind !== "choice") continue;
      for (const option of row.options) if (option.next_element_id) {
        const labels = answers.get(option.next_element_id) ?? [];
        labels.push(option.text);
        answers.set(option.next_element_id,labels);
      }
    }
    for (const row of dialogueDocument?.elements ?? []) {
      const label = row.kind === "line" ? row.text : row.prompt;
      add({...context,owner_kind:"dialogue_element",owner_id:row.id},
        [prefix,answers.get(row.id)?.join(" / "),label].filter(Boolean).join(" · "),source,
        {kind:row.kind === "line" ? "line" : "prompt",elementId:row.id});
      if (row.kind === "choice") for (const option of row.options) {
        add({...context,owner_kind:"dialogue_option",owner_id:option.id},prefix+" · "+option.text,source,
          {kind:"option",elementId:row.id,optionId:option.id});
      }
    }
    for (const stage of questDocument?.stages ?? []) for (const branch of stage.branches) {
      for (const owner_kind of ["quest_branch","quest_outcome"] as const) {
        add({...context,owner_kind,owner_id:branch.id},[prefix,stage.title,branch.label].join(" · "),source,
          {kind:"branch",stageId:stage.id,branchId:branch.id});
      }
    }
  }
  return transfers;
}

export function ItemContext({id,nodes,input,follow}:{id:string;nodes:Entity[];input:ItemInput;follow:(n:Entity,field?:CopyField)=>void}) {
  const initial = input.snapshot?.initial_states.find(s => s.flow_id === input.flowId)?.item_custody.find(i => i.item_node_id === id);
  const transfers = itemTransfers(id,input.story,input.projection);
  return <section className="space-y-2 border-t pt-2 text-sm">
    <strong>{tr("context.flow")}: {input.flowName ?? tr("story.noActiveFlow")}</strong>
    <p>{tr("narrativeState.initialHolder")}: {holderLabel(initial?.holder,nodes)}</p>
    <details>
      <summary className="cursor-pointer font-semibold">{tr("context.transfers")} ({transfers.length})</summary>
      <div className="max-h-72 overflow-auto">
        {transfers.map(({effect,label,source,field},index) => <div key={effect.bindingId+":"+index} className="mt-2 break-words">
          <p>{label}</p>
          <TemporalEffectSummary compact effect={effect} nodes={nodes}
            onOpenOwner={owner => source ? follow(source,field) : input.openOwner(owner)}/>
        </div>)}
      </div>
    </details>
  </section>;
}
