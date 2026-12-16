import { ListPlus, Plus, Trash2 } from "lucide-react";
import { createContext, useContext, useEffect, useId, useMemo, useState } from "react";
import type { Node } from "@xyflow/react";
import type { NarrativeNodeData } from "../../types";
import type { RuntimePlaybackPersistence } from "../../runtime/apiTypes";
import type { ConditionPreview, EditableCondition, PlaybackConditionResult } from "../../playback/contracts";
import { tr } from "../../localization/i18n";
import { SelectionDetails } from "./SelectionDetails";
import { blankOperand, expressionFor, pathsFor, suggestOperands, temporaryState } from "./conditionDraft";

export const ConditionSource = createContext<{
  nodes: Node<NarrativeNodeData>[]; preview: RuntimePlaybackPersistence["previewCondition"];
}>({ nodes: [], preview: undefined });

type Field = { value: string; onChange: (expression: string) => void };
const control = "min-w-0 w-full rounded border bg-white px-2 py-1.5 text-sm font-normal";

export function ConditionField({ name, value, onChange }: Field & { name: string }) {
  const id = useId();
  return <div className="text-xs font-semibold text-slate-600">
    <div className="dialogue-field-heading">
      <label htmlFor={id}>{tr("common.condition")}</label>
      <SelectionDetails name={name} condition>
        <ConditionBuilder key={value} value={value} onChange={onChange} />
      </SelectionDetails>
    </div>
    <input id={id} className={control + " mt-1"} placeholder={tr("common.optional")} value={value}
      onChange={(e) => onChange(e.target.value)} />
  </div>;
}

function RuleEditor({ rule, change, list, depth = 0 }: {
  rule: EditableCondition; change: (next: EditableCondition) => void; list: string; depth?: number;
}) {
  if (rule.kind === "operand") {
    const membership = rule.operator.endsWith("in");
    return <div className="min-w-0 flex-1 space-y-1">
      <input className={control} list={list} aria-label={tr("rules.path")} placeholder="flags.permit"
        value={rule.path} onChange={(event) => change({ ...rule, path: event.target.value })} />
      <div className="flex gap-1">
        <select className={control + " max-w-32"} aria-label={tr("rules.operator")} value={rule.operator}
          onChange={(event) => {
            const operator = event.target.value;
            change({ ...rule, operator, literal: !operator ? "" : operator.endsWith("in") ? '""' : rule.literal || "true" });
          }}>
          {["", "==", "!=", "<", "<=", ">", ">=", "in", "not in"].map((op) =>
            <option key={op} value={op}>{!op ? tr("rules.enabled") : op === "in" ? tr("rules.includes") :
              op === "not in" ? tr("rules.excludes") : op}</option>)}
        </select>
        {rule.operator && <input aria-label={tr("rules.value")} className={control}
          placeholder={membership ? '"answer-1"' : 'true'} value={rule.literal}
          onChange={(e) => change({ ...rule, literal: e.target.value })} />}
      </div>
    </div>;
  }
  return <div className={`min-w-0 flex-1 space-y-2 ${depth ? "border-l-2 border-teal-200 pl-2" : ""}`}>
    <select aria-label={tr("rules.group")} className={control} value={rule.kind}
      onChange={(e) => change({ ...rule, kind: e.target.value === "and" ? "and" : "or" })}>
      <option value="and">{tr("rules.all")}</option><option value="or">{tr("rules.any")}</option>
    </select>
    {rule.children.map((child, index) => <div key={index} className="flex items-start gap-1">
      <RuleEditor rule={child} list={list} depth={depth + 1}
        change={(next) => change({ ...rule, children: rule.children.map((item, i) => i === index ? next : item) })} />
      {rule.children.length > 1 && <button className="icon-button" type="button" aria-label={tr("common.delete")}
        data-tooltip={tr("common.delete")} onClick={() => change({ ...rule, children: rule.children.filter((_, i) => i !== index) })}>
        <Trash2 size={14} /></button>}
    </div>)}
    <div className="flex flex-wrap gap-3 text-xs font-medium text-teal-800">
      <button type="button" className="flex items-center gap-1"
        onClick={() => change({ ...rule, children: [...rule.children, blankOperand()] })}>
        <Plus size={14}/>{tr("rules.add")}
      </button>
      {depth < 3 && <button type="button" className="flex items-center gap-1"
        onClick={() => change({ ...rule, children: [...rule.children, { kind: "or", children: [blankOperand()] }] })}>
        <ListPlus size={14}/>{tr("rules.group")}
      </button>}
    </div>
  </div>;
}

