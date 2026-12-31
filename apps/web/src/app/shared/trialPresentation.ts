import { tr } from "../../localization/i18n";
import type { PlaybackStateChange } from "../../playback/contracts";
import type { PlayableDraft } from "../../playback/draftPlayback";

type Names = Map<string, string>;

/** Only discover referenced switches. Eligibility and guard syntax belong to Playback. */
export function trialRules(draft: PlayableDraft) {
  const options = "stages" in draft ? draft.stages.flatMap(s => s.branches)
    : draft.elements.flatMap(e => e.kind === "choice" ? e.options : []);
  const flags = new Set<string>();
  const rules = options.flatMap(o => {
    if (!o.condition.trim()) return [];
    for (const token of o.condition.matchAll(/"([^"\\]|\\.)*"|\bflags\.([\w-]+)/g)) {
      if (token[2]) flags.add(token[2]);
    }
    return [{ id: o.id, label: "label" in o ? o.label : o.text, expression: o.condition }];
  });
  return { flags: [...flags], rules };
}

/** Display canonical names rather than asking authors to interpret storage IDs. */
export function guardLabel(expression: string, names: Names) {
  const flag = /^flags\.([\w-]+)$/.exec(expression.trim());
  if (flag) return tr("trial.enable", { name: flag[1] });
  const worn = /^items\.([\w-]+)\.holder\.equipped_by\s*==\s*"([^"]+)"$/.exec(expression.trim());
  if (worn) return (names.get(worn[1]!) ?? worn[1]) + " · " + tr("gear.equipped", { name: names.get(worn[2]!) ?? worn[2] });
  const holder = /^items\.([\w-]+)\.holder\.node_id\s*==\s*"([^"]+)"$/.exec(expression.trim());
  if (holder) return tr("trial.held", { item: names.get(holder[1]!) ?? holder[1], owner: names.get(holder[2]!) ?? holder[2] });
  const inventory = /^inventory\.([\w-]+)$/.exec(expression.trim());
  if (inventory) return tr("trial.carry", { item: names.get(inventory[1]!) ?? inventory[1] });
  if (/^[\w-]+$/.test(expression.trim()) && !["true", "false"].includes(expression.trim())) return tr("trial.legacy", { name: expression });
  return expression.replace(/\bflags\.([\w-]+)/g, "“$1”");
}

export function changeLabel(change: PlaybackStateChange, names: Names) {
  const holder = (value: PlaybackStateChange["before"]) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    if (value.equipped) return tr("gear.equipped", { name: names.get(value.node_id) ?? value.node_id });
    return value.node_id ? names.get(value.node_id) : tr(`playback.holder.${value.kind}`);
  };
  if (change.operation === "transfer_item") {
    const item = names.get(change.path.split(".")[1] ?? "");
    const from = holder(change.before), to = holder(change.after);
    if (item && from && to) return item + ": " + from + " → " + to;
  }
  return change.explanation;
}
