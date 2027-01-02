import { Upload } from "lucide-react";
import { useRef, useState } from "react";
import type { GameSystemErrorCode, RulesReview, TemplateSummary } from "@something-to-tell/contracts/game-system";
import { tr } from "../../localization/i18n";
import { createRuntimeTransport, RuntimeApiError } from "../../runtime/transport";
import { Input } from "./BuilderFields";
import type { Draft, Locale } from "./draft";
import { editTemplate, forkDraft } from "./library";

const path = "/game-systems/library";
const types = ["attribute", "skill", "resource", "dice", "check"] as const;
const button = "inline-flex min-h-9 items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50";

export function rulesError(error: unknown) {
  if (error instanceof RuntimeApiError && error.code.startsWith("gameSystem."))
    return tr(error.code as GameSystemErrorCode);
  return tr("library.failed");
}

export function rulesFilename(label: string, revision: number) {
  const safe = label.replace(/[^\p{L}\p{M}\p{N} _-]/gu, "").trim();
  return (Array.from(safe).slice(0, 80).join("") || "rules") + "-v" + revision + ".sttrules";
}

export async function downloadRules(row: TemplateSummary, language: Locale) {
  const content = await createRuntimeTransport().getJson<string>(
    path + "/" + row.system_id + "/" + row.revision_id + "/export");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([content], { type: "application/octet-stream" }));
  link.download = rulesFilename(row.name[language], row.number);
  document.body.append(link);
  link.click();
  link.remove();
  // WebKit can begin consuming the blob after click returns.
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}

export function ImportRules({ language, imported, load }: {
  language: Locale; imported(): void; load(draft: Draft): void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const [review, show] = useState<RulesReview>();
  const [name, rename] = useState("");
  const [pending, busy] = useState(false);
  const [error, fail] = useState("");
  const [notice, notify] = useState("");
  const system = review?.system;

  async function inspect(file: File) {
    notify("");
    fail("");
    show(undefined);
    if (!/\.sttrules$/i.test(file.name)) return fail(tr("exchange.extension"));
    if (file.size > 1024 * 1024) return fail(tr("gameSystem.limit"));
    busy(true);
    try {
      // Send bytes verbatim. JSON.parse would lose duplicate keys before validation.
      const result = await createRuntimeTransport().requestJson<RulesReview>(path + "/preview", {
        method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file
      });
      // Never create a library entry that the current editor would silently flatten.
      try { editTemplate({ system: result.system, language, bilingual: true }); }
      catch { fail(tr("exchange.unsupported")); return; }
      rename(result.system.name[language] + (result.same_name ? " (" + tr("exchange.copy") + ")" : ""));
      show(result);
      modal.current?.showModal();
    } catch (error) { fail(rulesError(error)); }
    finally { busy(false); }
  }

  async function confirm() {
    if (!system || !name.trim() || pending) return;
    busy(true);
    fail("");
    try {
      await createRuntimeTransport().sendJson("POST", path, {
        action: "copy", language, bilingual: true,
        system: { ...system, name: { ...system.name, [language]: name.trim() } }
      });
      modal.current?.close();
      notify(tr("exchange.imported") + ": " + name.trim());
      imported();
    } catch (error) { fail(rulesError(error)); }
    finally { busy(false); }
  }

  return <>
    <input type="file" accept=".sttrules" hidden ref={picker} onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) void inspect(file);
    }} />
    <button type="button" className={button} disabled={pending} onClick={() => picker.current?.click()}>
      <Upload size={16} />{tr("exchange.import")}
    </button>
    {!review && error && <p role="alert" className="w-full text-red-700">{error}</p>}
    {notice && <p role="status" className="w-full break-words text-teal-700">{notice}</p>}
    <dialog ref={modal} aria-label={tr("exchange.review")} onKeyDown={e => e.stopPropagation()}
      onCancel={e => { e.stopPropagation(); if (pending) e.preventDefault(); }}
      onClose={() => { show(undefined); fail(""); }}
      className="m-auto w-[min(520px,94vw)] space-y-4 rounded-lg border border-slate-200 bg-white p-5 text-slate-800 shadow-xl backdrop:bg-slate-950/30">
      <h3 className="text-base font-semibold">{tr("exchange.review")}</h3>
      {system && review && <>
        <p className="break-words font-semibold">{system.name[language]}
          {system.edition && " · " + system.edition}
        </p>
        <dl className="divide-y divide-slate-100">
          {types.map(kind => <div key={kind} className="flex justify-between py-1">
            <dt>{tr(`builder.${kind}`)}</dt>
            <dd className="font-semibold">{system.definitions.filter(item => item.kind === kind).length}</dd>
          </div>)}
        </dl>
        {(review.same_name || review.version) && <div className="rounded-md bg-amber-50 p-3 text-amber-900">
          {review.same_name && <p>{tr("exchange.sameName")}</p>}
          {review.version && <p>{tr(review.version === "same" ? "exchange.same" : "exchange.different")}</p>}
        </div>}
        <Input label={tr("exchange.name")} value={name} change={rename} />
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={button} disabled={pending} onClick={() => modal.current?.close()}>
            {tr("common.cancel")}
          </button>
          <button type="button" className={button} disabled={pending || !name.trim()} onClick={() => {
            // Reuse the reviewed bytes without creating a personal template.
            const copy = forkDraft(editTemplate({ system, language, bilingual: true }));
            load({ ...copy, name: { ...copy.name, [language]: name.trim() } });
            modal.current?.close();
          }}>{tr("exchange.use")}</button>
          <button type="button" className="min-h-9 rounded-md bg-slate-900 px-3 font-semibold text-white disabled:opacity-50"
            disabled={pending || !name.trim()} onClick={confirm}>{tr("exchange.confirm")}</button>
        </div>
      </>}
    </dialog>
  </>;
}
