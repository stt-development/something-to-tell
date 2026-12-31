import { CheckCircle2, ListFilter, ListPlus, Plus, Trash2 } from "lucide-react";
import { createContext, useContext, useEffect, useId, useMemo, useState } from "react";
import type { Node } from "@xyflow/react";
import type { NarrativeNodeData } from "../../types";
import type { RuntimePlaybackPersistence } from "../../runtime/apiTypes";
import type { ConditionPreview, EditableCondition, PlaybackConditionResult } from "../../playback/contracts";
import { tr } from "../../localization/i18n";
import { ruleChoices, testHolder, withTestHolder, type Choices } from "./ruleChoices";
import { UnmetChecks } from "./UnmetChecks";
import { TabletopMode } from "../../narrative-state/TabletopMode";
import { VisualOperand } from "./VisualOperand";
import { canRepresent, checks, complete, statuses, types } from "./visualCondition";
import { SelectionDetails } from "./SelectionDetails";
import { blankOperand, expressionFor, pathsFor, replyIds, suggestOperands, temporaryState } from "./conditionDraft";

export const ConditionSource = createContext<{
  flags?: string[];
  nodes: Node<NarrativeNodeData>[]; preview: RuntimePlaybackPersistence["previewCondition"];
}>({ nodes: [], preview: undefined });

type Field = { value: string; onChange: (expression: string) => void };
const control = "min-w-0 w-full rounded border bg-white px-2 py-1.5 text-sm font-normal";

/** Compact fields show a readable summary until the user explicitly focuses the expression. */
function ConditionInput({id,value,onChange,disabled,className}:Field & {id:string;disabled?:boolean;className:string}){
  const {nodes}=useContext(ConditionSource);
  const summary=useMemo(()=>{
    if(!value.trim()) return "";
    const match=/^\(?\s*(flags|inventory|visited|quests)\.([\w-]+)(?:\.status)?\s*(?:==\s*(true|false|"\w+"))?\s*\)?$/.exec(value.trim());
    if(!match)return tr("rules.expression");
    const [,kind,id,literal]=match;
    const name=kind==="flags"?id:nodes.find(n=>(n.data.canonicalNodeId??n.id)===id)?.data.title??id;
    const option=kind==="quests"?statuses.find(s=>JSON.stringify(s)===literal):literal==="false"?"off":"on";
    const check=checks(kind as typeof types[number]).find(([k])=>k===option);
    return check ? name+": "+check[1] : tr("rules.expression");
  },[value,nodes]);
  // Keep the controlled value stable through focus, paste and keyboard navigation.
  return <span className="relative block min-w-0 flex-1">
    <input id={id} disabled={disabled} className={className+" peer "+(summary?"text-transparent focus:text-slate-900":"")}
      placeholder={tr("common.optional")} value={value} onChange={event=>onChange(event.target.value)}/>
    {summary && <span aria-hidden="true" className="pointer-events-none absolute inset-x-2 bottom-0 flex h-full items-center text-sm font-normal text-slate-800 peer-focus:hidden">
      <span className="truncate">{summary}</span>
    </span>}
  </span>;
}

export function ConditionField({ name, value, onChange }: Field & { name: string }) {
  const id = useId();
  return <div className="text-xs font-semibold text-slate-600">
    <div className="dialogue-field-heading">
      <label htmlFor={id}>{tr("common.condition")}</label>
      <SelectionDetails name={name} condition>
        <ConditionBuilder key={value} value={value} onChange={onChange} />
      </SelectionDetails>
    </div>
    <ConditionInput id={id} className={control+" mt-1"} value={value} onChange={onChange}/>
  </div>;
}

