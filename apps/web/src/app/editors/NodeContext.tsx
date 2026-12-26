import type { Edge, Node } from "@xyflow/react";
import { ArrowUpRight } from "lucide-react";
import { ItemContext, type ItemInput } from "./ItemContext";
import { tr } from "../../localization/i18n";
import type { NarrativeNodeData, NarrativeEdgeData } from "../../types";
import { displayNodeKind, displayRelationshipType } from "../workspaceShared";
import type { StoryFlowSnapshot } from "../../story-flow/contracts";
import type { CopyField } from "../story/storyCopy";

type Entity = Node<NarrativeNodeData>;
type Link = { open?: () => void; key?: string; node: Entity; detail: string; field?: CopyField };
export interface ContextInput {
  item?: ItemInput;
  node: Entity;
  nodes: Entity[];
  edges: Edge<NarrativeEdgeData>[];
}
type Follow = (node: Entity, field?: CopyField) => void;

export function ContextGroup({ title, links, follow }: { title: string; links: Link[]; follow: Follow }) {
  if (!links.length) return null;
  return <details className="border-t border-slate-200 py-2 text-sm">
    <summary className="cursor-pointer font-semibold text-slate-700">{title} ({links.length})</summary>
    <div className="mt-1 max-h-48 overflow-auto">
      {links.map(({ key, node, detail, field, open }) => (
        <button key={key ?? JSON.stringify([node.id, detail, field])} type="button" onClick={open ?? (() => follow(node, field))}
          className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-slate-100 disabled:opacity-60">
          <span className="min-w-0 flex-1 break-words"><span className="block font-medium">{node.data.title}</span>
            <span className="line-clamp-2 text-xs text-slate-600">{detail || displayNodeKind(node.data.kind)}</span></span>
          <ArrowUpRight size={14} className="shrink-0" aria-hidden/>
        </button>
      ))}
    </div>
  </details>;
}

/** Relationships belong to canonical IDs; scene appearances come from every placement. */
export function characterContext({node,nodes,edges}: ContextInput) {
  const id = node.data.canonicalNodeId ?? node.id;
  const byId = new Map(nodes.map(n => [n.id,n]));
  const factions = new Map<string, Link>();
  const relations = new Map<string, Link>();
  const scenes = new Map<string, Link>();
  const appearances: Link[] = [];
  for (const edge of edges) {
    if (edge.source !== id && edge.target !== id) continue;
    const peer = byId.get(edge.source === id ? edge.target : edge.source);
    const kind = edge.data?.relationshipType;
    if (!peer || kind === "contains") continue;
    if (kind === "member_of" && edge.source === id) factions.set(peer.id,{node:peer,detail:""});
    else {
      const label = kind && (!edge.data?.label || edge.data.label === kind) ? displayRelationshipType(kind) : edge.data?.label;
      const detail = (edge.source === id ? "→ " : "← ") + (label ?? "");
      relations.set(JSON.stringify([peer.id,detail]),{node:peer,detail});
    }
  }
  for (const other of nodes) {
    if ((other.data.canonicalNodeId ?? other.id) === id) {
      const seen = new Set<string>();
      let parent = other.parentId;
      while (parent && !seen.has(parent)) {
        seen.add(parent);
        const frame = byId.get(parent);
        if (!frame) break;
        if (frame.data.kind === "Scene") scenes.set(frame.data.canonicalNodeId ?? frame.id,{node:frame,detail:""});
        parent = frame.parentId;
      }
    }
    if (other.data.isLinkedInstance) continue;
    const dialogue = other.data.dialogueDocument;
    if (dialogue?.participants.includes(id)) {
      const lines = dialogue.elements.filter(el => el.kind === "line" && el.speaker_node_id === id);
      if (!lines.length) appearances.push({node:other,detail:""});
      for (const line of lines) if (line.kind === "line") appearances.push({
        node:other,detail:line.text,field:{kind:"line",elementId:line.id}
      });
    }
    if (other.data.questDocument?.quest_giver_node_id === id) appearances.push({node:other,detail:tr("quest.giver")});
  }
  return { factions:[...factions.values()], relations:[...relations.values()], appearances:[...scenes.values(),...appearances] };
}

