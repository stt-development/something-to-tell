import { copyOwner, type CopyField } from "../story/storyCopy";
import { SelectionLayout } from "./SelectionDetails";
import { ArrowLeft, ChevronRight, Redo2, Save, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { tr } from "../../localization/i18n";
import { RemoteRecoveryLauncher } from "../project/RemoteRecoveryContext";

export type EditorOrigin = { storyField?: CopyField; parent?: string; project: string; mode: "relationships" | "story" | "flow" };
export type EditorWrite = void | Promise<boolean>;

/** Summary and structured text have independent history owners. Never replay a
 * successful summary update when retrying a rejected document. */
export function useEditorSave(options: {
  summary: string; stale: boolean; documentDirty: boolean; onSaveText: (text: string) => EditorWrite;
  onSaveDocument: () => EditorWrite; onClose: () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const summaryBase = useRef(options.summary);
  const stale = options.stale || (text !== null && summaryBase.current !== options.summary && text !== options.summary);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function saveOutcome(write: () => EditorWrite, acknowledge: () => void) {
    if (pending.current || stale) return;
    pending.current = true;
    setSaving(true);
    setFailed(false);
    try {
      const result = write();
      if (result && !await result) throw new Error("outcome");
      if (mounted.current) acknowledge();
    } catch {
      setFailed(true);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  async function save(close: boolean) {
    if (stale || pending.current) return;
    pending.current = true;
    setSaving(true);
    setFailed(false);
    try {
      if (text !== null) {
        const result = options.onSaveText(text);
        if (result && !await result) throw new Error("summary");
        if (!mounted.current) return;
        setText(null);
      }
      if (close && options.documentDirty) {
        const result = options.onSaveDocument();
        if (result && !await result) throw new Error("document");
      }
      if (close && mounted.current) options.onClose();
    } catch {
      setFailed(true);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }
  return {
    nodeText: text ?? options.summary,
    stale,
    setNodeText: (value: string) => {
      if (text === null) summaryBase.current = options.summary;
      setText(value === options.summary ? null : value);
    },
    textDirty: text !== null, dirty: options.documentDirty || text !== null,
    save, saveOutcome, saving, failed
  };
}

/** Cover the current surface without unmounting its viewport or navigation. */
export function AuthoringWorkspace({ history, origin, title, saveLabel, state, invalid, loading, onClose, children, overlay }: {
  history: { canUndo: boolean; canRedo: boolean; undo(): void; redo(): void; endTyping(): void };
  overlay?: ReactNode;
  origin?: EditorOrigin; title: string; saveLabel: string; state: ReturnType<typeof useEditorSave>;
  invalid: boolean; loading?: boolean; onClose: () => void; children: ReactNode;
}) {
  const [confirm, setConfirm] = useState(false);
  const [missingSource, setMissingSource] = useState(false);
  const launcher = useRef(document.activeElement);
  const back = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const blocked = state.stale || invalid;
  const locked = Boolean(loading || state.saving);
  useEffect(() => {
    const target = launcher.current;
    const frame = requestAnimationFrame(() => {
      if (!origin?.storyField) back.current?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
      if (target instanceof HTMLElement) target.focus({ preventScroll: true });
    };
  }, []);
  // Wait for the loaded aggregate, then focus within this workspace, not a parked editor.
  useEffect(() => {
    const field = origin?.storyField;
    if (!field || loading) return;
    const frame = requestAnimationFrame(() => {
      const root = back.current?.closest("section");
      const target = field.kind === "objective" ? root?.querySelector<HTMLElement>("textarea[id^=quest-objective-]")
        : Array.from(root?.querySelectorAll<HTMLElement>("[data-canon-owner-id]") ?? [])
          .find(item => item.dataset.canonOwnerId === copyOwner(field)
            && (field.kind !== "stage" || item.tagName === "ARTICLE")
            && (field.kind !== "branch" || item.tagName === "DIV"));
      setMissingSource(!target);
      (target ?? back.current)?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [origin?.storyField, loading]);
  useEffect(() => {
    if (confirm) cancel.current?.focus();
  }, [confirm]);
  function leave() {
    if (state.saving) return;
    if (state.dirty) setConfirm(true);
    else onClose();
  }
  function resume() {
    setConfirm(false);
    back.current?.focus();
  }
  function submit() {
    if (blocked || locked) return;
    setConfirm(false);
    void state.save(true);
  }
  const mode = origin?.mode === "relationships" ? "graph" : origin?.mode ?? "graph";
  return <><section aria-label={title} aria-modal="true" role="dialog"
    className={overlay ? "hidden" : "fixed inset-0 z-50 flex min-w-0 flex-col bg-white text-slate-900"}
    onBlur={history.endTyping}
    onKeyDown={(event) => {
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && (key === "z" || key === "y")) {
        event.stopPropagation();
        // Native undo belongs to the field, never to the project below the editor.
        if ((event.target as HTMLElement).closest("input,textarea,[contenteditable=true]")) return;
        event.preventDefault();
        if (!locked && !confirm) {
          if (key === "y" || event.shiftKey) history.redo();
          else history.undo();
        }
      }
      if (event.key === "Escape") {
        event.stopPropagation();
        if (!event.defaultPrevented) confirm ? resume() : leave();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        event.stopPropagation();
        submit();
      }
    }}>
    <div className="flex shrink-0 items-center gap-2 border-b border-slate-200 px-4 py-3">
      <button ref={back} type="button" className="icon-button" disabled={state.saving}
        aria-label={tr("editor.back")} data-tooltip={tr("editor.back")} onClick={leave}>
        <ArrowLeft size={18} />
      </button>
      {origin && <span className="hidden max-w-[25%] truncate text-sm text-slate-500 md:block">{origin.project}</span>}
      <ChevronRight className="shrink-0 text-slate-400" size={16} />
      <button type="button" className="text-sm text-slate-600 hover:underline" disabled={state.saving}
        onClick={leave}>{origin?.parent ?? tr(`workspace.${mode}`)}</button>
      <ChevronRight className="shrink-0 text-slate-400" size={16} />
      <h2 className="min-w-0 flex-1 truncate text-base font-semibold" title={title}>{title}</h2>
      <button type="button" className="icon-button disabled:opacity-40" aria-label={tr("editor.undo")}
        data-tooltip={tr("editor.undo")} disabled={locked || confirm || !history.canUndo} onClick={history.undo}>
        <Undo2 size={17} />
      </button>
      <button type="button" className="icon-button disabled:opacity-40" aria-label={tr("editor.redo")}
        data-tooltip={tr("editor.redo")} disabled={locked || confirm || !history.canRedo} onClick={history.redo}>
        <Redo2 size={17} />
      </button>
      <RemoteRecoveryLauncher />
      <button className="inline-flex shrink-0 items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        disabled={locked || blocked} type="button" onClick={submit}>
        <Save size={16} />{state.saving ? tr("common.saving") : saveLabel}
      </button>
      <button type="button" className="icon-button" aria-label={tr("common.closeDialog")}
        data-tooltip={tr("common.closeDialog")} disabled={state.saving} onClick={leave}><X size={18} /></button>
    </div>
    {missingSource && <div role="status">{tr("story.copyRemoved")}</div>}
    {state.stale && <div role="alert" className="bg-amber-50 px-5 py-3 text-sm text-amber-900">{tr("editor.stale")}</div>}
    {state.failed && <div role="alert" className="bg-rose-50 px-5 py-3 text-sm text-rose-800">{tr("editor.saveFailed")}</div>}
    {confirm && <div role="alertdialog" aria-label={tr("projects.unsavedTitle")}
      className="flex flex-wrap items-center justify-end gap-3 border-b bg-amber-50 px-5 py-3 text-sm">
      <strong className="mr-auto">{tr("editor.leave")}</strong>
      <button type="button" className="rounded border bg-white px-3 py-2" ref={cancel} onClick={resume}>{tr("common.cancel")}</button>
      <button type="button" className="rounded border bg-white px-3 py-2 text-rose-700" onClick={onClose}>{tr("projects.discard")}</button>
      <button type="button" disabled={blocked || locked} className="rounded bg-slate-900 px-3 py-2 text-white disabled:opacity-50"
        onClick={submit}>{tr("common.save")}</button>
    </div>}
    <div className="flex min-h-0 flex-1 flex-col" ref={(el) => { if (el) el.inert = confirm || locked; }}>
      <SelectionLayout>{children}</SelectionLayout>
    </div>
  </section>{overlay}</>;
}
