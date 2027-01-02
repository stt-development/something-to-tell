import { useState } from "react";
import { Trash2 } from "lucide-react";
import type { CheckPreview } from "@something-to-tell/contracts/game-system";
import { tr } from "../../localization/i18n";
import { Input, Names, Tool } from "./BuilderFields";
import { TestRoll } from "./DiceEditor";
import { trialVariants } from "./dice";
import { chance, overrides, singleFace, toCheck, type CheckDraft } from "./checks";
import { validAmount } from "./definitionFields";
import { finishDraft, type Draft, type Locale } from "./draft";
import { useSystemPreview } from "./useSystemPreview";

const select = "mt-1 block h-9 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 text-sm font-normal";
const label = "min-w-0 text-xs font-semibold text-slate-600";

export function CheckList({ draft, selected, choose }: {
  draft: Draft; selected?: string; choose(id: string): void;
}) {
  return <div className="mb-5">
    <h3 className="mb-2 font-semibold">{tr("builder.check")}</h3>
    {draft.checks.map(item => <button key={item.id} type="button" aria-pressed={selected === item.id}
      onClick={() => choose(item.id)}
      className="block w-full break-words rounded-md p-2 text-left hover:bg-slate-100 aria-pressed:bg-sky-100 aria-pressed:text-sky-900">
      {item.name[draft.language] || tr("builder.unnamed")}
      {!toCheck(item, draft) && <strong className="ml-1 text-red-700">!</strong>}
    </button>)}
  </div>;
}

type Props = {
  draft: Draft; row: CheckDraft; languages: Locale[];
  samples: Record<string, string>; resourceValue(id: string, initial: string): number | string;
  patch(change: Partial<CheckDraft>): void; remove(): void;
};

export function CheckEditor(props: Props) {
  const { draft, row, languages, patch, remove } = props;
  const pool = draft.dice.find(d => d.id === row.dice);
  const fields = [...draft.definitions, ...draft.skills, ...draft.resources];
  const title = (field: typeof fields[number]) => field.name[draft.language] || tr("builder.unnamed");
  const invalidFaces = !overrides(row, pool);
  const missing = (id: string) => id && id !== "$caller" && !fields.some(field => field.id === id);
  const lost = (row.dice && !pool) || missing(row.valueField) || missing(row.targetField);
  function source(target: boolean) {
    const id = target ? row.targetField : row.valueField;
    const value = target ? row.target : row.value;
    return <div className="grid min-w-0 content-start gap-2">
      <label className={label}>
        {tr(target ? "checks.target" : row.dice ? "checks.modifier" : "checks.value")}
        <select className={select} value={id} onChange={event => patch(target
          ? { targetField: event.target.value } : { valueField: event.target.value })}>
          <option value="">{tr("checks.fixed")}</option>
          {target && <option value="$caller">{tr("checks.caller")}</option>}
          {missing(id) && <option value={id} disabled>{tr("builder.missingField")}</option>}
          {[draft.definitions, draft.skills, draft.resources].map((group, i) => group.length > 0 &&
            <optgroup key={i} label={tr(i === 0 ? "builder.attribute" : i === 1 ? "builder.skill" : "builder.resource")}>
              {group.map(field => <option key={field.id} value={field.id}>{title(field)}</option>)}
            </optgroup>)}
        </select>
      </label>
      {!id && <Input label={tr(target ? "checks.fixedTarget" : "checks.fixedValue")} value={value}
        numeric error={!validAmount(value) ? tr("builder.integerError") : undefined}
        change={next => patch(target ? { target: next } : { value: next })} />}
    </div>;
  }
  return <div className="space-y-4">
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1"><Names languages={languages} name={row.name}
        error={!row.name[draft.language].trim() ? tr("builder.required") : undefined}
        change={name => patch({ name })} /></div>
      <div className="pt-5"><Tool label={tr("common.delete")} onClick={remove}><Trash2 size={16} /></Tool></div>
    </div>
    <label className={"block " + label}>{tr("checks.dice")}
      <select className={select} value={row.dice} onChange={event => patch({ dice: event.target.value })}>
        <option value="">{tr("checks.none")}</option>
        {row.dice && !pool && <option value={row.dice} disabled>{tr("builder.missingField")}</option>}
        {draft.dice.map(d => <option key={d.id} value={d.id}>
          {d.name[draft.language] || tr("builder.unnamed")} · {d.count}d{d.sides} · {tr(`dice.${d.mode}`)}
        </option>)}
      </select>
    </label>
    <div className="grid gap-3 sm:grid-cols-[1fr_auto_1fr]">
      {source(false)}
      <label className={label}>{tr("checks.compare")}
        <select className={select} value={row.comparison}
          onChange={e => patch({ comparison: e.target.value as CheckDraft["comparison"] })}>
          {[">=", ">", "=", "<", "<="].map(op => <option key={op}>{op}</option>)}
        </select>
      </label>
      {source(true)}
    </div>
    {lost && <p role="alert" className="text-red-700">{tr("gameSystem.reference")}</p>}
    {(singleFace(pool) || invalidFaces) && <details open={invalidFaces || !!row.success || !!row.failure || undefined}>
      <summary className="cursor-pointer font-semibold">{tr("checks.rules")}</summary>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <Input label={tr("checks.success")} value={row.success} change={success => patch({ success })} />
        <Input label={tr("checks.failure")} value={row.failure} change={failure => patch({ failure })} />
      </div>
      {invalidFaces && <p role="alert" className="mt-2 text-red-700">
        {tr(singleFace(pool) ? "checks.invalidFaces" : "checks.clearFaces")}
      </p>}
    </details>}
    {toCheck(row, draft) && <Bench key={JSON.stringify([row.id, row.dice])} {...props} />}
  </div>;
}

