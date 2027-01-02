import { Archive, ArchiveRestore, Copy, Download, Pencil, Save, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { GameSystemV1, GameTemplate, TemplateSummary } from "@something-to-tell/contracts/game-system";
import { tr } from "../../localization/i18n";
import { createRuntimeTransport, RuntimeApiError } from "../../runtime/transport";
import { Tool } from "./BuilderFields";
import { example, startDraft, type Draft } from "./draft";
import { editTemplate, forkDraft, libraryRequest } from "./library";
import { downloadRules, ImportRules, rulesError } from "./RuleExchange";

const path = "/game-systems/library";
const api = () => createRuntimeTransport();
const action = "inline-flex min-h-9 items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50";

function message(error: unknown) {
  if (error instanceof RuntimeApiError) {
    if (error.status === 409 || error.status === 404) return tr("library.conflict");
    if (error.status === 422) return tr("gameSystem.invalid");
  }
  return tr("library.failed");
}

/** Credits are inert text, including on imported or edited copies. */
export function Credits({ credits }: Pick<GameSystemV1, "credits">) {
  if (!credits?.length) return null;
  return <details className="mt-1 text-xs text-slate-600 [overflow-wrap:anywhere]">
    <summary className="cursor-pointer font-semibold">{tr("library.credits")}</summary>
    {credits.map((item, index) => <div key={index} className="mt-2 space-y-1">
      <strong>{item.title} {item.version} · {item.creator}</strong>
      <p>{item.attribution}</p><p>{item.changes}</p>
      <p>{item.source} · {item.license}</p>
    </div>)}
  </details>;
}

/** Personal rows load on demand. Bundled profiles are only ever copied. */
export function TemplateLibrary({ draft, load }: { draft: Draft; load(next: Draft): void }) {
  const [rows, setRows] = useState<TemplateSummary[]>([]);
  const [profiles, setProfiles] = useState<GameSystemV1[]>([]);
  const [query, search] = useState("");
  const [archived, toggle] = useState(false);
  const [pending, busy] = useState(true);
  const [error, fail] = useState("");
  const [refresh, reload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    busy(true);
    fail("");
    api().requestJson<GameSystemV1[]>("/game-systems/presets", { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setProfiles(data); })
      .catch(error => { if (!controller.signal.aborted) fail(message(error)); });
    api().requestJson<TemplateSummary[]>(path, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setRows(data); })
      .catch(error => { if (!controller.signal.aborted) fail(message(error)); })
      .finally(() => { if (!controller.signal.aborted) busy(false); });
    return () => controller.abort();
  }, [refresh]);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  async function act(row: TemplateSummary, operation: "edit" | "copy" | "archive" | "export") {
    busy(true);
    fail("");
    try {
      if (operation === "export") {
        await downloadRules(row, draft.language);
        return;
      }
      if (operation === "archive") {
        await api().sendJson("POST", path + "/archive", {
          system_id: row.system_id, revision_id: row.revision_id, archived: !row.archived
        });
        setRows(rows.map(r => r === row ? { ...r, archived: !r.archived } : r));
        return;
      }
      const entry = await api().getJson<GameTemplate>(path + "/" + row.system_id + "/" + row.revision_id);
      if (!mounted.current) return;
      const next = editTemplate(entry);
      load(operation === "edit" ? next : forkDraft(next));
    } catch (error) { fail(operation === "export" ? rulesError(error) : message(error)); }
    finally { busy(false); }
  }
  const matches = (name: TemplateSummary["name"]) =>
    Object.values(name).some(label => label.toLowerCase().includes(query.trim().toLowerCase()));
  const visible = rows.filter(row => row.archived === archived && matches(row.name));
  return <section className="mt-5 space-y-3 border-t border-slate-200 pt-4">
    <Credits credits={draft.credits} />
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="font-semibold">{tr("library.title")}</h4>
      <ImportRules language={draft.language} load={load} imported={() => { search(""); toggle(false); reload(n => n + 1); }} />
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border border-slate-300 px-2">
        <Search size={16} className="text-slate-500" />
        <input type="search" aria-label={tr("library.search")} placeholder={tr("library.search")}
          className="min-w-0 flex-1" value={query} onChange={event => search(event.target.value)} />
      </label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={archived}
        onChange={event => toggle(event.target.checked)} />{tr("library.archived")}</label>
    </div>
    {!archived && profiles.filter(system => matches(system.name)).map(system =>
      <div key={system.system_id} className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1 pt-1.5">{system.name[draft.language]} · {tr("library.builtin")}
          <Credits credits={system.credits} />
        </div>
        <button type="button" className={action} disabled={pending}
          aria-label={tr("library.copy") + ": " + system.name[draft.language]}
          onClick={() => load(forkDraft(editTemplate({ system, language: draft.language, bilingual: false })))}>
          <Copy size={16} />{tr("library.copy")}
        </button>
      </div>)}
    {!archived && matches(example.name) && <div className="flex flex-wrap items-center gap-2">
      <span className="mr-auto">{example.name[draft.language]} · {tr("library.builtin")}</span>
      <button type="button" className={action} onClick={() => load(startDraft(example, draft.language))}>
        <Copy size={16} />{tr("builder.copy")}
      </button>
    </div>}
    {error && <div role="alert" className="text-red-700">{error} <button type="button"
      className="underline" onClick={() => reload(refresh + 1)}>{tr("library.refresh")}</button></div>}
    {!pending && !error && !visible.length && <p className="text-slate-500">{tr("library.empty")}</p>}
    <fieldset disabled={pending} className="min-w-0 divide-y divide-slate-200">
      {visible.map(row => <div key={row.system_id} className="flex items-center gap-2 py-2">
        <span className="min-w-0 flex-1 break-words">{row.name[draft.language]}
          <small className="ml-2 text-slate-500">{tr("library.revision")} {row.number}</small>
        </span>
        {!archived && <Tool label={tr("library.edit")} onClick={() => act(row, "edit")}><Pencil size={16} /></Tool>}
        <Tool label={tr("library.copy")} onClick={() => act(row, "copy")}><Copy size={16} /></Tool>
        <Tool label={tr("exchange.export")} onClick={() => act(row, "export")}><Download size={16} /></Tool>
        <Tool label={tr(archived ? "library.restore" : "library.archive")} onClick={() => act(row, "archive")}>
          {archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
        </Tool>
      </div>)}
    </fieldset>
  </section>;
}

