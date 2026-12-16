import type { ReactNode } from "react";
import { Flag, Plus, Trash2, X } from "lucide-react";
import { tr } from "../../localization/i18n";
import type { QuestDocument, QuestStage } from "../../quest/contracts";
import { appendQuestBranch, updateQuestBranch, updateQuestStage } from "../../quest/editor";
import { QuestStageTargetSelect } from "./QuestStageTargetSelect";

/** The header port allocates a new alternative; branch ports only retarget their owner. */
export function connectStage(draft: QuestDocument, source: string, branch: string | null, target: string | null) {
  const stage = draft.stages.find((s) => s.id === source);
  if (!stage || source === target || (target && !draft.stages.some((s) => s.id === target))) return draft;
  if (branch) {
    if (!stage.branches.some((b) => b.id === branch)) return draft;
    return updateQuestBranch(draft, source, branch, { target_stage_id: target });
  }
  const next = appendQuestBranch(draft, source);
  const added = next.stages.find((s) => s.id === source)!.branches.at(-1)!;
  return updateQuestBranch(next, source, added.id, {
    label: tr("quest.newPath", { count: stage.branches.length + 1 }), target_stage_id: target
  });
}

export function QuestMapEditor({ details, outcome, draft, stage, selected, change, addBranch, dismiss, remove }: {
  outcome?: ReactNode;
  details?: (stage: QuestStage, branch: QuestStage["branches"][number]) => ReactNode;
  draft: QuestDocument; stage: QuestStage; selected: string;
  change: (next: QuestDocument) => void; addBranch: () => void; dismiss: () => void;
  remove: (stage: string, branch?: string) => void;
}) {
  const branch = stage.branches.find((item) => item.id === selected);
  const field = "mt-1 mb-2 block w-full rounded border p-2 text-sm";
  return <div className="relative h-full w-80 max-w-[48%] shrink-0 overflow-auto rounded-md border bg-white p-3 text-xs shadow-md"
    onKeyDown={(event) => {
      if (event.key === "Escape") { event.stopPropagation(); dismiss(); }
    }}>
    <div className="mb-1 flex items-center justify-between">
      <strong className="truncate">{stage.title || stage.id}</strong>
      <button type="button" className="icon-button" aria-label={tr("editor.closeDetails")} data-tooltip={tr("editor.closeDetails")}
        onClick={dismiss}><X size={15}/></button>
    </div>
    {branch ? <>
      <label>{tr("quest.branchLabel")}<input autoFocus className={field} value={branch.label}
        onChange={(e) => change(updateQuestBranch(draft, stage.id, branch.id, { label: e.target.value }))} /></label>
      {outcome ?? <QuestStageTargetSelect stages={draft.stages} ownerId={stage.id} value={branch.target_stage_id}
        onChange={(target) => change(connectStage(draft, stage.id, branch.id, target))} />}
      {details?.(stage, branch)}
    </> : <>
      <label>{tr("common.title")}<input autoFocus className={field} value={stage.title}
        onChange={(e) => change(updateQuestStage(draft, stage.id, { title: e.target.value }))} /></label>
      <label>{tr("common.description")}<textarea className={field} rows={3} value={stage.description}
        onChange={(e) => change(updateQuestStage(draft, stage.id, { description: e.target.value }))} /></label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="flex items-center gap-1 rounded border p-2 aria-pressed:bg-teal-100"
          aria-pressed={draft.entry_stage_id === stage.id} onClick={() => change({ ...draft, entry_stage_id: stage.id })}>
          <Flag size={14}/>{tr("quest.entryStage")}
        </button>
        <button type="button" className="flex items-center gap-1 rounded border p-2" onClick={addBranch}>
          <Plus size={14}/>{tr("quest.addBranch")}
        </button>
      </div>
    </>}
    <button className="mt-3 flex items-center gap-1 text-rose-700" type="button" onClick={() => remove(stage.id, branch?.id)}>
      <Trash2 size={14}/>{tr(branch ? "quest.deleteBranch" : "quest.deleteStage")}
    </button>
  </div>;
}
