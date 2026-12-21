import type { PlaybackSession } from "../../playback/contracts";
import { OwnerImage } from "./WorkspaceImages";

type Placement={id:string;parentId?:string;data:{kind:string;canonicalNodeId?:string}};

/** Resolve from the current placement first. Never carry a remembered scene across restart/back. */
export function slideOwners(nodes:Placement[],session:Pick<PlaybackSession,"current_node_id"|"trace">){
  const byId=new Map(nodes.map(n=>[n.id,n]));
  for(const node of nodes){
    const id=node.data.canonicalNodeId;
    if(id&&!byId.has(id))byId.set(id,node);
  }
  let scene:string|undefined, location:string|undefined;
  const seen=new Set<string>();
  for(const id of [session.current_node_id,...session.trace.map(t=>t.node_id).reverse()]){
    let node=id?byId.get(id):undefined;
    while(node&&!seen.has(node.id)){
      seen.add(node.id);
      if(node.data.kind==="Scene")scene??=node.data.canonicalNodeId??node.id;
      if(node.data.kind==="Location")location??=node.data.canonicalNodeId??node.id;
      node=node.parentId?byId.get(node.parentId):undefined;
    }
    if(scene||location)break;
  }
  return {scene,location};
}

export function PlaybackImages({nodes,session}:{nodes:Placement[];session:PlaybackSession}){
  const {scene,location}=slideOwners(nodes,session);
  const event=session.step?.node_kind==="Event"?session.step.node_id:null;
  return <div className="flex flex-wrap gap-2 empty:hidden">
    {(scene||location)&&<OwnerImage node={scene??location!} alternates={location?[location]:[]} className="h-32 min-w-32 flex-1"/>}
    {event&&<OwnerImage node={event} className="h-32 min-w-32 flex-1"/>}
  </div>;
}

export function transferredItem(path:string){
  return /^items\.(.+)\.holder$/.exec(path)?.[1];
}