/** An explicit save is the only persistence boundary; keeping a draft is separate. */
export function SaveTemplate({ draft, disabled, saved }: {
  draft: Draft; disabled: boolean; saved?(next: Draft): void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [pending, busy] = useState(false);
  const [error, fail] = useState("");
  const [name, rename] = useState("");
  const edit = draft.owner === "library";
  async function save(copy: boolean) {
    const payload = libraryRequest({ ...draft, name: { ...draft.name, [draft.language]: name.trim() } }, copy);
    if (!payload || pending) return;
    busy(true);
    try {
      const entry = await api().sendJson<GameTemplate>("POST", path, payload);
      modal.current?.close();
      // Saving a project copy as a template must not rebind the active editor.
      saved?.(editTemplate(entry));
    } catch (error) { fail(message(error)); }
    finally { busy(false); }
  }
  return <>
    <button type="button" className={action} disabled={disabled} onClick={() => {
      rename(draft.name[draft.language]); fail(""); modal.current?.showModal();
    }}><Save size={16} />{tr(saved ? "library.save" : "library.new")}</button>
    <dialog ref={modal} aria-label={tr("library.save")} onKeyDown={e => e.stopPropagation()}
      onCancel={e => { e.stopPropagation(); if (pending) e.preventDefault(); }}
      className="m-auto w-[min(580px,94vw)] rounded-lg border border-slate-200 bg-white p-5 text-slate-800 shadow-xl backdrop:bg-slate-950/30">
      <h3 className="mb-4 text-base font-semibold">{tr("library.save")}</h3>
      <label className="text-xs font-semibold">{tr("library.name")}
        <input className="mt-1 block h-9 w-full rounded-md border border-slate-300 px-2 text-sm font-normal"
          value={name} disabled={pending} onChange={e => rename(e.target.value)} />
      </label>
      {error && <p role="alert" className="mt-3 text-red-700">{error}</p>}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" className={action} disabled={pending} onClick={() => modal.current?.close()}>{tr("common.cancel")}</button>
        {edit && <button type="button" className={action} disabled={pending || !name.trim()}
          onClick={() => save(true)}>{tr("library.new")}</button>}
        <button type="button" className="min-h-9 rounded-md bg-slate-900 px-3 font-semibold text-white disabled:opacity-50"
          disabled={pending || !name.trim()} onClick={() => save(false)}>{tr(edit ? "library.revise" : "library.new")}</button>
      </div>
    </dialog>
  </>;
}
