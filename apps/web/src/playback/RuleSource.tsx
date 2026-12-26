import { createContext, useContext, useId, useRef, useState, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { ListChecks, X } from "lucide-react";
import { tr } from "../localization/i18n";
import type { PlaybackConditionResult } from "./contracts";

export const RuleNames = createContext(new Map<string,string>());

/** Presentation only: never evaluate an expression or derive eligibility from a label. */
export function requirementLabel(expression:string, names:Map<string,string>) {
  const text = expression.trim();
  const flag = /^flags\.([\w-]+)(?: == (true|false))?$/.exec(text);
  if (flag) return tr(flag[2]==="false"?"rules.needOff":"rules.needOn",{name:flag[1]!});
  const item = /^(inventory|visited)\.([\w-]+)$/.exec(text);
  if (item) return tr(item[1]==="inventory"?"rules.needItem":"rules.needVisit",{name:names.get(item[2]!)??item[2]!});
  const holder = /^items\.([\w-]+)\.holder\.node_id\s*==\s*"([\w-]+)"$/.exec(text);
  if (holder) return tr("trial.held",{owner:names.get(holder[2]!)??holder[2]!,item:names.get(holder[1]!)??holder[1]!});
  const quest = /^quests\.([\w-]+)\.status\s*==\s*"(inactive|active|completed|failed)"$/.exec(text);
  if (quest) return (names.get(quest[1]!)??quest[1]!) + ": " +
    tr(`narrativeState.quest.${quest[2] as "inactive"|"active"|"completed"|"failed"}`);
  return text;
}

function Verdict({result}:{result:PlaybackConditionResult}) {
  const names = useContext(RuleNames);
  return <li className="mb-2 break-words">
    <strong>{tr(result.status==="true"?"rules.met":result.status==="false"?"rules.unmet":"rules.unsupported")}</strong>
    {": "}{requirementLabel(result.expression,names)}
    {!!result.children.length && <ul className="mt-2 border-l pl-3">
      {result.children.map((child,index)=><Verdict result={child} key={index}/>)}
    </ul>}
  </li>;
}

/** The trigger belongs to this occurrence, even if the same node is called twice. */
export function RuleSource({expression,result,title,steps=[]}:{
  expression?:string; result?:PlaybackConditionResult|null; title?:string; steps?:string[];
}) {
  const names = useContext(RuleNames);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  useLayoutEffect(()=>{ if(open) dialog.current?.showModal(); },[open]);
  const rule = result?.expression || expression;
  if (!rule?.trim() && !steps.length) return null;
  const label = title || (rule ? requirementLabel(rule,names) : tr("rules.ordered"));
  return <>
    <button className="rule-source inline-flex max-w-full items-center gap-1 break-words text-left text-xs font-medium text-teal-800 hover:underline"
      ref={trigger} type="button" aria-haspopup="dialog" aria-label={tr("rules.inspect",{name:label})}
      onClick={event=>{event.stopPropagation();setOpen(true);}}>
      <ListChecks size={14} className="shrink-0" aria-hidden/>{label}
    </button>
    {open && createPortal(<dialog ref={dialog} aria-labelledby={id}
      className="m-auto max-h-[80dvh] w-[30rem] max-w-[94vw] overflow-auto rounded-lg border p-5 text-sm text-slate-800 shadow-xl backdrop:bg-black/25"
      onKeyDown={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()}
      onClose={()=>{setOpen(false);trigger.current?.focus({preventScroll:true});}}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 id={id} className="font-semibold">{tr(result?"rules.observed":"rules.authored")}</h3>
        <button type="button" className="icon-button" aria-label={tr("common.closeDialog")} onClick={()=>dialog.current?.close()}><X size={16}/></button>
      </div>
      {title && <strong className="block break-words">{title}</strong>}
      {result ? <ul><Verdict result={result}/></ul> : rule && <p className="break-words">{requirementLabel(rule,names)}</p>}
      {!!steps.length && <ol className="list-decimal space-y-1 pl-5">{steps.map((step,i)=><li className="break-words" key={i}>{step}</li>)}</ol>}
      {rule && rule!==requirementLabel(rule,names) && <details className="mt-3"><summary className="cursor-pointer">{tr("rules.expression")}</summary><code className="break-all">{rule}</code></details>}
    </dialog>,document.body)}
  </>;
}
