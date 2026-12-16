import { useLayoutEffect, useRef } from "react";
import { useState, type ReactNode } from "react";
import type { DialogueDocument } from "../../dialogue/contracts";
import {
  appendChoiceOption, appendDialogueElement, updateChoiceOption, updateDialogueChoice, updateDialogueLine,
  type DialogueElementKind
} from "../../dialogue/editor";
import { tr } from "../../localization/i18n";
import { DialogueNextSelect } from "./DialogueNextSelect";

/** Lines own one route; each choice answer owns its own independent route. */
export function findRoute(draft: DialogueDocument, origin: string) {
  for (const item of draft.elements) {
    if (item.kind === "line") {
      if (item.id === origin) return { ...item, choice: null };
    } else {
      const answer = item.options.find((option) => option.id === origin);
      if (answer) return { ...answer, choice: item.id };
    }
  }
  return null;
}

export function linkRoute(draft: DialogueDocument, origin: string, target: string | null) {
  const route = findRoute(draft, origin);
  if (!route || (target !== null && !draft.elements.some((item) => item.id === target))) return draft;
  const patch = { next_element_id: target };
  return route.choice ? updateChoiceOption(draft, route.choice, origin, patch) : updateDialogueLine(draft, origin, patch);
}

/** Appending and linking are one undoable change. Cancellation never allocates an ID. */
export function appendRoute(draft: DialogueDocument, origin: string, kind: DialogueElementKind, text: string) {
  if (!findRoute(draft, origin) || !text.trim() || (kind === "line" && !draft.participants.length)) return draft;
  const next = appendDialogueElement(draft, kind);
  const target = next.elements.at(-1)!.id;
  const written = kind === "choice"
    ? updateDialogueChoice(next, target, { prompt: text })
    : updateDialogueLine(next, target, { text });
  return linkRoute(written, origin, target);
}

export function DialogueRouteEditor({ draft, origin, onChange, onClose, onOutcomes, onSelect, speakers, effects, initialKind, panelLeft }: {
  panelLeft?: boolean;
  initialKind?: DialogueElementKind | null;
  onSelect?: (id: string) => void;
  speakers?: ReadonlyMap<string, string>;
  effects?: ReactNode;
  onOutcomes?: () => void;
  draft: DialogueDocument; origin: string; onChange: (draft: DialogueDocument) => void; onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { panel.current?.querySelector<HTMLElement>("textarea, input, select")?.focus({ preventScroll: true }); }, [origin]);
  const [kind, setKind] = useState<DialogueElementKind | null>(initialKind ?? null);
  const [text, setText] = useState("");
  const route = findRoute(draft, origin);
  const choice = draft.elements.find((el) => el.id === origin);
  const field = "mt-1 block w-full rounded border p-2";
  const speaker = draft.participants[0] ?? speakers?.keys().next().value;
  const panelClass = (panelLeft ? "left-3" : "right-3") + " absolute top-3 z-10 max-h-[92%] w-80 max-w-[95%] space-y-3 overflow-auto rounded-md border bg-white p-3 text-sm shadow-md";
  if (choice?.kind === "choice") return <div ref={panel} className={panelClass}>
    <label className="block">{tr("dialogue.prompt")}
      <textarea className={field} value={choice.prompt} onChange={(e) => onChange(updateDialogueChoice(draft, origin, { prompt: e.target.value }))} />
    </label>
    {choice.options.map((answer, i) => <label key={answer.id} className="block">{tr("dialogue.answerNumber", { count: i + 1 })}
      <input className={field} value={answer.text} onChange={(e) => onChange(updateChoiceOption(draft, origin, answer.id, { text: e.target.value }))} />
    </label>)}
    <button type="button" className="rounded border px-2 py-1" onClick={() => onChange(appendChoiceOption(draft, origin))}>{tr("dialogue.addAnswer")}</button>
    <button type="button" className="ml-3 text-slate-600 underline" onClick={onClose}>{tr("common.closeDialog")}</button>
  </div>;
  if (!route) return null;
  return <div ref={panel} className={panelClass}
    onKeyDown={(event) => {
      if (event.key === "Escape") { event.stopPropagation(); onClose(); }
    }}>
    <h4 className="truncate font-semibold">{route.text || route.id}</h4>
    {kind ? <form onSubmit={(event) => {
      event.preventDefault();
      const base = kind === "line" && !draft.participants.length && speaker ? { ...draft, participants: [speaker] } : draft;
      const next = appendRoute(base, origin, kind, text);
      onChange(next);
      if (onSelect) onSelect(next.elements.at(-1)!.id);
      else onClose();
    }}>
      <label>{tr(kind === "choice" ? "dialogue.prompt" : "common.text")}
        <input autoFocus className="my-2 w-full rounded border p-2" value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <button type="submit" className="rounded bg-slate-900 px-3 py-2 text-white disabled:opacity-40"
        disabled={!text.trim()}>{tr("common.create")}</button>
    </form> : <>
      {choice?.kind === "line" && speakers && <label className="block">{tr("dialogue.speaker")}
        <select className={field} value={choice.speaker_node_id} onChange={(e) => {
          const id = e.target.value;
          const base = draft.participants.includes(id) ? draft : { ...draft, participants: [...draft.participants, id] };
          onChange(updateDialogueLine(base, origin, { speaker_node_id: id }));
        }}>
          {Array.from(speakers, ([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>}
      <label className="block">{tr("common.text")}
        <textarea className={field} value={route.text} onChange={(e) => onChange(route.choice
          ? updateChoiceOption(draft, route.choice, origin, { text: e.target.value })
          : updateDialogueLine(draft, origin, { text: e.target.value }))} />
      </label>
      {onOutcomes && <button className="block font-medium text-teal-800" type="button" onClick={onOutcomes}>
        {tr("dialogue.externalOutcomes")}
      </button>}
      <DialogueNextSelect document={draft} label={tr("dialogue.next")} value={route.next_element_id}
        onChange={(id) => onChange(linkRoute(draft, origin, id))} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded border px-2 py-1 disabled:opacity-40"
          disabled={!speaker} onClick={() => setKind("line")}>{tr("dialogue.addLine")}</button>
        <button type="button" className="rounded border px-2 py-1" onClick={() => setKind("choice")}>{tr("dialogue.addChoice")}</button>
        <button type="button" className="rounded border px-2 py-1" onClick={() => {
          onChange(linkRoute(draft, origin, null));
          onClose();
        }}>{tr("dialogue.end")}</button>
      </div>
      {effects}
    </>}
    <button type="button" className="text-slate-600 underline" onClick={onClose}>
      {tr(kind ? "common.cancel" : "common.closeDialog")}
    </button>
  </div>;
}
