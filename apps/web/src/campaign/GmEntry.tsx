import { Castle, ChevronLeft, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CampaignClient, Catalog, Command, Table } from "../runtime/campaignClient";
import { copy } from "./copy";
import { PartyList } from "./PartyList";
import { GameTable } from "./GameTable";
import "./gm.css";

type Props = { api: CampaignClient };
export function GmEntry({api}: Props) {
  const [open, show] = useState(false);
  return <>
    <span className="tooltip-wrapper" data-tooltip={copy().title}>
      <button className="icon-button" aria-label={copy().title} onClick={() => show(true)}><Castle size={18}/></button>
    </span>
    {open && createPortal(<Workspace api={api} close={() => show(false)}/>, document.body)}
  </>;
}

type Read = () => Promise<Catalog | Table>;
function Workspace({api, close}: Props & {close: () => void}) {
  const t = copy();
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, set] = useState<Catalog | Table>();
  const [busy, wait] = useState(true);
  const [retry, failed] = useState<Read>();
  const serial = useRef(0);
  const game = view && "meeting" in view ? view : undefined;

  async function load(request: Read) {
    const id = ++serial.current;
    wait(true);
    failed(undefined);
    try {
      const result = await request();
      if (id === serial.current) set(result);
    } catch {
      if (id === serial.current) {
        // Reveal the retry button even when a nested GM dialog owns focus.
        dialog.current?.querySelector<HTMLDialogElement>("dialog[open]")?.close();
        failed(() => request);
      }
    } finally {
      if (id === serial.current) wait(false);
    }
  }
  function submit(command: Command) {
    // A lost response must not duplicate a party, roll or meeting.
    const id = crypto.randomUUID();
    void load(() => api.campaignCommand(command, id));
  }
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    void load(api.campaignCatalog);
    return () => { serial.current++; element.close(); };
  }, [api]);
  return <dialog className="gm" ref={dialog} aria-label={t.title}
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => {event.preventDefault(); if (!busy) close();}}>
    <header>
      {(game || retry) && <button className="gm-btn" disabled={busy} onClick={() => load(api.campaignCatalog)}>
        <ChevronLeft size={16}/>{t.parties}</button>}
      <Castle size={20}/><strong>{t.title}</strong>
      {busy && <span role="status">{t.busy}</span>}
      <button className="icon-button ml-auto" disabled={busy} aria-label={t.close} onClick={close}><X size={18}/></button>
    </header>
    {retry && <div role="alert">{t.error} <button className="gm-btn" onClick={() => load(retry)}>{t.retry}</button></div>}
    {view && "parties" in view && <Lobby catalog={view} busy={busy || !!retry} submit={submit}
      resume={id => load(() => api.resumeCampaign(id))}/>}
    {game && <GameTable key={game.id} game={game} api={api} busy={busy || !!retry} submit={submit}/>}
  </dialog>;
}

function Lobby({catalog, busy, resume, submit}: {
  catalog: Catalog; busy: boolean; resume:(id:string)=>void; submit:(command:Command)=>void;
}) {
  const t = copy();
  const [name, rename] = useState("");
  const [members, choose] = useState<string[]>([]);
  const [flow, select] = useState(catalog.flows[0]?.id ?? "");
  return <main className="gm-lobby">
    {catalog.parties.length > 0 && <PartyList parties={catalog.parties} busy={busy} resume={resume} submit={submit}/>}
    <form onSubmit={event => {
      event.preventDefault();
      if (!busy && catalog.checksum && flow && members.length && name.trim()) submit({path:"", data:{
        expected_checksum:catalog.checksum, flow_id:flow, party:{id:crypto.randomUUID(), name:name.trim(), members}
      }});
    }}>
      <h2>{t.fresh}</h2>
      {!catalog.checksum ? <p>{t.save}</p> : !catalog.actors.length || !catalog.flows.length ? <p>{t.missing}</p> :
        <fieldset disabled={busy}>
          <label>{t.name}<input required maxLength={255} value={name} onChange={e => rename(e.target.value)}/></label>
          <label>{t.flow}<select value={flow} onChange={e => select(e.target.value)}>
            {catalog.flows.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select></label>
          <fieldset><legend>{t.members}</legend>
            {catalog.actors.map(a => <label key={a.id}><input type="checkbox" checked={members.includes(a.id)}
              onChange={e => choose(e.target.checked ? [...members,a.id] : members.filter(id => id !== a.id))}/>{a.name}</label>)}
          </fieldset>
          <button className="gm-btn primary" disabled={!name.trim() || !members.length}>{t.start}</button>
        </fieldset>}
    </form>
  </main>;
}
