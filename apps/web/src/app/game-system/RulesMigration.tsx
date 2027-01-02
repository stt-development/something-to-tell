import { GitCompareArrows, RefreshCw, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { ProjectTabletop, RulesApproval, RulesComparison, TemplateSummary } from "@something-to-tell/contracts/game-system";
import { localizeRuntimeError, tr } from "../../localization/i18n";
import { createRuntimeTransport } from "../../runtime/transport";
import { Tool } from "./BuilderFields";
import type { ActorImpact, ActorResolutions } from "@something-to-tell/contracts/game-system";
import { validAmount } from "./definitionFields";

const button = "inline-flex min-h-9 items-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-sm font-semibold";
const select = "block h-9 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 text-sm";
const empty: Record<string, string> = {};
type Props = {
  sessionId: string; assigned: ProjectTabletop; draft?: ProjectTabletop;
  approve(value: RulesApproval | null | undefined): void;
};

/** The catalog is only accessed on request. Project-only edits never need it. */
export function RulesMigration(props: Props) {
  const [browse, open] = useState(false);
  const [templates, list] = useState<TemplateSummary[]>();
  const [source, choose] = useState<TemplateSummary>();
  const [error, fail] = useState(false);
  const { assigned, draft, approve } = props;
  useEffect(() => {
    if (!browse || draft) return;
    const controller = new AbortController();
    createRuntimeTransport().requestJson<TemplateSummary[]>("/game-systems/library", { signal: controller.signal })
      .then(rows => {
        if (!controller.signal.aborted) list(rows.filter(row => !row.archived));
      }).catch(() => { if (!controller.signal.aborted) fail(true); });
    return () => controller.abort();
  }, [browse, draft]);

  if (draft) return <Review {...props} />;
  if (!browse) return <button type="button" className={button} onClick={() => {
    approve(null); list(undefined); choose(undefined); fail(false); open(true);
  }}><GitCompareArrows size={16} />{tr("migration.compare")}</button>;
  return <section className="space-y-2 border-t pt-3 text-sm">
    <div className="flex items-center justify-between">
      <strong>{tr("migration.compare")}</strong>
      <Tool label={tr("common.cancel")} onClick={() => { open(false); approve(undefined); }}><X size={16} /></Tool>
    </div>
    {error ? <p role="alert">{tr("library.failed")}</p> : !templates ? <p>{tr("rules.checking")}</p> :
      !templates.length ? <p>{tr("library.empty")}</p> :
      <select aria-label={tr("migration.source")} className={select} value={source?.system_id ?? ""}
        onChange={event => {
          approve(null);
          choose(templates.find(t => t.system_id === event.target.value));
        }}>
        <option value="">{tr("migration.source")}</option>
        {templates.map(t => <option key={t.system_id} value={t.system_id}>
          {t.name[assigned.language]} · {tr("library.revision")} {t.number}
          {assigned.system.origin?.system_id === t.system_id ? " · " + tr("migration.original") : ""}
        </option>)}
      </select>}
    {source && <Review key={source.revision_id} {...props} template={source} />}
  </section>;
}

/** Each decision invalidates prior approval until the authority recomputes the plan. */
function Review({ sessionId, assigned, draft, approve, template }: Props & { template?: TemplateSummary }) {
  const [selection, decide] = useState<{ draft?: ProjectTabletop; choices: Record<string, string>; actors?: ActorResolutions }>();
  const actor_values = selection?.draft === draft ? selection?.actors : undefined;
  const decisions = selection?.draft === draft ? selection?.choices ?? empty : empty;
  const [confirmed, confirm] = useState(false);
  const [result, show] = useState<RulesComparison>();
  const [error, fail] = useState("");
  const [refresh, reload] = useState(0);
  const language = assigned.language;
  useEffect(() => {
    const controller = new AbortController();
    const source = template && { system_id: template.system_id, revision_id: template.revision_id };
    approve(null); confirm(false); fail(""); show(undefined);
    createRuntimeTransport().requestJson<RulesComparison>(
      "/project-sessions/" + encodeURIComponent(sessionId) + "/rules-preview", {
        method: "POST", headers: { "Content-Type": "application/json" },
        signal: controller.signal, body: JSON.stringify({ draft, source, decisions, actor_values })
      }).then(data => {
        if (controller.signal.aborted) return;
        show(data);
        if (!template && data.fingerprint) approve({ decisions, actor_values, fingerprint: data.fingerprint });
      }).catch(e => {
        if (!controller.signal.aborted) fail(localizeRuntimeError(e, "tabletop_invalid"));
      });
    return () => controller.abort();
  }, [sessionId, template, draft, decisions, actor_values, refresh, approve]);

  return <section className="space-y-2 text-sm">
    <div className="flex items-center justify-between">
      <strong>{tr("migration.preview")}</strong>
      <Tool label={tr("library.refresh")} onClick={() => reload(n => n + 1)}><RefreshCw size={16} /></Tool>
    </div>
    {error ? <p role="alert">{error}</p> : !result ? <p>{tr("rules.checking")}</p> : <>
      {template && !result.common && <p className="text-amber-800">{tr("migration.unrelated")}</p>}
      <div className="max-h-72 divide-y overflow-auto">
        {result.rows.map(row => {
          const old = row.before?.[language], next = row.incoming?.[language];
          const title = old && next && old !== next ? old + " → " + next : old ?? next;
          return <div key={row.id} className="space-y-1 py-2 [overflow-wrap:anywhere]">
            <div className="text-xs text-slate-600">
              {tr(row.kind === "derived" ? "builder.formula" : `builder.${row.kind}`)} · {tr(`migration.${row.status}`)}
            </div>
            <strong>{title}</strong>
            <span className="ml-2 tabular-nums">{row.previous ?? "∅"} → {row.result ?? "∅"}</span>
            {row.cap !== row.limit && <p>{tr("migration.maximum")}: {row.cap ?? "∅"} → {row.limit ?? "∅"}</p>}
            {row.reason && <label className="block font-semibold text-amber-800">
              {tr(`migration.${row.reason}`)}
              <select aria-label={tr("migration.resolve") + ": " + title} className={select}
                value={decisions[row.id] ?? ""} onChange={event => {
                  const choices = { ...decisions };
                  if (event.target.value) choices[row.id] = event.target.value;
                  else delete choices[row.id];
                  approve(null); decide({ draft, choices });
                }}>
                <option value="">{tr("migration.resolve")}</option>
                {row.reason !== "cap" && <option value="local">{tr("migration.keep")}</option>}
                <option value="incoming">{tr(row.incoming ? "migration.accept" : "migration.delete")}</option>
                {row.targets.map(t => <option key={t.id} value={"map:" + t.id}>
                  {tr("migration.map")}: {t.name[language]}
                </option>)}
              </select>
            </label>}
          </div>;
        })}
      </div>
      {!!result.actors?.length && <section className="max-h-72 overflow-auto [overflow-wrap:anywhere]">
        <strong>{tr("actor.affected")} ({result.actors.length})</strong>
        {result.actors.map(actor => <details key={actor.id} open={actor.rows.some(row => row.issue)}>
          <summary className="cursor-pointer py-1 font-semibold">{actor.title}</summary>
          {actor.rows.map(row => <ActorChange key={row.id} row={row} title={row.name[language]}
            resolve={value => {
              approve(null);
              decide({ draft, choices: decisions, actors: {
                ...actor_values, [actor.id]: { ...actor_values?.[actor.id], [row.id]: value }
              } });
            }} />)}
        </details>)}
      </section>}
      {template && result.fingerprint && <label className="flex items-center gap-2 font-semibold">
        <input type="checkbox" checked={confirmed} onChange={event => {
          confirm(event.target.checked);
          approve(event.target.checked && result.fingerprint ? {
            source: { system_id: template.system_id, revision_id: template.revision_id },
            decisions, actor_values, fingerprint: result.fingerprint
          } : null);
        }} />
        {tr("migration.confirm")}
      </label>}
      {(!template || !result.fingerprint || confirmed) && <p className={result.fingerprint ? "text-teal-800" : "text-amber-800"}>
        {tr(result.invalid ? "migration.invalid" : result.fingerprint ? "migration.ready" : "tabletop_review_required")}
      </p>}
    </>}
  </section>;
}

/** Recalculate only on an explicit decision, not on incomplete numeric input. */
function ActorChange({ row, title, resolve }: {
  row: ActorImpact["rows"][number]; title: string; resolve(value: number | null): void;
}) {
  const [value, set] = useState("");
  return <div className="border-t py-2">
    {title}: {row.previous ?? "∅"} → {row.result ?? "∅"}
    {row.maximum != null && <span> · {tr("migration.maximum")}: {row.maximum}</span>}
    {row.issue && <p className="font-semibold text-amber-800">{tr("actor.conflict")}</p>}
    {(row.writable || (row.removed && row.issue)) && <div className="mt-1 flex flex-wrap gap-1">
      {row.writable && <>
        <input aria-label={title} className={select + " max-w-24"} inputMode="numeric"
          value={value} onChange={event => set(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
        <button type="button" className={button} disabled={!validAmount(value)}
          onClick={() => resolve(+value)}>{tr("actor.apply")}</button>
      </>}
      <button type="button" className={button} onClick={() => resolve(null)}>{tr("actor.clear")}</button>
    </div>}
  </div>;
}
