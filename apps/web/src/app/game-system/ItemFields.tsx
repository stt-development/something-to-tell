import type { ItemDetails } from "@something-to-tell/contracts/game-system";
import { tr } from "../../localization/i18n";

const control = "mt-1 block w-full min-w-0 rounded-md border border-slate-300 px-2 py-2 text-sm font-normal";

/** Empty fields inherit absence, not zero. Native form validation rejects negative amounts. */
export function ItemFields({ details, change }: {
  details?: ItemDetails; change(value?: ItemDetails): void;
}) {
  function update(key: keyof ItemDetails, raw: string) {
    const next = { ...details };
    if (!raw.trim()) delete next[key];
    else if (key === "weight" || key === "value") next[key] = Number(raw);
    else next[key] = raw;
    change(Object.keys(next).length ? next : undefined);
  }
  return <div className="grid min-w-0 gap-3 text-xs font-semibold sm:col-span-full sm:grid-cols-2">
    {(["value", "weight"] as const).map(key => <label key={key}>{tr(`gear.${key}`)}
      <input type="number" step="any" min="0" className={control} defaultValue={details?.[key]}
        onChange={event => update(key, event.target.value)} />
    </label>)}
    <label className="col-span-full">{tr("gear.rarity")}
      <input className={control} maxLength={80} value={details?.rarity ?? ""}
        onChange={event => update("rarity", event.target.value)} />
    </label>
    <label className="col-span-full">{tr("gear.properties")}
      <textarea className={control} maxLength={2000} rows={2} value={details?.properties ?? ""}
        onChange={event => update("properties", event.target.value)} />
    </label>
  </div>;
}
