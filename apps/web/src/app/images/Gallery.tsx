import { GenerateImage } from "./GenerateImage";
import { useOwnerGallery } from "./WorkspaceImages";
import { Thumbnail } from "./ImageViewer";
import { ArrowDown, ArrowUp, Crop as CropIcon, ImageOff, RotateCcw, Star, Unlink, Upload, X } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tr } from "../../localization/i18n";
import { imageTypes, type Binding, type Catalog, type Crop, type ImageClient } from "../../runtime/imageClient";
import { AssetImage } from "./AssetImage";
import { fileDigest, fullCrop, gallery, ordered, roles } from "./galleryModel";

export const ImageSource = createContext<ImageClient | null>(null);
type Owner = { node: string; kind: string; stage?: string; title: string };
const button = "inline-flex h-9 items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50";

export function EditorThumbnail(props: Owner) {
  const api = useContext(ImageSource);
  const group = useOwnerGallery(props.node, props.stage);
  const [open, show] = useState(false);
  if (!api || !roles[props.kind]) return null;
  const label = tr("images.images")+": "+props.title;
  const square = "shrink-0 rounded-md border border-slate-200 bg-slate-100 "+(props.stage?"size-10":"size-16");
  return <>
    {group ? <Thumbnail api={api} {...group} className={square} label={label} manage={()=>show(true)}/>
      : <button className={square+" grid place-items-center text-slate-400 hover:border-slate-400 hover:text-slate-600"}
          type="button" title={tr("images.gallery")} aria-label={label} onClick={()=>show(true)}>
          <ImageOff aria-hidden="true" size={props.stage?18:24}/>
        </button>}
    {open && createPortal(<GalleryDialog {...props} api={api} close={() => show(false)}/>, document.body)}
  </>;
}

