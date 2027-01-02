import { GenerateImage } from "./GenerateImage";
import { Thumbnail } from "./ImageViewer";
import { Images, RefreshCw, Replace, Save, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { tr } from "../../localization/i18n";
import { imageTypes, type Asset, type Binding, type Catalog, type Credits, type ImageClient, type ImageEdit } from "../../runtime/imageClient";
import { DialogShell } from "../shared/DialogShell";
import { AssetImage } from "./AssetImage";

const button = "inline-flex h-9 items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50";
const field = "w-full min-w-0 rounded-md border border-slate-300 bg-white p-2 text-sm font-normal text-slate-900";
const creditLabels = { name: "common.name", description: "common.description", creator: "images.creator",
  source: "images.source", license: "images.license" } as const;

export function filterAssets(catalog: Catalog, term: string, mime: string, unused: boolean) {
  const used = new Set(catalog.library.bindings.map(b => b.asset_id));
  const query = term.trim().toLocaleLowerCase();
  return catalog.library.assets.filter(a => (!mime || a.content.mime === mime) &&
    (!unused || !used.has(a.id)) && a.name.toLocaleLowerCase().includes(query));
}

type Props = {
  api: ImageClient; onClose: () => void; locate: (binding: Binding) => void;
  ownerName: (binding: Binding) => string;
};

/** Keep the usage preview bound to the same revision as the submitted command. */
export function ImageLibrary({ api, onClose, locate, ownerName }: Props) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [selected, select] = useState("");
  const [query, search] = useState("");
  const [mime, format] = useState("");
  const [unused, showUnused] = useState(false);
  const [pending, confirmChange] = useState<File | "delete">();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [refresh, reload] = useState(0);
  const file = useRef<HTMLInputElement>(null);
  const replacing = useRef(false);

  useEffect(() => {
    let current = true;
    api.loadImages().then(next => { if (current) setCatalog(next); })
      .catch(() => { if (current) setError(tr("images.error")); });
    return () => { current = false; };
  }, [api, refresh]);

  const items = catalog ? filterAssets(catalog, query, mime, unused) : [];
  const asset = items.find(item => item.id === selected) ?? items[0];
  const uses = catalog?.library.bindings.filter(b => b.asset_id === asset?.id) ?? [];
  const locked = busy || !!pending || dirty;
  function choose(replace: boolean) {
    replacing.current = replace;
    file.current?.click();
  }
  async function submit(edit: ImageEdit, upload?: File) {
    if (!catalog || busy) return;
    setBusy(true);
    setError("");
    try {
      const next = await api.editImages(catalog.revision, edit, upload);
      setCatalog(next);
      setDirty(false);
      if (edit.action === "import") {
        search(""); format(""); showUnused(false);
        const added = next.library.assets.find(a => !catalog.library.assets.some(old => old.id === a.id));
        if (added) select(added.id);
      }
    } catch (reason) {
      const code = String((reason as { code?: string }).code ?? (reason as Error).message);
      setError(tr(code.startsWith("image_") ? "images.invalid" : "images.error"));
    } finally { setBusy(false); confirmChange(undefined); }
  }
  function close() {
    if (!busy && (!dirty || window.confirm(tr("images.discard")))) onClose();
  }
  return <DialogShell title={tr("images.library")} onClose={close} closeDisabled={busy} wide>
    <input ref={file} type="file" hidden accept={imageTypes} onChange={event => {
      const upload = event.target.files?.[0];
      event.target.value = "";
      if (!upload) return;
      if (replacing.current) confirmChange(upload);
      else void submit({ action: "import", credits: { name: upload.name } }, upload);
    }} />
    <fieldset disabled={locked || !catalog} className="mb-4 flex min-w-0 flex-wrap items-center gap-3 text-sm">
      <input aria-label={tr("common.search")} placeholder={tr("common.search")} value={query} type="search"
        className={field + " max-w-xs"} onChange={e => search(e.target.value)} />
      <select aria-label={tr("images.format")} className={field + " max-w-44"} value={mime} onChange={e => format(e.target.value)}>
        <option value="">{tr("images.all")}</option>
        {imageTypes.split(",").map(type => <option key={type} value={type}>{type.slice(6).toUpperCase()}</option>)}
      </select>
      <label className="flex items-center gap-2"><input type="checkbox" checked={unused} onChange={e => showUnused(e.target.checked)} />{tr("images.unused")}</label>
      <button className={button + " ml-auto"} onClick={() => choose(false)}><Upload size={16}/>{tr("images.import")}</button>
        <GenerateImage api={api} button={button} accept={image => void submit({ action: "import", credits: { name: image.name } }, image)}/>
    </fieldset>
    {error && <div role="alert" className="flex items-center gap-2 text-sm text-red-700">{error}
      <button className={button} aria-label={tr("images.refresh")} onClick={() => { setError(""); reload(n => n+1); }}><RefreshCw size={16}/></button>
    </div>}
    {!asset ? <div className="grid h-52 place-content-center justify-items-center gap-3 text-slate-500">
      <Images size={32}/>{catalog && tr(catalog.library.assets.length ? "images.noMatch" : "images.empty")}
    </div> : <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
      <fieldset disabled={locked} className="max-h-[60vh] min-w-0 overflow-auto">
        {items.map(item => <button key={item.id} aria-pressed={item === asset} onClick={() => select(item.id)}
          className="flex w-full items-center gap-3 rounded-md p-2 text-left text-sm hover:bg-slate-50 aria-pressed:bg-sky-50">
          <AssetImage api={api} asset={item} className="size-12 shrink-0 rounded object-contain" />
          <span className="min-w-0"><strong className="block truncate">{item.name}</strong>
            <small>{item.content.width} × {item.content.height} · {item.content.mime.slice(6).toUpperCase()}</small></span>
        </button>)}
      </fieldset>
      <div className="min-w-0 space-y-3">
        <div className="h-40 min-w-0 rounded-md bg-slate-100">
          <Thumbnail api={api} asset={asset} assets={items} className="h-40 w-full"/>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <strong>{tr("images.used")}</strong>
          {uses.length ? uses.map(b => <button key={JSON.stringify([b.node_id,b.stage_id])}
            className="max-w-full truncate text-sky-800 underline" disabled={locked} onClick={() => locate(b)}>{ownerName(b)}</button>)
            : <span className="text-slate-600">{tr("images.unusedHint")}</span>}
        </div>
        {pending ? <div role="alert" className="space-y-2 rounded border border-amber-300 p-3 text-sm">
          <p>{tr(pending === "delete" ? "images.delete" : "images.confirm")} {pending !== "delete" && pending.name}</p>
          <div className="flex flex-wrap gap-2"><button disabled={busy} className={button} onClick={() => confirmChange(undefined)}>{tr("common.cancel")}</button>
          <button disabled={busy} className={button} onClick={() => void submit({
            action: pending === "delete" ? "delete" : "replace", asset_id: asset.id,
            previous_digest: asset.content.sha256, reviewed: uses
          }, pending === "delete" ? undefined : pending)}>{tr(pending === "delete" ? "common.delete" : "images.replace")}</button></div>
        </div> : <CreditsForm key={asset.id + ":" + catalog?.revision} asset={asset} busy={busy} dirty={dirty}
          onDirty={setDirty} onSave={credits => void submit({ action:"credits", asset_id:asset.id, credits })}
          replace={() => choose(true)} remove={uses.length ? undefined : () => confirmChange("delete")}/>}
      </div>
    </div>}
  </DialogShell>;
}

