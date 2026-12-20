import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Maximize2, Pencil } from "lucide-react";
import { validateDialogueDocument, type DialogueDocument } from "../../dialogue/contracts";
import { updateChoiceOption, updateDialogueChoice, updateDialogueLine } from "../../dialogue/editor";
import { validateQuestDocument, type QuestDocument } from "../../quest/contracts";
import { updateQuestBranch, updateQuestStage } from "../../quest/editor";
import { StyleRecommendationAction, StyleRecommendationRequest, type StyleRecommendationRuntimeContext } from "../style/StyleRecommendationRequest";
import { storyStyle } from "./storyStyle";
import { tr } from "../../localization/i18n";
import type { StoryDocumentSection } from "../../story-flow/storyDocument";
import type { NarrativeNodeData } from "../../types";
import { readCopy, storyAddress, type CopyField } from "./storyCopy";

type Copy = { text: string; speaker?: string; description?: string };
type Draft = NonNullable<ReturnType<typeof storyAddress>> & { original: Copy; anchor: HTMLElement };
type Actions = {
  style?: StyleRecommendationRuntimeContext;
  onOpen?: (section: StoryDocumentSection, field: CopyField) => void;
  editing?: boolean;
  source: (id: string) => NarrativeNodeData | undefined;
  quest: (id: string, document: QuestDocument) => void | Promise<boolean>;
  dialogue: (id: string, document: DialogueDocument) => void | Promise<boolean>;
};
const Open = createContext<Actions["onOpen"]>(undefined);
const Begin = createContext<((draft: Draft) => void) | null>(null);

/** Keep the draft outside projected rows, which can disappear during reconciliation. */
export function StoryCopyEditor({ children, ...actions }: Actions & { children: ReactNode }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const origin = useRef<{ row: HTMLElement; top: number; beat: HTMLElement | null } | null>(null);
  const [missing, setMissing] = useState(false);
  useLayoutEffect(() => {
    if (actions.editing || !origin.current) return;
    const { row, top, beat } = origin.current;
    origin.current = null;
    const target = row.isConnected ? row : beat;
    setMissing(!row.isConnected);
    if (!target?.isConnected) return;
    const reader = target.closest(".story-document-workspace");
    if (reader) reader.scrollTop += target.getBoundingClientRect().top - top;
    target.querySelector<HTMLElement>(row.isConnected ? ".story-copy-open" : ".story-beat-actions button")?.focus({ preventScroll: true });
  }, [actions.editing]);
  return <Open.Provider value={actions.onOpen && ((section, field) => {
    const row = document.activeElement?.closest<HTMLElement>(".story-copy-row");
    if (row) origin.current = { row, top: row.getBoundingClientRect().top, beat: row.closest(".story-document-beat") };
    setMissing(false);
    actions.onOpen?.(section, field);
  })}><Begin.Provider value={setDraft}>
    {missing && <button className="fixed bottom-4 right-4 z-50 rounded border bg-white p-3 shadow" onClick={() => setMissing(false)}>{tr("story.copyRemoved")}</button>}
    {children}
    {draft && <EditCopy draft={draft} actions={actions} close={() => setDraft(null)} />}
  </Begin.Provider></Open.Provider>;
}

export function CopyRow({ section, field, children }: {
  section: StoryDocumentSection; field: CopyField; children: ReactNode;
}) {
  const begin = useContext(Begin);
  const open = useContext(Open);
  const anchor = useRef<HTMLDivElement>(null);
  function edit() {
    const address = storyAddress(section, field);
    const original = readCopy(section.node.data, field);
    if (address && original && anchor.current) begin?.({ ...address, original, anchor: anchor.current });
  }
  return <div ref={anchor} className="story-copy-row" onDoubleClick={event => { if (!(event.target as Element).closest("button")) edit(); }}>
    {children}
    {open && <button type="button" className="story-copy-pencil story-copy-open"
      aria-label={tr("authoring.openFullEditor")} data-tooltip={tr("authoring.openFullEditor")}
      onClick={event => {
        // Safari does not focus a button on pointer click by default.
        event.currentTarget.focus({ preventScroll: true });
        open(section, field);
      }}><Maximize2 size={14}/></button>}
    <button className="story-copy-pencil" type="button" onClick={edit}
      aria-label={tr("authoring.editText")} data-tooltip={tr("authoring.editText")}><Pencil size={14}/></button>
  </div>;
}

