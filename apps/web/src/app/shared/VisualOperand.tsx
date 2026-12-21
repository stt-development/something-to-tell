import { tr } from "../../localization/i18n";
import { checks, kinds, types, visualParts, visualRule, type Operand } from "./visualCondition";

const control="mt-1 h-9 min-w-0 w-full rounded-md border border-slate-300 bg-white px-2 text-sm font-normal text-slate-900";

export type Choices=Record<typeof types[number],Map<string,string>>;

/** Names are for display only. Selections keep stable canonical IDs in the rule. */
export function VisualOperand({rule,change,choices}:{
  rule:Operand;change:(rule:Operand)=>void;choices:Choices;
}){
  const parts=visualParts(rule);
  if(!parts)return null;
  const {kind,id,check}=parts;
  const labels=kinds();
  const options=choices[kind];
  return <div className="visual-operand min-w-0 flex-1 text-xs font-semibold text-slate-700">
    <label>{tr("common.type")}
      <select className={control} value={kind} onChange={event=>{
        const next=types.find(type=>type===event.target.value);
        if(next)change(visualRule(next,""));
      }}>
        {types.map(type=><option key={type} value={type}>{labels[type]}</option>)}
      </select>
    </label>
    <label>{kind==="flags"?labels.flags:tr("rules.object")}
      <select className={control} aria-label={kind==="flags"?tr("rules.projectFlag"):tr("rules.object")}
        value={id} disabled={!options.size&&!id} onChange={event=>change(visualRule(kind,event.target.value,check))}>
        <option value="" disabled>{kind==="flags"&&!options.size?tr("rules.noFlags"):tr("rules.choose")}</option>
        {id&&!options.has(id)&&<option value={id}>{id}</option>}
        {[...options].map(([key,title])=><option key={key} value={key}>{title}</option>)}
      </select>
    </label>
    <label>{tr("rules.check")}
      <select className={control} value={check} onChange={event=>{
        const next=checks(kind).find(([key])=>key===event.target.value);
        if(next)change(visualRule(kind,id,next[0]));
      }}>
        {checks(kind).map(([key,title])=><option key={key} value={key}>{title}</option>)}
      </select>
    </label>
  </div>;
}