/** Sample values are independent of draft history and never enter a saved check. */
function Bench({ draft, row, samples, resourceValue }: Props) {
  const [caller, setCaller] = useState("15");
  const [high, setHigh] = useState(false);
  const [low, setLow] = useState(false);
  const base = draft.dice.find(d => d.id === row.dice);
  const variants = trialVariants(draft.dice, base);
  const pool = !variants || high === low ? base : high ? variants.high : variants.low;
  const trial = pool ? { ...row, dice: pool.id } : row;
  const system = finishDraft({ ...draft, checks: [trial], name: { en: "Test", ru: "Тест" } });
  const values = Object.fromEntries([
    ...draft.definitions.map(field => [field.id, samples[field.id] ?? field.default]),
    ...draft.resources.map(r => [r.id, String(resourceValue(r.id, r.initial))])
  ].filter(([, value]) => validAmount(value!)).map(([key, value]) => [key, Number(value)]));
  const supplied = row.targetField === "$caller";
  const body = { system, check_id: row.id, values, caller: supplied ? +caller : null };
  const key = system && (!supplied || validAmount(caller)) ? JSON.stringify(body) : null;
  const reply = useSystemPreview<CheckPreview>("checks", key);
  const data = reply?.data;
  const odds = data?.odds;
  return <section className="space-y-3 border-t border-slate-200 pt-3">
    {variants && <div className="flex flex-wrap gap-4">
      <label className="flex items-center gap-2"><input type="checkbox" checked={high}
        onChange={event => setHigh(event.target.checked)} />{variants.high.name[draft.language]}</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={low}
        onChange={event => setLow(event.target.checked)} />{variants.low.name[draft.language]}</label>
    </div>}
    {supplied && <Input numeric label={tr("checks.sampleTarget")} value={caller} change={setCaller}
      error={!validAmount(caller) ? tr("builder.integerError") : undefined} />}
    {!system ? <p role="alert">{tr("checks.incomplete")}</p> : !key ? null :
      !reply ? <p>{tr("rules.checking")}</p> :
      !data || data.error ? <p role="alert" className="text-red-700">{tr(data?.error ?? "dice.failed")}</p> :
      <>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-sky-50 p-3">
          <span>{pool ? <>{pool.count}d{pool.sides}
            {pool.mode !== "sum" && " (" + tr(`dice.${pool.mode}`) + ")"}
            {[+pool.bonus, data.value ?? 0].filter(Boolean).map(n =>
              (n < 0 ? " − " : " + ") + Math.abs(n)).join("")}</> : data.value} {row.comparison} {data.target}</span>
          {data.outcome ? <strong>{tr(data.outcome.success ? "checks.pass" : "checks.fail")}</strong> :
            <span>{tr("checks.chance")}: <strong>{odds ? chance(odds.favorable, odds.possible) : tr("checks.unavailable")}</strong>
              {odds && <small className="ml-2 break-all">{odds.favorable}/{odds.possible}</small>}
            </span>}
        </div>
        {pool && <TestRoll key={key} row={pool} language={draft.language}
          check={{ body, value: data.value! }} />}
      </>}
  </section>;
}
