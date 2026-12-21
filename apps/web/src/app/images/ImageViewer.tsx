import { ArrowLeft, ArrowRight, Download, Images, Maximize, Minimize, Scan, X, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tr } from "../../localization/i18n";
import type { Asset, Binding, ImageClient } from "../../runtime/imageClient";
import { AssetImage } from "./AssetImage";

type Props = { api: ImageClient; asset: Asset; assets: Asset[]; manage?:()=>void };

export function Thumbnail({api, asset, assets, binding, className, manage, label}:Props & {binding?:Binding; className:string; label?:string}) {
  const opener=useRef<HTMLButtonElement>(null);
  const [open,show] = useState(false);
  return <>
    <button ref={opener} type="button" aria-label={label} className={"nodrag nopan relative block min-w-0 overflow-hidden rounded hover:bg-slate-100 "+className}
      title={tr("images.view")+": "+asset.name}
      onPointerDown={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}
      onClick={e=>{e.stopPropagation();show(true);}}>
      {/* Keep intrinsic raster dimensions out of the preview's layout calculation. */}
      <span className="absolute inset-0">
        <AssetImage api={api} asset={asset} binding={binding} className="h-full w-full object-contain"/>
      </span>
    </button>
    {open && createPortal(<Viewer manage={manage?()=>{show(false);manage();}:undefined} api={api} asset={asset} assets={assets} close={()=>{show(false);requestAnimationFrame(()=>opener.current?.focus({preventScroll:true}));}}/>,document.body)}
  </>;
}

/** Zoom is in physical image pixels per CSS pixel, with fit recalculated on resize. */
export function fitScale(width:number,height:number,asset:Asset){
  return Math.min(1,width/asset.content.width,height/asset.content.height);
}

function Viewer({api,asset,assets,close,manage}:Props & {close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const viewport=useRef<HTMLDivElement>(null);
  const [current,select]=useState(asset);
  const [full,expand]=useState(false);
  const [fit,resize]=useState(1);
  const [scale,zoom]=useState<number>();
  const [offset,pan]=useState({x:0,y:0});
  const drag=useRef<{x:number;y:number}|undefined>(undefined);
  const index=assets.findIndex(a=>a.id===current.id);
  const factor=scale??fit;
  const reset=(n?:number)=>{zoom(n);pan({x:0,y:0});};
  function go(step:number){
    const target=assets[index+step];
    if(target){select(target);reset();}
  }
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  useEffect(()=>{
    const target=viewport.current!;
    const observer=new ResizeObserver(()=>resize(fitScale(target.clientWidth,target.clientHeight,current)));
    observer.observe(target);
    return ()=>observer.disconnect();
  },[current]);
  function download(){
    const img=viewport.current?.querySelector("img");
    if(!img) return;
    const link=document.createElement("a");
    link.href=img.src;
    link.download=current.name.replace(/\.(jpe?g|png|webp)$/i,"")+"."+current.content.mime.split("/")[1];
    link.click();
  }
  return <dialog ref={dialog} aria-label={tr("images.view")}
    className={"m-auto max-h-none max-w-none bg-white p-0 text-slate-900 backdrop:bg-slate-950/50 "+(full?"h-screen w-screen":"h-[86vh] w-[90vw] rounded-md")}
    onCancel={e=>{e.preventDefault();if(full)expand(false);else close();}}
    onClick={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()}
    onKeyDown={e=>{e.stopPropagation();if(e.key==="ArrowLeft")go(-1);if(e.key==="ArrowRight")go(1);}}>
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center justify-center gap-1 p-2">
        <strong className="mr-auto max-w-64 truncate px-2 text-sm">{current.name}</strong>
        {manage && <button type="button" onClick={manage} title={tr("images.gallery")}
          className="inline-flex h-9 items-center gap-2 rounded-md border border-slate-300 px-3 text-sm font-semibold hover:bg-slate-50">
          <Images size={16}/>{tr("images.images")}
        </button>}
        <button title={tr("images.previous")} className="icon-button" disabled={index<=0} onClick={()=>go(-1)}><ArrowLeft size={16}/></button>
        <button title={tr("images.next")} className="icon-button" disabled={index>=assets.length-1} onClick={()=>go(1)}><ArrowRight size={16}/></button>
        <button title={tr("images.zoomOut")} className="icon-button" onClick={()=>zoom(Math.max(.01,factor/1.5))}><ZoomOut size={16}/></button>
        <button title={tr("images.actual")} className="w-14 text-sm" onClick={()=>reset(1)}>{Math.round(factor*100)}%</button>
        <button title={tr("images.zoomIn")} className="icon-button" onClick={()=>zoom(Math.min(10,factor*1.5))}><ZoomIn size={16}/></button>
        <button title={tr("images.fit")} className="icon-button" onClick={()=>reset()}><Scan size={16}/></button>
        <button title={tr("images.full")} aria-pressed={full} className="icon-button" onClick={()=>expand(!full)}>{full?<Minimize size={16}/>:<Maximize size={16}/>}</button>
        <button title={tr("images.download")} className="icon-button" onClick={download}><Download size={16}/></button>
        <button title={tr("common.closeDialog")} className="icon-button" onClick={close}><X size={16}/></button>
      </header>
      <div ref={viewport} className="flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden bg-slate-100"
        onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);drag.current={x:e.clientX-offset.x,y:e.clientY-offset.y};}}
        onPointerMove={e=>{if(drag.current)pan({x:e.clientX-drag.current.x,y:e.clientY-drag.current.y});}}
        onLostPointerCapture={()=>{drag.current=undefined;}}>
        <div className="shrink-0 cursor-grab active:cursor-grabbing"
          style={{width:current.content.width*factor,height:current.content.height*factor,transform:`translate(${offset.x}px,${offset.y}px)`}}>
          <AssetImage key={current.id} api={api} asset={current} original className="h-full w-full object-contain"/>
        </div>
      </div>
    </div>
  </dialog>;
}
