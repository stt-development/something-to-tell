import { AuthoringMenu, useAuthoringMenu } from "../shared/AuthoringMenu";
import { Copy, Pencil, Trash2, Plus, ArrowUp, ArrowDown, Unlink, List, Link2 } from "lucide-react";
import { mapEdgeTypes, MapNavigation, tracePath, useMapLayout } from "../shared/AuthoringMap";
import {
  Background, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider,
  type Node, type NodeProps, type Edge
} from "@xyflow/react";
import { DoorOpen, Flag, GitBranch, MessageSquare } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { appendDialogueElement, appendChoiceOption, duplicateDialogueElement, moveDialogueElement, type DialogueElementKind } from "../../dialogue/editor";
import type { DialogueDocument } from "../../dialogue/contracts";
import { tr } from "../../localization/i18n";
import { DialogueRouteEditor, findRoute, linkRoute } from "./DialogueRouteEditor";
import { projectDialogue, type DialogueGroup } from "./dialogueMapProjection";

type MapProps = {
  diagnostic?: string;
  draft: DialogueDocument;
  onChange: (draft: DialogueDocument) => void;
  selected: string | null;
  onSelect: (id: string) => void;
  speakers: ReadonlyMap<string, string>;
  effects?: (owner: string) => ReactNode;
  onScript: (owner: string, action?: "delete" | "condition" | "details") => void;
  onOutcomes: (owner: string) => void;
  outcomes: ReadonlySet<string>;
};
type TurnNode = Node<MapProps & { group: DialogueGroup; compact: boolean }, "turn">;

function TurnGroup({ data }: NodeProps<TurnNode>) {
  const { group, draft, selected, onSelect, outcomes, speakers } = data;
  const first = group.items[0]!;
  const choice = first.kind === "choice";
  const entry = first.id === draft.entry_element_id;
  const rows = first.kind === "choice" ? [first, ...first.options] : group.items;
  return <div className={`w-[268px] rounded-md border bg-white shadow-sm ${choice ? "border-violet-300" : "border-cyan-300"}`}>
    <Handle type="target" isConnectableStart={false} position={Position.Left} style={{ width: 12, height: 12 }} />
    <div className={`flex h-8 items-center gap-2 rounded-t-md px-3 text-xs font-semibold ${choice ? "bg-violet-50 text-violet-900" : "bg-cyan-50 text-cyan-900"}`}>
      {choice ? <GitBranch size={14} /> : <MessageSquare size={14} />}
      {tr(choice ? "dialogue.choice" : "dialogue.line")}
      {entry && <span className="ml-auto flex items-center gap-1"><Flag size={12}/>{tr("dialogue.entry")}</span>}
    </div>
    {rows.map((row) => {
      const label = "prompt" in row ? row.prompt : row.text;
      const name = "speaker_node_id" in row ? speakers.get(row.speaker_node_id) : undefined;
      return <div className="relative" data-map-owner={row.id} key={row.id}>
        <button type="button" className={`nodrag flex ${data.compact ? "h-6" : "h-11"} w-full items-center gap-1 border-t px-3 text-left hover:bg-slate-50 ${selected === row.id ? "bg-cyan-100 ring-2 ring-inset ring-cyan-600" : ""}`}
          aria-pressed={selected === row.id} onClick={() => onSelect(row.id)}>
          <span className="min-w-0 flex-1 truncate">
            {name && !data.compact && <strong className="block truncate text-xs text-cyan-800">{name}</strong>}
            {label || row.id}
          </span>
          {data.diagnostic === row.id && <span className="font-bold text-rose-700">!</span>}
          {outcomes.has(row.id) && <DoorOpen size={14} className="text-amber-700" />}
        </button>
        {"next_element_id" in row && <Handle type="source" id={row.id} position={Position.Right} isConnectableEnd={false} style={{ width: 11, height: 11, background: "#0e7490" }} />}
      </div>;
    })}
  </div>;
}
const nodeTypes = { turn: TurnGroup };

/** Automatic placement is only a projection. Reserve enough space for every answer. */
function place(groups: DialogueGroup[], routes: ReturnType<typeof projectDialogue>["routes"]) {
  const columns = new Map<string, number>();
  const offsets = new Map<number, number>();
  const outgoing = new Map<string, string[]>();
  for (const { source, target } of routes) {
    const targets = outgoing.get(source) ?? [];
    targets.push(target);
    outgoing.set(source, targets);
  }
  return groups.map((group) => {
    const column = columns.get(group.id) ?? 0;
    columns.set(group.id, column);
    for (const target of outgoing.get(group.id) ?? []) {
      if (!columns.has(target)) columns.set(target, column + 1);
    }
    const y = offsets.get(column) ?? 0;
    const first = group.items[0]!;
    const count = first.kind === "choice" ? first.options.length + 1 : group.items.length;
    offsets.set(column, y + 100 + count * 44);
    return { x: column * 380, y };
  });
}

