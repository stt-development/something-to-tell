import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import type { DraftContext } from "../playback/draftPlayback";
import type { StoryFlowSnapshot } from "../story-flow/contracts";
import type { PreviewCommand, PreviewResult } from "./ruleContracts";
import { tr } from "../localization/i18n";
import type { PlaybackStateChangeValue } from "../playback/contracts";
import { EffectDraftFields, emptyDraft, questStatusLabel, validDraft } from "./EffectEditor";
import { previewCommand, type Step } from "./consequence";

function label(value: PlaybackStateChangeValue, names: Map<string, string>) {
  if (value === null) return tr("rules.unset");
  if (typeof value === "boolean") return tr(value ? "rules.flagOn" : "rules.flagOff");
  if (typeof value === "string") {
    return value === "inactive" || value === "active" || value === "completed" || value === "failed"
      ? questStatusLabel(value) : value;
  }
  if (Array.isArray(value)) return tr("rules.answerCount", {count: value.length});
  if (value.equipped) return tr("gear.equipped", { name: names.get(value.node_id) ?? value.node_id });
  return value.node_id ? names.get(value.node_id) ?? tr("rules.unset") : tr(`playback.holder.${value.kind}`);
}

export function ConsequenceBuilder({source, steps, change}: {
  source: DraftContext & { flows?: StoryFlowSnapshot[]; api: {previewConsequence?: (input: PreviewCommand) => Promise<PreviewResult>} };
  steps: Step[]; change: (steps: Step[]) => void }) {
  const flows = source?.flows?.filter(item => item.flow.entry_node_id) ?? [];
  const [selected, select] = useState(source?.flow);
  const flow = flows.find(item => item.flow.id === selected) ?? flows[0];
  const [response, set] = useState<{steps: Step[]; flow: typeof flow; state: DraftContext["state"]; result?: PreviewResult; failed?: boolean}>();
  const nodes = source.nodes.filter(node => !node.data.isLinkedInstance);
  const names = new Map(nodes.map(node => [node.data.canonicalNodeId ?? node.id, node.data.title]));
  const preview = source.api.previewConsequence;
  // Never attach a late response to a different step order or starting flow.
  const current = response?.steps === steps && response.flow === flow && response.state === source.state ? response : undefined;
  const result = current?.result;
  const busy = current && !result && !current.failed;
  async function check() {
    if (!preview || !flow) return;
    const pending = {steps, flow, state: source.state};
    set(pending);
    try {
      const result = await preview(previewCommand(source, flow, steps));
      set(old => old === pending ? {...pending, result} : old);
    } catch {
      set(old => old === pending ? {...pending, failed: true} : old);
    }
  }
  function move(index: number, offset: number) {
    const next = [...steps];
    next.splice(index + offset, 0, ...next.splice(index, 1));
    change(next);
  }
  return <section className="space-y-3 border-t border-slate-200 pt-3 text-sm">
    <h3 className="font-semibold">{tr("rules.ordered")}</h3>
    {steps.map(({draft,id}, index) => {
      const problem = result?.problems.find(p => p.step_id === id);
      const delta = result?.changes.find(c => c.authored_effect_id === id);
      const actions = [
        {title:tr("narrativeState.moveEarlier"), Icon:ArrowUp, disabled:!index, run:()=>move(index,-1)},
        {title:tr("narrativeState.moveLater"), Icon:ArrowDown, disabled:index===steps.length-1, run:()=>move(index,1)},
        {title:tr("common.remove"), Icon:Trash2, disabled:false, run:()=>change(steps.filter(s=>s.id!==id))}
      ];
      return <div key={id} className="space-y-2 border-l-2 border-slate-200 pl-3">
        <div className="flex items-center gap-1">
          <strong className="mr-auto truncate">{index+1}. {draft.explanation}</strong>
          {actions.map(({title,Icon,disabled,run})=><button type="button" className="icon-button" key={title}
            aria-label={title} title={title} onClick={run} disabled={disabled}><Icon size={15}/></button>)}
        </div>
        <EffectDraftFields nodes={nodes} snapshot={source.state} draft={draft}
          onChange={value=>change(steps.map(step=>step.id===id?{id,draft:value}:step))}/>
        {problem && <p role="alert" className="text-red-700">{tr(problem.code==="stale_item_holder" ? "rules.badHolder"
          : problem.code==="conflicting_effects" ? "rules.conflict" : "rules.badStep")}</p>}
        {delta && <p className="text-teal-800">{label(delta.before,names)} → {label(delta.after,names)}</p>}
      </div>;
    })}
    <button className="inline-flex items-center gap-1 font-semibold text-sky-800" type="button" disabled={steps.length>=128}
      onClick={()=>change([...steps,{id:crypto.randomUUID(),draft:emptyDraft(nodes)}])}><Plus size={16}/>{tr("rules.addStep")}</button>
    {!!steps.length && (flow && preview ? <div className="flex flex-wrap items-end gap-2">
      <label className="min-w-0 flex-1 text-xs">{tr("rules.previewFlow")}
        <select className="mt-1 h-9 w-full rounded-md border bg-white px-2 text-sm" value={flow.flow.id} onChange={e=>select(e.target.value)}>
          {flows.map(({flow:f})=><option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
      </label>
      <button className="h-9 rounded-md border px-3 font-semibold" type="button" disabled={busy || steps.some(s=>!validDraft(s.draft))}
        onClick={()=>void check()}>{tr(busy?"rules.checking":"narrativeState.preview")}</button>
    </div> : <p>{tr("rules.noFlow")}</p>)}
    {current?.failed && <p role="alert">{tr("rules.previewFailed")}</p>}
    {!!result?.problems.length && <p role="status">{tr("rules.blockedSteps")}</p>}
  </section>;
}