/** Traverse visual parents independently from execution order and canonical edges. */
export function frameContext({node,nodes,edges}:ContextInput, flows:StoryFlowSnapshot[]) {
  const id = node.data.canonicalNodeId ?? node.id;
  const byId = new Map(nodes.map(n => [n.id,n]));
  const parents: Link[] = [], contents: Link[] = [], incoming: Link[] = [], outgoing: Link[] = [];
  const related = new Map<string, Link>();
  for (const other of nodes) {
    const seen = new Set([other.id]);
    const path: string[] = [];
    let parent = other.parentId;
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      const frame = byId.get(parent);
      if (!frame) break;
      if (other.id === node.id) parents.push({node:frame,detail:displayNodeKind(frame.data.kind)});
      if (parent === node.id) {
        contents.push({node:other,detail:[...path,displayNodeKind(other.data.kind)].join(" / ")});
        break;
      }
      path.unshift(frame.data.title);
      parent = frame.parentId;
    }
  }
  if (node.data.kind === "Scene") {
    for (const flow of flows) for (const transition of flow.transitions) {
      const detail = [flow.flow.name,transition.label].filter(Boolean).join(" · ");
      const from = byId.get(transition.source_node_id), to = byId.get(transition.target_node_id);
      if (from && transition.target_node_id === id) incoming.push({node:from,detail,key:transition.id});
      if (to && transition.source_node_id === id) outgoing.push({node:to,detail,key:transition.id});
    }
  } else {
    for (const edge of edges) {
      if (edge.source !== id && edge.target !== id || edge.data?.relationshipType === "contains") continue;
      const peer = byId.get(edge.source === id ? edge.target : edge.source);
      if (peer && ["Event","Character"].includes(peer.data.kind)) related.set(peer.id,{node:peer,detail:displayNodeKind(peer.data.kind)});
    }
  }
  return {parents,contents,incoming,outgoing,related:[...related.values()]};
}

/** Only stored references count, never title matches in free prose. */
export function explicitLinks({node,nodes,edges}:ContextInput) {
  const id = node.data.canonicalNodeId ?? node.id;
  const byId = new Map(nodes.filter(n => !n.data.isLinkedInstance).map(n => [n.id,n]));
  const links: Link[] = [];
  for (const edge of edges) {
    if (edge.source !== id && edge.target !== id) continue;
    const type = edge.data?.relationshipType;
    if (type === "contains" || type === "member_of") continue;
    const peer = byId.get(edge.source === id ? edge.target : edge.source);
    if (!peer || peer.id === id || (node.data.kind === "Faction" && peer.data.kind !== "Faction")) continue;
    const label = type && (!edge.data?.label || edge.data.label === type) ? displayRelationshipType(type) : edge.data?.label;
    links.push({key:edge.id,node:peer,detail:(edge.source === id ? "→ " : "← ") + (label ?? "")});
  }
  if (node.data.kind === "Lore") for (const peer of byId.values()) {
    if (peer.data.outcome?.targetNodeIds.includes(id)) links.push({node:peer,detail:displayNodeKind(peer.data.kind)});
    if (peer.data.questDocument?.prerequisite_node_ids.includes(id)) links.push({node:peer,detail:tr("quest.requirements")});
    if (peer.data.questDocument?.reward_node_ids.includes(id)) links.push({node:peer,detail:tr("quest.rewards")});
  }
  return links;
}

