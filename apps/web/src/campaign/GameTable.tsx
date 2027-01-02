import { TableTools } from "./TableTools";
import { EncounterPanel } from "./EncounterPanel";
import { encounterCopy } from "./encounter";
import { BookOpen, ScrollText, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Improvisation } from "./Improvisation";
import { PartyControls, holderLabel } from "./PartyControls";
import { partyCopy } from "./partyCopy";
import { HistoryButtons, SessionJournal, effective } from "./SessionJournal";
import { DiceTray } from "./DiceTray";
import { CheckPrompt, CheckResult } from "../playback/CheckPrompt";
import type { PartyEdit, CampaignClient, Command, Move, Table } from "../runtime/campaignClient";
import { copy, language } from "./copy";

type Props = { api:CampaignClient; game:Table; busy:boolean; submit:(command:Command)=>void };

export function GameTable({api, game, busy, submit}: Props) {
  const t = copy();
  const [panel, show] = useState("scene");
  const [ending, confirmEnd] = useState(false);
  const actor = [...game.members,...game.npcs].find(a => a.id === game.active_actor);
  const carried = game.items.filter(i => ["party","player"].includes(i.holder.kind) ||
    game.members.some(m => m.id === i.holder.node_id));
  const newest = game.log.filter(effective).reverse();
  const stamp = {session_id:game.meeting.id, expected_revision:game.revision};
  const meeting = (action:"begin"|"end") => {
    confirmEnd(false);
    submit({path:`/${game.id}/meetings`, data:{...stamp,action}});
  };
  return <>
    <div className="gm-strip">
      <strong>{game.name} · {t.session} {game.meeting.number}</strong>
      <nav>
        {([["party",Users,t.members], ["scene",BookOpen,t.scene], ["log",ScrollText,t.log]] as const).map(([id,Icon,label]) =>
          <button key={id} className="gm-btn" aria-label={label} aria-pressed={panel === id} onClick={() => show(id)}>
            <Icon size={17}/></button>)}
      </nav>
      {!game.archived && !game.meeting.ended && <PartyControls game={game} api={api} busy={busy || ending || !!game.pending}
        submit={data => submit({path:`/${game.id}/party`,data})}/>}
      {!game.archived && !game.meeting.ended && <DiceTray busy={busy || ending}
        latest={newest.find(entry => entry.dice?.meeting === game.meeting.number)?.dice}
        send={request => submit({path:`/${game.id}/dice`,data:{...stamp,request}})}/>}
      {game.destinations && <Improvisation api={api} game={game} busy={busy || ending}
        send={data => submit({path:`/${game.id}/improvise`,data})}/>}
      {!game.archived && !game.meeting.ended && <HistoryButtons game={game} disabled={busy || ending}
        correct={action => submit({path:`/${game.id}/corrections`,data:{...stamp,action}})}/>}
      {game.archived ? <span>{t.archived}</span> : game.meeting.ended ?
        <div className="gm-next"><small>{t.nextNote}</small>
          <button className="gm-btn primary" disabled={busy} onClick={() => meeting("begin")}>{t.next}</button></div> :
        <button className="gm-btn" disabled={busy} onClick={() => confirmEnd(true)}>{t.end}</button>}
    </div>
    {ending && <div role="alert">{t.confirm}
      <button className="gm-btn" onClick={() => confirmEnd(false)}>{t.cancel}</button>
      <button className="gm-btn primary" onClick={() => meeting("end")}>{t.end}</button>
    </div>}
    <div className="gm-columns" data-panel={panel}>
      <aside className="gm-party">
        <h2>{partyCopy().current}</h2>
        <strong className="text-teal-800">{actor?.name}</strong>
        <h2>{t.members}</h2>
        {game.members.map(member => <section key={member.id}>
          <strong>{member.name}</strong>
          {member.resources.map((resource,i) => <p key={i}>{resource.name[language()]}: <b>{resource.value} / {resource.maximum}</b></p>)}
        </section>)}
        {carried.length > 0 && <><h2>{partyCopy().ownership}</h2>
          {carried.map(item => <section key={item.id}><strong>{item.name}</strong>
            <p>{holderLabel(game,item.holder)}</p></section>)}</>}
        <h2>{t.quests}</h2>
        {game.quests.length ? game.quests.map((name,i) => <p key={i}>{name}</p>) : <p>{t.none}</p>}
      </aside>
      <Scene key={game.trace_count+":"+game.step?.node_id} api={api} game={game} busy={busy || ending}
        table={action => submit({path:`/${game.id}/table`,data:{...stamp,...action}})}
        turn={turn => submit({path:`/${game.id}/encounter`,data:{...stamp,...turn}})}
        edit={edit => submit({path:`/${game.id}/party`,data:{...stamp,edit}})}
        move={move => submit({path:`/${game.id}/decisions`,data:{...stamp,...move}})}/>
      <SessionJournal game={game}/>
    </div>
  </>;
}

