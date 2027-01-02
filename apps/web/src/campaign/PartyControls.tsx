import { Backpack, HeartPulse, Speech, Users, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CampaignClient, Holder, PartyEdit, PartyEvent, PartyInput, Table } from "../runtime/campaignClient";
import { validAmount } from "../game-system/values";
import { copy, language } from "./copy";
import { partyCopy } from "./partyCopy";
import "./party.css";

type Props = {game:Table;api:CampaignClient;busy:boolean;submit:(value:PartyInput)=>void};
type ResourceOp = Extract<PartyEdit,{kind:"resource"}>["action"]["operation"];

export function holderLabel(game:Table, holder:Holder) {
  const t = partyCopy();
  if (holder.kind === "party" || holder.kind === "player" || holder.kind === "unowned") return t[holder.kind];
  const owner = [...game.members,...game.npcs,...game.places].find(row => row.id === holder.node_id);
  return (owner?.name ?? "?") + (holder.equipped ? " · " + t.equipped : "");
}

/** Keep both preview and history in the interface language; never show raw custody JSON. */
export function PartySummary({game,event}:{game:Table;event:PartyEvent}) {
  const t = partyCopy();
  const {edit} = event;
  const actors = [...game.members,...game.npcs];
  const label = (v:PartyEvent["before"]) => typeof v === "object" ? holderLabel(game,v) :
    typeof v === "number" ? v : actors.find(a => a.id === v)?.name;
  const actor = edit.kind === "resource" ? actors.find(a => a.id === edit.actor_id) : null;
  const title = edit.kind === "resource" ?
    actor?.name + " · " + actor?.resources.find(r => r.id === edit.resource_id)?.name[language()] :
    edit.kind === "speaker" ? t.speaker : game.items.find(i => i.id === edit.item_id)?.name;
  return <div className="gm-change">
    <small>{copy().session} {event.meeting} · {title}</small>
    <div>{label(event.before)} → <strong>{label(event.after)}</strong></div>
  </div>;
}

export function PartyControls(props:Props) {
  const [open,show] = useState(false);
  return <>
    <button className="gm-btn" disabled={props.busy} aria-haspopup="dialog" onClick={() => show(true)}>
      <Users size={17}/>{partyCopy().title}
    </button>
    {open && <Editor {...props} close={() => show(false)}/>}
  </>;
}

