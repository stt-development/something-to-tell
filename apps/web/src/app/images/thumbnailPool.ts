import type { Asset, Binding, ImageClient } from "../../runtime/imageClient";
import { fullCrop } from "./galleryModel";

type Notify=(url:string|null|undefined)=>void;
type Job={controller:AbortController;listeners:Set<Notify>;url?:string;cost:number;fetch:(signal:AbortSignal)=>Promise<Blob>};
const pools=new WeakMap<ImageClient,ThumbnailPool>();

/** One shared request per digest and crop. Never retain URLs after the last visible consumer. */
export function poolFor(api:ImageClient){
  let pool=pools.get(api);
  if(!pool){pool=new ThumbnailPool();pools.set(api,pool);}
  return pool;
}

async function decode(url:string){
  const image=new Image();
  image.src=url;
  await image.decode();
  return image.naturalWidth*image.naturalHeight*4;
}

export class ThumbnailPool {
  private entries=new Map<string,Job>();
  private queue=new Set<Job>();
  private active=0;
  private decoders=0;
  private waiting:Array<()=>void>=[];
  bytes=0;
  constructor(private budget=64*1024*1024,private measure=decode){}

  watch(api:ImageClient,asset:Asset,binding:Binding|undefined,notify:Notify){
    const c=binding?.crop??fullCrop;
    const key=[asset.content.sha256,c.left,c.top,c.right,c.bottom].join(":");
    let job=this.entries.get(key);
    if(!job){
      job={controller:new AbortController(),listeners:new Set(),cost:0,
        fetch:signal=>api.readImage(asset.id,false,signal,binding)};
      this.entries.set(key,job);
      this.queue.add(job);
    }
    const current=job;
    current.listeners.add(notify);
    if(current.url)notify(current.url);
    this.pump();
    return ()=>{
      current.listeners.delete(notify);
      if(!current.listeners.size && this.entries.get(key)===current)this.release(key,current);
    };
  }

  private release(key:string,job:Job){
    this.entries.delete(key);
    this.queue.delete(job);
    job.controller.abort();
    this.bytes-=job.cost;
    if(job.url)URL.revokeObjectURL(job.url);
  }

  private pump(){
    for(const job of this.queue){
      if(this.active>=4)break;
      this.queue.delete(job);
      this.active++;
      void this.run(job).finally(()=>{this.active--;this.pump();});
    }
  }

  private async run(job:Job){
    const signal=job.controller.signal;
    let url:string|undefined;
    try{
      const blob=await job.fetch(signal);
      if(signal.aborted)return;
      if(this.decoders>=2)await new Promise<void>(resolve=>this.waiting.push(resolve));
      this.decoders++;
      try{
        if(signal.aborted)return;
        url=URL.createObjectURL(blob);
        const cost=await this.measure(url);
        if(signal.aborted)return;
        if(!cost||cost>this.budget)throw Error("thumbnail_size");
        // Evict old decoded entries even if many cards are simultaneously in view.
        for(const [key,old] of this.entries){
          if(this.bytes+cost<=this.budget)break;
          if(old.url){
            this.release(key,old);
            old.listeners.forEach(fn=>fn(undefined));
          }
        }
        job.cost=cost;
        this.bytes+=cost;
        job.url=url;
        job.listeners.forEach(fn=>fn(url));
      }finally{this.decoders--;this.waiting.shift()?.();}
    }catch{
      if(!signal.aborted){
        for(const [key,value] of this.entries)if(value===job)this.release(key,job);
        job.listeners.forEach(fn=>fn(null));
      }
    }finally{
      if(url&&!job.url)URL.revokeObjectURL(url);
    }
  }
}
