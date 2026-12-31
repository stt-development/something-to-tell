import { Dices, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CheckOutcome, DiceRoll } from "@something-to-tell/contracts/game-system";
import { tr } from "../../localization/i18n";
import { createRuntimeTransport } from "../../runtime/transport";
import { Input, Names, Tool } from "./BuilderFields";
import { sides, toDice, validBonus, validFace, type DiceDraft } from "./dice";
import type { Draft, Locale } from "./draft";

const selectStyle = "mt-1 block h-9 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 text-sm font-normal";
const modes = ["sum", "highest", "lowest"] as const;

export function DiceList({ draft, selected, select }: {
  draft: Draft; selected?: string; select(id: string): void;
}) {
  return <>
    <h3 className="mb-2 font-semibold">{tr("dice.sets")}</h3>
    {draft.dice.map(row => <button key={row.id} type="button" aria-pressed={selected === row.id}
      onClick={() => select(row.id)}
      className="flex w-full items-center justify-between gap-2 rounded-md p-2 text-left hover:bg-slate-100 aria-pressed:bg-sky-100 aria-pressed:text-sky-900">
      <span className="min-w-0 break-words">{row.name[draft.language] || tr("builder.unnamed")}</span>
      <strong className="text-xs">{toDice(row, draft.language) ? row.count + "d" + row.sides : "!"}</strong>
    </button>)}
  </>;
}

export function DiceEditor({ row, languages, patch, remove }: {
  row: DiceDraft; languages: Locale[]; patch(change: Partial<DiceDraft>): void; remove(): void;
}) {
  const language = languages[0]!;
  return <div className="space-y-4">
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1"><Names languages={languages} name={row.name}
        error={!row.name[language].trim() ? tr("builder.required") : undefined}
        change={name => patch({ name })} /></div>
      <div className="pt-5"><Tool label={tr("common.delete")} onClick={remove}><Trash2 size={16} /></Tool></div>
    </div>
    <div className="grid gap-3 text-xs font-semibold text-slate-600 sm:grid-cols-2">
      <label>{tr("dice.count")}<select className={selectStyle} value={row.count}
        onChange={event => patch({ count: +event.target.value })}>
        {Array.from({ length: 20 }, (_, i) => <option key={i}>{i + 1}</option>)}
      </select></label>
      <label>{tr("dice.sides")}<select className={selectStyle} value={row.sides}
        onChange={event => patch({ sides: Number(event.target.value) as DiceDraft["sides"] })}>
        {sides.map(n => <option key={n} value={n}>d{n}</option>)}
      </select></label>
      <label>{tr("dice.mode")}<select className={selectStyle} value={row.mode}
        onChange={event => patch({ mode: event.target.value as DiceDraft["mode"] })}>
        {modes.map(mode => <option key={mode} value={mode}>{tr(`dice.${mode}`)}</option>)}
      </select></label>
      <Input label={tr("dice.bonus")} numeric value={row.bonus} change={bonus => patch({ bonus })}
        error={!validBonus(row) ? tr("dice.invalidBonus") : undefined} />
    </div>
    <label className="flex items-center gap-2 font-semibold">
      <input type="checkbox" checked={row.manual_allowed} onChange={e => patch({ manual_allowed: e.target.checked })} />
      {tr("dice.allow")}
    </label>
    {/* Changed rules invalidate both manual inputs and late results, never trigger another roll. */}
    <TestRoll key={JSON.stringify(row)} row={row} language={language} />
  </div>;
}

