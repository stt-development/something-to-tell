import { Check, Dices, X } from "lucide-react";
import { useId, useState } from "react";
import { tr } from "../localization/i18n";
import type { CheckOffer, CheckReport, RollInput } from "./contracts";

const action="inline-flex min-h-9 min-w-0 items-center justify-center gap-2 rounded-md border px-3 py-1 text-sm font-semibold disabled:opacity-50";
const signed=(n:number)=>n<0?String(n):"+"+n;

/** Only confirmation submits a roll. The token scopes this component to one offered action. */
export function CheckPrompt({offer,label,disabled,submit}:{
  offer:CheckOffer;label:string;disabled:boolean;submit:(value:RollInput)=>void;
}) {
  const descriptionId=useId();
  const [open,show]=useState(false);
  const [manual,setManual]=useState(false);
  const [faces,fill]=useState<string[]>(()=>Array(offer.count).fill(""));
  const [actorId,select]=useState(offer.select_actor?"":offer.actors[0]?.id ?? "");
  const actor=offer.actors.find(a=>a.id===actorId);
  const dice=offer.count>0;
  const valid=!manual || faces.every(f=>/^\d+$/.test(f) && +f>=1 && +f<=offer.sides);
  const confirm=()=>{
    if (!actor || !valid || disabled) return;
    const input={token:offer.token,actor_id:actor.id};
    submit(!dice?input:manual?{...input,source:"manual",faces:faces.map(Number)}:{...input,source:"virtual"});
  };
  return <section className="flex min-w-0 flex-1 flex-col rounded-md bg-white text-sm text-slate-800 [overflow-wrap:anywhere]">
    {/* Keep the entire summary clickable without nesting the roll controls inside its button. */}
    <button type="button" aria-label={label} aria-describedby={descriptionId}
      className="flex w-full min-w-0 grow flex-col items-start justify-center gap-2 rounded-md border border-teal-300 px-3 py-2.5 text-left enabled:hover:border-teal-700 enabled:hover:outline enabled:hover:outline-2 enabled:hover:outline-teal-200 focus-visible:outline-teal-700 disabled:opacity-60"
      disabled={disabled || !offer.actors.length} aria-expanded={open}
      onClick={()=>!dice && actor && !offer.select_actor ? confirm() : show(!open)}>
      <span className="flex items-center gap-2 font-semibold">
        {dice?<Dices size={17} className="shrink-0 text-teal-700"/>:<Check size={17} className="shrink-0 text-teal-700"/>}
        <span>{label}</span>
      </span>
      <span id={descriptionId} className="text-xs font-medium text-teal-800">{offer.name}
        {actor && <> · {actor.name} · {tr("checks.target")} {offer.comparison} {actor.target}</>}
        {!offer.actors.length && <span className="block text-amber-800">{tr("stepCheck.locked")}</span>}
      </span>
    </button>
    {open && <fieldset className="min-w-0 space-y-2 p-2" disabled={disabled}>
      {offer.select_actor && <select className="h-9 w-full min-w-0 rounded border bg-white px-2" aria-label={tr("stepCheck.actor")}
        value={actorId} onChange={e=>select(e.target.value)}>
        <option value="" disabled>{tr("stepCheck.choose")}</option>
        {offer.actors.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
      </select>}
      {dice && <div className="text-xs">{offer.count}d{offer.sides}
        {offer.mode && offer.count>1 && " · "+tr(`dice.${offer.mode}`)}
        {!!offer.bonus && " · "+tr("dice.bonus")+" "+signed(offer.bonus)}
        {actor && " · "+tr("checks.modifier")+" "+signed(actor.modifier)}</div>}
      {offer.manual && <div role="group" aria-label={tr("stepCheck.mode")} className="flex flex-wrap gap-1">
        {[false,true].map(value=><button type="button" aria-pressed={manual===value} key={String(value)}
          className={action+(manual===value?" border-teal-600 bg-teal-50":" bg-white")}
          onClick={()=>setManual(value)}>{tr(value?"dice.manual":"dice.virtual")}</button>)}
      </div>}
      {manual && <div className="flex flex-wrap gap-2">
        {faces.map((face,i)=><label className="text-xs" key={i}>{tr("dice.die")} {i+1}
          <input className="mt-1 block h-9 w-20 rounded border bg-white px-2" type="number" min={1} max={offer.sides}
            placeholder={"1–"+offer.sides} value={face} onChange={e=>fill(faces.map((v,j)=>i===j?e.target.value:v))}/>
        </label>)}
      </div>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={action+" border-teal-800 bg-teal-800 text-white"}
          disabled={!actor || !valid} onClick={confirm}>{tr(!dice?"stepCheck.continue":manual?"dice.calculate":"dice.roll")}</button>
        <button type="button" className={action+" bg-white"} onClick={()=>show(false)}><X size={14}/>{tr("common.cancel")}</button>
      </div>
    </fieldset>}
  </section>;
}

/** All numbers and the verdict come from the original receipt, including special-face overrides. */
export function CheckResult({report,blocked=false}:{report?:CheckReport;blocked?:boolean}) {
  if (!report) return null;
  const {outcome,actor}=report;
  const {roll}=outcome;
  return <section aria-label={tr("stepCheck.result")} className={"my-2 min-w-0 space-y-1 rounded-md border p-3 text-sm text-slate-800 [overflow-wrap:anywhere] "+
    (blocked || !outcome.success?"border-amber-300 bg-amber-50":"border-teal-200 bg-teal-50")}>
    <strong>{actor.name} · {report.name} · {tr(outcome.success?"checks.pass":"checks.fail")}</strong>
    {roll && <p>{tr(roll.source==="manual"?"dice.manual":"dice.virtual")}: {roll.faces.join(", ")}
      {roll.faces.length>1 && <> · {tr("stepCheck.kept")}: {roll.kept.join(", ")}</>}
      {!!roll.bonus && <> · {tr("dice.bonus")} {signed(roll.bonus)}</>}
      {" · "}{tr("checks.modifier")} {signed(actor.modifier)}</p>}
    <p>{tr("stepCheck.total")}: {outcome.total} · {tr("checks.target")} {report.comparison} {actor.target}
      {outcome.overridden && " · "+tr("checks.override")}</p>
    {blocked?<p role="alert">{tr("stepCheck.blocked")}</p>:<>
      <p>→ {report.destination || tr("stepCheck.end")}</p>
      {report.changes.map((c,i)=><p key={i}>{c.name}: {c.before} → {c.after}</p>)}
    </>}
  </section>;
}
