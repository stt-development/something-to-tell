import type { Node } from "@xyflow/react";
import type { StoryFlowSnapshot } from "../../story-flow/contracts";
import type { NarrativeNodeData } from "../../types";
import { encounterCopy, outcomes, type Template, type Outcome } from "../../campaign/encounter";

/** Store only canonical references. The party and turn order belong to a run. */
export function EncounterFields({id,nodes,flows,value,change}:{
  id:string;nodes:Node<NarrativeNodeData>[];flows:StoryFlowSnapshot[];
  value?:Template;change:(value?:Template)=>void;
}) {
  const t = encounterCopy();
  const names = new Map(nodes.map(n => [n.data.canonicalNodeId ?? n.id,n.data.title]));
  const actors = nodes.filter(n => n.data.kind === "Character").map(n => n.data.canonicalNodeId ?? n.id);
  const routes = flows.flatMap(f => f.transitions.filter(r => r.source_node_id === id)
    .map(r => ({id:r.id,label:f.flow.name+" · "+(r.label || names.get(r.target_node_id) || t.other)})));
  const participants = value?.participants.filter(a => actors.includes(a)) ?? [];
  const mapped = Object.fromEntries(Object.entries(value?.outcomes ?? {}).filter(([key]) => routes.some(r => r.id===key)));
  const stale = value && (participants.length !== value.participants.length ||
    Object.keys(mapped).length !== Object.keys(value.outcomes).length);
  return <section className="space-y-3 rounded-md border border-slate-200 p-3 text-sm">
    <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={!!value}
      onChange={e => change(e.target.checked ? {mode:"combat",participants:[],outcomes:{}} : undefined)}/>{t.title}</label>
    {value && <>
      {stale && <p role="status" className="text-amber-800">{t.stale}</p>}
      <label className="flex items-center gap-2">{t.mode}
        <select className="rounded border py-1 pl-2 pr-7" value={value.mode}
          onChange={e => change({...value,mode:e.target.value as Template["mode"]})}>
          <option value="combat">{t.combat}</option><option value="social">{t.social}</option>
        </select>
      </label>
      <fieldset><legend className="font-semibold">{t.roster}</legend>
        <div className="flex max-h-36 flex-wrap gap-3 overflow-auto py-2">
          {actors.map(actor => <label key={actor} className="flex items-center gap-2">
            <input type="checkbox" checked={participants.includes(actor)}
              disabled={participants.length>=100 && !participants.includes(actor)}
              onChange={e => change({...value,participants:e.target.checked ?
                [...participants,actor] : participants.filter(a => a!==actor)})}/>{names.get(actor)}
          </label>)}
        </div>
      </fieldset>
      <fieldset className="space-y-2"><legend className="font-semibold">{t.routes}</legend>
        {!routes.length && <p>{t.empty}</p>}
        {routes.map(route => <label key={route.id} className="flex flex-wrap items-center justify-between gap-2">
          {route.label}
          <select className="rounded border py-1 pl-2 pr-7" value={mapped[route.id] ?? ""}
            onChange={e => {
              const next = {...mapped};
              if (e.target.value) next[route.id]=e.target.value as Outcome;
              else delete next[route.id];
              change({...value,outcomes:next});
            }}>
            <option value="">{t.other}</option>
            {outcomes.map(key => <option key={key} value={key}>{t[key]}</option>)}
          </select>
        </label>)}
      </fieldset>
    </>}
  </section>;
}
