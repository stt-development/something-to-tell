import { CheckPrompt, CheckResult } from "../../playback/CheckPrompt";
import type { RollInput } from "../../playback/contracts";
import { changeLabel, guardLabel, trialRules } from "./trialPresentation";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { ArrowLeft, Pencil, Play, RotateCcw, X } from "lucide-react";
import { tr } from "../../localization/i18n";
import type { RuntimePlaybackPersistence } from "../../runtime/apiTypes";
import { DraftPlayback, prepareDraft, skipsDraftEntry, type DraftContext, type PlayableDraft } from "../../playback/draftPlayback";
import type { PlaybackSession } from "../../playback/contracts";
import { validateDialogueDocument } from "../../dialogue/contracts";
import { validateQuestDocument } from "../../quest/contracts";
import { playbackInitialState } from "../../playback/prepare";

type Source = DraftContext & { flows?: import("../../story-flow/contracts").StoryFlowSnapshot[]; api: RuntimePlaybackPersistence };
export const DraftSource = createContext<Source | null>(null);
type Props = { draft: PlayableDraft; id: string; selected: string | null; jump: (id: string) => void; stale: boolean };

export function DraftPlaytest(props: Props) {
  const source = useContext(DraftSource);
  const [open, setOpen] = useState(false);
  if (!source) return null;
  return <>
    <button type="button" className="inline-flex items-center gap-1 rounded px-3 py-1.5 text-sm font-semibold text-teal-800 hover:bg-teal-50"
      disabled={props.stale} onClick={() => setOpen(true)}><Play size={15}/>{tr("trial.title")}</button>
    {open && <Trial {...props} source={source} dismiss={() => setOpen(false)} />}
  </>;
}

/** Resolve selected answers and branches to their owning prompt or stage. */
export function trialEntries(draft: PlayableDraft, selected: string | null) {
  const entries = "stages" in draft
    ? draft.stages.map((s) => ({ id: s.id, label: s.title, children: s.branches }))
    : draft.elements.map((e) => ({ id: e.id, label: e.kind === "line" ? e.text : e.prompt,
      children: e.kind === "choice" ? e.options : [] }));
  const root = "stages" in draft ? draft.entry_stage_id : draft.entry_element_id;
  return { entries, start: entries.find(e => e.id === selected || e.children.some(c => c.id === selected))?.id ?? root };
}

