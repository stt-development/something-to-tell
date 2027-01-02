import { Plus, Trash2 } from "lucide-react";
import type { SkillScore } from "@something-to-tell/contracts/game-system";
import { tr } from "../../localization/i18n";
import { Input, Names, Tool } from "./BuilderFields";
import { finishDraft, type Draft, type Locale } from "./draft";
import { baseFormula, missingBase, newBonus, toSkill, type SkillDraft } from "./skills";
import { describe, validAmount } from "./definitionFields";
import { useSystemPreview } from "./useSystemPreview";

const selectStyle = "mt-1 block h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm font-normal";
const signed = (value: number) => value > 0 ? "+" + value : String(value);

export function SkillEditor({ draft, languages, change }: {
  draft: Draft; languages: Locale[]; change(skills: SkillDraft[]): void;
}) {
  const { definitions, skills, language } = draft;
  const aliases = new Map(definitions.map(field => [field.id, field.abbreviation]));
  const ids = new Set(aliases.keys());
  if (!skills.length) return <p className="text-slate-500">{tr(definitions.length ? "skills.empty" : "skills.first")}</p>;
  return <>{skills.map((skill, index) => {
    const patch = (updates: Partial<SkillDraft>) =>
      change(skills.map(item => item.id === skill.id ? { ...item, ...updates } : item));
    const missing = missingBase(skill, ids);
    const title = skill.name[language].trim() || tr("skills.unnamed");
    return <section key={skill.id} data-skill={skill.id} className="space-y-3 border-t border-slate-200 py-4">
      <div className="flex items-center justify-between gap-2">
        <strong className="truncate">{index + 1}. {title}</strong>
        <Tool label={tr("common.delete") + ": " + title} onClick={() => change(skills.filter(item => item.id !== skill.id))}>
          <Trash2 size={16} />
        </Tool>
      </div>
      <Names languages={languages} name={skill.name} change={name => patch({ name })}
        error={!skill.name[language].trim() ? tr("builder.required") : undefined} />
      <div className="grid gap-3 text-xs font-semibold text-slate-600 sm:grid-cols-2">
        <label>{tr("skills.base")}
          <select className={selectStyle} value={skill.mode}
            onChange={event => patch({ mode: event.target.value as SkillDraft["mode"],
              linked: event.target.value === "custom" ? undefined : skill.linked })}>
            <option value="raw">{tr("skills.raw")}</option>
            <option value="modifier">{tr("skills.modifier")} (d20)</option>
            {skill.custom && <option value="custom">{tr("skills.custom")}</option>}
          </select>
        </label>
        {skill.mode !== "custom" && <label>{tr("skills.field")}
          <select className={selectStyle} value={ids.has(skill.fieldId) ? skill.fieldId : ""} aria-invalid={!ids.has(skill.fieldId)}
            onChange={event => patch({ fieldId: event.target.value })}>
            {!ids.has(skill.fieldId) && <option disabled value="">?</option>}
            {definitions.map(field => <option key={field.id} value={field.id}>
              {field.name[language]} · {field.abbreviation}
            </option>)}
          </select>
        </label>}
      </div>
      {skill.mode !== "custom" && <div className="flex flex-wrap items-end gap-3 text-xs font-semibold text-slate-600">
        <label className="min-w-0 flex-1">{tr("skills.linked")}
          <select className={selectStyle} value={skill.linked?.fieldId ?? ""}
            onChange={({ target }) => patch({ linked: target.value ?
              { fieldId: target.value, enabled: true } : undefined })}>
            <option value="">{tr("skills.none")}</option>
            {skill.linked && !ids.has(skill.linked.fieldId) &&
              <option disabled value={skill.linked.fieldId}>?</option>}
            {definitions.map(field => <option key={field.id} value={field.id}>{field.name[language]}</option>)}
          </select>
        </label>
        {skill.linked && <label className="flex h-9 items-center gap-2">
          <input type="checkbox" checked={skill.linked.enabled}
            onChange={event => patch({ linked: { ...skill.linked!, enabled: event.target.checked } })} />
          {tr("skills.enable")}
        </label>}
      </div>}
      {missing ? <p role="alert" className="text-xs text-red-700">{title}: {tr("skills.missing")}</p> :
        <code className="block break-all text-xs text-slate-600">{describe(baseFormula(skill), aliases)}</code>}
      {skill.bonuses.map((bonus, i) => {
        const update = (edits: Partial<typeof bonus>) =>
          patch({ bonuses: skill.bonuses.map(b => b.id === bonus.id ? { ...b, ...edits } : b) });
        const label = bonus.name[language] || String(i + 1);
        return <div key={bonus.id} className="grid grid-cols-[auto_minmax(0,1fr)_84px_auto] items-start gap-2">
          <input type="checkbox" className="mt-8 h-4 w-4" checked={bonus.enabled}
            aria-label={tr("skills.enable") + ": " + label} onChange={event => update({ enabled: event.target.checked })} />
          <Names name={bonus.name} languages={languages} change={name => update({ name })}
            error={!bonus.name[language].trim() ? tr("builder.required") : undefined} />
          <Input numeric label={tr("skills.amount")} value={bonus.amount} change={amount => update({ amount })}
            error={validAmount(bonus.amount) ? undefined : tr("builder.integerError")} />
          <div className="pt-5"><Tool label={tr("common.delete") + ": " + label}
            onClick={() => patch({ bonuses: skill.bonuses.filter(b => b.id !== bonus.id) })}>
            <Trash2 size={16} />
          </Tool></div>
        </div>;
      })}
      <button type="button" className="inline-flex h-9 items-center gap-2 rounded-md border bg-white px-3 font-semibold"
        onClick={() => patch({ bonuses: [...skill.bonuses, newBonus()] })}>
        <Plus size={16} />{tr("skills.bonus")}
      </button>
    </section>;
  })}</>;
}

