import { afterEach, expect, it, vi } from "vitest";
import type { Asset,ImageClient } from "../../runtime/imageClient";
import { ThumbnailPool } from "./thumbnailPool";

const asset=(id:string)=>({id,content:{sha256:id}} as Asset);
afterEach(()=>vi.unstubAllGlobals());

it("coalesces requests, caps active requests, and cancels queued or obsolete work",()=>{
  const readImage=vi.fn(()=>new Promise<Blob>(()=>{}));
  const api={readImage} as unknown as ImageClient;
  const pool=new ThumbnailPool();
  const off=Array.from({length:10},(_,i)=>pool.watch(api,asset(String(i)),undefined,vi.fn()));
  const release=pool.watch(api,asset("0"),undefined,vi.fn());
  expect(readImage).toHaveBeenCalledTimes(4);
  off.forEach(stop=>stop());
  const signals=(readImage.mock.calls as unknown as [string,boolean,AbortSignal][]).map(c=>c[2]);
  expect(signals.map(s=>s.aborted)).toEqual([false,true,true,true]);
  release();
  expect(signals[0]?.aborted).toBe(true);
});

it("limits concurrent decoders and evicts old object URLs by decoded size",async()=>{
  let active=0,peak=0;
  const pool=new ThumbnailPool(8,async()=>{
    peak=Math.max(peak,++active);
    await new Promise(resolve=>setTimeout(resolve,1));
    active--;
    return 4;
  });
  const api={readImage:async()=>new Blob()} as unknown as ImageClient;
  const revokeObjectURL=vi.fn();
  vi.stubGlobal("URL",{createObjectURL:()=> "blob:test",revokeObjectURL});
  const off=Array.from({length:5},(_,i)=>pool.watch(api,asset(String(i)),undefined,vi.fn()));
  await vi.waitFor(()=>expect(revokeObjectURL).toHaveBeenCalledTimes(3));
  expect(peak).toBe(2);
  expect(pool.bytes).toBe(8);
  off.forEach(stop=>stop());
  expect(pool.bytes).toBe(0);
});
