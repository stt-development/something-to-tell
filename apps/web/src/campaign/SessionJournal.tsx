import { TableSummary } from "./TableTools";
import { TurnSummary } from "./EncounterPanel";
import { Redo2, Undo2 } from "lucide-react";
import { useState } from "react";
import type { JournalEntry, JournalValue, Table } from "../runtime/campaignClient";
import { CheckResult } from "../playback/CheckPrompt";
import { RollSummary } from "./DiceTray";
import { InterventionSummary } from "./Improvisation";
import { PartySummary, holderLabel } from "./PartyControls";
import { copy, language } from "./copy";

const words = () => language() === "ru" ? {
  undo:"Отменить действие группы", redo:"Повторить действие группы", recap:"Итоги встречи",
  undoEvent:"Отмена", redoEvent:"Повтор", cancelled:"Отменено", yes:"Да", no:"Нет",
  start:"Начало встречи", live:"Встреча продолжается", end:"Конец встречи", all:"Вся история"
} : {
  undo:"Undo party action", redo:"Redo party action", recap:"Session recap",
  undoEvent:"Undo", redoEvent:"Redo", cancelled:"Undone", yes:"Yes", no:"No",
  start:"Session started", live:"Session in progress", end:"Session ended", all:"Full history"
};

// Recaps, the current check and the last dice result all follow the same branch.
export const effective = (entry:JournalEntry) => !entry.cancelled && !entry.correction;

export function HistoryButtons({game,disabled,correct}:{
  game:Table;disabled:boolean;correct:(action:"undo"|"redo")=>void;
}) {
  const t = words();
  return <div className="gm-tabs">
    {(["undo","redo"] as const).map(action => {
      const Icon = action === "undo" ? Undo2 : Redo2;
      const target = game[action];
      const label = t[action] + (target == null ? "" : " #" + (target+1));
      return <button key={action} className="gm-btn" disabled={disabled || target == null}
        title={label} aria-label={label} onClick={() => correct(action)}><Icon size={17}/></button>;
    })}
  </div>;
}

function value(game:Table, v:JournalValue) {
  if (v === null) return "–";
  if (Array.isArray(v)) return v.join(", ") || "–";
  if (typeof v === "object") return holderLabel(game,v);
  if (typeof v === "boolean") return v ? words().yes : words().no;
  return v;
}

function Event({game,entry,recap}:{game:Table;entry:JournalEntry;recap:boolean}) {
  const t = words();
  return <section>
    {!recap && <small>#{entry.index+1} · {new Date(entry.time).toLocaleString(language())}</small>}
    {entry.cancelled && <div className="text-amber-800">{t.cancelled}</div>}
    <div><strong>{entry.scene}</strong></div>
    {entry.correction && <b className="text-teal-800">
      {entry.correction === "undo" ? t.undoEvent : t.redoEvent} #{entry.target!+1}
    </b>}
    {entry.improv && <InterventionSummary event={entry.improv}/>}
    {entry.party && <PartySummary event={entry.party} game={game}/>}
    {entry.table && <TableSummary event={entry.table}/>}
    {entry.encounter && <TurnSummary game={game} event={entry.encounter}/>}
    {entry.dice && <RollSummary event={entry.dice}/>}
    {entry.action && <p>{entry.action}</p>}
    {entry.result && <CheckResult report={entry.result} blocked={entry.blocked}/>}
    {entry.changes?.map((change,i) => <div key={i}>
      <p>{change.explanation}</p>
      {value(game,change.before)} → <strong>{value(game,change.after)}</strong>
    </div>)}
  </section>;
}

export function SessionJournal({game}:{game:Table}) {
  const t = words();
  const ui = copy();
  const [recap,toggle] = useState(false);
  const [selected,select] = useState<number>();
  const number = selected ?? game.meeting.number;
  const meetings = Array.from({length:game.meeting.number},(_,i) => game.meeting.number-i);
  const groups = new Map<number,JournalEntry[]>();
  for (const entry of game.log) {
    if (recap && !effective(entry)) continue;
    const rows = groups.get(entry.meeting) ?? [];
    rows.push(entry);
    groups.set(entry.meeting,rows);
  }
  return <aside className="gm-log">
    <h2>{recap ? t.recap : ui.log}</h2>
    <div className="gm-tabs">
      <button className="gm-btn" onClick={() => toggle(!recap)}>{recap ? t.all : t.recap}</button>
      {recap && <select className="min-w-0 rounded border bg-white py-2 pl-2 pr-7" aria-label={ui.session}
        value={number} onChange={e => select(Number(e.target.value))}>
        {meetings.map(id => <option key={id} value={id}>{ui.session} {id}</option>)}
      </select>}
    </div>
    {(recap ? [number] : meetings).map(id => {
      const rows = groups.get(id) ?? [];
      const end = id < game.meeting.number || game.meeting.ended ? t.end : t.live;
      return <div key={id}>
        <h2>{ui.session} {id} · {recap ? t.start : end}</h2>
        {!rows.length && <p>{ui.empty}</p>}
        {(recap ? rows : rows.slice().reverse()).map(entry =>
          <Event key={entry.index} game={game} entry={entry} recap={recap}/>)}
        <small>{recap ? end : t.start}</small>
      </div>;
    })}
  </aside>;
}
