import { Dices, X } from "lucide-react";
import { useRef, useState } from "react";
import { sides, toDice, validBonus, validFace, type DiceDraft } from "../game-system/dice";
import { tr } from "../localization/i18n";
import type { DiceEvent, DiceRequest } from "../runtime/campaignClient";
import { copy, language } from "./copy";
import "./dice.css";

const modes = ["sum", "highest", "lowest"] as const;
function scoring(mode:DiceDraft["mode"]) {
  return mode === "sum" ? tr("dice.sum") : mode === "highest" ? copy().advantage : copy().disadvantage;
}

/** Never recompute the total or tie breaking in the browser. */
export function RollSummary({event}:{event:DiceEvent}) {
  const {roll,meeting,mode,sides} = event;
  const bonus = roll.bonus ? (roll.bonus > 0 ? " + " : " − ") + Math.abs(roll.bonus) : "";
  return <div className="gm-roll">
    <small>{copy().session} {meeting} · {tr(roll.source === "manual" ? "dice.manual":"dice.virtual")}</small>
    <div>{roll.faces.length}d{sides}{bonus} · {scoring(mode)}</div>
    <div className="gm-faces">
      {roll.faces.map((face,i) => roll.kept_indices.includes(i)
        ? <strong key={i}>{face}</strong> : <s key={i}>{face}</s>)}
    </div>
    <strong>{copy().total}: {roll.total}</strong>
  </div>;
}

type Props = {busy:boolean; latest?:DiceEvent; send:(request:DiceRequest)=>void};

export function DiceTray({busy, latest, send}:Props) {
  const tray = useRef<HTMLDialogElement>(null);
  const t = copy();
  const [size, setSize] = useState<DiceDraft["sides"]>(20);
  const [quantity, setQuantity] = useState("1");
  const [bonus, setBonus] = useState("0");
  const [mode, setMode] = useState<DiceDraft["mode"]>("sum");
  const [manual, setManual] = useState(false);
  const [faces, setFaces] = useState<string[]>([]);
  const count = mode === "sum" ? Number(quantity) : 2;
  const draft:DiceDraft = {id:"gm",kind:"dice",name:{en:"GM",ru:"GM"},manual_allowed:true,
    count, sides:size, mode, bonus};
  const dice = toDice(draft,language());
  const validCount = Number.isInteger(count) && count >= 1 && count <= 20;
  const values = Array.from({length:validCount ? count : 0}, (_,i) => faces[i] ?? "");
  const ready = dice && !busy && (!manual || values.every(v => validFace(v,size)));

  return <>
    <button className="gm-btn" disabled={busy} aria-haspopup="dialog" onClick={() => tray.current?.showModal()}>
      <Dices size={17}/>{t.tray}
    </button>
    <dialog ref={tray} className="gm-tray" aria-label={t.tray} onCancel={event => event.stopPropagation()}>
      <div className="gm-tray-title">
        <Dices size={19}/><strong>{t.tray}</strong>
        <button type="button" className="icon-button ml-auto" aria-label={t.closeTray} onClick={() => tray.current?.close()}>
          <X size={17}/>
        </button>
      </div>
      <form onSubmit={e => {
        e.preventDefault();
        if (!ready || !dice) return;
        send(manual ? {dice,source:"manual",faces:values.map(Number)} : {dice,source:"virtual"});
        setFaces([]);
      }}>
        <fieldset disabled={busy}>
          <div className="gm-options" role="group" aria-label={tr("dice.sides")}>
            {sides.map(n => <button className="gm-btn" type="button" key={n} aria-pressed={size === n}
              onClick={() => {setSize(n); setFaces([]);}}>d{n}</button>)}
          </div>
          <div className="gm-options" role="group" aria-label={tr("dice.mode")}>
            {modes.map(m => <button type="button" key={m} className="gm-btn" aria-pressed={mode === m}
              onClick={() => {setMode(m); setFaces([]);}}>{scoring(m)}</button>)}
          </div>
          <div className="gm-numbers">
            <label>{tr("dice.count")}<input type="number" min={1} max={20} disabled={mode !== "sum"}
              value={mode === "sum" ? quantity : 2} onChange={e => {setQuantity(e.target.value); setFaces([]);}}/></label>
            <label>{t.modifier}<input type="number" value={bonus} onChange={e => setBonus(e.target.value)}/></label>
          </div>
          {!validCount ? <small>{t.countError}</small> : !validBonus(draft) && <small>{tr("dice.invalidBonus")}</small>}
          <div className="gm-options">
            {[false,true].map(value => <button type="button" key={String(value)} className="gm-btn"
              aria-pressed={value === manual} onClick={() => {setManual(value); setFaces([]);}}>
              {tr(value ? "dice.manual" : "dice.virtual")}</button>)}
          </div>
          {manual && <div className="gm-physical">
            {values.map((face,i) => <label key={i}>{tr("dice.die")} {i+1}
              <input type="number" min={1} max={size} placeholder={"1–"+size} value={face}
                onChange={e => setFaces(values.map((v,j) => i === j ? e.target.value : v))}/>
            </label>)}
          </div>}
          <button type="submit" className="gm-btn primary" disabled={!ready}>
            <Dices size={17}/>{tr(manual ? "dice.calculate" : "dice.roll")}
          </button>
        </fieldset>
        <div role="status" aria-label={t.latest} aria-live="polite">
          {latest && <RollSummary event={latest}/>}
        </div>
      </form>
    </dialog>
  </>;
}
