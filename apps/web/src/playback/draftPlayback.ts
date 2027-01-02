import type { Node } from "@xyflow/react";
import type { DialogueDocument } from "../dialogue/contracts";
import type { QuestDocument } from "../quest/contracts";
import type { NarrativeStateSnapshot } from "../narrative-state/contracts";
import type { RuntimePlaybackPersistence } from "../runtime/apiTypes";
import type { StoryFlowSnapshot } from "../story-flow/contracts";
import type { NarrativeNodeData } from "../types";
import type { PlaybackDefinition, PlaybackSession, RollInput } from "./contracts";
import { buildPlaybackPrepareCommand, playbackSourceRevision } from "./prepare";

export type PlayableDraft = DialogueDocument | QuestDocument;
export type DraftContext = {
  nodes: Node<NarrativeNodeData>[];
  project: string;
  flow?: string;
  state: NarrativeStateSnapshot | null;
};

/** Compare stable IDs before the isolated document replaces its entry. */
export function skipsDraftEntry(draft: PlayableDraft, entry: string | null) {
  return !!entry && entry !== ("stages" in draft ? draft.entry_stage_id : draft.entry_element_id);
}

/** A one-member snapshot, never inserted into the project or main Playback store. */
export function prepareDraft(context: DraftContext, id: string, draft: PlayableDraft, entry: string,
  flags: Record<string, boolean>) {
  const flow = context.flow ?? "draft";
  const common = { project_id: context.project, created_at: "2000-01-01T00:00:00Z", updated_at: "2000-01-01T00:00:00Z", metadata: {} };
  const snapshot: StoryFlowSnapshot = {
    snapshot_version: 1, scene_boundaries: [], scene_children: {}, transitions: [],
    flow: { ...common, flow_version: 1, id: flow, entry_node_id: id, name: "Playtest",
      kind: "standalone", status: "active", description: "" },
    nodes: [{ ...common, flow_node_version: 1, id: "draft-member", node_id: id, flow_id: flow, presentation_order: 0 }]
  };
  const patch = "stages" in draft ? { questDocument: { ...draft, entry_stage_id: entry } }
    : { dialogueDocument: { ...draft, entry_element_id: entry } };
  const nodes = context.nodes.map((node) => (node.data.canonicalNodeId ?? node.id) === id
    ? { ...node, data: { ...node.data, ...patch } } : node);
  // Exclude only the entry slot, not the reply/branch effects owned by the same node.
  const state = context.state && skipsDraftEntry(draft, entry) ? {
    ...context.state,
    bindings: context.state.bindings.filter(({owner}) => owner.owner_kind !== "node_entry" || owner.owner_id !== id)
  } : context.state;
  const command = buildPlaybackPrepareCommand(snapshot, nodes, [], [snapshot], state);
  command.initial_state.flags = { ...command.initial_state.flags, ...flags };
  // State and effect targets need document ownership, not executable routes.
  // Keep the root single-member and never acquire bindings of context-only nodes.
  const refs = [...Object.keys(command.quest_documents), ...Object.keys(command.dialogue_documents)]
    .filter(key => key !== id);
  const snapshots = [snapshot];
  if (refs.length) {
    const contextId = flow === "draft-context" ? "draft-reference" : "draft-context";
    snapshots.push({ ...snapshot, flow: { ...snapshot.flow, id: contextId, entry_node_id: refs[0]! },
      nodes: refs.map((node_id, index) => ({ ...snapshot.nodes[0]!, id: "ref-" + index, node_id,
        flow_id: contextId, presentation_order: index })) });
  }
  command.snapshots = snapshots;
  command.source_revision = playbackSourceRevision({ snapshots, canonicalNodes: command.canonical_nodes,
    dialogueDocuments: command.dialogue_documents, questDocuments: command.quest_documents,
    typedEffects: command.typed_effects, initialState: command.initial_state });
  // Keep the original root out of the definition-builder payload.
  return { ...command, draftRoot: ("stages" in draft ? draft.entry_stage_id : draft.entry_element_id) ?? entry };
}

/** Each instance owns exactly one runtime ID, including late arrivals after unmount. */
export class DraftPlayback {
  private closed = false;
  private running = false;
  private session?: PlaybackSession;
  private definition?: PlaybackDefinition;

  constructor(private readonly api: RuntimePlaybackPersistence) {}

  async start(command: ReturnType<typeof prepareDraft>, quest: boolean) {
    if (this.closed || this.running) return;
    this.running = true;
    const { draftRoot, ...input } = command;
    const result = await this.api.preparePlayback(input);
    if (this.closed) return;
    if (!result.definition) throw new Error(result.facts.map((fact) => fact.message).join("; "));
    this.definition = result.definition;
    const session = await this.api.startPlayback({ command_version: 1, definition: result.definition,
      draft_quest: quest, draft_root: draftRoot, initial_state: null, visit_threshold: 3 });
    if (this.closed) {
      await this.api.closePlayback(session.id);
      return;
    }
    return this.session = session;
  }

  async action(action: "restart" | "back" | "answer" | "branch", id?: string, override = false, check?: RollInput) {
    if (this.closed || !this.session || !this.definition) return;
    const revision = { command_version: 1 as const, source_revision: this.session.source_revision };
    const key = this.session.id;
    const session = action === "restart"
      ? await this.api.restartPlayback(key, { command_version: 1, definition: this.definition, initial_state: null, visit_threshold: 3 })
      : action === "back" ? await this.api.backPlayback(key, revision)
      : await this.api.choosePlayback(key, { ...revision, allow_visit_threshold: override, ...(check ? {check} : {}),
        ...(action === "branch" ? { quest_branch_id: id } : { dialogue_option_id: id }) });
    if (this.closed) return;
    return this.session = session;
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    if (this.session) await this.api.closePlayback(this.session.id);
  }
}