// Display the evaluator's failing leaves, not a second browser evaluation.
function Explanation({ result, nested }: { result: PlaybackConditionResult; nested?: boolean }) {
  const children = result.children.filter((child) => child.status !== "true");
  return <div className="break-words text-sm">
    {!nested && <strong>{tr(result.status === "true" ? "rules.passes" : result.status === "false" ? "rules.locked" : "rules.invalid")}</strong>}
    {result.status !== "true" && (children.length
      ? children.map((child, i) => <Explanation nested key={i} result={child} />)
      : <p>{result.expression} : {result.diagnostic_code === "unknown_condition_path" ? tr("rules.missing") :
          result.status === "invalid" ? tr("rules.unsupported") : tr("rules.false")}</p>)}
  </div>;
}

export function ConditionBuilder({ value, onChange }: Field) {
  const { nodes, preview } = useContext(ConditionSource);
  const list = useId();
  const suggestions = useMemo(() => suggestOperands(nodes), [nodes]);
  const [values, setValues] = useState(new Map<string, string>());
  const [edited, edit] = useState<EditableCondition | null>(null);
  const [initial, setInitial] = useState<EditableCondition | null>(null);
  const [response, setResponse] = useState<ConditionPreview | null>(null);
  const [failed, setFailed] = useState(false);
  const rule = edited ?? initial ?? (!value.trim() ? { kind: "and" as const, children: [blankOperand()] } : null);
  const expression = edited ? expressionFor(edited) : value;
  const paths = new Set(rule ? pathsFor(rule).filter(Boolean) : []);
  for (const path of [...paths]) if (path.startsWith("items.")) {
    const prefix = path.split(".").slice(0, 2).join(".");
    paths.add(prefix + ".holder.kind");
    paths.add(prefix + ".holder.node_id");
  }

  useEffect(() => {
    // Drop stale responses if the author keeps typing or closes this panel.
    let active = true;
    setResponse(null);
    setFailed(false);
    if (!expression.trim()) return;
    if (!preview) { setFailed(true); return; }
    const timer = setTimeout(() => {
      void preview({ condition: { condition_version: 2, expression }, state: temporaryState(values) })
        .then((reply) => {
          if (!active) return;
          setResponse(reply);
          if (!edited && reply.editable) setInitial(reply.editable.kind === "operand"
            ? { kind: "and", children: [reply.editable] } : reply.editable);
        }).catch(() => { if (active) setFailed(true); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [expression, preview, values, edited]);

  return <div className="space-y-4">
    <datalist id={list}>{[...suggestions].map(([path, label]) => <option key={path} value={path}>{label}</option>)}</datalist>
    {rule && <RuleEditor rule={rule} change={edit} list={list} />}
    {expression && <code className="block break-all bg-slate-50 p-2 text-xs">{expression}</code>}
    {paths.size > 0 && <fieldset className="space-y-2 border-t pt-2">
      <legend className="text-sm font-semibold">{tr("rules.test")}</legend>
      {[...paths].map((path) => {
        const toggle = /^(flags|visited|inventory)\./.test(path);
        const update = (v: string) => setValues(new Map(values).set(path, v));
        return <label key={path} className="flex items-center justify-between gap-2 break-all text-xs">
          {path}
          {toggle ? <input type="checkbox" checked={values.get(path) === "true"} onChange={(e) => update(String(e.target.checked))} />
            : <input className={control + " max-w-32"} value={values.get(path) ?? ""} onChange={(e) => update(e.target.value)} />}
        </label>;
      })}
    </fieldset>}
    <div role="status">{failed ? tr("rules.unavailable") : response ? <Explanation result={response.result} /> :
      expression.trim() ? tr("rules.checking") : null}</div>
    {response && !rule && <p className="text-sm">{tr("rules.raw")}</p>}
    <button className="rounded bg-teal-700 px-3 py-2 text-sm text-white disabled:opacity-40" type="button"
      disabled={!edited || !response?.editable || expression === value}
      onClick={() => onChange(expression)}>{tr("rules.apply")}</button>
  </div>;
}
