import { Plus, Trash2 } from "lucide-react";
import type { ProjectTabletop } from "@something-to-tell/contracts/game-system";
import { sides } from "../../game-system/dice";
import { language } from "../../campaign/copy";
import { tableCopy, tableError, invalidPresets, type Presets, type Band } from "../../campaign/tableEvents";

const field = "min-w-0 rounded border border-slate-300 bg-white px-2 py-1";
const section = "space-y-2 rounded-md border border-slate-200 p-3 text-sm";

export function TableFields({rules,value,change}:{rules:ProjectTabletop;value:Presets;change:(patch:Presets)=>void}) {
  const t = tableCopy();
  const {rollTable:table,trap} = value;
  const checks = rules.system.definitions.filter(d => d.kind==="check");
  const resources = rules.system.definitions.filter(d => d.kind==="resource");
  const available = !!(checks.length && resources.length);
  const preset = (id:string) => {
    const check = checks.find(d=>d.id===id) ?? checks[0]!;
    return {check:check.id,target:check.target==="caller" ? 12 : null};
  };
  function update(i:number,patch:Partial<Band>) {
    if (table) change({rollTable:{...table,rows:table.rows.map((row,j)=>i===j ? {...row,...patch} : row)}});
  }
  return <>
    <section className={section}>
      <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={!!table}
        onChange={e=>change({rollTable:e.target.checked ? {sides:6,rows:[{low:1,high:3,text:""},{low:4,high:6,text:""}]} : undefined})}/>
        {t.table}</label>
      {table && <>
        <select className={field+" pr-8"} aria-label={t.die} value={table.sides}
          onChange={e=>change({rollTable:{...table,sides:Number(e.target.value)}})}>
          {sides.map(n=><option key={n} value={n}>d{n}</option>)}
        </select>
        {table.rows.map((row,i)=><div key={i} className="grid grid-cols-[4rem_4rem_minmax(0,1fr)_2rem] gap-2">
          {(["low","high"] as const).map(key=><input key={key} type="number" min={1} max={table.sides}
            aria-label={(key==="low"?t.from:t.to)+" "+(i+1)} className={field} value={row[key] || ""}
            onChange={e=>update(i,{[key]:Number(e.target.value)})}/>)}
          <input className={field} value={row.text} aria-label={t.result+" "+(i+1)} placeholder={t.result} maxLength={1000}
            onChange={e=>update(i,{text:e.target.value})}/>
          <button type="button" className="icon-button" disabled={table.rows.length===1} title={t.remove}
            aria-label={t.remove+" "+(i+1)} onClick={()=>change({rollTable:{...table,rows:table.rows.filter((_,j)=>i!==j)}})}>
            <Trash2 size={15}/></button>
        </div>)}
        <button type="button" disabled={table.rows.length>=table.sides} className="inline-flex items-center gap-1 font-semibold"
          onClick={()=>{
            const rows = table.rows.slice();
            const last = rows.at(-1)!;
            if (last.high===table.sides && last.low<last.high) rows[rows.length-1]={...last,high:last.high-1};
            rows.push({low:Math.min(table.sides,rows.at(-1)!.high+1),high:table.sides,text:""});
            change({rollTable:{...table,rows}});
          }}><Plus size={16}/>{t.add}</button>
        {tableError(table) && <p role="status" className="text-amber-800">{tableError(table)}</p>}
      </>}
    </section>
    <section className={section}>
      <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={!!trap} disabled={!available && !trap}
        onChange={e=>change({trap:e.target.checked ? {detect:preset("check-perception"),disarm:preset("check-sleight-of-hand"),
          resource:resources.find(r=>r.id==="hp")?.id ?? resources[0]!.id,loss:1} : undefined})}/>{t.trap}</label>
      {!available && <small>{t.missing}</small>}
      {trap && <>
        {(["detect","disarm"] as const).map(key=><div key={key} className="flex flex-wrap items-end gap-2">
          <label className="grid min-w-0 flex-1 gap-1">{t[key]}
            <select className={field+" pr-8"} value={trap[key].check}
              onChange={e=>change({trap:{...trap,[key]:preset(e.target.value)}})}>
              {!checks.some(d=>d.id===trap[key].check) && <option value={trap[key].check}>?</option>}
              {checks.map(d=><option key={d.id} value={d.id}>{d.name[language()]}</option>)}
            </select>
          </label>
          {checks.find(d=>d.id===trap[key].check)?.target==="caller" && <label className="grid gap-1">{t.target}
            <input type="number" className={field+" w-28"} value={trap[key].target ?? ""} aria-label={t[key]+" · "+t.target}
              onChange={e=>change({trap:{...trap,[key]:{...trap[key],target:e.target.value==="" ? null : Number(e.target.value)}}})}/>
          </label>}
        </div>)}
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid min-w-0 flex-1 gap-1">{t.resource}
            <select className={field+" pr-8"} value={trap.resource} onChange={e=>change({trap:{...trap,resource:e.target.value}})}>
              {!resources.some(d=>d.id===trap.resource) && <option value={trap.resource}>?</option>}
              {resources.map(d=><option key={d.id} value={d.id}>{d.name[language()]}</option>)}
            </select>
          </label>
          <label className="grid gap-1">{t.loss}<input type="number" min={1} className={field+" w-28"} value={trap.loss || ""}
            onChange={e=>change({trap:{...trap,loss:Number(e.target.value)}})}/></label>
        </div>
        <p>{t.hint}</p>
        {invalidPresets({trap},rules) && <p role="status" className="text-amber-800">{t.noRules}</p>}
      </>}
    </section>
  </>;
}
