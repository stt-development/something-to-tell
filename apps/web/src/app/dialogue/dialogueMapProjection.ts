import type { DialogueDocument, DialogueElement } from "../../dialogue/contracts";

export type DialogueGroup = { id: string; items: DialogueElement[] };
export type DialogueRoute = { origin: string; source: string; target: string };

export function destinations(item: DialogueElement) {
  return item.kind === "line" ? [item] : item.options;
}

/** A back edge splits the run at both ends. Use a stack so large scripts
 * and closed components without an entry are safe to visit. */
function loopBoundaries(items: Map<string, DialogueElement>) {
  const active = new Set<string>();
  const visited = new Set<string>();
  const boundary = new Set<string>();
  for (const root of items.keys()) {
    const stack = [{ id: root, exit: false }];
    while (stack.length) {
      const { id, exit } = stack.pop()!;
      if (exit) { active.delete(id); continue; }
      if (visited.has(id)) continue;
      visited.add(id);
      active.add(id);
      stack.push({ id, exit: true });
      for (const { next_element_id: next } of destinations(items.get(id)!)) {
        if (!next || !items.has(next)) continue;
        if (active.has(next)) {
          boundary.add(id);
          boundary.add(next);
        } else if (!visited.has(next)) stack.push({ id: next, exit: false });
      }
    }
  }
  return boundary;
}

/** Group only unambiguous consecutive turns. Edges keep the exact originating
 * answer, not the containing choice. No group IDs are written to the draft. */
export function projectDialogue(draft: DialogueDocument, outcomes: ReadonlySet<string>, groupLines = true) {
  const items = new Map(draft.elements.map((item) => [item.id, item]));
  const stops = loopBoundaries(items);
  const incoming = new Map<string, number>();
  for (const item of items.values()) {
    if (outcomes.has(item.id) || item.kind === "choice") stops.add(item.id);
    for (const { next_element_id: next } of destinations(item)) {
      if (next) incoming.set(next, (incoming.get(next) ?? 0) + 1);
    }
  }
  for (const [id, count] of incoming) if (count > 1) stops.add(id);

  const groups: DialogueGroup[] = [];
  const byOwner = new Map<string, string>();
  function collect(first: DialogueElement) {
    if (byOwner.has(first.id)) return;
    const group: DialogueGroup = { id: first.id, items: [] };
    groups.push(group);
    let item: DialogueElement | undefined = first;
    while (item && !byOwner.has(item.id)) {
      group.items.push(item);
      byOwner.set(item.id, first.id);
      if (item.kind === "choice") {
        for (const option of item.options) byOwner.set(option.id, first.id);
        break;
      }
      if (!groupLines || stops.has(item.id) || !item.next_element_id || stops.has(item.next_element_id)
        || item.next_element_id === draft.entry_element_id || group.items.length >= 5) break;
      item = items.get(item.next_element_id);
    }
  }

  // Follow links rather than presentation order, even after manual reordering.
  const queue = draft.entry_element_id ? [draft.entry_element_id] : [];
  for (const id of items.keys()) if (!incoming.has(id)) queue.push(id);
  const routes: DialogueRoute[] = [];
  let cursor = 0;
  function drain() {
    while (cursor < queue.length) {
      const item = items.get(queue[cursor++]!);
      if (!item || byOwner.has(item.id)) continue;
      collect(item);
      const last = groups.at(-1)!.items.at(-1)!;
      for (const { next_element_id } of destinations(last)) if (next_element_id) queue.push(next_element_id);
    }
  }
  drain();
  for (const id of items.keys()) if (!byOwner.has(id)) { queue.push(id); drain(); }
  for (const group of groups) {
    const last = group.items.at(-1)!;
    for (const { id, next_element_id } of destinations(last)) {
      const target = next_element_id && byOwner.get(next_element_id);
      if (target) routes.push({ origin: id, source: group.id, target });
    }
  }
  return { groups, routes, byOwner };
}