function CreditsForm({ asset, dirty, busy, onDirty, onSave, replace, remove }: {
  asset: Asset; dirty: boolean; busy: boolean; onDirty: (value: boolean) => void;
  onSave: (value: Credits) => void; replace: () => void; remove?: () => void;
}) {
  const keys = Object.keys(creditLabels) as (keyof Credits)[];
  const [changes, set] = useState<Partial<Credits>>({});
  return <form className="grid min-w-0 grid-cols-2 gap-2" onSubmit={event => {
    event.preventDefault();
    onSave(Object.fromEntries(keys.map(k => [k, changes[k] ?? asset[k]])) as Credits);
  }}>
    {keys.map(key => <label key={key} className={`min-w-0 text-xs font-semibold text-slate-600 ${key === "description" ? "col-span-2 row-start-3" : ""}`}>
      {tr(creditLabels[key])}
      <input className={field} disabled={busy} value={changes[key] ?? asset[key]} onChange={event => {
        const next = { ...changes, [key]:event.target.value };
        set(next); onDirty(keys.some(k => (next[k] ?? asset[k]) !== asset[k]));
      }} />
    </label>)}
    <div className="col-span-2 flex flex-wrap gap-2 pt-1">
      {dirty ? <button className={button} type="button" disabled={busy} onClick={() => { set({}); onDirty(false); }}>{tr("common.cancel")}</button>
        : <><button className={button} type="button" disabled={busy} onClick={replace}><Replace size={16}/>{tr("images.replace")}</button>
        <button className={button} type="button" disabled={busy || !remove} onClick={remove}><Trash2 size={16}/>{tr("common.delete")}</button></>}
      <button type="submit" className={button+" ml-auto"} disabled={busy || !dirty || !(changes.name ?? asset.name).trim()}><Save size={16}/>{tr("common.save")}</button>
    </div>
  </form>;
}
