import { BaseEdge, Panel, getBezierPath, useReactFlow, type EdgeProps, type NodeChange, type XYPosition } from "@xyflow/react";
import { ChevronDown, ChevronUp, LayoutDashboard, Maximize, Minus, Plus, ScanSearch } from "lucide-react";
import { useRef, useState } from "react";
import { tr } from "../../localization/i18n";

export type MapRoute = { source: string; target: string; origin: string };

/** A single shortest prefix, then follow the selected branch to the next fork.
 * This is a visual trace only: no guard evaluation and no default answer. */
export function tracePath(routes: MapRoute[], entry: string | null, group: string | undefined, origin: string | null) {
  const highlighted = new Set<string>();
  if (!group || !origin) return highlighted;
  const outgoing = new Map<string, MapRoute[]>();
  for (const route of routes) {
    const list = outgoing.get(route.source) ?? [];
    list.push(route);
    outgoing.set(route.source, list);
  }
  const parents = new Map<string, MapRoute>();
  const queue = entry ? [entry] : [];
  for (let i = 0; i < queue.length; i++) {
    if (queue[i] === group) break;
    for (const route of outgoing.get(queue[i]!) ?? []) {
      if (route.target === entry || parents.has(route.target)) continue;
      parents.set(route.target, route);
      queue.push(route.target);
    }
  }
  for (let step = parents.get(group); step; step = parents.get(step.source)) highlighted.add(step.origin);
  const exits = outgoing.get(group) ?? [];
  let next = exits.find((edge) => edge.origin === origin);
  while (next && !highlighted.has(next.origin)) {
    highlighted.add(next.origin);
    const onward = outgoing.get(next.target) ?? [];
    next = onward.length === 1 ? onward[0] : undefined;
  }
  return highlighted;
}

/** View-only drag positions, independent of graph node positions and document history. */
export function useMapLayout() {
  const project = useRef<(point: XYPosition) => XYPosition>();
  function init(api: { screenToFlowPosition: (point: XYPosition) => XYPosition }) {
    project.current = api.screenToFlowPosition;
  }
  // Capture before the menu is clamped or a creation form changes the viewport.
  function capture(point: XYPosition) { return project.current?.(point); }
  function placeCard(id: string, point: XYPosition | undefined, width: number, height: number) {
    if (!point) return;
    setOffsets(previous => new Map(previous).set(id, { x: point.x - width / 2, y: point.y - height / 2 }));
  }
  const [offsets, setOffsets] = useState(new Map<string, XYPosition>());
  const [compact, setCompact] = useState(false);
  function move(changes: NodeChange[]) {
    if (!changes.some((change) => change.type === "position")) return;
    setOffsets((previous) => {
      const updated = new Map(previous);
      for (const change of changes) {
        if (change.type === "position" && change.position) updated.set(change.id, change.position);
      }
      return updated;
    });
  }
  return { init, capture, placeCard, offsets, move, compact, setCompact, arrange: () => setOffsets(new Map()) };
}

export function mapPath(props: Pick<EdgeProps, "sourceX" | "sourceY" | "targetX" | "targetY" | "sourcePosition" | "targetPosition">) {
  const { sourceX: x, sourceY: y, targetX: tx, targetY: ty } = props;
  if (tx > x) return getBezierPath(props)[0];
  // Route return arcs outside the two cards rather than through their text.
  const top = Math.min(y, ty) - 130;
  return `M ${x} ${y} C ${x + 80} ${y} ${x + 80} ${top} ${x} ${top} L ${tx} ${top} C ${tx - 80} ${top} ${tx - 80} ${ty} ${tx} ${ty}`;
}

function ReturnEdge(props: EdgeProps) {
  return <BaseEdge id={props.id} path={mapPath(props)} markerEnd={props.markerEnd} style={props.style} />;
}
export const mapEdgeTypes = { route: ReturnEdge };

export function MapNavigation({ layout, diagnostic, reveal }: {
  layout: ReturnType<typeof useMapLayout>; diagnostic?: string; reveal: () => void;
}) {
  const api = useReactFlow();
  function fit(id?: string) {
    requestAnimationFrame(() => void api.fitView({ nodes: id ? [{ id }] : undefined, maxZoom: 1.1, padding: 0.1 }));
  }
  const actions = [
    { icon: Minus, label: tr("map.zoomOut"), run: () => api.zoomOut() },
    { icon: Plus, label: tr("map.zoomIn"), run: () => api.zoomIn() },
    { icon: Maximize, label: tr("map.fit"), run: () => fit() },
    { icon: LayoutDashboard, label: tr("map.arrange"), run: () => { layout.arrange(); fit(); } },
    { icon: layout.compact ? ChevronDown : ChevronUp, label: tr(layout.compact ? "map.expand" : "map.collapse"),
      run: () => { layout.setCompact(!layout.compact); fit(); } },
    ...(diagnostic ? [{ icon: ScanSearch, label: tr("map.diagnostic"), run: () => {
      layout.setCompact(false);
      reveal();
      fit(diagnostic);
    } }] : [])
  ];
  return <Panel position="bottom-left" className="flex rounded-md border bg-white p-1 shadow-sm">
    {actions.map(({ label, icon: Icon, run }) => <button key={label} type="button" className="icon-button"
      aria-label={label} data-tooltip={label} onClick={run}><Icon size={16} /></button>)}
  </Panel>;
}