/** Transition forms have no authoring side panel; expand the same builder in place. */
export function TransitionCondition({ name, value, onChange, disabled, className }: Field & {
  name: string; disabled?: boolean; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const label = tr("rules.edit", { name: name || tr("common.condition") });
  const id = useId();
  return <div className={"min-w-0 " + (className ?? "")}>
    <label htmlFor={id} className="block text-sm font-semibold text-slate-700">{tr("common.condition")}</label>
    <div className="mt-1 flex items-center gap-1">
      <ConditionInput id={id} disabled={disabled} className={control+" h-10"} value={value} onChange={onChange}/>
      <button type="button" className="icon-button shrink-0" aria-expanded={open && !disabled}
        disabled={disabled} aria-label={label} data-tooltip={label} onClick={() => setOpen(!open)}>
        <ListFilter size={16}/>
      </button>
    </div>
    {open && !disabled && <div className="mt-2 rounded-md border bg-white p-2 text-sm">
      <ConditionBuilder key={value} value={value} onChange={next => { onChange(next); setOpen(false); }} />
    </div>}
  </div>;
}

function RuleEditor({ rule, change, choices, depth = 0 }: {
  rule: EditableCondition; change: (next: EditableCondition) => void; choices: Choices; depth?: number;
}) {
  if (rule.kind === "operand") return <VisualOperand rule={rule} change={change} choices={choices}/>;
  return <div className={`min-w-0 flex-1 space-y-2 ${depth ? "border-l-2 border-teal-200 pl-2" : ""}`}>
    <select aria-label={tr("rules.group")} className={control} value={rule.kind}
      onChange={(e) => change({ ...rule, kind: e.target.value === "and" ? "and" : "or" })}>
      <option value="and">{tr("rules.all")}</option><option value="or">{tr("rules.any")}</option>
    </select>
    {rule.children.map((child, index) => <div key={index} className="flex items-start gap-1">
      <RuleEditor rule={child} choices={choices} depth={depth + 1}
        change={(next) => change({ ...rule, children: rule.children.map((item, i) => i === index ? next : item) })} />
      {rule.children.length > 1 && <button className="icon-button mt-5 shrink-0" type="button" aria-label={tr("common.delete")}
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
        <ListPlus size={14}/>{tr("rules.groupAdd")}
      </button>}
    </div>
  </div>;
}

// Display the evaluator's failing leaves, not a second browser evaluation.
function Explanation({ result, raw, nested }: { result: PlaybackConditionResult; raw:boolean; nested?: boolean }) {
  const children = result.children.filter((child) => child.status !== "true");
  return <div className="break-words text-sm">
    {!nested && <strong>{tr(result.status === "true" ? "rules.passes" : result.status === "false" ? "rules.locked" : "rules.invalid")}</strong>}
    {result.status !== "true" && (children.length
      ? children.map((child, i) => <Explanation raw={raw} nested key={i} result={child} />)
      : <p>{raw && result.expression + " : "}{result.diagnostic_code === "unknown_condition_path" ? tr("rules.missing") :
          result.status === "invalid" ? tr("rules.unsupported") : tr("rules.false")}</p>)}
  </div>;
}

type Definition = NonNullable<ConditionPreview["rule"]>;
type Builder = { requireValue?: boolean } & ((Field & { previous?: never; applyRule?: never })
  | { value: string; onChange?: never; previous: Definition | null; applyRule: (rule: Definition | null) => void });

export function ConditionBuilder({ value, onChange, previous, applyRule, requireValue }: Builder) {
  const { nodes, preview, flags = [] } = useContext(ConditionSource);
  const [raw, setRaw] = useState(false);
  const [source, setSource] = useState(value);
  const list = useId();
  const tabletop = useContext(TabletopMode);
  const suggestions = useMemo(() => suggestOperands(nodes, tabletop), [nodes, tabletop]);
  const choices = useMemo(() => ruleChoices(nodes,suggestions,flags,tabletop),[nodes,suggestions,flags,tabletop]);
  const [values, setValues] = useState(new Map<string, string>());
  const [edited, edit] = useState<EditableCondition | null>(null);
  const [response, setResponse] = useState<ConditionPreview | null>(null);
  const [failed, setFailed] = useState(false);
  const incomplete = edited && !complete(edited);
  const expression = edited ? incomplete ? "" : expressionFor(edited) : source;
  const [projection, project] = useState<{expression:string;rule:EditableCondition|null}>();
  const projected = projection?.expression===expression ? projection.rule : null;
  const initial: EditableCondition | null = !source.trim() ? { kind:"and", children:[blankOperand()] }
    : projected && canRepresent(projected) ? projected.kind==="operand" ? {kind:"and",children:[projected]} : projected : null;
  const rule = edited ?? initial;
  const paths = new Set((edited || projected) && !incomplete ? pathsFor((edited ?? projected)!).filter(Boolean) : []);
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
      void preview({ ...(applyRule ? {previous_rule: previous ?? null} : {}), condition: { condition_version: 2, expression }, state: temporaryState(values) })
        .then((reply) => {
          if (!active) return;
          setResponse(reply);
          project({expression,rule:reply.editable});
        }).catch(() => { if (active) setFailed(true); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [expression, preview, values, edited, previous, Boolean(applyRule)]);

  const valid = response && (response.editable || response.result.status !== "invalid");
  const canApply = (!requireValue || !!expression.trim()) && !incomplete && expression !== value && (!expression.trim() || (applyRule ? !!response?.rule : valid));
  return <div className="min-w-0 space-y-4 text-slate-800">
    <div className="flex rounded-md border bg-slate-50 p-1">
      {[false,true].map(mode=><button type="button" key={String(mode)} aria-pressed={raw===mode}
        onClick={()=>setRaw(mode)} disabled={Boolean(mode && incomplete)}
        className="flex-1 rounded px-2 py-1.5 text-sm font-semibold disabled:opacity-50 aria-pressed:bg-teal-700 aria-pressed:text-white">
        {tr(mode?"rules.expression":"rules.visual")}
      </button>)}
    </div>
    {raw ? <>
      <textarea className={control+" min-h-24 font-mono"} aria-label={tr("rules.expression")}
        value={expression} onChange={event=>{setResponse(null);setSource(event.target.value);edit(null);}}/>
      <select aria-label={tr("rules.path")} value="" className={control} id={list}
        onChange={event=>{setResponse(null);setSource(expression+event.target.value);edit(null);}}>
        <option value="" disabled>{tr("rules.path")}</option>
        {flags.map(flag=><option key={flag} value={"flags."+flag}>flags.{flag}</option>)}
        {[...suggestions].map(([path,label])=><option key={path} value={path}>{label}: {path}</option>)}
      </select>
    </> : rule ? <RuleEditor rule={rule} change={next=>{setResponse(null);edit(next);}} choices={choices}/>
      : response && <p className="text-sm">{tr("rules.raw")}</p>}
    {incomplete && <p className="text-sm text-slate-600">{tr("rules.emptyGroup")}</p>}
    {(raw || rule) && paths.size > 0 && <fieldset className="min-w-0 space-y-2 border-t pt-2">
      <legend className="text-sm font-semibold">{tr("rules.test")}</legend>
      {[...paths].map(path=>{
        const [scope,id=""]=path.split(".");
        if((!raw || tabletop) && scope==="items"){
          if(!path.endsWith(".kind"))return null;
          return <label key={path} className="block text-sm">{choices.items.get(id)??id}
            <select className={control} value={testHolder(values,id)}
              onChange={event=>setValues(withTestHolder(values,choices,id,event.target.value))}>
              <option value="">{tr("rules.unset")}</option>
              {[...choices.holders].map(([key,title])=><option key={key} value={key}>{title}</option>)}
            </select>
          </label>;
        }
        if(!raw && scope==="dialogue"){
          const selected=replyIds(values.get(path));
          return <fieldset key={path} className="min-w-0 text-sm">
            <legend>{choices.dialogue.get(id)??id}</legend>
            {[...(choices.replies.get(id)??[])].map(([key,text])=>{
              const reply=key.slice(6);
              return <label key={key} className="flex items-center gap-2 break-words py-1">
                <input type="checkbox" className="accent-teal-700" checked={selected.includes(reply)}
                  onChange={event=>setValues(new Map(values).set(path,JSON.stringify(event.target.checked
                    ? [...selected,reply] : selected.filter(item=>item!==reply))))}/>
                {text}
              </label>;
            })}
          </fieldset>;
        }
        const toggle = /^(flags|visited|inventory)\./.test(path);
        const update = (v:string)=>setValues(new Map(values).set(path,v));
        const label=raw?path:suggestions.get(path)??path.slice(path.indexOf(".")+1);
        return <label key={path} className="flex items-center justify-between gap-2 break-all rounded border px-2 py-2 text-sm">
          {label}
          {toggle ? <input type="checkbox" className="accent-teal-700" checked={values.get(path)==="true"} onChange={e=>update(String(e.target.checked))}/>
            : path.startsWith("quests.") ? <select className={control+" max-w-36"} value={values.get(path)??""} onChange={e=>update(e.target.value)}>
              <option value="">{tr("rules.unset")}</option>
              {statuses.map(status=><option key={status} value={status}>{tr(`narrativeState.quest.${status}`)}</option>)}
            </select> : <input className={control+" max-w-32"} value={values.get(path)??""} onChange={e=>update(e.target.value)}/>}
        </label>;
      })}
    </fieldset>}
    <div role="status" className={response?.result.status==="true"?"flex items-center gap-2 text-teal-700":"text-sm"}>
      {response?.result.status==="true" && <CheckCircle2 size={16}/>}
      {failed ? tr("rules.unavailable") : response && !raw && rule && response.editable && response.result.status!=="true"
        ? <UnmetChecks response={response} values={values} choices={choices}/>
        : response ? <Explanation raw={raw} result={response.result}/> :
        expression.trim() ? tr("rules.checking") : null}
    </div>
    <div className="flex flex-wrap justify-end gap-2">
      {(value || edited || source) && <button type="button" className="rounded border px-2 py-2 text-sm"
        onClick={()=>{setResponse(null);edit(null);setSource("");setValues(new Map());}}>{tr("rules.clear")}</button>}
      <button className="rounded-md bg-slate-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40"
        type="button" disabled={!canApply} onClick={()=>applyRule ? applyRule(expression.trim() ? response!.rule! : null) : onChange(expression.trim()?expression:"")}>{tr("rules.apply")}</button>
    </div>
  </div>;
}
