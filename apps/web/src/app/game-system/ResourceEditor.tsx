import { RotateCcw, Trash2 } from "lucide-react";
import type { ResourceOperation } from "@something-to-tell/contracts/game-system";
import { tr } from "../../localization/i18n";
import { Input, Names, Tool } from "./BuilderFields";
import { describe, missingField, validAmount } from "./definitionFields";
import type { Draft, Locale } from "./draft";
import { toResource, type ResourceDraft } from "./resources";
import type { useResources } from "./useResources";

type Preview = ReturnType<typeof useResources>;
const selectStyle = "mt-1 block h-9 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 text-sm font-normal";
const integerError = (value: string) => !validAmount(value) ? tr("builder.integerError") : undefined;

/** The list doubles as the sample sheet. Invalid values never silently clamp. */
export function ResourceList({ draft, state }: { draft: Draft; state: Preview }) {
  const ids = new Set(draft.definitions.map(field => field.id));
  return <div className="mb-5">
    <h3 className="mb-2 font-semibold">{tr("resources.sample")}</h3>
    {draft.resources.map(r => {
      const result = state.results?.[r.id];
      const invalid = !toResource(r, draft.language, ids) || result?.template_error;
      return <button key={r.id} type="button" aria-pressed={r.id === state.row?.id} onClick={() => state.select(r.id)}
        className="flex w-full items-center justify-between gap-2 rounded-md p-2 text-left hover:bg-slate-100 aria-pressed:bg-sky-100 aria-pressed:text-sky-900">
        <span className="min-w-0 break-words">{r.name[draft.language] || tr("resources.create")}</span>
        {invalid ? <strong className="text-red-700">!</strong> :
          <strong className="break-all text-right text-xs tabular-nums">{state.value(r.id, r.initial)} / {result?.maximum ?? "…"}</strong>}
      </button>;
    })}
  </div>;
}

export function ResourceEditor({ draft, languages, state, change, invalidFields }: {
  draft: Draft; languages: Locale[]; state: Preview; invalidFields: boolean;
  change(resources: ResourceDraft[]): void;
}) {
  const { row, current, action, preview, numeric, invalidAmount } = state;
  if (!row) return <p className="text-slate-500">{tr("resources.empty")}</p>;
  const patch = (updates: Partial<ResourceDraft>) =>
    change(draft.resources.map(r => r.id === row.id ? { ...r, ...updates } : r));
  const aliases = new Map(draft.definitions.map(field => [field.id, field.abbreviation]));
  const recovery = row.recovery;
  const missing = row.formula && missingField(row.formula, new Set(aliases.keys()));
  const outside = preview?.maximum != null && (current < +row.minimum || current > preview.maximum);
  const initialError = +row.initial < +row.minimum || (!row.formula && +row.initial > +row.maximum);
  const problem = invalidFields ? tr("builder.invalidAttributes") : state.offline ? tr("builder.formulaOffline") :
    preview?.template_error ? tr(preview.template_error) : invalidAmount ? tr("gameSystem.resourceAmount") :
    preview?.error ? tr(preview.error) : outside ? tr("gameSystem.resourceCurrent") : null;
  const proposal = preview?.change;
  const actions: ResourceOperation[] = ["set", "increase", "decrease", "restore"];
  if (recovery) actions.push("recover");
  return <div className="space-y-4">
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1"><Names languages={languages} name={row.name} change={name => patch({ name })}
        error={!row.name[draft.language].trim() ? tr("builder.required") : undefined} /></div>
      <div className="pt-5"><Tool label={tr("common.delete")} onClick={() => change(draft.resources.filter(r => r.id !== row.id))}>
        <Trash2 size={16} />
      </Tool></div>
    </div>
    <div className="grid gap-3 sm:grid-cols-3">
      <Input numeric label={tr("builder.minimum")} value={row.minimum} error={integerError(row.minimum)}
        change={minimum => patch({ minimum })} />
      <Input numeric label={tr("resources.initial")} value={row.initial}
        error={integerError(row.initial) ?? (initialError ? tr("builder.defaultRange") : undefined)}
        change={initial => patch({ initial })} />
      {row.formula ? <div className="text-xs font-semibold text-slate-600">{tr("resources.template")}
        <strong className="mt-1 flex h-9 items-center text-sm">{preview?.template_maximum ?? "—"}</strong>
      </div> : <Input numeric label={tr("builder.maximum")} value={row.maximum}
        error={integerError(row.maximum) ?? (+row.maximum < +row.minimum ? tr("builder.range") : undefined)}
        change={maximum => patch({ maximum })} />}
    </div>
    {row.formula && <div className="flex flex-wrap items-center justify-between gap-2">
      <code className="break-all text-xs">{describe(row.formula, aliases)}</code>
      <button type="button" className="font-semibold text-sky-800" onClick={() =>
        patch({ formula: undefined, maximum: String(preview?.template_maximum ?? row.maximum) })}>
        {tr("resources.fixed")}
      </button>
      {missing && <p role="alert" className="text-red-700">{tr("builder.missingField")}</p>}
    </div>}
    <label className="flex items-center gap-2 font-semibold">
      <input type="checkbox" checked={!!recovery} onChange={event => patch({ recovery: event.target.checked
        ? { id: crypto.randomUUID(), name: { en: "", ru: "" } } : undefined })} />
      {tr("resources.event")}
    </label>
    {recovery && <Names languages={languages} name={recovery.name}
      error={!recovery.name[draft.language].trim() ? tr("builder.required") : undefined}
      change={name => patch({ recovery: { ...recovery, name } })} />}
    <div className="space-y-3 border-t border-slate-200 pt-4">
      <h4 className="font-semibold">{tr("resources.test")}</h4>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>{tr("resources.current")}: <strong>{validAmount(row.initial) ? current : "—"} / {preview?.maximum ?? "—"}</strong></span>
        <Tool label={tr("resources.reset")} onClick={state.reset}><RotateCcw size={16} /></Tool>
      </div>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <label className="min-w-0 text-xs font-semibold text-slate-600">{tr("resources.action")}
          <select className={selectStyle} value={action} onChange={event => state.setOperation(event.target.value as ResourceOperation)}>
            {actions.map(op => <option key={op} value={op}>{tr(`resources.${op}`)}
              {op === "recover" && ": " + recovery?.name[draft.language]}</option>)}
          </select>
        </label>
        {numeric && <Input numeric label={tr("skills.amount")} value={state.amount} change={state.setAmount} />}
      </div>
      {problem && <p role="alert" className="text-red-700">{problem}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <output aria-label={tr("resources.change")} className="font-semibold tabular-nums text-teal-700">
          {state.pending ? tr("rules.checking") : proposal && !preview.template_error ?
            `${proposal.before} → ${proposal.after} (${proposal.delta > 0 ? "+" : ""}${proposal.delta})` : "—"}
        </output>
        <button type="button" disabled={!proposal || !!preview?.template_error || !proposal.delta}
          onClick={state.apply} className="min-h-9 rounded-md bg-slate-900 px-3 font-semibold text-white disabled:opacity-40">
          {tr("resources.apply")}
        </button>
      </div>
    </div>
  </div>;
}
