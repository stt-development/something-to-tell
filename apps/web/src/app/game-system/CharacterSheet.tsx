import type { ActorEdit, ActorScores, ActorSheet, ProjectTabletop, SystemDefinition } from "@something-to-tell/contracts/game-system";
import { RotateCcw, UserRound } from "lucide-react";
import { useState } from "react";
import { tr } from "../../localization/i18n";
import { describe, validAmount } from "./definitionFields";
import { Tool } from "./BuilderFields";
import { useSystemPreview } from "./useSystemPreview";

const input = "mt-1 block h-9 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 text-sm font-normal text-slate-900";
const label = "min-w-0 text-xs font-semibold text-slate-600 [overflow-wrap:anywhere]";
type Scores = { start: ActorScores; trial: ActorScores | null };
type Raw = Record<string, string>;
const numbers = (values: Raw) => Object.fromEntries(Object.entries(values)
  .filter(([, value]) => validAmount(value)).map(([key, value]) => [key, +value]));

/** Keep text while typing. A blank entry inherits the default, including when that default is zero. */
export function useCharacterSheet(rules: ProjectTabletop | undefined, edit?: ActorEdit) {
  const sheet = edit?.sheet;
  const [level, setLevel] = useState(String(sheet?.level ?? ""));
  const [job, setJob] = useState(sheet?.character_class ?? "");
  const [ancestry, setAncestry] = useState(sheet?.ancestry ?? "");
  const [values, setValues] = useState<Raw>(() => Object.fromEntries(
    Object.entries(sheet?.overrides ?? {}).map(([key, value]) => [key, String(value)])));
  const [trial, setTrial] = useState<Raw>({});
  const overrides = numbers(values);
  const reply = useSystemPreview<Scores>("actors", rules ? JSON.stringify({
    system: rules.system, overrides, temporary: numbers(trial)
  }) : null);
  const data = reply?.data;
  const invalidLevel = level !== "" && (!validAmount(level) || +level < 1);
  const invalid = !!rules && (invalidLevel || Object.values(values).some(v => v !== "" && !validAmount(v)) ||
    !data || Object.values(data.start).some(row => row.error));
  const next: ActorSheet = { version: 1, level: level ? +level : null, character_class: job, ancestry, overrides };
  const changed = !!rules && (level !== String(sheet?.level ?? "") || job !== (sheet?.character_class ?? "") ||
    ancestry !== (sheet?.ancestry ?? "") || JSON.stringify(overrides) !== JSON.stringify(sheet?.overrides ?? {}));
  return { changed, invalid, level, setLevel, invalidLevel, job, setJob, ancestry, setAncestry,
    values, setValues, trial, setTrial, data, offline: !!reply && !data,
    actor: rules && changed ? { revision_id: rules.system.revision_id, sheet: next } : undefined };
}

type Sheet = ReturnType<typeof useCharacterSheet>;

/** Group only consecutive calculated fields; authored order remains unchanged. */
function groups(items: readonly SystemDefinition[]) {
  const result: { calculated: boolean; items: SystemDefinition[] }[] = [];
  for (const item of items) {
    if (item.kind === "dice" || item.kind === "check") continue;
    const calculated = item.kind === "skill" || item.kind === "derived";
    if (result.at(-1)?.calculated !== calculated) result.push({ calculated, items: [] });
    result.at(-1)!.items.push(item);
  }
  return result;
}