function Trial({ draft, selected, jump, source, id, stale, dismiss }: Props & { source: Source; dismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const run = useRef<DraftPlayback | null>(null);
  const original = useRef(draft);
  const { entries, start } = trialEntries(draft, selected);
  const [entry, setEntry] = useState(start);
  const [session, show] = useState<PlaybackSession>();
  const [pending, busy] = useState(false);
  const [error, fail] = useState(false);
  const [flags, setFlags] = useState(() => playbackInitialState(source.state, source.flow ?? "draft").flags);
  const conditions = trialRules(draft);
  const quest = "stages" in draft;
  const invalid = !entry || (quest ? validateQuestDocument(draft) : validateDialogueDocument(draft)).length > 0;
  const step = session?.step;
  const dialogue = step?.dialogue;
  const names = new Map(source.nodes.map(n => [n.data.canonicalNodeId ?? n.id, n.data.title]));
  const labels = new Map(entries.flatMap(e => [
    [e.id, e.label] as const, ...e.children.map(c => [c.id, "text" in c ? c.text : c.label] as const)
  ]));

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => {
      element.close();
      void run.current?.close().catch(() => undefined);
    };
  }, []);
  // A chosen button disappears on the next step. Keep Escape and shortcuts
  // inside the trial instead of letting the underlying Graph clear selection.
  useEffect(() => {
    if (session && !pending) dialog.current?.querySelector<HTMLElement>("[data-trial-step]")?.focus();
  }, [session, pending]);
  const changed = stale || original.current !== draft;
  async function act(action: "start" | "restart" | "back" | "answer" | "branch", choice?: string, check?: RollInput) {
    if (pending || changed) return;
    busy(true);
    fail(false);
    try {
      if (action === "start" && entry) {
        const client = new DraftPlayback(source.api);
        run.current = client;
        show(await client.start(prepareDraft(source, id, draft, entry, flags), quest));
      } else if (action === "restart") {
        await run.current?.close();
        run.current = null;
        show(undefined);
        requestAnimationFrame(() => dialog.current?.querySelector("select")?.focus());
      } else if (action !== "start") {
        show(await run.current?.action(action, choice, false, check));
      }
    } catch { fail(true); }
    finally { busy(false); }
  }
  function edit(owner: string) {
    dismiss();
    jump(owner);
  }
  const actionClass = "flex items-center gap-2 rounded border bg-white px-3 py-2 text-sm hover:bg-teal-50 disabled:opacity-50";
  const choices = dialogue ? dialogue.options.map(o => ({ check:o.check, id: o.option_id, text: o.text, allowed: o.eligible, reason: o.condition }))
    : (step?.quest_branches ?? []).map(b => ({ check:b.check, id: b.branch_id, text: b.label, allowed: b.eligible, reason: b.condition_result?.expression }));
  return <dialog ref={dialog} aria-label={tr("trial.title")}
    className="m-auto max-h-[85dvh] w-[38rem] max-w-[94vw] overflow-auto rounded-lg border p-5 text-sm text-slate-800 shadow-xl backdrop:bg-black/25"
    onKeyDown={e => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); dismiss(); } }}
    onCancel={dismiss}>
    <div className="mb-4 flex items-center justify-between gap-3">
      <h3 className="min-w-0 truncate text-lg font-semibold">{tr("trial.title")}: {names.get(id)}</h3>
      <button type="button" className="icon-button" aria-label={tr("common.closeDialog")} onClick={dismiss}><X size={17}/></button>
    </div>
    {error && <p role="alert">{tr("playback.startFailed")}</p>}
    {changed ? <p role="alert">{tr("editor.stale")}</p> : invalid ? <p role="alert">{tr("trial.invalid")}</p> :
    <fieldset disabled={pending} className="min-w-0 space-y-3 break-words" aria-busy={pending}>
      {skipsDraftEntry(draft, entry) && <p role="status" className="border-l-2 border-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-950">
        {tr("trial.skipEntry")}
      </p>}
      {!session ? <>
        <label className="block">{tr("trial.from")}
          <select className="mt-1 block w-full rounded border p-2" value={entry ?? ""} onChange={e => setEntry(e.target.value)}>
            {entries.map((row, i) => <option key={row.id} value={row.id}>{i + 1}. {row.label || row.id}</option>)}
          </select>
        </label>
        {!!conditions.rules.length && <section className="space-y-2 rounded border bg-slate-50 p-3">
          <strong>{tr("trial.conditions")}</strong>
          {conditions.rules.map(rule => <p key={rule.id}>{rule.label}: <span className="text-teal-800">{guardLabel(rule.expression, names)}</span></p>)}
        </section>}
        {!!conditions.flags.length && <fieldset className="flex flex-wrap gap-3">
          <legend className="mb-1 font-semibold">{tr("trial.flags")}</legend>
          {conditions.flags.map(key => <label key={key} className="flex items-center gap-2">
            <input type="checkbox" checked={flags[key] ?? false} onChange={e => setFlags({ ...flags, [key]: e.target.checked })} />{key}
          </label>)}
        </fieldset>}
        <button type="button" className="flex items-center gap-2 rounded bg-teal-800 px-4 py-2 font-semibold text-white" onClick={() => void act("start")}>
          <Play size={15} />{tr("trial.start")}
        </button>
      </> : <>
        {quest && session.trace.map(t => t.quest_branch_id && <button className="block text-left text-slate-600 underline" key={t.sequence}
          type="button" onClick={() => edit(t.quest_branch_id!)}>{labels.get(t.quest_stage_before!)} → {labels.get(t.quest_branch_id)}</button>)}
        {dialogue?.turns.map((t, i) => <button key={i} type="button" className="block w-full whitespace-pre-wrap border-l-2 px-3 py-1 text-left hover:bg-slate-50"
          onClick={() => edit("element_id" in t ? t.element_id : t.option_id)}>
          {"speaker_node_id" in t && <strong className="block text-xs text-teal-800">{names.get(t.speaker_node_id)}</strong>}{t.text}
        </button>)}
        <div data-trial-step tabIndex={-1} className="border-l-4 border-teal-600 bg-teal-50 p-3">
          <strong>{dialogue ? dialogue.prompt : step?.title}</strong>
          {quest && <p className="whitespace-pre-wrap">{step?.summary}</p>}
          {session.status === "ended" && <p>{tr("playback.endingReached")}</p>}
          {step?.quest_stage_id && <button className="mt-2 text-teal-800 underline" type="button" onClick={() => edit(step.quest_stage_id!)}>{tr("common.edit")}</button>}
        </div>
        {session.trace.map(t=><CheckResult key={t.sequence} report={t.check_result}/>)}
        {session.pending_check ? <CheckResult blocked report={session.pending_check}/> : choices.map(c => <div key={c.id}>
          <div className="flex items-center gap-2">
            {c.check ? <CheckPrompt key={c.check.token} offer={c.check} label={c.text}
              disabled={!c.allowed || pending || changed} submit={check=>void act(quest?"branch":"answer",c.id,check)}/> :
            <button type="button" className={actionClass + " min-w-0 flex-1 text-left"} disabled={!c.allowed}
              onClick={() => void act(quest ? "branch" : "answer", c.id)}>{c.text}</button>}
            <button type="button" aria-label={tr("common.edit") + ": " + c.text} className="icon-button" onClick={() => edit(c.id)}><Pencil size={14}/></button>
          </div>
          {!c.allowed && !c.check && <p className="mt-1 text-xs text-amber-800">{tr("rules.locked")}: {c.reason && guardLabel(c.reason, names)}</p>}
        </div>)}
        {session.facts.filter(f => f.level === "error").map((f,i) => <p role="alert" key={i}>{f.message}</p>)}
        {session.trace.flatMap(t => t.state_changes.map(c => <p key={t.sequence + c.effect_id} className="rounded border p-2">
          {changeLabel(c, names)}
        </p>))}
        <div className="flex gap-2">
          <button type="button" className={actionClass} disabled={!session.trace.length} onClick={() => void act("back")}><ArrowLeft size={15}/>{tr("playback.back")}</button>
          <button type="button" className={actionClass} onClick={() => void act("restart")}><RotateCcw size={15}/>{tr("playback.restart")}</button>
        </div>
      </>}
    </fieldset>}
  </dialog>;
}
