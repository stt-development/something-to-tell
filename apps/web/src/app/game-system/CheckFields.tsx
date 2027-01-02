import type { CheckChange, CheckDestination, CheckRequirement, ResourceOperation } from "@something-to-tell/contracts/game-system";
import { Plus, X } from "lucide-react";
import { tr } from "../../localization/i18n";
import { Tool } from "./BuilderFields";
import type { CheckScope } from "./checkAuthoring";
import { useSystemPreview } from "./useSystemPreview";

const field="mt-1 block h-9 min-w-0 w-full rounded-md border border-slate-300 bg-white px-2 text-sm font-normal";
const label="block min-w-0 text-xs font-semibold text-slate-600";
export const grid="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-2";
type Options=Map<string,string>;

export function Pick({title,options,value,change}:{title:string;options:Options;value:string;change:(id:string)=>void}) {
  return <label className={label}>{title}
    <select aria-label={title} className={field} value={value} onChange={e=>change(e.target.value)}>
      {!options.has(value) && <option disabled value={value}>{value?tr("stepCheck.missing"):tr("stepCheck.choose")}</option>}
      {Array.from(options,([id,name])=><option key={id} value={id}>{name || id}</option>)}
    </select>
  </label>;
}

export function Amount({title,value,change}:{title:string;value?:number|null;change:(n:number)=>void}) {
  return <label className={label}>{title}
    <input type="number" step={1} className={field} aria-label={title} value={Number.isFinite(value)?value!:""}
      onChange={e=>change(e.target.valueAsNumber)}/>
  </label>;
}

function Remove({remove}:{remove:()=>void}) {
  return <Tool label={tr("common.remove")} onClick={remove}><X size={15}/></Tool>;
}

export function Requirements({scope,rows,change}:{
  scope:CheckScope; rows:CheckRequirement[]; change:(rows:CheckRequirement[])=>void;
}) {
  const available=new Map<string,string>();
  if (scope.fields.size) available.set("field",tr("stepCheck.field"));
  if (scope.items.size) available.set("item",tr("stepCheck.item"));
  available.set("party",tr("stepCheck.member"));
  const initial=(kind:string):CheckRequirement=>kind==="field"
    ? {kind,field_id:[...scope.fields.keys()][0]!,comparison:">=",value:1}
    : kind==="item"?{kind,item_id:[...scope.items.keys()][0]!,custody:"held"}:{kind:"party",member:true};
  return <>
    {rows.map((row,i)=>{
      const set=(next:CheckRequirement)=>change(rows.map((old,j)=>j===i?next:old));
      return <div key={i} className="flex items-end gap-1">
        <div className={grid+" flex-1"}>
          <Pick title={tr("stepCheck.require")} options={available} value={row.kind} change={kind=>set(initial(kind))}/>
          {row.kind==="field" ? <>
            <Pick title={tr("stepCheck.field")} options={scope.fields} value={row.field_id}
              change={field_id=>set({...row,field_id})}/>
            <Pick title={tr("checks.compare")} options={new Map([">=",">","=","<","<="].map(k=>[k,k]))}
              value={row.comparison} change={op=>set({...row,comparison:op as typeof row.comparison})}/>
            <Amount title={tr("checks.value")} value={row.value} change={value=>set({...row,value})}/>
          </> : row.kind==="item" ? <>
            <Pick title={tr("stepCheck.item")} options={scope.items} value={row.item_id} change={item_id=>set({...row,item_id})}/>
            <Pick title={tr("resources.action")} value={row.custody} options={new Map([
              ["held",tr("stepCheck.held")],["equipped",tr("stepCheck.equipped")],["party",tr("stepCheck.inventory")]
            ])} change={k=>set({...row,custody:k as typeof row.custody})}/>
          </> : <Pick title={tr("stepCheck.actor")} value={String(row.member)} options={new Map([
            ["true",tr("stepCheck.member")],["false",tr("stepCheck.outside")]
          ])} change={v=>set({...row,member:v==="true"})}/>}
        </div>
        <Remove remove={()=>change(rows.filter((_,j)=>i!==j))}/>
      </div>;
    })}
    <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800"
      disabled={rows.length>=64} onClick={()=>change([...rows,initial([...available.keys()][0]!)])}>
      <Plus size={14}/>{tr("stepCheck.require")}
    </button>
  </>;
}

type Preview={changes:{before:number;after:number}[]};

/** Preview one independent branch against the starting sheet, never a live party or roll. */
export function OutcomeFields({scope,title,actor,dice,value,change}:{
  scope:CheckScope; title:string; actor:string|null; dice:boolean; value:CheckDestination;
  change:(next:CheckDestination)=>void;
}) {
  const rows=value.effects;
  const preview=useSystemPreview<Preview>("actors",actor && rows.length ? JSON.stringify({
    system:scope.rules.system,overrides:scope.nodes.get(actor)?.actor?.sheet.overrides ?? {},temporary:{},effects:rows
  }):null);
  const options=new Map(scope.destinations);
  options.set("",tr("stepCheck.end"));
  const operations=new Map<string,string>([["set",tr("resources.set")],["increase",tr("resources.increase")],
    ["decrease",tr("resources.decrease")],["restore",tr("resources.restore")]]);
  return <section className="min-w-0 space-y-2 rounded-md border border-slate-200 bg-slate-50 p-2">
    <Pick title={title} options={options} value={value.id ?? ""} change={id=>change({
      kind:id?scope.destinationKind:"end",id:id || null,effects:rows
    })}/>
    {rows.map((row,i)=>{
      const set=(next:CheckChange)=>change({...value,effects:rows.map((old,j)=>i===j?next:old)});
      const result=preview?.data?.changes[i];
      return <div className="space-y-1" key={i}>
        <div className="flex items-end gap-1">
          <div className={grid+" flex-1"}>
            <Pick title={tr("stepCheck.resource")} options={scope.resources} value={row.resource_id}
              change={resource_id=>set({...row,resource_id})}/>
            <Pick title={tr("resources.action")} options={operations} value={row.operation}
              change={op=>set({resource_id:row.resource_id,operation:op as ResourceOperation,amount:op==="restore"?null:1})}/>
            {row.operation!=="restore" && !row.recorded && <Amount title={tr("skills.amount")}
              value={row.amount} change={amount=>set({...row,amount})}/>}
          </div>
          <Remove remove={()=>change({...value,effects:rows.filter((_,j)=>j!==i)})}/>
        </div>
        {(dice || row.recorded) && row.operation!=="restore" && <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={!!row.recorded} onChange={e=>set({
            ...row,recorded:e.target.checked,amount:e.target.checked?null:1
          })}/>{tr("stepCheck.rolled")}
        </label>}
        <p className="text-xs tabular-nums text-slate-600">{result
          ? tr("stepCheck.preview")+": "+result.before+" → "+result.after
          : preview && !preview.data ? tr("gameSystem.resourceAmount") : tr("stepCheck.later")}</p>
      </div>;
    })}
    {scope.resources.size>0 && <button type="button" disabled={rows.length>=64}
      className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800"
      onClick={()=>change({...value,effects:[...rows,{resource_id:[...scope.resources.keys()][0]!,operation:"increase",amount:1}]})}>
      <Plus size={14}/>{tr("stepCheck.resource")}
    </button>}
  </section>;
}
