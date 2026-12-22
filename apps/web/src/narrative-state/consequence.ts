import type { Consequence, Rule, PreviewCommand } from "./ruleContracts";
import { buildPlaybackPrepareCommand } from "../playback/prepare";
import type { DraftContext } from "../playback/draftPlayback";
import type { StoryFlowSnapshot } from "../story-flow/contracts";
import { domainDraftFromEffect, effectFromDomainDraft, type DomainEffectDraft } from "./editor";

export type Step = { id: string; draft: DomainEffectDraft };

export function openSteps(rule: Rule | null | undefined, project: string): Step[] {
  return rule?.kind === "Consequence" ? rule.steps.map(step => ({
    id: step.id,
    draft: domainDraftFromEffect({ ...step, effect_version: 1, repeat_policy: step.repeat_policy ?? "once", project_id: project })
  })) : [];
}

/** Step identity survives reorder. Project scope belongs to the enclosing document. */
export function consequence(steps: Step[], project: string): Consequence {
  return { version: 1, kind: "Consequence", steps: steps.map(({ draft, id }) => {
    const { project_id: _, ...step } = effectFromDomainDraft(draft, project, id);
    return step;
  }) };
}

export function previewCommand(source: DraftContext, flow: StoryFlowSnapshot, steps: Step[]): PreviewCommand {
  const rule = consequence(steps, source.project);
  // A holder or item need not appear as a story step in the selected flow.
  const targets = rule.steps.flatMap(step => {
    switch (step.operation) {
      case "transfer_item": return [step.payload.item_node_id, step.payload.from_holder.node_id, step.payload.to_holder.node_id];
      case "record_dialogue_choice": return [step.payload.dialogue_node_id];
      case "set_quest_status": return [step.payload.quest_node_id];
      default: return [];
    }
  }).filter((id): id is string => !!id);
  const input = buildPlaybackPrepareCommand(flow, source.nodes, [], [flow], source.state, targets);
  // Calls and exits belong to composition, not the standalone runtime snapshot.
  const { invocations, exits, bindings, ...snapshot } = flow;
  return { rule, definition: {
    definition_version: 1, project_id: source.project, flow_snapshot: snapshot,
    canonical_nodes: input.canonical_nodes, dialogue_documents: input.dialogue_documents,
    quest_documents: input.quest_documents, initial_state: input.initial_state,
    typed_effect_definitions: [], source_revision: input.source_revision
  }};
}