/** A relationship describes context, never a playable route or an entry requirement. */
export function eventContext(input: ContextInput, flows: StoryFlowSnapshot[]) {
  const id = input.node.data.canonicalNodeId ?? input.node.id;
  const byId = new Map(input.nodes.map(node=>[node.id,node]));
  const people: Link[] = [], places: Link[] = [], references: Link[] = [];
  const incoming: Link[] = [], outgoing: Link[] = [];
  for (const link of explicitLinks(input)) {
    const kind = link.node.data.kind;
    if (kind === "Character" || kind === "Faction") people.push(link);
    else if (kind === "Location" || kind === "Scene") places.push(link);
    else references.push(link);
  }
  const visited = new Set([input.node.id]);
  let parent = input.node.parentId;
  while (parent && !visited.has(parent)) {
    visited.add(parent);
    const frame = byId.get(parent);
    if (!frame) break;
    if (!places.some(link=>link.node.id === frame.id)) places.push({node:frame,detail:tr("context.inside")});
    parent = frame.parentId;
  }
  for (const {flow,transitions} of flows) {
    if (flow.status === "archived") continue;
    for (const route of transitions) {
      const add = (links: Link[], peerId: string) => {
        const node = byId.get(peerId);
        if (!node) return;
        const open = input.item?.openOwner;
        links.push({node,key:route.id,
          detail:[flow.name,route.label,route.condition].filter(Boolean).join(" · "),
          open:open ? ()=>open({owner_version:1,owner_kind:"flow_transition",owner_id:route.id}) : undefined});
      };
      if (route.target_node_id === id) add(incoming,route.source_node_id);
      if (route.source_node_id === id) add(outgoing,route.target_node_id);
    }
  }
  return {people,places,references,incoming,outgoing};
}

/** Derived only while a node editor is mounted, never on every canvas card. */
export function NodeContext({follow,focus,flows,...input}: ContextInput & { follow: Follow; focus: Follow; flows: StoryFlowSnapshot[] }) {
  if (input.node.data.kind === "Event") {
    const event = eventContext(input,flows);
    return <>
      <ContextGroup title={tr("rules.participants")} links={event.people} follow={follow}/>
      <ContextGroup title={tr("rules.places")} links={event.places} follow={follow}/>
      <ContextGroup title={tr("context.references")} links={event.references} follow={follow}/>
      <ContextGroup title={tr("rules.approaches")} links={event.incoming} follow={follow}/>
      <ContextGroup title={tr("context.outgoing")} links={event.outgoing} follow={follow}/>
    </>;
  }
  if (input.node.data.kind === "Lore" || input.node.data.kind === "Faction") {
    return <ContextGroup title={input.node.data.kind === "Lore" ? tr("context.references") : tr("context.otherFactions")} links={explicitLinks(input)} follow={follow}/>;
  }
  if (input.node.data.kind === "Scene" || input.node.data.kind === "Location") {
    const {parents,contents,incoming,outgoing,related} = frameContext(input,flows);
    return <>
      <ContextGroup title={tr("context.inside")} links={parents} follow={focus}/>
      <ContextGroup title={tr("context.contents")} links={contents} follow={focus}/>
      <ContextGroup title={tr("context.related")} links={related} follow={follow}/>
      <ContextGroup title={tr("context.incoming")} links={incoming} follow={follow}/>
      <ContextGroup title={tr("context.outgoing")} links={outgoing} follow={follow}/>
    </>;
  }
  if (input.node.data.kind === "Item" && input.item) {
    const id = input.node.data.canonicalNodeId ?? input.node.id;
    const links: Link[] = [];
    for (const node of input.nodes) {
      if (node.data.isLinkedInstance || !node.data.questDocument) continue;
      const quest = node.data.questDocument;
      if (quest.prerequisite_node_ids.includes(id)) links.push({node,detail:tr("quest.requirements")});
      if (quest.reward_node_ids.includes(id)) links.push({node,detail:tr("quest.rewards")});
    }
    return <>
      <ItemContext id={id} nodes={input.nodes} input={input.item} follow={follow}/>
      <ContextGroup title={tr("context.usage")} links={links} follow={follow}/>
    </>;
  }
  if (input.node.data.kind !== "Character") return null;
  const {factions,relations,appearances} = characterContext(input);
  return <>
    <ContextGroup title={tr("context.factions")} links={factions} follow={follow}/>
    <ContextGroup title={tr("authoring.relationships")} links={relations} follow={follow}/>
    <ContextGroup title={tr("context.appearances")} links={appearances} follow={follow}/>
  </>;
}
