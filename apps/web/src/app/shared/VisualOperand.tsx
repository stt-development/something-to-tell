import { tr } from "../../localization/i18n";
import { checkOptions, type Choices } from "./ruleChoices";
import { kinds, types, visualParts, visualRule, type Operand } from "./visualCondition";

const control="mt-1 h-9 min-w-0 w-full rounded-md border border-slate-300 bg-white px-2 text-sm font-normal text-slate-900";


/** Names are for display only. Selections keep stable canonical IDs in the rule. */
export function VisualOperand({rule,change,choices}:{
  rule:Operand;change:(rule:Operand)=>void;choices:Choices;
}){
  const parts=visualParts(rule);
  if(!parts)return null;
  const {kind,id,check}=parts;
  const labels=kinds();
  const options=choices[kind];
  const tests=checkOptions(choices,kind,id);
  const placeholder=check==="holder:node:"||check==="reply:";
  const checkLabel=kind==="items"?"rules.expectedHolder":kind==="dialogue"?"rules.picked":"rules.check";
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
        value={id} disabled={!options.size&&!id} onChange={event=>change(visualRule(kind,event.target.value,kind==="dialogue"?undefined:check))}>
        <option value="" disabled>{kind==="flags"&&!options.size?tr("rules.noFlags"):tr("rules.choose")}</option>
        {id&&!options.has(id)&&<option value={id}>{id}</option>}
        {[...options].map(([key,title])=><option key={key} value={key}>{title}</option>)}
      </select>
    </label>
    <label>{tr(checkLabel)}
      <select className={control} disabled={!tests.size && placeholder} value={placeholder?"":check} onChange={event=>{
        const next=[...tests].find(([key])=>key===event.target.value);
        if(next)change(visualRule(kind,id,next[0]));
      }}>
        {placeholder && <option value="" disabled>{tr(kind==="dialogue" && id && !tests.size?"rules.noReplies":"rules.choose")}</option>}
        {!placeholder&&!tests.has(check)&&<option value={check}>{check.slice(check.indexOf(":")+1)}</option>}
        {[...tests].map(([key,title])=><option key={key} value={key}>{title}</option>)}
      </select>
    </label>
  </div>;
}
