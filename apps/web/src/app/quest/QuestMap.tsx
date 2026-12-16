import { AuthoringMenu, useAuthoringMenu } from "../shared/AuthoringMenu";
import { ArrowDown, ArrowUp, Copy, Pencil, Plus, Trash2, ListFilter } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { QuestMapEditor, connectStage } from "./QuestMapEditor";
import { appendQuestStage, duplicateQuestStage, moveQuestStage, updateQuestStage } from "../../quest/editor";
import {
  useUpdateNodeInternals, Background, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider,
  type Edge, type Node, type NodeProps
} from "@xyflow/react";
import { DoorOpen, Flag, GitBranch, ListEnd, Unlink } from "lucide-react";
import { tr } from "../../localization/i18n";
import type { QuestDocument, QuestStage } from "../../quest/contracts";
import { mapEdgeTypes, MapNavigation, tracePath, useMapLayout, type MapRoute } from "../shared/AuthoringMap";

type Props = {
  draft: QuestDocument;
  selected: string | null;
  onSelect: (id: string) => void;
  diagnostic?: string;
  external: ReadonlyMap<string | undefined, string>;
  branchDetails?: (stage: QuestStage, branch: QuestStage["branches"][number]) => ReactNode;
  outcomeLink: (id: string) => ReactNode;
  onChange: (draft: QuestDocument) => void;
  remove: (stage: string, branch?: string) => void;
};
type StageNode = Node<Props & {
  stage: QuestStage; compact: boolean; detached: boolean;
}, "stage">;

/** First visit fixes a stage's depth. Shared tails are placed once; unreachable
 * stages stay editable in their own column. Nothing is derived from tags. */
export function projectQuest(draft: QuestDocument) {
  const stages = new Map(draft.stages.map((s) => [s.id, s]));
  const owner = new Map<string, string>();
  const routes: MapRoute[] = [];
  for (const stage of draft.stages) {
    owner.set(stage.id, stage.id);
    for (const branch of stage.branches) {
      owner.set(branch.id, stage.id);
      if (branch.target_stage_id && stages.has(branch.target_stage_id)) {
        routes.push({ source: stage.id, target: branch.target_stage_id, origin: branch.id });
      }
    }
  }
  const depth = new Map<string, number>();
  const queue = draft.entry_stage_id && stages.has(draft.entry_stage_id) ? [draft.entry_stage_id] : [];
  if (queue[0]) depth.set(queue[0], 0);
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!;
    for (const { target_stage_id: target } of stages.get(id)!.branches) {
      if (target && stages.has(target) && !depth.has(target)) {
        depth.set(target, depth.get(id)! + 1);
        queue.push(target);
      }
    }
  }
  const offsets = new Map<number, number>();
  const positions = draft.stages.map((stage) => {
    const column = depth.get(stage.id) ?? -1;
    const y = offsets.get(column) ?? 0;
    offsets.set(column, y + 168 + stage.branches.length * 38);
    return { x: column * 390, y };
  });
  return { positions, depth, routes, owner };
}

function Stage({ data }: NodeProps<StageNode>) {
  const { stage, draft, detached, onSelect, selected, compact } = data;
  // React Flow otherwise retains port coordinates after a branch row changes.
  const card = useRef<HTMLDivElement>(null);
  const refresh = useUpdateNodeInternals();
  const ports = JSON.stringify(stage.branches.map(b => [b.id, data.external.has(b.id)]));
  useEffect(() => { if (card.current?.offsetWidth) refresh(stage.id); }, [refresh, stage.id, ports, compact]);
  return <div ref={card} className={`w-[270px] rounded-md border bg-white shadow-sm ${detached ? "border-amber-400" : "border-teal-300"}`}>
    <Handle type="target" position={Position.Left} isConnectableStart={false} data-tooltip={tr("quest.inputPort")} style={{ width: 18, height: 18, background: "#fff", border: "2px solid #0f766e" }} />
    <Handle type="source" position={Position.Right} isConnectableEnd={false} style={{ top: 16, width: 16, height: 16, background: "#0f766e", color: "white", lineHeight: "13px", textAlign: "center" }} data-tooltip={tr("quest.newPort")}>+</Handle>
    <div className="flex h-8 items-center gap-2 rounded-t-md bg-teal-50 px-3 text-xs font-semibold text-teal-900">
      {detached ? <><Unlink size={14}/>{tr("quest.detached")}</> :
        stage.id === draft.entry_stage_id ? <><Flag size={14}/>{tr("quest.entryStage")}</> :
          <><GitBranch size={14}/>{tr("quest.branchesCount", { count: stage.branches.length })}</>}
      {!stage.branches.length && <span className="ml-auto">{tr("quest.ending")}</span>}
    </div>
    <button className="nodrag block w-full truncate px-3 py-2 text-left text-sm font-semibold aria-pressed:bg-cyan-100"
      type="button" aria-pressed={selected === stage.id} onClick={() => onSelect(stage.id)}>
      {stage.title || stage.id}
    </button>
    {stage.branches.map((branch) => <div key={branch.id} data-map-owner={branch.id} className="relative">
      <button type="button" className={`nodrag flex w-full items-center gap-2 border-t px-3 text-left hover:bg-slate-50 aria-pressed:bg-cyan-100 ${compact ? "h-6" : "h-9"}`}
        aria-pressed={selected === branch.id} onClick={() => onSelect(branch.id)}>
        <span className="min-w-0 flex-1 truncate">{branch.label || branch.id}</span>
        {data.external.has(branch.id) ? <DoorOpen size={14} aria-label={tr("dialogue.externalOutcomes")} /> : !branch.target_stage_id && <ListEnd size={14} aria-label={tr("quest.ending")} />}
      </button>
      {!data.external.has(branch.id) && <Handle type="source" id={branch.id} isConnectableEnd={false} position={Position.Right} style={{ width: 16, height: 16, background: "#0e7490" }} data-tooltip={tr("quest.routePort")} />}
    </div>)}
  </div>;
}
const nodeTypes = { stage: Stage };

