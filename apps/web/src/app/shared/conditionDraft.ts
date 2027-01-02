import type { EditableCondition, PlaybackState } from "../../playback/contracts";
import type { NarrativeNodeData } from "../../types";
import type { Node } from "@xyflow/react";

export const blankOperand = (): EditableCondition => ({ kind: "operand", path: "", operator: "", literal: "" });

/** Serialize deliberate visual edits only. Original whitespace and syntax otherwise belong to the author. */
export function expressionFor(rule: EditableCondition): string {
  if (rule.kind !== "operand") return "(" + rule.children.map(expressionFor).join(" " + rule.kind + " ") + ")";
  if (!rule.operator) return rule.path;
  return rule.operator.endsWith("in") ? [rule.literal, rule.operator, rule.path].join(" ")
    : [rule.path, rule.operator, rule.literal].join(" ");
}

export function pathsFor(rule: EditableCondition): string[] {
  return rule.kind === "operand" ? [rule.path] : rule.children.flatMap(pathsFor);
}

export function suggestOperands(nodes: Node<NarrativeNodeData>[], tabletop = false) {
  const values = new Map<string, string>();
  for (const node of nodes) {
    const { data } = node;
    if (data.isLinkedInstance) continue;
    const id = data.canonicalNodeId ?? node.id;
    values.set("visited." + id, data.title);
    if (data.kind === "Item") {
      values.set("inventory." + id, data.title);
      values.set("items." + id + ".holder.kind", data.title);
      values.set("items." + id + ".holder.node_id", data.title);
      if (tabletop) values.set("items." + id + ".holder.equipped_by", data.title);
    }
    if (data.kind === "Dialogue") values.set("dialogue." + id + ".choices", data.title);
    if (data.kind === "Quest") values.set("quests." + id + ".status", data.title);
  }
  return values;
}

/** Preserve quoted or comma-containing option IDs; raw input still accepts a comma list. */
export function replyIds(value = ""):string[]{
  if(value.startsWith("[")){
    try {
      const ids:unknown=JSON.parse(value);
      if(Array.isArray(ids)&&ids.every(id=>typeof id==="string"))return ids;
    } catch { /* Continue with legacy free text. */ }
  }
  return value.split(",").map((v)=>v.trim()).filter(Boolean);
}

/** Disposable inputs for a single preview, never the active project's Playback state. */
export function temporaryState(values: Map<string, string>): PlaybackState {
  const state: PlaybackState = { state_version: 1, flags: Object.create(null), inventory_node_ids: [],
    item_holders: Object.create(null), visited_node_ids: [], quest_states: Object.create(null),
    dialogue_choice_ids: Object.create(null), applied_effect_ids: [] };
  for (const [path, value] of values) {
    const [scope, id] = path.split(".");
    if (!id) continue;
    if (scope === "dialogue") state.dialogue_choice_ids[id] = replyIds(value);
    if (!value) continue;
    if (scope === "flags") state.flags[id] = value === "true";
    if (scope === "inventory" && value === "true") state.inventory_node_ids.push(id);
    if (scope === "visited" && value === "true") state.visited_node_ids.push(id);
    if (scope === "quests" && ["active", "completed", "failed", "inactive"].includes(value)) {
      state.quest_states[id] = value as PlaybackState["quest_states"][string];
    }
    if (scope === "items") {
      const kind = values.get("items." + id + ".holder.kind");
      const node = values.get("items." + id + ".holder.node_id");
      if (kind === "player" || kind === "party" || kind === "unowned") state.item_holders[id] = { holder_version: 1, kind };
      else if (node && (kind === "character" || kind === "location" || kind === "faction")) {
        state.item_holders[id] = kind === "character" && values.get("items." + id + ".holder.equipped_by") === node
          ? { holder_version: 1, kind, node_id: node, equipped: true }
          : { holder_version: 1, kind, node_id: node };
      }
    }
  }
  return state;
}