export function TestRoll({ row, language, check }: {
  row: DiceDraft; language: Locale;
  check?: { body: object; value: number };
}) {
  const [manual, setManual] = useState(false);
  const [values, setValues] = useState<string[]>(() => Array(row.count).fill(""));
  const [result, setResult] = useState<DiceRoll>();
  const [outcome, setOutcome] = useState<CheckOutcome>();
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const resultPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (result) resultPanel.current?.scrollIntoView({ block: "nearest" });
  }, [result]);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const dice = toDice(row, language);
  const ready = dice && (!manual || values.every(value => validFace(value, row.sides)));
  function clear() { setResult(undefined); setOutcome(undefined); setFailed(false); }
  function cancel() {
    active.current?.abort();
    setPending(false);
    clear();
    setValues(Array(row.count).fill(""));
  }

  // A roll is a command, not a reactive preview or an authoring edit.
  async function submit() {
    if (!ready || pending) return;
    clear();
    setPending(true);
    const controller = new AbortController();
    active.current = controller;
    try {
      const inputs = manual ? { source: "manual", faces: values.map(Number) } : { source: "virtual" };
      const options = { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(check?.body ?? { dice }), ...inputs }), signal: controller.signal };
      const api = createRuntimeTransport();
      if (check) {
        const reply = await api.requestJson<CheckOutcome>("/game-systems/checks/roll", options);
        if (controller.signal.aborted) return;
        setOutcome(reply);
        setResult(reply.roll ?? undefined);
      } else {
        const reply = await api.requestJson<DiceRoll>("/game-systems/dice/roll", options);
        if (!controller.signal.aborted) setResult(reply);
      }
    } catch { if (!controller.signal.aborted) setFailed(true); }
    finally { if (!controller.signal.aborted) setPending(false); }
  }
  return <div className="min-w-0 space-y-3 border-t border-slate-200 pt-4">
    <h4 className="font-semibold">{tr("dice.test")}</h4>
    <div className="flex flex-wrap items-center justify-between gap-2">
      {row.manual_allowed && <fieldset disabled={pending} className="inline-flex rounded-md bg-slate-100 p-1">
        {(["virtual", "manual"] as const).map(source =>
          <button type="button" key={source} aria-pressed={manual === (source === "manual")}
            onClick={() => { if (manual !== (source === "manual")) { clear(); setManual(!manual); } }}
            className="rounded px-3 py-1 font-semibold text-slate-600 aria-pressed:bg-white aria-pressed:text-slate-950 aria-pressed:shadow-sm">
            {tr(`dice.${source}`)}
          </button>)}
      </fieldset>}
      {(pending || manual || result) && <button type="button" className="ml-auto rounded-md border border-slate-300 px-3 py-2 font-semibold"
        onClick={cancel}>{tr(pending ? "common.cancel" : "checks.reset")}</button>}
      <button type="button" disabled={!ready || pending} onClick={submit}
        className="inline-flex min-h-9 items-center gap-2 rounded-md bg-slate-900 px-3 font-semibold text-white disabled:opacity-40">
        <Dices size={16} />{tr(manual ? "dice.calculate" : "dice.roll")}
      </button>
    </div>
    {manual && <fieldset disabled={pending} className="grid grid-cols-3 gap-2 sm:grid-cols-5">
      {values.map((value, i) => <Input key={i} numeric label={tr("dice.die") + " " + (i + 1)}
        value={value} error={value && !validFace(value, row.sides) ? "1 … " + row.sides : undefined}
        change={next => { clear(); setValues(values.map((v, j) => i === j ? next : v)); }} />)}
    </fieldset>}
    {failed && <p role="alert" className="text-red-700">{tr("dice.failed")}</p>}
    {result && <div ref={resultPanel} role="status" className="space-y-2 rounded-md bg-slate-50 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span>{tr(`dice.${result.source}`)}:</span>
        {result.faces.map((face, i) => result.kept_indices.includes(i)
          ? <strong key={i} className="rounded border border-sky-300 bg-sky-50 px-2 py-1 text-sky-900">{face}</strong>
          : <s key={i} className="px-2 text-slate-500">{face}</s>)}
      </div>
      <output className="block break-words font-semibold tabular-nums">
        {result.kept.join(" + ")}{[result.bonus, check?.value ?? 0].filter(Boolean).map(n =>
          (n < 0 ? " − " : " + ") + Math.abs(n)).join("")} = {outcome?.total ?? result.total}
      </output>
      {outcome && <strong className={outcome.success ? "text-teal-700" : "text-red-700"}>
        {tr(outcome.success ? "checks.pass" : "checks.fail")}{outcome.overridden && " · " + tr("checks.override")}
      </strong>}
    </div>}
  </div>;
}