export function QuestMap(props: Props) {
  const root = useRef<HTMLDivElement>(null);
  // Only restore keyboard focus when switching views, not while typing in map controls.
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      root.current?.querySelector<HTMLButtonElement>(".react-flow__node button[aria-pressed=true]")?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, []);
  const [editing, edit] = useState<string | null>(null);
  function open(id: string) { edit(id); props.onSelect(id); }
  function connect(source: string, branch: string | null, target: string | null) {
    const next = connectStage(props.draft, source, branch, target);
    if (next === props.draft) return;
    props.onChange(next);
    open(branch ?? next.stages.find((s) => s.id === source)!.branches.at(-1)!.id);
  }
  const layout = useMapLayout();
  const map = useMemo(() => projectQuest(props.draft), [props.draft]);
  const menu = useAuthoringMenu(layout.capture);
  const active = props.draft.stages.find((s) => s.id === map.owner.get(editing ?? ""));
  const selected = map.owner.get(props.selected ?? "");
  const path = tracePath(map.routes, props.draft.entry_stage_id, selected, props.selected);
  const nodes: StageNode[] = props.draft.stages.map((stage, i) => ({
    // Provide the initial bounds before fitView so the first pointer gesture
    // cannot straddle the post-measurement camera adjustment.
    initialWidth: 272, initialHeight: 70 + stage.branches.length * (layout.compact ? 24 : 36),
    id: stage.id, type: "stage", position: layout.offsets.get(stage.id) ?? map.positions[i]!,
    data: { ...props, onSelect: open, stage, compact: layout.compact, detached: !map.depth.has(stage.id) }
  }));
  const edges: Edge[] = map.routes.map(({ origin, source, target }) => ({
    id: origin, source, target, type: "route", reconnectable: "target", sourceHandle: origin,
    markerEnd: { type: MarkerType.ArrowClosed }, style: { stroke: path.has(origin) ? "#0e7490" : "#64748b" }
  }));
  const owner = menu.point?.owner;
  const stage = props.draft.stages.find(s => s.id === map.owner.get(owner ?? ""));
  const branch = stage?.branches.find(b => b.id === owner);
  function addStage(link: boolean) {
    const next = appendQuestStage(props.draft);
    const id = next.stages.at(-1)!.id;
    const named = updateQuestStage(next, id, { title: tr("quest.stageNumber", { count: next.stages.length }) });
    // The target and connection form a single reversible edit.
    props.onChange(link && stage ? connectStage(named, stage.id, branch?.id ?? null, id) : named);
    layout.placeCard(id, menu.point?.position, 270, 70);
    if (menu.point && menu.point.x > (root.current?.getBoundingClientRect().right ?? innerWidth) - 330) {
      // Do not dock a new inspector over the drop position.
      edit(null);
      props.onSelect(id);
    } else open(id);
  }
  const commands = [{ label: tr("quest.addStage"), icon: Plus, run: () => addStage(false), disabled: false }];
  if (stage && owner) {
    const index = props.draft.stages.indexOf(stage);
    commands.length = 0;
    if (!menu.point?.drop) commands.push({ label: tr("common.edit"), icon: Pencil, run: () => open(owner), disabled: false });
    if (!branch || !props.external.has(branch.id)) {
      commands.push(
        { label: tr("map.linkNew"), icon: Plus, run: () => addStage(true), disabled: false },
        { label: tr("quest.internalTarget"), icon: GitBranch, disabled: props.draft.stages.length < 2, run: () => {
          menu.setPoint({ ...menu.point!, owner, choosing: true });
        } },
        { label: tr("quest.externalOutcome"), icon: DoorOpen, run: () => connect(stage.id, branch?.id ?? null, null), disabled: false }
      );
    }
    if (!menu.point?.drop) {
      if (!branch) commands.push(
        { label: tr("quest.addBranch"), icon: GitBranch, run: () => connect(stage.id, null, null), disabled: false },
        { label: tr("dialogue.setEntry"), icon: Flag, disabled: stage.id === props.draft.entry_stage_id, run: () => props.onChange({ ...props.draft, entry_stage_id: stage.id }) },
        { label: tr("quest.duplicateStage"), icon: Copy, disabled: false, run: () => {
          const next = duplicateQuestStage(props.draft, stage.id);
          const copy = next.stages[index + 1]!;
          layout.placeCard(copy.id, menu.point?.position, 270, 70 + copy.branches.length * (layout.compact ? 24 : 36));
          props.onChange(next);
        } },
        { label: tr("quest.moveStageUp"), icon: ArrowUp, disabled: index === 0, run: () => props.onChange(moveQuestStage(props.draft, stage.id, "up")) },
        { label: tr("quest.moveStageDown"), icon: ArrowDown, disabled: index === props.draft.stages.length - 1, run: () => props.onChange(moveQuestStage(props.draft, stage.id, "down")) }
      );
      else commands.push(
        { label: tr("common.condition"), icon: ListFilter, disabled: false, run: () => {
          open(owner);
          requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>("[data-turn-action=condition]")?.click());
        } },
        { label: tr("narrativeState.effectsAtStep"), icon: ListEnd, disabled: false, run: () => {
          open(owner);
          requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>("[data-state-effects]")?.click());
        } }
      );
      commands.push({ label: tr(branch ? "quest.deleteBranch" : "quest.deleteStage"), icon: Trash2,
        disabled: false, run: () => props.remove(stage.id, branch?.id) });
    }
  }
  if (menu.point?.choosing && stage) {
    commands.length = 0;
    for (const target of props.draft.stages) {
      if (target.id === stage.id) continue;
      commands.push({ label: target.title || target.id, icon: GitBranch, disabled: target.id === branch?.target_stage_id,
        run: () => connect(stage.id, branch?.id ?? null, target.id) });
    }
  }
  return <div ref={root} onContextMenuCapture={menu.context} className="relative flex h-[calc(100dvh-11rem)] min-h-80 bg-slate-50" role="region" aria-label={tr("quest.map")}>
    <div className="relative min-w-0 flex-1">
    <ReactFlowProvider>
      <ReactFlow<StageNode> onInit={layout.init} nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={mapEdgeTypes}
        fitView minZoom={0.05} fitViewOptions={{ padding: 0.1, maxZoom: 1.1 }} deleteKeyCode={null}
        elementsSelectable={false} onNodesChange={layout.move}
        isValidConnection={({ source, target }) => source !== target}
        edgesReconnectable reconnectRadius={16}
        onPaneClick={() => edit(null)}
        onReconnect={(edge, connection) => connect(edge.source, edge.id, connection.target)}
        onEdgeClick={(_, edge) => open(edge.id)}
        connectionRadius={28}
        onConnectEnd={(event, connection) => {
          const handle = connection.fromHandle;
          if (!handle || handle.type !== "source" || connection.isValid || connection.toHandle) return;
          const point = "changedTouches" in event ? event.changedTouches[0] : event;
          if (!point || !document.elementFromPoint(point.clientX, point.clientY)?.closest(".react-flow__pane")) return;
          const screen = { x: point.clientX, y: point.clientY };
          menu.setPoint({ ...screen, position: layout.capture(screen), owner: handle.id || handle.nodeId, drop: true });
        }}
        onConnect={({ source, sourceHandle, target }) => connect(source, sourceHandle, target)}>
        <Background />
        <MapNavigation layout={layout} diagnostic={map.owner.get(props.diagnostic ?? "")}
          reveal={() => { if (props.diagnostic) props.onSelect(props.diagnostic); }} />
      </ReactFlow>
    </ReactFlowProvider>
    <button type="button" className="absolute left-2 top-2 rounded-md border bg-white px-3 py-2 text-sm font-semibold shadow-sm"
      onClick={() => addStage(false)}>{tr("quest.addStage")}</button>
    </div>
    {menu.point && <AuthoringMenu point={menu.point} commands={commands} close={() => menu.setPoint(null)} />}
    {active && editing && <QuestMapEditor details={props.branchDetails} outcome={props.outcomeLink(editing)} key={editing} draft={props.draft} stage={active} selected={editing}
      change={props.onChange} dismiss={() => edit(null)} addBranch={() => connect(active.id, null, null)} remove={props.remove} />}
  </div>;
}