export function DialogueMap(props: MapProps) {
  const layout = useMapLayout();
  const menu = useAuthoringMenu(layout.capture);
  const [destination, setDestination] = useState<ReturnType<typeof layout.capture>>();
  const [panelLeft, setPanelLeft] = useState(false);
  const [creating, create] = useState<DialogueElementKind | null>(null);
  const [editing, edit] = useState<string | null>(null);
  function select(id: string) {
    setDestination(undefined);
    create(null);
    setPanelLeft(false);
    props.onSelect(id);
    edit(id);
  }
  const projection = useMemo(() => projectDialogue(props.draft, props.outcomes, layout.compact), [props.draft, props.outcomes, layout.compact]);
  const positions = useMemo(() => place(projection.groups, projection.routes), [projection]);
  const diagnostic = props.diagnostic && projection.byOwner.get(props.diagnostic);
  const path = tracePath(projection.routes, props.draft.entry_element_id, projection.byOwner.get(props.selected ?? ""), props.selected);
  const nodes: TurnNode[] = projection.groups.map((group, i) => ({
    id: group.id, position: layout.offsets.get(group.id) ?? positions[i]!, type: "turn", data: { ...props, compact: layout.compact, group, onSelect: select }
  }));
  const edges: Edge[] = projection.routes.map(({ origin, source, target }) => ({
    id: origin, source, target, sourceHandle: origin, type: "route",
    markerEnd: { type: MarkerType.ArrowClosed, color: path.has(origin) ? "#0e7490" : "#64748b" },
    style: { stroke: path.has(origin) ? "#0e7490" : "#64748b", opacity: !path.size || path.has(origin) ? 1 : 0.4 }
  }));
  // A first turn and its speaker are one history entry, even on a blank document.
  const [speaker, setSpeaker] = useState("");
  const firstSpeaker = speaker && props.speakers.has(speaker) ? speaker : props.draft.participants[0] ?? props.speakers.keys().next().value;
  function start(kind: "line" | "choice") {
    const draft = props.draft;
    const base = kind === "line" && firstSpeaker && !draft.participants.includes(firstSpeaker)
      ? { ...draft, participants: [...draft.participants, firstSpeaker] } : draft;
    const next = appendDialogueElement(base, kind, firstSpeaker);
    const id = next.elements.at(-1)!.id;
    layout.placeCard(id, menu.point?.position, 268, layout.compact ? 58 : 78);
    props.onChange(next);
    select(id);
    setPanelLeft((menu.point?.x ?? 0) > window.innerWidth / 2);
  }
  const owner = menu.point?.owner;
  const itemIndex = props.draft.elements.findIndex(el => el.id === owner);
  const item = props.draft.elements[itemIndex];
  const route = owner ? findRoute(props.draft, owner) : null;
  const commands = [
    { label: tr("dialogue.addLine"), icon: MessageSquare, disabled: !firstSpeaker, run: () => start("line") },
    { label: tr("dialogue.addChoice"), icon: GitBranch, disabled: false, run: () => start("choice") }
  ];
  if (owner && (item || route)) {
    commands.length = 0;
    commands.push(
      { label: tr("common.edit"), icon: Pencil, disabled: false, run: () => select(owner) },
      { label: tr("dialogue.flow"), icon: List, disabled: false, run: () => props.onScript(owner) }
    );
    commands.push({ label: tr("narrativeState.effects"), icon: List, disabled: false, run: () => props.onScript(owner, "details") });
    if (route?.choice) commands.push({ label: tr("common.condition"), icon: List, disabled: false, run: () => props.onScript(owner, "condition") });
    if (item?.kind === "choice") commands.push({
      label: tr("dialogue.addAnswer"), icon: Plus, disabled: false, run: () => {
        props.onChange(appendChoiceOption(props.draft, owner));
        select(owner);
      }
    });
    if (route) commands.push(
      { label: tr("dialogue.addLine"), icon: MessageSquare, disabled: !firstSpeaker, run: () => { select(owner); setDestination(menu.point?.position); create("line"); } },
      { label: tr("dialogue.addChoice"), icon: GitBranch, disabled: false, run: () => { select(owner); setDestination(menu.point?.position); create("choice"); } },
      { label: tr("dialogue.next"), icon: Link2, disabled: false, run: () => select(owner) },
      { label: tr("dialogue.end"), icon: Unlink, disabled: !route.next_element_id, run: () => props.onChange(linkRoute(props.draft, owner, null)) },
      { label: tr("dialogue.externalOutcomes"), icon: DoorOpen, disabled: false, run: () => props.onOutcomes(owner) }
    );
    if (item) commands.push(
      { label: tr("dialogue.setEntry"), icon: Flag, disabled: owner === props.draft.entry_element_id, run: () => props.onChange({ ...props.draft, entry_element_id: owner }) },
      { label: tr("common.duplicate"), icon: Copy, disabled: false, run: () => {
        const next = duplicateDialogueElement(props.draft, owner);
        const copy = next.elements[itemIndex + 1]!;
        layout.setCompact(false);
        layout.placeCard(copy.id, menu.point?.position, 268, 78 + (copy.kind === "choice" ? copy.options.length * 44 : 0));
        props.onChange(next);
      } },
      { label: tr("dialogue.moveUp"), icon: ArrowUp, disabled: !itemIndex, run: () => props.onChange(moveDialogueElement(props.draft, owner, "up")) },
      { label: tr("dialogue.moveDown"), icon: ArrowDown, disabled: itemIndex === props.draft.elements.length - 1, run: () => props.onChange(moveDialogueElement(props.draft, owner, "down")) }
    );
    commands.push({ label: tr("common.delete"), icon: Trash2, disabled: false, run: () => props.onScript(owner, "delete") });
  }
  return <div onContextMenuCapture={menu.context} className="relative h-[calc(100dvh-11rem)] min-h-80 bg-slate-50" role="region" aria-label={tr("dialogue.map")}>
    <ReactFlowProvider>
      <ReactFlow<TurnNode> onInit={layout.init} nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView minZoom={0.05}
        fitViewOptions={{ padding: 0.1, maxZoom: 1.1 }} deleteKeyCode={null}
        edgeTypes={mapEdgeTypes} onNodesChange={layout.move} elementsSelectable={false}
        onConnectStart={() => edit(null)}
        onConnect={({ sourceHandle, target }) => {
          if (sourceHandle) {
            props.onChange(linkRoute(props.draft, sourceHandle, target));
            props.onSelect(sourceHandle);
          }
        }}
        onConnectEnd={(event, connection) => {
          if (connection.isValid || !connection.fromHandle?.id) return;
          const point = "changedTouches" in event ? event.changedTouches[0] : event;
          if (point && document.elementFromPoint(point.clientX, point.clientY)?.classList.contains("react-flow__pane")) {
            select(connection.fromHandle.id);
            setDestination(layout.capture({ x: point.clientX, y: point.clientY }));
          }
        }}>
        <Background />
        <MapNavigation layout={layout} diagnostic={diagnostic} reveal={() => { edit(null); if (props.diagnostic) props.onSelect(props.diagnostic); }} />
      </ReactFlow>
    </ReactFlowProvider>
    {menu.point && <AuthoringMenu point={menu.point} commands={commands} close={() => menu.setPoint(null)} />}
    {!nodes.length && <div className="absolute left-1/2 top-1/2 flex w-80 max-w-full -translate-x-1/2 -translate-y-1/2 flex-wrap gap-3 rounded-md border bg-white p-4 text-sm shadow-sm">
      <label className="w-full">{tr("dialogue.speaker")}
        <select className="mt-1 w-full rounded border p-2" value={firstSpeaker ?? ""} onChange={(e) => setSpeaker(e.target.value)}>
          {Array.from(props.speakers, ([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <button type="button" className="rounded border px-3 py-2 disabled:opacity-40" disabled={!firstSpeaker} onClick={() => start("line")}>{tr("dialogue.addLine")}</button>
      <button type="button" className="rounded border px-3 py-2" onClick={() => start("choice")}>{tr("dialogue.addChoice")}</button>
    </div>}
    {editing && nodes.length > 0 && <DialogueRouteEditor panelLeft={panelLeft} speakers={props.speakers} effects={props.effects?.(editing)}
      onSelect={select} initialKind={creating} key={JSON.stringify([editing, creating])} origin={editing} draft={props.draft}
      onOutcomes={() => props.onOutcomes(editing)} onChange={(next) => {
        if (next.elements.length > props.draft.elements.length) {
          layout.setCompact(false);
          layout.placeCard(next.elements.at(-1)!.id, destination, 268, 78);
        }
        props.onChange(next);
      }} onClose={() => edit(null)} />}
  </div>;
}
