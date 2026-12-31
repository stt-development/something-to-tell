import { Compass, BookLock, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CampaignClient, GmNote, ImprovInput, Intervention, Table } from "../runtime/campaignClient";
import { copy, language } from "./copy";
import { improvCopy } from "./improvCopy";
import "./improv.css";

type Props = {game:Table;api:CampaignClient;busy:boolean;send:(input:ImprovInput)=>void};
type EditorProps = Props & {close:()=>void};

export function Improvisation(props:Props) {
  const t = improvCopy();
  const [dialog,open] = useState<"moves"|"notes">();
  const active = !props.game.archived && !props.game.meeting.ended;
  return <div className="gm-tabs">
    {active && <button className="gm-btn" disabled={props.busy} onClick={() => open("moves")}>
      <Compass size={17}/>{t.title}
    </button>}
    <button className="gm-btn" disabled={props.busy} onClick={() => open("notes")}>
      <BookLock size={17}/>{t.notes}
    </button>
    {dialog && <Panel {...props} notes={dialog === "notes"} close={() => open(undefined)}/>}
  </div>;
}

function Panel(props:EditorProps & {notes:boolean}) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = props.notes ? improvCopy().notes : improvCopy().title;
  useEffect(() => {
    const element = ref.current!;
    element.showModal();
    return () => element.close();
  },[]);
  return <dialog className="gm-editor gm-improv" ref={ref} aria-label={title}
    onCancel={event => {event.stopPropagation(); event.preventDefault(); props.close();}}>
    <div className="gm-tabs"><strong>{title}</strong>
      <button className="icon-button ml-auto" aria-label={improvCopy().close} onClick={props.close}><X size={17}/></button>
    </div>
    {props.notes ? <Notebook {...props}/> : <Moves {...props}/>}
  </dialog>;
}

/** Fetch secrets only while this panel is mounted. No workspace or journal cache. */
function Notebook({game,api,send,close}:EditorProps) {
  const t = improvCopy();
  const [text,write] = useState("");
  const [notes,set] = useState<GmNote[]>();
  const [failed,fail] = useState(false);
  useEffect(() => {
    let current = true;
    api.privateNotes(game.id).then(rows => {if (current) set(rows.slice().reverse());})
      .catch(() => {if (current) fail(true);});
    return () => {current = false;};
  },[game.id,api]);
  return <>
    {!game.archived && !game.meeting.ended && <form onSubmit={e => {
      e.preventDefault();
      if (!text.trim()) return;
      close();
      send({action:"note", text:text.trim(), session_id:game.meeting.id, expected_revision:game.revision});
    }}>
      <label>{t.note}<textarea autoComplete="off" maxLength={4000} value={text} onChange={e => write(e.target.value)}/></label>
      <button className="gm-btn primary" disabled={!text.trim()}>{t.save}</button>
    </form>}
    {failed ? <p role="alert">{t.noteError}</p> : !notes ? <p>{copy().busy}</p> : !notes.length ? <p>{t.empty}</p> :
      notes.map((row,i) => <article key={i}>
        <small>{copy().session} {row.meeting} · {row.scene} · {new Date(row.time).toLocaleString(language())}</small>
        <p>{row.text}</p>
      </article>)}
  </>;
}

export function blockedRoutes(game:Table) {
  const step = game.step;
  if (!step || game.status === "ended") return [];
  if (step.dialogue && !step.dialogue.complete) return step.dialogue.options.filter(o => !o.eligible)
    .map(o => ({id:o.option_id,name:o.text}));
  return step.choices.filter(c => !c.eligible)
    .map(c => ({id:c.transition_id,name:c.label || game.labels[c.target_node_id] || copy().scene}));
}

function Moves({game,api,send,close}:EditorProps) {
  const t = improvCopy();
  const [mode,select] = useState<Intervention["action"]>("action");
  const [text,write] = useState("");
  const [choice,choose] = useState("");
  const [review,set] = useState<{event:Intervention;input:ImprovInput}>();
  const [busy,wait] = useState(false);
  const [error,fail] = useState(false);
  const options = mode === "jump" ? game.destinations : mode === "override" ? blockedRoutes(game) : null;
  const target = choice || options?.[0]?.id;
  const valid = mode === "return" || (!!text.trim() && (!options || !!target));
  async function preview() {
    if (!valid || busy) return;
    const input:ImprovInput = {action:mode, session_id:game.meeting.id, expected_revision:game.revision,
      ...(options ? {target} : {}), ...(mode === "return" ? {} : {text:text.trim()})};
    wait(true);
    fail(false);
    try { set({event:await api.previewImprov(game.id,input),input}); }
    catch {fail(true);}
    finally {wait(false);}
  }
  if (review) {
    const event = review.event;
    return <>
      <InterventionSummary event={event}/>
      {mode !== "action" && <dl>
        <dt>{t.skipped}</dt><dd>{event.skipped.join(" · ") || t.none}</dd>
        <dt>{t.effects}</dt><dd>{event.effects.join(" · ") || t.none}</dd>
        <dt>{t.frames}</dt><dd>{event.frames_before.join(" / ") || t.root} → {event.frames_after.join(" / ") || t.root}</dd>
      </dl>}
      <div className="gm-tabs">
        <button className="gm-btn" onClick={() => set(undefined)}>{t.edit}</button>
        <button className="gm-btn primary" onClick={() => {close();send(review.input);}}>{t.confirm}</button>
      </div>
    </>;
  }
  return <form onSubmit={e => {e.preventDefault();void preview();}}>
    <fieldset disabled={busy}>
      <div className="gm-tabs">
        {(["action","jump","override","return"] as const).map(id => {
          if (id !== "action" && (game.encounter || game.pending || (id === "return" && !game.can_return))) return null;
          return <button key={id} type="button" className="gm-btn" aria-pressed={mode === id}
            onClick={() => {select(id); choose(""); fail(false);}}>{t[id]}</button>;
        })}
      </div>
      {options && (options.length ? <label>{mode === "jump" ? t.destination : t.route}
        <select value={target} onChange={e => {choose(e.target.value);fail(false);}}>
          {options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      </label> : <p>{mode === "jump" ? t.noDestination : t.unavailable}</p>)}
      {mode === "jump" && <small>{t.jumpHint}</small>}
      {mode === "return" ? <p>{t.returnHint}</p> : <label>{mode === "action" ? t.detail : t.reason}
        <textarea value={text} required maxLength={4000} onChange={e => write(e.target.value)}/>
      </label>}
      {error && <p role="alert">{t.failed}</p>}
      <button className="gm-btn primary" disabled={!valid}>{t.preview}</button>
    </fieldset>
  </form>;
}

export function InterventionSummary({event}:{event:Intervention}) {
  return <div className="gm-change">
    <small>{copy().session} {event.meeting} · {improvCopy()[event.action]}</small>
    {event.action !== "action" && <div>{event.scene} → <strong>{event.destination}</strong></div>}
    {event.text && <p className="whitespace-pre-wrap">{event.text}</p>}
  </div>;
}
