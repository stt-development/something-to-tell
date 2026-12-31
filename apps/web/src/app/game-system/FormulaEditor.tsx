import { Delete, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import type { FormulaPreview, SystemFormula } from "@something-to-tell/contracts/game-system";
import { tr } from "../../localization/i18n";
import { useSystemPreview } from "./useSystemPreview";
import { toAttribute, type Draft, type Field, type FormulaPart } from "./draft";
import { bindText, reference, renderText, segment, tokens } from "./formulaText";

const control = "rounded border border-slate-300 bg-white px-2 py-1.5 text-sm";
const keyStyle = "inline-flex min-h-8 min-w-8 items-center justify-center rounded border border-slate-200 bg-white px-2 font-semibold text-slate-700 hover:bg-sky-50";
const keys = ["+", "-", "*", "/", "(", ")", ","];
const functions = ["floor", "ceil", "min", "max"] as const;
const digits = "1234567890".split("");

// Samples are not defaults. Keep the two separate even when a test value is invalid.
function invalidSample(field: Field, value: string) {
  return !/^-?\d+$/.test(value) || +value < +field.minimum || +value > +field.maximum;
}

type Samples = Record<string, string>;

export function FormulaSamples({ draft, samples, change }: {
  draft: Draft; samples: Samples; change(samples: Samples): void;
}) {
  return <fieldset className="min-w-0 space-y-3">
    <legend className="font-semibold">{tr("builder.exampleValues")}</legend>
    {!draft.definitions.length && <p className="text-slate-500">{tr("builder.empty")}</p>}
    {draft.definitions.map(field => {
      const value = samples[field.id] ?? field.default;
      return <label key={field.id} className="block break-words text-xs text-slate-600">
        {field.name[draft.language]} · {field.abbreviation}
        <input type="text" inputMode="numeric" aria-label={field.abbreviation} aria-invalid={invalidSample(field, value)}
          value={value} className={control + " mt-1 w-full aria-invalid:border-red-500"}
          onChange={event => change({ ...samples, [field.id]: event.target.value })} />
        <span className="mt-1 block text-slate-500">{field.minimum} … {field.maximum}</span>
      </label>;
    })}
  </fieldset>;
}

export function FormulaEditor({ draft, invalid, samples, change, createSkill, setMaximum }: {
  setMaximum: (formula: SystemFormula, id?: string) => void;
  createSkill?: (formula: SystemFormula) => void;
  draft: Draft; invalid: boolean; samples: Samples; change(parts: FormulaPart[]): void;
}) {
  const [visual, setVisual] = useState(true);
  const [target, setTarget] = useState("");
  const [query, search] = useState("");
  const [position, setPosition] = useState<number | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const fields = draft.definitions;
  const { text, missing } = renderText(draft.expression ?? [], fields);
  const parts = tokens(text);
  const cursor = Math.min(position ?? text.length, text.length);
  const values: Record<string, number> = {};
  const sampleErrors = new Set<string>();
  for (const field of fields) {
    const value = samples[field.id] ?? field.default;
    if (invalidSample(field, value)) {
      sampleErrors.add(field.id);
    } else values[field.id] = +value;
  }
  const problem = missing ? tr("builder.missingField") :
    invalid ? tr("builder.invalidAttributes") :
    fields.length > 255 || text.length > 4096 ? tr("builder.formulaLimit") :
    sampleErrors.size ? tr("builder.defaultRange") : null;
  const reply = useSystemPreview<FormulaPreview>("formulas", !problem && text.trim() ? JSON.stringify({
    expression: text, attributes: fields.map(toAttribute), values
  }) : null);
  const result = reply?.data;
  const error = problem ?? (result?.error ? tr(result.error) :
    reply && !result ? tr("builder.formulaOffline") : null);
  const span = result?.span;
  const source = Array.from(text);
  const errorStart = span && source.slice(0, span.start).join("").length;
  const errorEnd = span && source.slice(0, span.end).join("").length;

  function replace(from: number, to: number, insert: string) {
    const next = text.slice(0, from) + insert + text.slice(to);
    change(bindText(next, fields));
    const caret = from + insert.length;
    setPosition(caret === next.length ? null : caret);
    if (!visual) requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(caret, caret);
    });
  }

  function insert(value: string) {
    replace(input.current?.selectionStart ?? cursor, input.current?.selectionEnd ?? cursor, value);
  }

  const matched = fields.filter(field =>
    [field.abbreviation, field.name.en, field.name.ru].join(" ").toLowerCase().includes(query.toLowerCase().trim()));
  return <div className="space-y-4 pb-3">
    <div className="inline-flex rounded-md bg-slate-100 p-1">
      {[true, false].map(mode => <button key={String(mode)} type="button" aria-pressed={visual === mode}
        className="rounded px-3 py-1.5 font-semibold text-slate-600 aria-pressed:bg-white aria-pressed:text-slate-950 aria-pressed:shadow-sm"
        onClick={() => { setVisual(mode); setPosition(null); }}>{tr(mode ? "rules.visual" : "rules.expression")}</button>)}
    </div>
    {visual ? <div className="flex min-h-14 flex-wrap items-center gap-1 rounded-md border border-slate-300 p-2 font-mono">
      <button type="button" aria-label={tr("formula.start")} onClick={() => setPosition(0)}
        className={`h-7 w-2 border-l-2 ${cursor === 0 ? "border-sky-600" : "border-transparent hover:border-slate-400"}`} />
      {parts.map(part => <button type="button" key={part.start} onClick={() => setPosition(part.end)}
        className={`min-h-7 max-w-full whitespace-pre-wrap break-all rounded border-r-2 px-1.5 ${part.end === cursor ? "border-sky-600" : "border-transparent"}
          ${errorStart != null && errorEnd != null && part.end > errorStart && part.start < errorEnd
            ? "bg-red-100 text-red-800" : part.text.startsWith("[") ? "bg-sky-100 text-sky-900" : "bg-slate-100"}`}>
        {part.text}
      </button>)}
    </div> : <textarea ref={input} aria-label={tr("formula.source")} className={control + " block min-h-20 w-full font-mono"}
      value={text} onChange={event => change(bindText(event.target.value, fields))} />}
    {error && <div role="alert" className="break-words text-sm text-red-700">
      {span && <button className="mr-2 rounded bg-red-50 px-2 font-mono underline" type="button"
        onClick={() => {
          setPosition(errorEnd ?? null);
          input.current?.focus();
          input.current?.setSelectionRange(errorStart ?? 0, errorEnd ?? 0);
        }}>{segment(text, span) || tr("formula.end")}</button>}
      {error}
    </div>}
    {visual && <div className="space-y-1.5">
      <div className="flex flex-wrap gap-1">
        {keys.map(key =>
          <button type="button" key={key} className={keyStyle} onClick={() => insert(key)}>{key}</button>)}
        {functions.map(fn => {
          const hint = tr(`formula.${fn}`);
          return <button type="button" key={fn} className={keyStyle + " tooltip-top"}
            data-tooltip={hint} aria-description={hint} onClick={() => insert(fn + "(")}>{fn}(</button>;
        })}
      </div>
      <div className="flex flex-wrap gap-1">{digits.map(key =>
        <button type="button" key={key} className={keyStyle} onClick={() => insert(key)}>{key}</button>)}
        <button type="button" title={tr("builder.backspace")} aria-label={tr("builder.backspace")} className={keyStyle}
          disabled={!cursor} onClick={() => replace(parts.find(part => part.end >= cursor)?.start ?? 0, cursor, "")}><Delete size={16} /></button>
        <button type="button" title={tr("builder.clear")} aria-label={tr("builder.clear")} className={keyStyle}
          disabled={!text} onClick={() => replace(0, text.length, "")}><Trash2 size={16} /></button>
      </div>
    </div>}
    <div className="space-y-2">
      <input type="search" aria-label={tr("builder.search")} placeholder={tr("builder.search")}
        className={control + " w-full"} value={query} onChange={event => search(event.target.value)} />
      <div className="flex max-h-28 flex-wrap gap-1 overflow-auto">
        {!matched.length && <span className="text-slate-500">{tr(fields.length ? "formula.noMatch" : "builder.empty")}</span>}
        {matched.map(field => <button type="button" key={field.id} disabled={invalid}
          className={keyStyle + " max-w-full break-all text-sky-800"} onClick={() => insert(reference(field))}>
          {field.name[draft.language]} · {field.abbreviation}
        </button>)}
      </div>
    </div>
    <div role="status" className="flex items-center justify-between border-t border-slate-200 pt-3 font-semibold">
      {tr("builder.result")}
      {createSkill && result?.formula && result.result != null &&
        <button type="button" className={keyStyle} onClick={() => createSkill(result.formula!)}>
          {tr("skills.fromFormula")}
        </button>}
      <output className="text-lg tabular-nums text-teal-700">
        {result?.result != null ? (result.result > 0 ? "+" : "") + result.result :
          !error && text.trim() ? tr("rules.checking") : "—"}
      </output>
    </div>
    {result?.formula && result.result != null && <div className="flex flex-wrap gap-2">
      <select aria-label={tr("resources.target")} className={control + " min-w-0 flex-1"}
        value={target} onChange={event => setTarget(event.target.value)}>
        <option value="">{tr("resources.create")}</option>
        {draft.resources.map(r => <option key={r.id} value={r.id}>{r.name[draft.language] || tr("resources.create")}</option>)}
      </select>
      <button type="button" disabled={!createSkill && !draft.resources.some(r => r.id === target)}
        className={keyStyle} onClick={() => setMaximum(result.formula!, target)}>{tr("resources.use")}</button>
    </div>}
    {!!result?.steps.length && <div>
      <h4 className="mb-2 font-semibold">{tr("builder.steps")}</h4>
      {result.steps.map((step, index) => <div key={index} className="flex justify-between gap-3 border-t py-1 font-mono text-xs">
        <span className="break-all">{segment(text, step.span)}</span><strong className="break-all">{step.value}</strong>
      </div>)}
    </div>}
  </div>;
}
