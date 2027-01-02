import type { CheckBinding, CheckDestination } from "@something-to-tell/contracts/game-system";
import { Dices, Plus, Pencil, Unlink } from "lucide-react";
import { useState } from "react";
import { tr } from "../../localization/i18n";
import { Tool } from "./BuilderFields";
import { Amount, grid, OutcomeFields, Pick, Requirements } from "./CheckFields";
import { CheckSummary } from "./CheckSummary";
import { resolved, threshold, type CheckScope } from "./checkAuthoring";
import { validAmount } from "./definitionFields";

function initial(scope:CheckScope):CheckBinding {
  const end:CheckDestination={kind:"end",effects:[]};
  return scope.saved ?? {...scope.identity,version:1,check_id:"",actor_id:null,target:null,
    requires:[],success:end,failure:end};
}

function complete(scope:CheckScope, row:CheckBinding) {
  return resolved(scope,row) && (row.target===null || validAmount(String(row.target)))
    && row.requires.every(p=>p.kind!=="field" || validAmount(String(p.value)))
    && [row.success,row.failure].every(dest=>dest.effects.every(e=>
      e.operation==="restore" || e.recorded || (validAmount(String(e.amount)) && (e.operation==="set" || e.amount!>=0))));
}

/** Save a single check with both destinations. Cancel never changes the surrounding draft. */
export function StepCheckEditor({scope}:{scope:CheckScope}) {
  const [draft,set]=useState<CheckBinding>();
  const [busy,wait]=useState(false);
  const [failed,fail]=useState(false);
  const check=scope.rules.system.definitions.find(d=>d.id===draft?.check_id && d.kind==="check");
  const dice=check?.kind==="check" && !!check.dice_id;
  async function submit(row:CheckBinding,remove=false) {
    if (busy) return;
    wait(true);
    fail(false);
    try { await scope.commit(row,remove); set(undefined); }
    catch { fail(true); }
    finally { wait(false); }
  }
  return <fieldset disabled={busy} className="min-w-0 space-y-2 [overflow-wrap:anywhere]">
    <div className="flex items-center gap-1">
      <Dices size={16} className="shrink-0 text-teal-700"/>
      <strong className="flex-1 text-xs">{tr("stepCheck.title")}</strong>
      {!draft && scope.allowed && <Tool label={scope.saved?tr("common.edit"):tr("checks.add")}
        onClick={()=>{fail(false);set(initial(scope));}}>
        {scope.saved?<Pencil size={15}/>:<Plus size={16}/>}
      </Tool>}
      {!draft && scope.saved && <Tool label={tr("stepCheck.remove")} onClick={()=>void submit(scope.saved!,true)}>
        <Unlink size={15}/>
      </Tool>}
    </div>
    {!draft ? <CheckSummary scope={scope}/> : <>
      {!scope.checks.size && <p className="text-xs">{tr("checks.empty")}</p>}
      <div className={grid}>
        <Pick title={tr("builder.check")} options={scope.checks} value={draft.check_id}
          change={check_id=>set({...draft,check_id,target:null})}/>
        <Pick title={tr("stepCheck.actor")} options={new Map([["",tr("stepCheck.party")],...scope.actors])}
          value={draft.actor_id ?? ""} change={id=>set({...draft,actor_id:id || null})}/>
        {check?.kind==="check" && (check.target==="caller"
          ? <Amount title={tr("checks.target")} value={draft.target} change={target=>set({...draft,target})}/>
          : <p className="self-center text-xs">{tr("checks.target")}: {threshold(scope,draft)}</p>)}
      </div>
      <Requirements scope={scope} rows={draft.requires} change={requires=>set({...draft,requires})}/>
      {(["success","failure"] as const).map(side=><OutcomeFields key={side} scope={scope}
        title={tr(side==="success"?"checks.pass":"checks.fail")} actor={draft.actor_id}
        value={draft[side]} dice={dice} change={value=>set({...draft,[side]:value})}/>)}
      <p className="text-xs text-amber-800">{tr("stepCheck.waiting")}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded-md border bg-white px-3 py-1" onClick={()=>{fail(false);set(undefined);}}>
          {tr("common.cancel")}
        </button>
        <button type="button" disabled={!complete(scope,draft)} onClick={()=>void submit(draft)}
          className="rounded-md bg-slate-900 px-3 py-1 text-white disabled:opacity-40">{tr("common.save")}</button>
      </div>
    </>}
    {failed && <p role="alert">{tr("rules.failedAction")}</p>}
  </fieldset>;
}