export function CharacterSheet({ rules, state }: { rules: ProjectTabletop; state: Sheet }) {
  const { language, system } = rules;
  const scores = state.data?.trial ?? state.data?.start;
  const aliases = new Map(system.definitions.map(d =>
    [d.id, d.name[language] + ": " + (scores?.[d.id]?.value ?? "?")]));
  const resources = system.definitions.filter(d => d.kind === "resource");
  function field(item: SystemDefinition) {
    const title = item.name[language];
    const score = scores?.[item.id];
    const start = state.data?.start[item.id];
    const error = start?.error ?? score?.error;
    if (item.kind === "attribute" || item.kind === "resource") {
      const initial = item.kind === "attribute" ? item.default : item.initial;
      const limit = item.kind === "attribute" ? item.maximum : start?.maximum;
      const value = state.values[item.id] ?? "";
      const bad = value !== "" && !validAmount(value);
      return <div key={item.id} className={label}>
        <label>{title}
          <span className="flex items-end gap-1">
            <input aria-label={title} inputMode="numeric" className={input} value={value}
              aria-invalid={bad || !!start?.error} placeholder={String(initial)}
              onChange={event => state.setValues({ ...state.values, [item.id]: event.target.value })} />
          </span>
        </label>
        <div className="mt-1 flex min-h-9 items-center justify-between gap-1 font-normal">
          <span>{tr("actor.default")}: {initial} · {item.minimum}…{limit ?? "?"}</span>
          {value !== "" && <Tool label={tr("actor.inherit") + ": " + title}
            onClick={() => state.setValues({ ...state.values, [item.id]: "" })}><RotateCcw size={14} /></Tool>}
        </div>
        {(bad || start?.error) && <p role="alert" className="text-red-700">{tr(start?.error ?? "builder.integerError")}</p>}
      </div>;
    }
    if (item.kind !== "skill" && item.kind !== "derived") return null;
    return <details key={item.id} className="min-w-0 border-b py-1 text-sm [overflow-wrap:anywhere]">
      <summary className="cursor-pointer py-1">
        <output aria-label={title} className="float-right ml-2 font-semibold tabular-nums">
          {score?.value ?? "?"}
        </output>{title}
      </summary>
      <p className="pb-1 text-xs text-slate-600">{describe(item.formula, aliases)}
        {item.kind === "skill" && item.bonuses?.filter(b => b.enabled).map(b =>
          <span key={b.id}> {b.amount >= 0 ? "+" : "−"} {Math.abs(b.amount)} ({b.name[language]})</span>)}
      </p>
      {error && <p className="text-red-700">{tr(error)}</p>}
    </details>;
  }
  return <details className="min-w-0 rounded-md border border-slate-200 bg-slate-50 p-3">
    <summary className="cursor-pointer text-sm font-semibold [overflow-wrap:anywhere]">
      <UserRound size={15} className="mx-1 inline" />{tr("actor.title")} · {system.name[language]}
    </summary>
    <div className="mt-3 grid gap-2 sm:grid-cols-[5rem_1fr_1fr]">
      <label className={label}>{tr("actor.level")}
        <input className={input} inputMode="numeric" value={state.level} aria-invalid={state.invalidLevel}
          onChange={e => state.setLevel(e.target.value)} />
        {state.invalidLevel && <span className="text-red-700">{tr("actor.levelError")}</span>}
      </label>
      <label className={label}>{tr("actor.class")}<input className={input} maxLength={255} value={state.job}
        onChange={e => state.setJob(e.target.value)} /></label>
      <label className={label}>{tr("actor.ancestry")}<input className={input} maxLength={255} value={state.ancestry}
        onChange={e => state.setAncestry(e.target.value)} /></label>
    </div>
    {groups(system.definitions).map(group => group.calculated ?
      <details key={group.items[0]!.id} className="mt-3 text-sm">
        <summary className="cursor-pointer font-semibold">{tr("actor.calculated")} ({group.items.length})</summary>
        {group.items.map(field)}
      </details> :
      <div key={group.items[0]!.id} className="mt-3 grid gap-x-3 gap-y-1 sm:grid-cols-2">{group.items.map(field)}</div>)}
    {resources.length > 0 && <fieldset className="mt-3 min-w-0 space-y-2 border-t pt-2">
      <legend className="text-sm font-semibold">{tr("actor.trial")}</legend>
      {resources.map(item => {
        const value = state.trial[item.id] ?? "";
        const score = scores?.[item.id];
        return <label key={item.id} className={"block " + label}>{item.name[language]} · {score?.value ?? "?"} / {score?.maximum ?? "?"}
          <input className={input} inputMode="numeric" value={value} aria-label={tr("actor.trial") + ": " + item.name[language]}
            placeholder={String(state.data?.start[item.id]?.value ?? "")}
            onChange={event => state.setTrial({ ...state.trial, [item.id]: event.target.value })} />
          {(score?.error || (value && !validAmount(value))) && <span className="text-red-700">
            {tr(score?.error ?? "builder.integerError")}</span>}
        </label>;
      })}
      <button type="button" className="inline-flex items-center gap-1 text-sm font-semibold text-sky-800"
        onClick={() => state.setTrial({})}><RotateCcw size={14} />{tr("actor.resetTrial")}</button>
    </fieldset>}
  </details>;
}