function GalleryDialog({api, node, stage, kind, title, close}: Owner & {api:ImageClient; close:()=>void}) {
  const ref = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [catalog, setCatalog] = useState<Catalog>();
  const [items, update] = useState<Binding[]>([]);
  const [error, fail] = useState("");
  const [busy, saving] = useState(false);
  const [cropId, crop] = useState("");
  const [filter, search] = useState("");
  const [files, setFiles] = useState<Map<string,File>>(new Map());
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    let live = true;
    api.loadImages().then(value => {
      if (!live) return;
      setCatalog(value);
      update(gallery(value,node,stage ?? null));
    }).catch(() => { if (live) fail(tr("images.error")); });
    return () => { live = false; dialog.close(); };
  },[api,node,stage]);

  function attach(id:string) {
    if (items.some(b => b.asset_id === id)) return;
    update(ordered([...items, {asset_id:id, node_id:node, stage_id:stage ?? null, role:stage ? "stage" : roles[kind]!,
      crop:fullCrop, order:items.length, primary:!items.length}]));
  }
  async function accept(file?:File) {
    if (!file || busy || !catalog) return;
    saving(true); fail("");
    try {
      const digest = await fileDigest(file);
      const existing = catalog.library.assets.find(item=>item.content.sha256===digest);
      if (existing) attach(existing.id);
      else {
        const id = "pending:"+digest;
        setFiles(new Map(files).set(id,file));
        attach(id);
      }
    } catch { fail(tr("images.invalid")); }
    finally { saving(false); }
  }
  async function commit() {
    if (!catalog || busy) return;
    saving(true); fail("");
    let current = catalog;
    try {
      const resolved: Binding[] = [];
      for (const binding of items) {
        const file = files.get(binding.asset_id);
        if (!file) { resolved.push(binding); continue; }
        current = await api.editImages(current.revision, {action:"import",credits:{name:file.name}},file);
        setCatalog(current);
        const asset = current.library.assets.find(a=>"pending:"+a.content.sha256===binding.asset_id);
        if (!asset) throw new Error("image_missing");
        resolved.push({...binding,asset_id:asset.id});
      }
      await api.editImages(current.revision,{action:"gallery",node_id:node,stage_id:stage??null,bindings:resolved});
      close();
    } catch (reason) {
      fail(tr(String((reason as {code?:string}).code).startsWith("image_") ? "images.invalid" : "images.error"));
    } finally { saving(false); }
  }
  function move(index:number, offset:number) {
    const next = [...items];
    next.splice(index+offset,0,next.splice(index,1)[0]!);
    update(ordered(next));
  }
  const available = catalog?.library.assets.filter(asset=> !items.some(b=>b.asset_id===asset.id) &&
    asset.name.toLocaleLowerCase().includes(filter.toLocaleLowerCase()));
  return <dialog ref={ref} aria-label={tr("images.gallery")}
    className="m-auto max-h-[90vh] w-[740px] max-w-[95vw] overflow-auto rounded-md border bg-white p-5 text-slate-900 backdrop:bg-slate-950/25"
    onCancel={event => {
      // The file picker's cancel bubbles; only the gallery itself can dismiss its draft.
      event.stopPropagation();
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      if (!busy) close();
    }}
    onKeyDown={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()}
    onDragOver={event=>event.preventDefault()} onDrop={event=>{event.preventDefault();event.stopPropagation();void accept(event.dataTransfer.files[0]);}}
    onPaste={event=>{const file=event.clipboardData.files[0];if(file){ event.preventDefault();event.stopPropagation();void accept(file); }}}>
    <header className="mb-4 flex items-center justify-between gap-2"><h2 className="truncate text-lg font-semibold">{tr("images.images")}: {title}</h2>
      <button className="icon-button" disabled={busy} onClick={close} aria-label={tr("common.closeDialog")}><X size={16}/></button>
    </header>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <fieldset disabled={busy || !catalog} className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed border-slate-300 bg-slate-50 p-3 text-sm text-slate-600">
        <span className="flex-1">{tr("images.drop")}</span>
        <input ref={picker} type="file" accept={imageTypes} hidden onChange={event=>{void accept(event.target.files?.[0]);event.target.value="";}}/>
        <button className={button} onClick={()=>picker.current?.click()}><Upload size={15}/>{tr("images.import")}</button>
        <GenerateImage api={api} button={button} accept={accept}/>
      </div>
      <h3 className="text-sm font-semibold">{tr("images.assigned")} ({items.length})</h3>
      {items.map((item,index)=>{
        const id = item.asset_id;
        const asset = catalog?.library.assets.find(a=>a.id===id);
        const file = files.get(id);
        const setCrop = (next:Crop)=>update(items.map(b=>b===item?{...b,crop:next}:b));
        return <div key={id} className="rounded border p-2">
          <div className="flex items-center gap-2">
            {asset && <Thumbnail api={api} asset={asset} assets={items.flatMap(b=>catalog?.library.assets.filter(a=>a.id===b.asset_id)??[])} className="size-12"/>}
            <span className="min-w-0 flex-1 truncate text-sm">{asset?.name ?? file?.name}</span>
            <button className="icon-button" title={tr("images.primary")} aria-pressed={item.primary} onClick={()=>update(ordered(items,id))}><Star size={15} fill={item.primary?"currentColor":"none"}/></button>
            <button className="icon-button" title={tr("images.up")} disabled={!index} onClick={()=>move(index,-1)}><ArrowUp size={15}/></button>
            <button className="icon-button" title={tr("images.down")} disabled={index===items.length-1} onClick={()=>move(index,1)}><ArrowDown size={15}/></button>
            <button className="icon-button" title={tr("images.crop")} aria-expanded={cropId===id} onClick={()=>crop(cropId===id?"":id)}><CropIcon size={15}/></button>
            <button className="icon-button" title={tr("images.detach")} onClick={()=>update(ordered(items.filter(b=>b!==item)))}><Unlink size={15}/></button>
          </div>
          {cropId===id && <CropControls value={item.crop} set={setCrop}>{asset && <AssetImage api={api} asset={asset} className="max-h-40 max-w-full"/>}</CropControls>}
        </div>;
      })}
      <input type="search" className="w-full rounded border p-2 text-sm" aria-label={tr("common.search")} placeholder={tr("common.search")} value={filter} onChange={event=>search(event.target.value)}/>
      <div className="grid max-h-52 grid-cols-3 gap-2 overflow-auto">
        {available?.map(asset=><button key={asset.id} className="flex min-w-0 items-center gap-2 rounded border p-2 text-xs hover:bg-sky-50"
          onClick={()=>attach(asset.id)} title={tr("images.attach")+": "+asset.name}>
          <AssetImage api={api} asset={asset} className="size-12 object-contain"/><span className="truncate">{asset.name}</span>
        </button>)}
      </div>
      <div className="flex justify-end gap-2"><button className={button} onClick={close}>{tr("common.cancel")}</button>
        <button className={button} onClick={()=>void commit()}>{tr("common.save")}</button></div>
    </fieldset>
  </dialog>;
}

function CropControls({value, set, children}:{value:Crop;set:(crop:Crop)=>void;children:React.ReactNode}) {
  const {left,top,right,bottom}=value;
  return <div className="mt-2 grid grid-cols-2 gap-3 text-xs">
    <div className="grid place-items-center bg-slate-100">
      <div style={{clipPath:`inset(${top*100}% ${(1-right)*100}% ${(1-bottom)*100}% ${left*100}%)`}}>{children}</div>
    </div>
    <div>{(["left","top","right","bottom"] as const).map(key=><label key={key} className="flex justify-between gap-2">
      {tr(`images.${key}`)}<input type="range" min={key==="bottom"?top+.01:key==="right"?left+.01:0}
        max={key==="left"?right-.01:key==="top"?bottom-.01:1} step=".01" value={value[key]}
        onChange={event=>set({...value,[key]:Number(event.target.value)})}/>
    </label>)}
    <button className="icon-button" title={tr("images.reset")} onClick={()=>set(fullCrop)}><RotateCcw size={15}/></button></div>
  </div>;
}
