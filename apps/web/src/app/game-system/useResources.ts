import { useState } from "react";
import type { ResourceOperation, ResourcePreview } from "@something-to-tell/contracts/game-system";
import { finishDraft, type Draft } from "./draft";
import { validAmount } from "./definitionFields";
import { toResource } from "./resources";
import { useSystemPreview } from "./useSystemPreview";

/** Sample counters and unconfirmed actions never enter the authoring history. */
export function useResources(draft: Draft, samples: Record<string, string>, invalidFields: boolean, active: boolean) {
  const [selected, select] = useState("");
  const [counters, setCounters] = useState<Record<string, number>>({});
  const [operation, setOperation] = useState<ResourceOperation>("decrease");
  const [amount, setAmount] = useState("10");
  const row = draft.resources.find(r => r.id === selected) ?? draft.resources[0];
  const key = draft.system_id + ":" + row?.id;
  const current = counters[key] ?? Number(row?.initial);
  const action = operation === "recover" && !row?.recovery ? "decrease" : operation;
  const numeric = action !== "restore" && action !== "recover";
  const invalidAmount = numeric && (!validAmount(amount) || (action !== "set" && +amount < 0));
  const fields = new Set(draft.definitions.map(field => field.id));
  const resources = draft.resources.filter(r => toResource(r, draft.language, fields));
  // Validate formula caps against defaults even when leaving the Resources section.
  const needed = resources.length > 0 && (active || resources.some(r => r.formula));
  const system = needed && !invalidFields ? finishDraft({
    ...draft, name: { en: "Preview", ru: "Пример" }, resources, skills: [], dice: [], checks: []
  }) : null;
  const values = Object.fromEntries(draft.definitions.flatMap(field => {
    const value = samples[field.id] ?? field.default;
    return validAmount(value) ? [[field.id, +value]] : [];
  }));
  const reply = useSystemPreview<Record<string, ResourcePreview>>("resources", system && JSON.stringify({
    system, values,
    ...(active && row && resources.includes(row) && !invalidAmount && {
      resource_id: row.id, current,
      action: { operation: action, amount: numeric ? +amount : null,
        event_id: action === "recover" ? row.recovery?.id : null }
    })
  }));
  const preview = row && reply?.data?.[row.id];
  const invalid = resources.length !== draft.resources.length ||
    resources.some(r => r.formula && (!reply?.data?.[r.id] || reply.data[r.id]?.template_error));
  return {
    row, select, current, action, setOperation, amount, setAmount, numeric, invalidAmount,
    preview, invalid, offline: !!reply && !reply.data, pending: !!system && !reply,
    results: reply?.data, value: (id: string, initial: string) => counters[draft.system_id + ":" + id] ?? initial,
    apply() {
      if (preview?.change && !preview.template_error && !preview.error)
        setCounters({ ...counters, [key]: preview.change.after });
    },
    reset() {
      const next = { ...counters };
      delete next[key];
      setCounters(next);
    }
  };
}
