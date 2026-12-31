import { ArrowDown, ArrowUp, Dices, SkipForward } from "lucide-react";
import { useState } from "react";
import type { Actor, PartyEdit, Table } from "../runtime/campaignClient";
import { encounterCopy, type Template, type Turn, type TurnEvent } from "./encounter";
import { language } from "./copy";
import { sides } from "../game-system/dice";
import "./encounter.css";

type Props = {game:Table;busy:boolean;turn:(turn:Turn)=>void;edit:(edit:PartyEdit)=>void};

export function EncounterPanel(props:Props) {
  const {game,busy,turn,edit} = props;
  const [setup,show] = useState(false);
  const t = encounterCopy();
  const active = game.encounter;
  const readOnly = game.archived || game.meeting.ended;
  if (!active) {
    if (!game.encounter_template || readOnly || game.pending) return null;
    return setup ? <Setup {...props} close={() => show(false)}/> :
      <button className="gm-btn" disabled={busy} onClick={() => show(true)}><Dices size={16}/>{t.title}</button>;
  }
  const actors = [...game.members,...game.npcs];
  return <section aria-label={t.title} className="gm-encounter">
    <strong>{t[active.mode]} · {t.round} {active.round}</strong>
    {active.order.map((seat,i) => {
      const actor = actors.find(a => a.id === seat.actor)!;
      return <div key={seat.actor} className="gm-seat" aria-current={active.turn === i}>
        <strong>{active.turn === i && t.active+": "}{actor.name}</strong>
        <span>{seat.rolled && "d"+active.sides+" · "}{seat.score}</span>
        {actor.resources.map(resource => <Counter key={resource.id+":"+resource.value} actor={actor}
          resource={resource} disabled={readOnly || busy || !!game.pending} edit={edit}/>)}
      </div>;
    })}
    {!readOnly && <div className="gm-tabs">
      <button className="gm-btn primary" disabled={busy || !!game.pending} onClick={() => turn({action:"next"})}>
        <SkipForward size={15}/>{t.next}
      </button>
      <button className="gm-btn" disabled={busy} onClick={() => turn({action:"leave"})}>{t.leave}</button>
    </div>}
  </section>;
}

/** Use the same bounded resource command as Party controls, including history. */
function Counter({actor,resource,disabled,edit}:{
  actor:Actor;resource:Actor["resources"][number];disabled:boolean;edit:Props["edit"];
}) {
  const [value,set] = useState(String(resource.value));
  const t = encounterCopy();
  const label = resource.name[language()];
  return <form className="gm-tabs" onSubmit={e => {
    e.preventDefault();
    edit({kind:"resource",actor_id:actor.id,resource_id:resource.id,action:{operation:"set",amount:Number(value)}});
  }}>
    <label>{label} <input type="number" aria-label={actor.name+" · "+label} required min={resource.minimum}
      max={resource.maximum} value={value} disabled={disabled} onChange={e => set(e.target.value)}/> / {resource.maximum}</label>
    {value !== String(resource.value) && <button className="gm-btn" disabled={disabled}>{t.apply}</button>}
  </form>;
}

function Setup({game,busy,turn,close}:Props & {close:()=>void}) {
  const t = encounterCopy();
  const actors = [...game.members,...game.npcs];
  const template = game.encounter_template!;
  const [mode,setMode] = useState<Template["mode"]>(template.mode ?? "combat");
  const [die,setDie] = useState(20);
  const [selected,select] = useState(() => {
    const ids = template.participants?.filter(id => actors.some(a => a.id===id)) ?? [];
    return Array.from(new Set(ids.length ? ids : game.members.map(a => a.id))).slice(0,100);
  });
  const [scores,set] = useState<Record<string,string>>({});
  function shift(i:number,by:number) {
    const order = selected.slice();
    order.splice(i+by,0,...order.splice(i,1));
    select(order);
  }
  return <form aria-label={t.title} className="gm-encounter" onSubmit={event => {
    event.preventDefault();
    turn({action:"start",mode,sides:die,seats:selected.map(actor => ({actor,score:scores[actor] ? Number(scores[actor]) : null}))});
    close();
  }}>
    <div className="gm-tabs">
      <select aria-label={t.mode} value={mode} onChange={e => setMode(e.target.value as Template["mode"])}>
        <option value="combat">{t.combat}</option><option value="social">{t.social}</option>
      </select>
      <select aria-label={t.die} value={die} onChange={e => setDie(Number(e.target.value))}>
        {sides.map(n => <option key={n} value={n}>d{n}</option>)}
      </select>
    </div>
    <div className="gm-tabs">{actors.map(a => <label key={a.id}>
      <input type="checkbox" checked={selected.includes(a.id)} disabled={selected.length>=100 && !selected.includes(a.id)}
        onChange={e => select(e.target.checked ? [...selected,a.id] : selected.filter(id => id!==a.id))}/> {a.name}
    </label>)}</div>
    <small>{t.hint}</small>
    {selected.map((id,i) => {
      const name = actors.find(a => a.id===id)!.name;
      return <div className="gm-seat" key={id}>
        <strong>{name}</strong>
        <input type="number" min={-2147483648} max={2147483647} aria-label={name+" · "+t.score}
          placeholder={t.roll} value={scores[id] ?? ""} onChange={e => set({...scores,[id]:e.target.value})}/>
        <button type="button" className="gm-btn" disabled={!i} aria-label={t.up+": "+name} title={t.up}
          onClick={() => shift(i,-1)}><ArrowUp size={15}/></button>
        <button type="button" className="gm-btn" disabled={i===selected.length-1} aria-label={t.down+": "+name} title={t.down}
          onClick={() => shift(i,1)}><ArrowDown size={15}/></button>
      </div>;
    })}
    <div className="gm-tabs">
      <button type="button" className="gm-btn" onClick={close}>{t.cancel}</button>
      <button className="gm-btn primary" disabled={!selected.length || busy}>{t.start}</button>
    </div>
  </form>;
}

export function TurnSummary({game,event}:{game:Table;event:TurnEvent}) {
  const t = encounterCopy();
  const actors = [...game.members,...game.npcs];
  const name = (id:string) => actors.find(a => a.id===id)?.name;
  return <div>
    {event.action === "leave" ? t.left : <>{t.round} {event.round} · {name(event.actor)}</>}
    {event.order.map(s => <p key={s.actor}>{name(s.actor)}: {s.rolled && "d"+event.sides+" · "}{s.score}</p>)}
  </div>;
}