/** Preview complete rows in one request. A broken or unfinished sibling is not a dependency. */
export function SkillPreview({ draft, invalid, samples }: {
  draft: Draft; invalid: boolean; samples: Record<string, string>;
}) {
  const ids = new Set(draft.definitions.map(field => field.id));
  const skills = draft.skills.filter(skill => toSkill(skill, draft.language, ids));
  const system = invalid || !skills.length ? null : finishDraft({ ...draft, skills, resources: [], dice: [], checks: [] });
  const values = Object.fromEntries(draft.definitions.flatMap(field => {
    const value = samples[field.id] ?? field.default;
    return validAmount(value) ? [[field.id, +value]] : [];
  }));
  const reply = useSystemPreview<Record<string, SkillScore>>("skills", system && JSON.stringify({ system, values }));
  if (!skills.length) return null;
  return <div className="mb-5 space-y-3">
    <h3 className="font-semibold">{tr("skills.total")}</h3>
    {!system ? <p className="text-red-700">{tr(invalid ? "builder.invalidAttributes" : "builder.required")}</p> :
      !reply?.data ? <p>{tr(reply ? "builder.formulaOffline" : "rules.checking")}</p> :
      skills.map(skill => {
        const result = reply.data?.[skill.id];
        const title = skill.name[draft.language];
        return <section key={skill.id} className="space-y-1 break-words border-b border-slate-200 pb-2 text-xs">
          <div className="flex justify-between gap-2 text-sm font-semibold">
            <span className="min-w-0">{title}</span>
            {result?.total != null && <output aria-label={title} className="text-teal-700">{signed(result.total)}</output>}
          </div>
          {result?.error && <p className="text-red-700">{tr(result.error)}</p>}
          {result?.base != null && <div className="flex justify-between gap-1">
            <span className="min-w-0">{tr(`skills.${skill.mode}`)}
              {skill.mode !== "custom" && " · " + draft.definitions.find(field => field.id === skill.fieldId)?.abbreviation}
            </span><span>{signed(result.base)}</span>
          </div>}
          {skill.bonuses.map(bonus => <div key={bonus.id}
            className={`flex justify-between gap-1 ${bonus.enabled ? "" : "text-slate-500 line-through"}`}>
            <span className="min-w-0">{bonus.name[draft.language]}</span><span>{signed(+bonus.amount)}</span>
          </div>)}
        </section>;
      })}
  </div>;
}
