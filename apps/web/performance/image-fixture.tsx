import React from "react";
import { createRoot } from "react-dom/client";
import { ReactFlow, ReactFlowProvider, type Node, type ReactFlowInstance } from "@xyflow/react";
import { NARRATIVE_NODE_TYPES } from "../src/app/graph/GraphCanvasParts";
import type { NarrativeNodeRenderData } from "../src/app/workspaceShared";
import { WorkspaceImages } from "../src/app/images/WorkspaceImages";
import { poolFor } from "../src/app/images/thumbnailPool";
import { fullCrop } from "../src/app/images/galleryModel";
import type { ImageClient } from "../src/runtime/imageClient";
import "@xyflow/react/dist/style.css";
import "../src/styles.css";

// Measure the browser layer independently of storage and network speed.
export async function run(count:number,trace:boolean){
  const nodes:Node<NarrativeNodeRenderData>[]=Array.from({length:1000},(_,i)=>({
    id:String(i),type:"narrative",position:{x:i%40*310,y:Math.floor(i/40)*200},width:260,height:156,
    data:{kind:"Event",title:"Event "+i,label:"Event "+i,summary:"Chapter "+i,tags:[]}
  }));
  const canvas=document.createElement("canvas");
  canvas.width=canvas.height=192;
  const ctx=canvas.getContext("2d")!;
  const images:Blob[]=[];
  for(let i=0;i<count;i++){
    ctx.fillStyle="hsl("+i+" 60% 48%)";ctx.fillRect(0,0,192,192);
    ctx.fillStyle="white";ctx.fillText(String(i),50,50);
    images.push(await new Promise<Blob>(resolve=>canvas.toBlob(b=>resolve(b!),"image/png")));
  }
  const assets=images.map((_,i)=>({id:String(i),name:String(i),content:{sha256:String(i)}}));
  const bindings=count?nodes.map((n,i)=>({node_id:n.id,asset_id:String(i%count),primary:true,crop:fullCrop,order:0})):[];
  let reads=0,originals=0,peak=0;
  const api={loadImages:async()=>({library:{assets,bindings}}),readImage:async(id:string,original:boolean)=>{
    if(original)originals++;
    reads++;
    return images[Number(id)];
  }} as unknown as ImageClient;
  const host=document.createElement("div");host.style.cssText="position:absolute;inset:0";document.body.append(host);
  const start=performance.now();
  let instance:ReactFlowInstance<Node<NarrativeNodeRenderData>>|undefined;
  createRoot(host).render(<WorkspaceImages api={api} session="fixture"><ReactFlowProvider>
    <ReactFlow nodes={nodes} nodeTypes={NARRATIVE_NODE_TYPES} onlyRenderVisibleElements onInit={v=>{instance=v;}}/>
  </ReactFlowProvider></WorkspaceImages>);
  const frame=()=>new Promise<number>(resolve=>requestAnimationFrame(resolve));
  while(!instance||!host.querySelector(".narrative-node-title-text"))await frame();
  const ready=await frame()-start;
  const samples:number[]=[];
  if(trace){
    let last=await frame();
    const begin=last;
    while(last-begin<30000){
      const t=(last-begin)/30000;
      const zoom=.8+.25*Math.cos(4*Math.PI*t);
      void instance.setViewport({x:-10500*t*zoom,y:-4000*t*zoom,zoom});
      const now=await frame();
      samples.push(now-last);last=now;
      peak=Math.max(peak,poolFor(api).bytes);
    }
  }
  return {ready,peak,reads,originals,p95:samples.sort((a,b)=>a-b)[Math.floor(samples.length*.95)]};
}