/** Images belong to the immutable game, never the active editor's library. */
function Artwork({api,id,art}:{api:CampaignClient;id:string;art:string}) {
  const [url,set] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    let src: string | undefined;
    api.campaignArt(id,art,controller.signal).then(blob => {
      if (!controller.signal.aborted) {
        src = URL.createObjectURL(blob);
        set(src);
      }
    }).catch(() => { if (!controller.signal.aborted) set(""); });
    return () => { controller.abort(); if (src) URL.revokeObjectURL(src); };
  },[api,id,art]);
  return url ? <img src={url} alt={copy().scene}/> : url === "" ? <p>{copy().artError}</p> : null;
}

function Scene({api,game,busy,move,turn,edit,table}:Omit<Props,"submit"> & {
  table:(action:import('./tableEvents').TableMove)=>void;
  move:(action:Move)=>void;turn:(action:import("./encounter").Turn)=>void;edit:(edit:PartyEdit)=>void;
}) {
  const t = copy();
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus({preventScroll:true}); },[]);
  const {step,labels,meeting} = game;
  const dialogue = step?.dialogue;
  const choices = dialogue && !dialogue.complete ? dialogue.options : step?.choices ?? [];
  const blocked = !!game.pending || game.status === "blocked";
  return <main className="gm-scene">
    {game.art && <Artwork api={api} id={game.id} art={game.art}/>}
    <h1 ref={title} tabIndex={-1}>{step?.title || t.scene}</h1>
    <p>{game.body || step?.summary}</p>
    {dialogue?.turns.map((turn,i) => <p key={i}>{"speaker_node_id" in turn &&
      <strong>{labels[turn.speaker_node_id]}: </strong>}{turn.text}</p>)}
    {dialogue?.prompt && <strong>{dialogue.prompt}</strong>}
    <CheckResult blocked={blocked} report={game.pending ?? game.log.slice().reverse().find(entry => effective(entry) && !entry.table && !entry.encounter && !entry.dice && !entry.party && entry.improv?.action !== 'action')?.result ?? undefined}/>
    <TableTools game={game} busy={busy} send={table}/>
    <EncounterPanel game={game} busy={busy} turn={turn} edit={edit}/>
    <h2>{game.archived ? t.archived : meeting.ended ? t.ended : game.status === "ended" ? t.done :
      blocked || !choices.length ? t.blocked : game.encounter ? encounterCopy().routes : t.actions}</h2>
    {!game.archived && !meeting.ended && !blocked && game.status !== "ended" && choices.map(choice => {
      const transition = "transition_id" in choice;
      const owner_id = transition ? choice.transition_id : choice.option_id;
      const outcome = game.encounter && game.encounter_template?.outcomes?.[owner_id];
      const route = transition ? choice.label || labels[choice.target_node_id] || t.scene : choice.text;
      const label = outcome ? encounterCopy()[outcome]+" · "+route : route;
      // Each move requires an explicit GM decision; there is no automatic traversal loop.
      const action:Move = {owner_id, kind:transition ? "transition":"dialogue", allow_visit_threshold:true};
      const disabled = busy || !choice.eligible;
      return <div key={choice.check?.token ?? owner_id} className="gm-choice">
        {choice.check ? <CheckPrompt offer={choice.check} label={label} disabled={disabled}
          submit={check => move({...action,check})}/> :
          <button disabled={disabled} className="gm-row" onClick={() => move(action)}>{label}</button>}
        {!choice.eligible && choice.condition && <small>{choice.condition}</small>}
      </div>;
    })}
  </main>;
}
