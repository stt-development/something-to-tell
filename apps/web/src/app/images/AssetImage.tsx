import { useRef } from "react";
import { poolFor } from "./thumbnailPool";
import { VIEWPORT_ENTRY_OVERSCAN_CSS_PX } from "../graph/viewportEligibility";
import { useEffect, useState } from "react";
import { ImageOff } from "lucide-react";
import { tr } from "../../localization/i18n";
import type { Asset, Binding, ImageClient } from "../../runtime/imageClient";

/** Session-scoped object URLs never reveal project paths or survive unmount. */
export function AssetImage({ api, asset, binding, original = false, className }: {
  api: ImageClient; asset: Asset; binding?: Binding; original?: boolean; className?: string;
}) {
  const ref=useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState<string | null>();
  useEffect(() => {
    setUrl(undefined);
    if(!original){
      const start=()=>poolFor(api).watch(api,asset,binding,setUrl);
      if(typeof IntersectionObserver==="undefined" || !ref.current)return start();
      let stop:(()=>void)|undefined;
      const observer=new IntersectionObserver(([entry])=>{
        if(entry?.isIntersecting)stop??=start();
        else {stop?.();stop=undefined;setUrl(undefined);}
      },{rootMargin:VIEWPORT_ENTRY_OVERSCAN_CSS_PX+"px"});
      observer.observe(ref.current);
      return ()=>{observer.disconnect();stop?.();};
    }
    const controller = new AbortController();
    let objectUrl: string | undefined;
    api.readImage(asset.id, original, controller.signal, binding).then(blob => {
      if (!controller.signal.aborted) {
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      }
    }).catch(() => { if (!controller.signal.aborted) setUrl(null); });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [api, asset.id, asset.content.sha256, binding, original]);
  return <span ref={ref} className={"grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center "+(className??"")}>
    {url===null ? <span role="img" aria-label={tr("images.missing")} title={tr("images.missing")}><ImageOff size={20} /></span>
    : url ? <img draggable={false} src={url} alt={asset.name} className={"min-h-0 min-w-0 "+(className??"")} onError={() => setUrl(null)} />
    : <span aria-busy="true"/>}
  </span>;
}
