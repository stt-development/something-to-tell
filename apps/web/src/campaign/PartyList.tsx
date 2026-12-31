import { Archive, ArchiveRestore, Ellipsis, History, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Catalog, Command, Management } from "../runtime/campaignClient";
import { copy } from "./copy";

type Party = Catalog["parties"][number];
type Props = {
  parties:Party[]; busy:boolean; resume:(id:string)=>void; submit:(command:Command)=>void;
};

/** Keep destructive actions outside the resume target, including on narrow screens. */
export function PartyList({parties,busy,resume,submit}:Props) {
  const t = copy();
  const [archived, select] = useState(false);
  const [expanded, expand] = useState("");
  const active = parties.filter(p => !p.archived);
  const archive = parties.filter(p => p.archived);
  const inArchive = !active.length || (archived && archive.length > 0);
  return <section>
    <h2>{t.parties}</h2>
    <div className="gm-tabs">
      {[false,true].map(value => <button key={String(value)} className="gm-btn"
        disabled={busy || !(value ? archive : active).length} aria-pressed={inArchive === value}
        onClick={() => {select(value); expand("");}}>
        {value ? t.archived : t.active} ({value ? archive.length : active.length})
      </button>)}
    </div>
    {(inArchive ? archive : active).map(p => <article key={p.id} className="gm-party-row">
      <button disabled={busy} className="gm-row" onClick={() => resume(p.id)}>
        <strong>{p.name}</strong><span>{t.session} {p.meeting.number} · {p.scene}</span>
        <b>{p.archived ? t.open : p.meeting.ended ? t.ended + " · " + t.open : t.resume}</b>
      </button>
      <button className="icon-button" disabled={busy} aria-expanded={expanded === p.id}
        aria-label={t.manage + ": " + p.name} onClick={() => expand(expanded === p.id ? "" : p.id)}>
        <Ellipsis size={18}/>
      </button>
      {expanded === p.id && <PartyActions key={p.revision} party={p} busy={busy} send={action => {
        expand("");
        if (action.action === "restore") select(false);
        submit({path:`/${p.id}/manage`, data:{...action,expected_revision:p.revision}});
      }}/>}
    </article>)}
  </section>;
}

function PartyActions({party,busy,send}:{party:Party;busy:boolean;send:(action:Management)=>void}) {
  const t = copy();
  const [mode,set] = useState<"rename"|"delete"|"restart"|"rewind">();
  const [name,edit] = useState(party.name);
  const [number,choose] = useState(party.meeting.number);
  const reset = () => {set(undefined); edit(party.name); choose(party.meeting.number);};
  if (!mode) return <fieldset className="gm-operations" disabled={busy}>
    {party.archived ?
      <button onClick={() => send({action:"restore"})}><ArchiveRestore/>{t.restore}</button> :
      <>
        <button onClick={() => set("rename")}><Pencil/>{t.rename}</button>
        <button onClick={() => set("restart")}><RotateCcw/>{t.restart}</button>
        <button onClick={() => set("rewind")}><History/>{t.rewind}</button>
        <button onClick={() => send({action:"archive"})}><Archive/>{t.archive}</button>
      </>}
    {party.removable ? <button className="gm-danger" onClick={() => set("delete")}><Trash2/>{t.delete}</button> :
      <small>{t.restricted}</small>}
  </fieldset>;

  return <form className="gm-review" aria-label={t[mode]}
    onKeyDown={event => {if (event.key === "Escape") {event.preventDefault(); reset();}}}
    onSubmit={event => {
      event.preventDefault();
      if (busy) return;
      if (mode === "rename") {
        if (name.trim()) send({action:mode,name:name.trim()});
      } else if (mode === "rewind") send({action:mode,number});
      else send({action:mode});
    }}>
    {mode === "rename" ? <label>{t.name}<input autoFocus required maxLength={255} value={name}
      onChange={event => edit(event.target.value)}/></label> :
      <p>{mode === "delete" ? t.removeNote : mode === "restart" ? t.restartNote : t.rewindNote}</p>}
    {mode === "rewind" && <label>{t.session}
      <select value={number} onChange={event => choose(Number(event.target.value))}>
        {Array.from({length:party.meeting.number},(_,i) => <option key={i} value={i+1}>{t.session} {i+1}</option>)}
      </select>
    </label>}
    <div className="gm-tabs">
      <button type="button" className="gm-btn" autoFocus={mode !== "rename"} onClick={reset}>{t.cancel}</button>
      <button disabled={busy || (mode === "rename" && !name.trim())}
        className={"gm-btn " + (mode === "delete" ? "gm-danger" : "primary")}>{t[mode]}</button>
    </div>
  </form>;
}