function EditCopy({ draft, actions, close }: { draft: Draft; actions: Actions; close: () => void }) {
  const { field, nodeId, original, anchor } = draft;
  const [value, setValue] = useState(original);
  const [review, setReview] = useState(false);
  const [approval, setApproval] = useState<() => Promise<void>>();
  const dirty = value.text !== original.text || value.speaker !== original.speaker || value.description !== original.description;
  const launch = actions.style && storyStyle(nodeId, actions.source(nodeId)?.title ?? "", field,
    field.kind === "stage" ? original.description ?? "" : original.text);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const ref = useRef<HTMLDialogElement>(null);
  const participants = actions.source(nodeId)?.dialogueDocument?.participants ?? [];
  // Native modality prevents navigation through the toolbar while a draft is open.
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const rect = anchor.getBoundingClientRect();
    dialog.style.width = Math.max(320, Math.min(rect.width, 720)) + "px";
    dialog.showModal();
    function align() {
      dialog.style.left = Math.max(8, Math.min(rect.left, innerWidth - dialog.offsetWidth - 8)) + "px";
      dialog.style.top = Math.max(8, Math.min(rect.top, innerHeight - dialog.offsetHeight - 8)) + "px";
    }
    align();
    dialog.querySelector("textarea")?.focus({ preventScroll: true });
    const observer = new ResizeObserver(align);
    observer.observe(dialog);
    window.addEventListener("resize", align);
    const protect = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", protect);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", align);
      window.removeEventListener("beforeunload", protect);
      dialog.close();
      anchor.querySelector<HTMLButtonElement>(".story-copy-pencil:not(.story-copy-open)")?.focus({ preventScroll: true });
    };
  }, [anchor]);

  async function save() {
    if (saving) return;
    const source = actions.source(nodeId);
    const current = source && readCopy(source, field);
    if (!source || !current || current.text !== original.text || current.speaker !== original.speaker || current.description !== original.description) {
      setError(tr("editor.stale"));
      return;
    }
    // Merge only the addressed copy into the freshest aggregate, never a saved snapshot.
    let write: () => void | Promise<boolean>;
    if (approval) {
      write = async () => { await approval(); return true; };
    } else if ("elementId" in field && source.dialogueDocument) {
      const base = source.dialogueDocument;
      const document = field.kind === "option"
        ? updateChoiceOption(base, field.elementId, field.optionId, { text: value.text })
        : field.kind === "prompt"
          ? updateDialogueChoice(base, field.elementId, { prompt: value.text })
          : updateDialogueLine(base, field.elementId, { text: value.text, speaker_node_id: value.speaker! });
      if (validateDialogueDocument(document).length) return setError(tr("story.invalidCopy"));
      write = () => actions.dialogue(nodeId, document);
    } else if (!("elementId" in field) && source.questDocument) {
      const base = source.questDocument;
      const document = field.kind === "objective" ? { ...base, objective: value.text }
        : field.kind === "branch" ? updateQuestBranch(base, field.stageId, field.branchId, { label: value.text })
          : updateQuestStage(base, field.stageId, { title: value.text, description: value.description ?? "" });
      if (validateQuestDocument(document).length) return setError(tr("story.invalidCopy"));
      write = () => actions.quest(nodeId, document);
    } else return setError(tr("editor.stale"));
    setSaving(true);
    try {
      if (await write() !== false) return close();
    } catch { /* Leave the draft available for copying or retry. */ }
    setError(tr("editor.saveFailed"));
    setSaving(false);
  }

  return <dialog ref={ref} className="story-copy-dialog" aria-label={tr("authoring.editText")}
    onCancel={event => { event.preventDefault(); if (review) setReview(false); else if (!saving) close(); }}
    onKeyDown={event => event.stopPropagation()}>
    {review && launch && actions.style ? <div className="p-4"><StyleRecommendationRequest
      {...actions.style} launch={launch} onClose={() => setReview(false)}
      onStage={(text, commit) => {
        setValue(field.kind === "stage" ? { ...original, description: text } : { ...original, text });
        setApproval(() => commit);
        setReview(false);
      }}
    /></div> : <form className="story-node-inline" onSubmit={event => { event.preventDefault(); void save(); }}>
      {field.kind === "line" && <label>{tr("dialogue.speaker")}
        <select disabled={saving || Boolean(approval)} value={value.speaker} onChange={event => setValue({ ...value, speaker: event.target.value })}>
          {participants.map(id => <option value={id} key={id}>{actions.source(id)?.title ?? tr("story.unknownSpeaker")}</option>)}
        </select>
      </label>}
      {field.kind === "stage" ? <>
        <label>{tr("common.title")}<input className="block w-full rounded border p-2" disabled={saving || Boolean(approval)}
          value={value.text} onChange={event => setValue({ ...value, text: event.target.value })}/></label>
        <label>{tr("common.description")}<textarea disabled={saving || Boolean(approval)} value={value.description}
          onChange={event => setValue({ ...value, description: event.target.value })}/></label>
      </> : <textarea disabled={saving || Boolean(approval)} aria-label={tr("authoring.editText")} value={value.text}
        onChange={event => setValue({ ...value, text: event.target.value })}/>}
      {error && <p role="alert">{error}</p>}
      <div className="story-copy-actions flex flex-wrap items-center justify-end gap-2">
        {launch && !approval && <StyleRecommendationAction launch={launch} disabled={dirty || saving || !launch.sourceText.trim()} onLaunch={() => setReview(true)} />}
        <button type="button" disabled={saving} onClick={close}>{tr("common.cancel")}</button>
        <button className="story-inline-save" disabled={saving || (!value.text.trim() && field.kind !== "objective") || !dirty} type="submit">{tr("authoring.saveText")}</button>
      </div>
    </form>}
  </dialog>;
}
