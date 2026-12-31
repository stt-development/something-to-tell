import { StepCheckEditor } from "../game-system/StepCheckEditor";
import type { CheckScope } from "../game-system/checkAuthoring";
import { BoundRuleEditor } from "./BoundRuleEditor";
import { createContext, useContext, useState } from "react";
import type { RuleTarget as Target } from "../../narrative-state/contracts";
import { Link2, Pencil, Unlink, Copy } from "lucide-react";
import { tr } from "../../localization/i18n";
import type { Rule } from "../../narrative-state/ruleContracts";

type Kind = Rule["kind"];
type Shared = {id:string; name:string; kind:Kind; usages:string[]; rule?:Rule};
type Slot = { id:string; kind:Kind } & ({definitionId:string} | {local:Rule});
export type Action =
  | {type:"link"; definitionId:string}
  | {type:"detach"|"unlink"|"editLocal"; bindingId:string; replacement?:Rule}
  | {type:"editShared"; definitionId:string; replacement?:Rule};

export interface RuleReview {
  revision:number;
  flowName:string;
  allowsGuard:boolean;
  check?:CheckScope;
  slots:Slot[];
  definitions:Shared[];
}

export interface RuleAuthoring {
  routeChecks?: Map<string,string>;
  // Availability and labels come from one revision, not guesses about the selected graph node.
  usages?: (definitionId:string)=>string[];
  inspect: (target:Target)=>RuleReview | null;
  perform: (target:Target, revision:number, action:Action)=>Promise<void>;
}

/** Only durable sessions with a loaded rule snapshot can edit bindings. */
export const RuleAuthoringSource = createContext<RuleAuthoring | null>(null);

export function RuleAtStep({flowId,owner}:Target) {
  const authoring = useContext(RuleAuthoringSource);
  if (!authoring) return null;
  const target = {flowId,owner};
  const review = authoring.inspect(target);
  if (!review) return <p className="text-xs text-slate-600">{tr("rules.noSlot")}</p>;
  return <section className="space-y-2 border-t pt-2 text-sm">
    <strong>{review.flowName}</strong>
    {review.check && <StepCheckEditor key={JSON.stringify([review.check.identity,review.revision])} scope={review.check}/>}
    {(["Condition","Consequence"] as const).map(kind=>
      <RuleRow key={JSON.stringify([flowId,owner.owner_kind,owner.context_node_id,owner.owner_id,kind,review.revision])}
        kind={kind} review={review} commit={action=>authoring.perform(target,review.revision,action)}/>)}
  </section>;
}

function RuleRow({kind, review, commit}:{
  kind:Kind; review:RuleReview; commit:(action:Action)=>Promise<void>
}) {
  const slot = review.slots.find(item=>item.kind===kind);
  const [selected, select] = useState("");
  const [pending, confirm] = useState<Action>();
  const [busy, setBusy] = useState(false);
  const [failed, fail] = useState(false);
  const options = review.definitions.filter(item=>item.kind===kind);
  const local = slot && "local" in slot;
  const shared = options.find(item=>item.id===(slot && "definitionId" in slot ? slot.definitionId : selected));
  const title = tr(kind==="Condition"?"rules.guardSlot":"rules.effectSlot");
  if (kind==="Condition" && !review.allowsGuard) return <p className="text-xs text-slate-600">{tr("rules.noGuard")}</p>;

  async function submit(action:Action) {
    if (busy) return;
    setBusy(true);
    fail(false);
    try {
      await commit(action);
      confirm(undefined);
    } catch { fail(true); }
    finally { setBusy(false); }
  }
  const actionButton = (title:string, Icon:typeof Link2, action:Action) =>
    <button className="icon-button" disabled={busy} type="button" aria-label={title} title={title}
      onClick={()=>{fail(false);confirm(action);}}><Icon size={16}/></button>;
  return <fieldset className="min-w-0 space-y-1">
    <legend className="text-xs font-semibold">{title}</legend>
    <div className="flex items-center gap-1">
      {slot ? <>
        <span className="min-w-0 flex-1 break-words">{local ? tr("rules.local") : shared?.name ?? tr("rules.noSlot")}</span>
        {shared && actionButton(tr("rules.editShared"),Pencil,{type:"editShared",definitionId:shared.id})}
        {local && actionButton(tr("history.command.editLocalRule"),Pencil,{type:"editLocal",bindingId:slot.id})}
        {shared && actionButton(tr("history.command.detachRule"),Copy,{type:"detach",bindingId:slot.id})}
        {actionButton(tr("history.command.unlinkRule"),Unlink,{type:"unlink",bindingId:slot.id})}
      </> : <>
        <select className="h-9 min-w-0 flex-1 rounded-md border bg-white" aria-label={title} value={selected}
          disabled={busy} onChange={event=>{select(event.target.value);confirm(undefined);fail(false);}}>
          <option value="">{tr("rules.inline")}</option>
          {options.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        {shared && actionButton(tr("history.command.bindRule"),Link2,{type:"link",definitionId:shared.id})}
      </>}
    </div>
    {shared && <details>
      <summary className="cursor-pointer text-xs">{tr("rules.used",{count:shared.usages.length})}</summary>
      <ul>{shared.usages.map((label,i)=><li className="break-words" key={i}>{label}</li>)}</ul>
    </details>}
    {pending && <div className="space-y-2 border-l-2 border-teal-600 pl-2">
      <p>{tr(({link:"rules.linkNotice",editShared:"rules.sharedNotice",editLocal:"rules.local",
        detach:"rules.detachNotice",unlink:"rules.unlinkNotice"} as const)[pending.type])}</p>
      {pending.type==="editShared" && shared?.usages.map((label,i)=><p key={i}>{label}</p>)}
      {((pending.type==="editLocal" && local) || (pending.type==="editShared" && shared?.rule)) &&
        <BoundRuleEditor rule={local ? slot.local : shared!.rule!} busy={busy}
          save={replacement=>void submit({...pending,replacement})}/>}
      <div className="flex gap-2">
        <button type="button" disabled={busy} className="rounded-md border px-3 py-1" onClick={()=>{confirm(undefined);fail(false);}}>{tr("common.cancel")}</button>
        {pending.type!=="editLocal" && pending.type!=="editShared" && <button type="button" disabled={busy} className="rounded-md bg-slate-900 px-3 py-1 text-white"
          onClick={()=>void submit(pending)}>{tr("common.accept")}</button>}
      </div>
      {failed && <p role="alert">{tr("rules.failedAction")}</p>}
    </div>}
  </fieldset>;
}
