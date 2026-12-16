import { CornerDownRight, GitBranch, MessageSquare, Redo2 } from "lucide-react";
import { useMemo } from "react";
import type { DialogueDocument } from "../../dialogue/contracts";
import { tr } from "../../localization/i18n";
import { dialogueElementSummary } from "./DialogueNextSelect";

type Row = {
  kind: "line" | "choice" | "answer" | "jump";
  owner: string;
  target: string;
  label: string;
  depth: number;
  detached: boolean;
  preview?: string;
};

/** Iterative depth-first traversal: shared tails and cycles become links,
 * including cycles in the components unreachable from the entry. */
export function dialogueOutline(document: DialogueDocument): Row[] {
  const elements = new Map(document.elements.map((e) => [e.id, e]));
  const seen = new Set<string>();
  const rows: Row[] = [];
  type Step = { id: string | null; depth: number; answer?: { id: string; text: string } };
  function visit(root: string | null, detached: boolean) {
    const stack: Step[] = [{ id: root, depth: 0 }];
    while (stack.length) {
      const { id, depth, answer } = stack.pop()!;
      const item = id ? elements.get(id) : undefined;
      if (answer) rows.push({
        kind: "answer", owner: answer.id, target: item?.id ?? answer.id,
        label: answer.text || answer.id, depth, detached,
        preview: item ? dialogueElementSummary(item) : id ?? tr("dialogue.end")
      });
      if (!item) continue;
      const repeat = seen.has(item.id);
      rows.push({
        kind: repeat ? "jump" : item.kind, owner: item.id, target: item.id,
        label: dialogueElementSummary(item), depth, detached
      });
      if (repeat) continue;
      seen.add(item.id);
      if (item.kind === "line") stack.push({ id: item.next_element_id, depth });
      else for (const option of [...item.options].reverse()) {
        stack.push({ id: option.next_element_id, depth: depth + 1, answer: option });
      }
    }
  }
  visit(document.entry_element_id, false);
  for (const item of document.elements) if (!seen.has(item.id)) visit(item.id, true);
  return rows;
}

const icons = { line: MessageSquare, choice: GitBranch, jump: Redo2, answer: CornerDownRight };

export function DialogueOutline({ draft, selected, onSelect }: {
  draft: DialogueDocument; selected: string | null; onSelect: (owner: string, target: string) => void;
}) {
  const rows = useMemo(() => dialogueOutline(draft), [draft]);
  if (!rows.length) return null;
  return <nav aria-label={tr("dialogue.branches")} className="mb-5 border-b pb-3">
    <h3 className="mb-2 text-sm font-semibold">{tr("dialogue.branches")}</h3>
    <div className="max-h-72 overflow-auto">
      {rows.map((row, i) => {
        const Icon = icons[row.kind];
        const active = selected === row.owner && row.kind !== "jump";
        const label = row.kind === "jump" ? tr("dialogue.jump", { name: row.label }) : row.label;
        return <div key={i}>
          {row.detached && !rows[i - 1]?.detached &&
            <h4 className="my-2 text-xs font-semibold text-amber-800">{tr("dialogue.disconnected")}</h4>}
          <button type="button" className={`flex w-full items-center gap-2 rounded py-1.5 pr-2 text-left text-sm hover:bg-slate-100 ${active ? "bg-cyan-50 font-semibold text-cyan-900" : "text-slate-700"}`}
            style={{ paddingLeft: 6 + Math.min(row.depth, 4) * 12 }}
            aria-current={active || undefined}
            onClick={() => onSelect(row.owner, row.target)}>
            <Icon size={14} className={`shrink-0 ${row.kind === "answer" ? "text-violet-600" : "text-slate-500"}`} />
            <span className="truncate">{label}</span>
          </button>
          {active && row.preview && <p className="break-words px-4 py-1 text-xs text-cyan-800">{tr("dialogue.next")}: {row.preview}</p>}
        </div>;
      })}
    </div>
  </nav>;
}
