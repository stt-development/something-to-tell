import { Dices } from "lucide-react";
import { useState } from "react";
import type { Table } from "../runtime/campaignClient";
import { language } from "./copy";
import { tableCopy, type TableMove, type TableResult } from "./tableEvents";

type Send = (move:TableMove)=>void;
type Pool = {count:number;sides:number;manual:boolean};

function Draw({busy,pool,submit,label}:{busy:boolean;pool?:Pool;submit:(faces?:number[])=>void;label:string}) {
  const t = tableCopy();
  const [manual,set] = useState(false);
  const [faces,write] = useState<number[]>([]);
  return <form className="gm-tabs" onSubmit={e=>{e.preventDefault();submit(manual ? faces : undefined);write([]);}}>
    {pool && <span>{pool.count}d{pool.sides}</span>}
    {pool?.manual && <label><input type="checkbox" checked={manual} onChange={e=>set(e.target.checked)}/> {t.manual}</label>}
    {manual && pool && Array.from({length:pool.count},(_,i)=>
      <input type="number" key={i} aria-label={t.face+" "+(i+1)} min={1} max={pool.sides} required
        value={faces[i] || ""} onChange={e=>{const next=faces.slice();next[i]=Number(e.target.value);write(next);}}/>)}
    <button className="gm-btn primary" disabled={busy}>{pool && <Dices size={16}/>}{label}</button>
  </form>;
}

export function TableSummary({event}:{event:TableResult}) {
  const t = tableCopy();
  return <div className="gm-change">
    <strong>{event.title}</strong>
    {event.action==="table" ? <p>{event.roll?.total} · {event.text}</p> : <>
      <p>{event.actor} · {t[event.action]} · {event.check?.[language()]}</p>
      <p>{event.roll && "["+event.roll.faces.join(", ")+"] → "}{event.total} {event.comparison} {event.target}</p>
      <b>{!event.success ? t.triggered : event.action==="detect" ? t.detected : t.disarmed}</b>
      {event.resource && <p>{event.resource[language()]}: {event.before} → {event.after}</p>}
    </>}
  </div>;
}

/** Tables can be reused away from their defining Event, unlike a local trap. */
export function TableTools({game,busy,send}:{game:Table;busy:boolean;send:Send}) {
  const t = tableCopy();
  const {tables,trap} = game;
  const [selected,select] = useState("");
  const [actor,pick] = useState(game.members[0]?.id);
  if (game.archived || game.meeting.ended || game.pending) return null;
  const table = tables?.find(row=>row.id===selected) ?? tables?.[0];
  const recent = game.log.slice().reverse().find(e=>!e.cancelled && !e.correction)?.table;
  const action = trap?.status==="hidden" ? "detect" : "disarm";
  return <>
    {table && <details className="gm-encounter my-3">
      <summary className="cursor-pointer font-semibold">{t.table}</summary>
      <select aria-label={t.table} value={table.id} onChange={e=>select(e.target.value)}>
        {tables.map(row=><option key={row.id} value={row.id}>{row.title}</option>)}
      </select>
      <Draw key={table.id} pool={{count:1,sides:table.sides,manual:true}} label={t.roll} busy={busy}
        submit={faces=>send({action:"table",node_id:table.id,faces})}/>
      {recent?.action==="table" && recent.title===table.title && <TableSummary event={recent}/>}
    </details>}
    {trap && <section className="gm-encounter my-3" aria-label={t.trap}>
      <strong>{t.trap} · {trap.status==="invalid" ? t.noRules : trap.status==="hidden" ? t.detect : t[trap.status]}</strong>
      {recent && recent.action!=="table" && recent.title===game.step?.title && <TableSummary event={recent}/>}
      {trap.check && <>
        <p>{trap.check[language()]} {trap.target!=null && " · "+t.target+": "+trap.target}</p>
        <small>{t.hint} {t.loss}: {trap.loss} · {trap.resource?.[language()]}</small>
        <select aria-label={t.actor} value={actor} onChange={e=>pick(e.target.value)}>
          {game.members.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        <Draw key={action} pool={trap.dice} label={t[action]} busy={busy}
          submit={faces=>send({action,node_id:trap.id,actor,faces})}/>
      </>}
    </section>}
  </>;
}
