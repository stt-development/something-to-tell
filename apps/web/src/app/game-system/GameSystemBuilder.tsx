import { ArrowDown, ArrowUp, BookOpen, Boxes, Dice5, FilePlus2, ListChecks, FunctionSquare,
  Plus, Redo2, SlidersHorizontal, Sparkles, Trash2, Undo2, UserRound, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { ProjectTabletop, SystemFormula } from "@something-to-tell/contracts/game-system";
import { Input, Names, Tool } from "./BuilderFields";
import { DiceEditor, DiceList } from "./DiceEditor";
import { CheckEditor, CheckList } from "./CheckEditor";
import { newCheck, toCheck } from "./checks";
import { newDice, toDice } from "./dice";
import { SkillEditor, SkillPreview } from "./SkillEditor";
import { newSkill, toSkill } from "./skills";
import { ResourceEditor, ResourceList } from "./ResourceEditor";
import { newResource } from "./resources";
import { useResources } from "./useResources";
import { createPortal } from "react-dom";
import { tr } from "../../localization/i18n";
import { useAuthoringDraft } from "../shared/useAuthoringDraft";
import { FormulaEditor, FormulaSamples } from "./FormulaEditor";
import { Credits, SaveTemplate, TemplateLibrary } from "./TemplateLibrary";
import { editTemplate, forkDraft } from "./library";
import { finishDraft, moveField, newField, numbers, startDraft, validateFields,
  type Draft, type Field, type Locale } from "./draft";

const sections = { general: BookOpen, attribute: SlidersHorizontal, formula: FunctionSquare, skill: Sparkles,
  resource: Boxes, dice: Dice5, check: ListChecks };
type Section = keyof typeof sections;
const button = "inline-flex min-h-9 items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const primary = "inline-flex min-h-9 items-center gap-2 rounded-md bg-slate-900 px-3 text-sm font-semibold text-white disabled:opacity-40";

/** Draft lifetime is deliberately limited to the enclosing Create/Settings instance. */
export function GameSystemLauncher({ locale, assigned, assign }: {
  locale: Locale; assigned?: ProjectTabletop; assign(value: ProjectTabletop): void;
}) {
  const [kept, keep] = useState<Draft>();
  const [source, open] = useState<Draft>();
  return <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
    <strong className="min-w-0 break-words text-slate-700">{tr("builder.title")}
      {kept ? <span className="font-normal"> · {tr("builder.draft")}: {kept.name[kept.language]}</span>
        : assigned && <span className="font-normal"> · {assigned.system.name[assigned.language]}</span>}
    </strong>
    <button type="button" className={button} onClick={() => open(kept ?? (assigned
      ? { ...editTemplate(assigned), owner: "project" } : startDraft(undefined, locale)))}>
      <Dice5 size={16} />{tr("builder.open")}
    </button>
    {source && createPortal(<Builder key={source.revision_id} source={source} saved={open} projectOnly={!!assigned}
      close={draft => {
        if (draft) {
          const system = finishDraft(draft);
          if (!system) return;
          keep(draft);
          assign({ version: 1, system, language: draft.language, bilingual: draft.bilingual });
        }
        open(undefined);
      }} />, document.body)}
  </div>;
}

function Builder({ source, close, saved, projectOnly }: {
  projectOnly: boolean;
  source: Draft; close(draft?: Draft): void; saved(next: Draft): void;
}) {
  const history = useAuthoringDraft(source);
  const { draft, setDraft } = history;
  const [section, select] = useState<Section>("general");
  const [samples, setSamples] = useState<Record<string, string>>({});
  const discard = useRef<HTMLDialogElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const fields = draft.definitions;
  const locale = draft.language;
  const other = locale === "en" ? "ru" : "en";
  const languages: Locale[] = draft.bilingual ? [locale, other] : [locale];
  const errors = validateFields(fields, locale);
  const missing = !draft.name[locale].trim();
  const invalidFields = errors.some(row => Object.keys(row).length);
  const fieldIds = new Set(fields.map(field => field.id));
  const invalidSkills = draft.skills.some(skill => !toSkill(skill, locale, fieldIds));
  const resources = useResources(draft, samples, invalidFields, section === "resource");
  const [diceId, selectDice] = useState("");
  const dice = draft.dice.find(item => item.id === diceId) ?? draft.dice[0];
  const invalidDice = draft.dice.some(item => !toDice(item, locale));
  const [checkId, chooseCheck] = useState("");
  const check = draft.checks.find(item => item.id === checkId) ?? draft.checks[0];
  const invalidChecks = draft.checks.some(item => !toCheck(item, draft));
  const invalid = missing || invalidFields || invalidSkills || invalidDice || invalidChecks || resources.invalid;
  const full = fields.length + draft.skills.length + draft.resources.length + draft.dice.length + draft.checks.length >= 256;
  const list = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = modal.current!;
    element.showModal();
    return () => element.close();
  }, []);

  function cancel() {
    if (history.dirty) discard.current?.showModal();
    else close();
  }
  function focusField(id: string) {
    select("attribute");
    requestAnimationFrame(() => list.current?.querySelector<HTMLInputElement>(`[data-member="${id}"] input`)?.focus());
  }
  function update(id: string, patch: Partial<Field>) {
    setDraft({ ...draft, definitions: fields.map(field => field.id === id ? { ...field, ...patch } : field) });
  }
  function add() {
    const field = newField();
    setDraft({ ...draft, definitions: [...fields, field] });
    focusField(field.id);
  }
  function addSkill(formula?: SystemFormula) {
    const skill = newSkill(fields[0]?.id ?? "", formula);
    setDraft({ ...draft, skills: [...draft.skills, skill] });
    select("skill");
    requestAnimationFrame(() => list.current?.querySelector<HTMLInputElement>(`[data-skill="${skill.id}"] input`)?.focus());
  }
  function setMaximum(formula?: SystemFormula, id?: string) {
    const row = draft.resources.find(r => r.id === id);
    const next = row ? { ...row, formula } : newResource(formula);
    setDraft({ ...draft, resources: row ? draft.resources.map(r => r === row ? next : r) : [...draft.resources, next] });
    resources.select(next.id);
    select("resource");
  }

  return <dialog ref={modal} aria-label={tr("builder.open")}
    className="m-auto w-[min(1120px,96vw)] max-w-none rounded-lg border border-slate-200 bg-white p-0 text-sm text-slate-800 shadow-xl backdrop:bg-slate-950/30"
    onCancel={event => {
      // The file picker's cancel bubbles, but only the builder may request its own close.
      event.stopPropagation();
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      cancel();
    }}
    onBlurCapture={history.endTyping}
    onKeyDown={event => {
      event.stopPropagation();
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (!discard.current?.open) (event.shiftKey ? history.redo : history.undo)();
      }
    }}>
    <div className="flex h-[min(700px,90vh)] flex-col">
      <header className="flex items-center gap-2 border-b border-slate-200 px-5 py-3">
        <Dice5 className="shrink-0 text-sky-700" size={21} />
        <h2 className="mr-auto text-base font-semibold">{tr("builder.open")}</h2>
        <Tool label={tr("editor.undo")} disabled={!history.canUndo} onClick={history.undo}><Undo2 size={16} /></Tool>
        <Tool label={tr("editor.redo")} disabled={!history.canRedo} onClick={history.redo}><Redo2 size={16} /></Tool>
        <Tool label={tr("common.closeDialog")} onClick={cancel}><X size={18} /></Tool>
      </header>
      <fieldset className="grid min-h-0 min-w-0 flex-1 content-start overflow-auto lg:grid-cols-[206px_minmax(0,1fr)_230px] lg:content-stretch">
        <nav className="flex flex-wrap content-start gap-1 bg-slate-50 p-3 lg:flex-col lg:flex-nowrap lg:overflow-auto">
          {(Object.keys(sections) as Section[]).map(key => {
            const Icon = sections[key];
            return <button key={key} type="button" aria-pressed={section === key} onClick={() => select(key)}
              className="flex items-center gap-2 rounded-md px-3 py-2 font-semibold text-slate-600 hover:bg-slate-100 aria-pressed:bg-sky-100 aria-pressed:text-sky-900">
              <Icon className="shrink-0" size={16} />{tr(`builder.${key}`)}
              {((key === "general" && missing && history.dirty) || (key === "attribute" && invalidFields) ||
                (key === "check" && invalidChecks) || (key === "dice" && invalidDice) || (key === "skill" && invalidSkills) ||
                (key === "resource" && resources.invalid && !resources.pending)) &&
                <span aria-hidden="true" className="ml-auto text-red-700">!</span>}
            </button>;
          })}
        </nav>
        <div ref={list} className="min-w-0 px-5 pb-5 lg:overflow-auto">
          <div className="sticky top-0 flex flex-wrap items-center justify-between gap-2 bg-white py-4">
            <h3 className="text-base font-semibold">{tr(`builder.${section}`)}</h3>
            {section === "check" && <button type="button" className={primary} disabled={full} onClick={() => {
              const row = newCheck();
              setDraft({ ...draft, checks: [...draft.checks, row] });
              chooseCheck(row.id);
            }}><Plus size={16} />{tr(full ? "resources.limit" : "checks.add")}</button>}
            {section === "dice" && <button type="button" className={primary} disabled={full} onClick={() => {
              const row = newDice();
              setDraft({ ...draft, dice: [...draft.dice, row] });
              selectDice(row.id);
            }}><Plus size={16} />{tr(full ? "resources.limit" : "dice.add")}</button>}
            {(section === "attribute" || section === "skill" || section === "resource") && <button type="button" className={primary}
              onClick={() => section === "skill" ? addSkill() : section === "resource" ? setMaximum() : add()}
              disabled={full || (section === "skill" && !fields.length)}>
              <Plus size={16} />{full ? tr("resources.limit") : tr(section === "skill" ? "skills.add" : section === "resource" ? "resources.add" : "builder.add")}
            </button>}
          </div>
          {section === "general" ? <>
            {!projectOnly && <div className="mb-5 flex flex-wrap gap-2">
              <button type="button" className={button} onClick={() => setDraft(startDraft(undefined, locale))}>
                <FilePlus2 size={16} />{tr("builder.blank")}
              </button>
              {draft.owner === "library" && <span className="min-w-0 break-words self-center text-sm font-semibold text-sky-800">
                {tr(!history.dirty ? "library.saved" : "library.edit")} · {draft.name[locale]}
              </span>}
            </div>}
            <div className="mb-4 flex items-end gap-2">
              <label className="text-xs font-semibold text-slate-600">
                {tr("builder.language")}
                <select value={locale} className="mt-1 block h-9 rounded-md border border-slate-300 bg-white px-2 text-sm text-slate-900"
                  onChange={event => setDraft({ ...draft, language: event.target.value as Locale })}>
                  <option value="en">{tr("locale.english")}</option>
                  <option value="ru">{tr("locale.russian")}</option>
                </select>
              </label>
              {!draft.bilingual && <Tool label={tr("builder.addLanguage", {
                language: tr(other === "ru" ? "locale.russian" : "locale.english")
              })} onClick={() => setDraft({ ...draft, bilingual: true })}><Plus size={16} /></Tool>}
            </div>
            <Names name={draft.name} languages={languages} change={name => setDraft({ ...draft, name })}
              error={missing && history.dirty ? tr("builder.required") : undefined} />
            {projectOnly ? <Credits credits={draft.credits} /> : <TemplateLibrary draft={draft} load={next => {
              // Field IDs are scoped to one system, including sample overrides.
              setSamples({});
              setDraft(next);
            }} />}
          </> : section === "formula" ? (
            <FormulaEditor draft={draft} invalid={invalidFields} samples={samples}
              createSkill={full ? undefined : addSkill}
              setMaximum={setMaximum}
              change={expression => setDraft({ ...draft, expression })} />
          ) : section === "check" ? (
            check ? <CheckEditor key={check.id} draft={draft} row={check} languages={languages}
              samples={samples} resourceValue={resources.value}
              patch={patch => setDraft({ ...draft, checks: draft.checks.map(r => r === check ? { ...r, ...patch } : r) })}
              remove={() => setDraft({ ...draft, checks: draft.checks.filter(r => r !== check) })} />
              : <p className="text-slate-500">{tr("checks.empty")}</p>
          ) : section === "dice" ? (
            dice ? <DiceEditor row={dice} languages={languages}
              patch={patch => setDraft({ ...draft, dice: draft.dice.map(r => r === dice ? { ...r, ...patch } : r) })}
              remove={() => setDraft({ ...draft, dice: draft.dice.filter(r => r !== dice) })} />
              : <p className="text-slate-500">{tr("dice.empty")}</p>
          ) : section === "resource" ? (
            <ResourceEditor draft={draft} languages={languages} state={resources} invalidFields={invalidFields}
              change={rows => setDraft({ ...draft, resources: rows })} />
          ) : section === "skill" ? (
            <SkillEditor draft={draft} languages={languages} change={skills => setDraft({ ...draft, skills })} />
          ) : section !== "attribute" ? <p className="text-slate-500">{tr("builder.none")}</p> :
          fields.map((field, index) => {
            const issues = errors[index]!;
            return <section key={field.id} data-member={field.id} className="space-y-3 border-t border-slate-200 py-4">
              <div className="flex items-center gap-1">
                <strong className="mr-auto truncate">{index + 1}. {field.name[locale] || field.name.en || field.name.ru || tr("builder.unnamed")}</strong>
                <Tool label={tr("dialogue.moveUp")} disabled={!index} onClick={() => setDraft(moveField(draft, index, -1))}><ArrowUp size={16} /></Tool>
                <Tool label={tr("dialogue.moveDown")} disabled={index === fields.length - 1} onClick={() => setDraft(moveField(draft, index, 1))}><ArrowDown size={16} /></Tool>
                <Tool label={tr("common.delete")} onClick={() => setDraft({ ...draft, definitions: fields.filter(item => item.id !== field.id) })}><Trash2 size={16} /></Tool>
              </div>
              <Names name={field.name} languages={languages} change={name => update(field.id, { name })}
                error={issues.name && tr(issues.name)} />
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Input label={tr("builder.abbreviation")} value={field.abbreviation}
                  error={issues.abbreviation && tr(issues.abbreviation)} change={abbreviation => update(field.id, { abbreviation })} />
                {numbers.map(key =>
                  <Input key={key} label={tr(`builder.${key}`)} numeric value={field[key]}
                    error={issues[key] && tr(issues[key])} change={value => update(field.id, { [key]: value })} />
                )}
              </div>
              <p className="text-xs text-slate-500">{tr("builder.type")}: {tr("builder.integer")}</p>
            </section>;
          })}
        </div>
        <aside className="min-w-0 bg-slate-50 p-4 lg:overflow-auto">
          {section === "dice" ? <DiceList draft={draft} selected={dice?.id} select={selectDice} />
          : section === "formula" || section === "skill" || section === "resource" || section === "check" ? <>
            {section === "check" && <CheckList draft={draft} selected={check?.id} choose={chooseCheck} />}
            {section === "resource" && <ResourceList draft={draft} state={resources} />}
            {section === "skill" && <SkillPreview draft={draft} invalid={invalidFields} samples={samples} />}
            <FormulaSamples draft={draft} samples={samples} change={setSamples} />
          </>
          : <>
          <h3 className="mb-4 flex items-center gap-2 font-semibold"><UserRound size={17} />{tr("builder.preview")}</h3>
          {!fields.length && <p className="text-slate-500">{tr("builder.empty")}</p>}
          {fields.map((field, index) => <button key={field.id} type="button" onClick={() => focusField(field.id)}
            className="flex w-full items-center gap-2 border-b border-slate-200 py-3 text-left hover:text-sky-700">
            <span className="min-w-0 flex-1 break-words">{field.name[locale] || field.name.en || field.name.ru || tr("builder.unnamed")}
              <small className="block text-slate-500">{field.abbreviation}</small></span>
            <strong className="tabular-nums">{Object.keys(errors[index]!).length ? "?" : field.default}</strong>
          </button>)}
          </>}
        </aside>
      </fieldset>
      <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-5 py-3">
        <span className="mr-auto min-w-48 flex-1 text-xs text-slate-600">{tr("builder.temporary")}</span>
        <SaveTemplate draft={draft} disabled={invalid} saved={projectOnly ? undefined : saved} />
        <button type="button" className={button} onClick={cancel}>{tr("common.cancel")}</button>
        <button type="button" className={primary} disabled={invalid}
          onClick={() => {
            if (finishDraft(draft)) close(draft.owner === "library" ? forkDraft(draft, true) : { ...draft, owner: "project" });
          }}>{tr("builder.keep")}</button>
      </footer>
    </div>
    {/* Keep the builder inert and let Escape dismiss only the topmost dialog. */}
    <dialog ref={discard} role="alertdialog" aria-label={tr("builder.discard")}
      onCancel={event => event.stopPropagation()}
      className="m-auto w-max min-w-[min(420px,92vw)] max-w-[92vw] rounded-lg border border-slate-200 bg-white p-5 text-slate-800 shadow-xl backdrop:bg-slate-950/30">
      <h3 className="text-base font-semibold">{tr("builder.discard")}</h3>
      <div className="mt-5 flex justify-end gap-2 [overflow-wrap:anywhere]">
        <button type="button" className={button} onClick={() => discard.current?.close()}>{tr("builder.back")}</button>
        <button type="button" className={primary} onClick={() => close()}>{tr("projects.discard")}</button>
      </div>
    </dialog>
  </dialog>;
}