function Editor({game,api,submit,close}:Props & {close:()=>void}) {
  const t = partyCopy();
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode,select] = useState<PartyEdit["kind"]>("resource");
  const [actorId,choose] = useState(game.active_actor);
  const [field,changeField] = useState("");
  const [op,operation] = useState<ResourceOp>("decrease");
  const [amount,enter] = useState("1");
  const [itemId,pick] = useState(game.items[0]?.id);
  const [target,assign] = useState<Holder>({kind:"party"});
  const [pending,wait] = useState(false);
  const [error,fail] = useState("");
  const [review,set] = useState<{event:PartyEvent;input:PartyInput}>();
  const actor = [...game.members,...game.npcs].find(a => a.id === actorId)!;
  const resource = actor.resources.find(r => r.id === field) ?? actor.resources[0];
  const item = game.items.find(i => i.id === itemId);
  const recipients = [
    ...[...game.members,...game.npcs].map(a => ({kind:"character" as const,node_id:a.id})),
    ...game.places.map(p => ({kind:p.kind,node_id:p.id})),
    {kind:"party" as const,node_id:null}, {kind:"player" as const,node_id:null}, {kind:"unowned" as const,node_id:null}
  ];
  const index = recipients.findIndex(h => h.kind === target.kind && h.node_id == target.node_id);
  const allowed = mode === "speaker" ? actorId !== game.active_actor : mode === "item" ? !!item :
    resource && (op === "restore" || (validAmount(amount) && (op === "set" || +amount > 0)));

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  },[]);

  async function preview() {
    if (!allowed || pending) return;
    const edit:PartyEdit = mode === "speaker" ? {kind:mode,actor_id:actorId} :
      mode === "item" ? {kind:mode,item_id:item!.id,holder:target} :
      {kind:mode,actor_id:actorId,resource_id:resource!.id,
        action:op === "restore" ? {operation:op} : {operation:op,amount:+amount}};
    const input = {edit,session_id:game.meeting.id,expected_revision:game.revision};
    fail("");
    wait(true);
    try {
      set({input,event:await api.previewParty(game.id,input)});
    } catch (e) {
      const code = (e as {code?:string})?.code;
      fail(code === "campaign_no_change" ? t.noChange : code === "campaign_invalid_amount" ? t.invalid : t.failed);
    } finally { wait(false); }
  }

  return <dialog ref={dialog} className="gm-editor" aria-label={t.title}
    onCancel={e => {e.preventDefault(); e.stopPropagation(); close();}}>
    <div className="gm-tabs"><Users size={18}/><strong>{t.title}</strong>
      <button className="icon-button ml-auto" aria-label={t.close} onClick={close}><X size={17}/></button>
    </div>
    {review ? <>
      <PartySummary game={game} event={review.event}/>
      <div className="gm-tabs">
        <button className="gm-btn" onClick={() => set(undefined)}>{t.back}</button>
        <button className="gm-btn primary" onClick={() => {close(); submit(review.input);}}>{t.apply}</button>
      </div>
    </> : <form onSubmit={e => {e.preventDefault(); void preview();}} onChange={() => fail("")}>
      <fieldset disabled={pending}>
        <div className="gm-tabs">
          {([["resource",HeartPulse],["item",Backpack],["speaker",Speech]] as const).map(([id,Icon]) =>
            <button type="button" className="gm-btn" key={id} aria-pressed={mode === id}
              onClick={() => {select(id); fail("");}}><Icon size={16}/>{t[id]}</button>)}
        </div>
        {mode !== "item" && <label>{t.actor}<select value={actorId} onChange={e => choose(e.target.value)}>
          {([game.members,game.npcs]).map((group,i) => group.length > 0 &&
            <optgroup key={i} label={i ? t.npc : copy().members}>
              {group.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </optgroup>)}
        </select></label>}
        {mode === "resource" && (resource ? <>
          <label>{t.field}<select value={resource.id} onChange={e => changeField(e.target.value)}>
            {actor.resources.map(r => <option key={r.id} value={r.id}>{r.name[language()]} · {r.value} / {r.maximum}</option>)}
          </select></label>
          <div className="gm-adjust">
            <label>{t.operation}<select value={op} onChange={e => operation(e.target.value as ResourceOp)}>
              {(["decrease","increase","set","restore"] as const).map(id => <option key={id} value={id}>{t[id]}</option>)}
            </select></label>
            {op !== "restore" && <label>{t.amount}<input type="number" value={amount} onChange={e => enter(e.target.value)}/></label>}
          </div>
          <small>{t.limit}: {resource.minimum} … {resource.maximum}</small>
        </> : <p>{t.empty}</p>)}
        {mode === "item" && (item ? <>
          <label>{t.selectItem}<select value={item.id} onChange={e => {pick(e.target.value); assign({kind:"party"});}}>
            {game.items.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select></label>
          <p>{t.held}: <strong>{holderLabel(game,item.holder)}</strong></p>
          <label>{t.recipient}<select value={index} onChange={e => assign(recipients[+e.target.value]!)}>
            {recipients.map((h,i) => <option key={i} value={i}>{holderLabel(game,h)}</option>)}
          </select></label>
          {target.kind === "character" && <label className="gm-tabs">
            <input type="checkbox" checked={!!target.equipped} onChange={e => assign({...target,equipped:e.target.checked})}/>
            {t.equip}
          </label>}
        </> : <p>{t.noItems}</p>)}
        {error && <p role="alert">{error}</p>}
        <button type="submit" className="gm-btn primary" disabled={!allowed}>{t.preview}</button>
      </fieldset>
    </form>}
  </dialog>;
}
