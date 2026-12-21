import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Asset, Binding, Catalog, ImageClient } from "../../runtime/imageClient";
import { Thumbnail } from "./ImageViewer";

type Group = { asset:Asset; binding:Binding; assets:Asset[] };
const key=(node:string,stage?:string|null)=>JSON.stringify([node,stage??null]);

/** One pass per catalog, not a scan through every assignment for every card. */
export function imageIndex({assets,bindings}:Catalog["library"]){
  const byId=new Map(assets.map(a=>[a.id,a]));
  const groups=new Map<string,Group>();
  for(const binding of bindings){
    const asset=byId.get(binding.asset_id);
    if(binding.primary && asset) groups.set(key(binding.node_id,binding.stage_id),{asset,binding,assets:[]});
  }
  for(const binding of [...bindings].sort((a,b)=>a.order-b.order)){
    const asset=byId.get(binding.asset_id);
    if(asset)groups.get(key(binding.node_id,binding.stage_id))?.assets.push(asset);
  }
  return groups;
}

type State={session:string;api:ImageClient;groups:Map<string,Group>};
const Context=createContext<State|null>(null);

export function WorkspaceImages({api,session,revision,children}:{
  api:ImageClient; session:string|null;revision?:number;children:ReactNode;
}){
  const [state,set]=useState<State|null>(null);
  useEffect(()=>{
    if(!session || !api.loadImages){set(null);return;}
    let active=true;
    api.loadImages().then(({library})=>{
      if(active)set({api,session,groups:imageIndex(library)});
    }).catch(()=>{if(active)set(null);});
    return ()=>{active=false;};
  },[api,session,revision]);
  return <Context.Provider value={state?.session===session?state:null}>{children}</Context.Provider>;
}

export function useOwnerGallery(node:string,stage?:string){
  return useContext(Context)?.groups.get(key(node,stage));
}

export function OwnerImage({node,stage,alternates,uncropped,className="size-7 shrink-0"}:{
  node:string; stage?:string; alternates?:string[];uncropped?:boolean;className?:string;
}){
  const state=useContext(Context);
  if(!state)return null;
  let group=state.groups.get(key(node,stage));
  for(const id of alternates??[]){
    if(group)break;
    group=state.groups.get(key(id));
  }
  return group?<Thumbnail api={state.api} {...group} binding={uncropped?undefined:group.binding} className={className}/>:null;
}
