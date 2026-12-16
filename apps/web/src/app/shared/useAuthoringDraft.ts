import { useMemo, useRef, useState, type SetStateAction } from "react";

type Timeline<T> = {
  base: T;
  past: T[];
  current: T;
  future: T[];
  typing: Element | null;
};

// Documents are immutable JSON aggregates. Navigation and layout never enter this stack.
function same<T>(left: T, right: T) {
  return left === right || JSON.stringify(left) === JSON.stringify(right);
}

function start<T>(base: T): Timeline<T> {
  return { base, past: [], current: base, future: [], typing: null };
}

export function useAuthoringDraft<T extends object>(source: T, graphDocument?: T) {
  const [history, update] = useState(() => start(source));
  const { base, past, current, future } = history;
  // Initial runtime hydration may be fresher than the Graph projection. Only
  // a subsequent change of that projection can invalidate the loaded document.
  const initialGraph = useRef(graphDocument);
  const incoming = graphDocument && !same(initialGraph.current, graphDocument) ? graphDocument : source;
  const dirty = useMemo(() => !same(current, base), [current, base]);
  const changed = !same(base, incoming);
  if (changed && !dirty) update(start(incoming));

  function setDraft(action: SetStateAction<T>) {
    const active = document.activeElement;
    const typing = active instanceof HTMLTextAreaElement ||
      (active instanceof HTMLInputElement && active.type === "text") ? active : null;
    update((previous) => {
      const next = typeof action === "function" ? action(previous.current) : action;
      if (same(previous.current, next)) return previous;
      const merge = typing && previous.typing === typing;
      return {
        ...previous, current: next, typing, future: [],
        past: merge ? previous.past : [...previous.past.slice(-9), previous.current]
      };
    });
  }

  return {
    draft: current, setDraft, dirty,
    // An optimistic Graph echo is not an acknowledgement: retain history on rollback.
    stale: changed && dirty && !same(current, incoming),
    // A successful outcome command already persisted this aggregate.
    acknowledge: () => update(start(current)),
    canUndo: past.length > 0, canRedo: future.length > 0,
    endTyping: () => { if (history.typing) update((h) => ({ ...h, typing: null })); },
    undo: () => {
      const previous = past.at(-1);
      if (previous) update({ base, past: past.slice(0, -1), current: previous,
        future: [current, ...future], typing: null });
    },
    redo: () => {
      if (future[0]) update({ base, past: [...past, current], current: future[0],
        future: future.slice(1), typing: null });
    }
  };
}
