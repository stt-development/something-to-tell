import { StoryImage } from "./StoryImages";
import { EditorThumbnail, ImageSource } from "./Gallery";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Asset, ImageClient } from "../../runtime/imageClient";
import { OwnerImage, WorkspaceImages } from "./WorkspaceImages";
import { fullCrop } from "./galleryModel";

it("uses the primary for each owner, resolves a speaker and never fetches originals on mount",async()=>{
  const reveal:Array<()=>void>=[];
  vi.stubGlobal("IntersectionObserver",class {
    constructor(callback:(entries:{isIntersecting:boolean}[])=>void){reveal.push(()=>callback([{isIntersecting:true}]));}
    observe(){}
    disconnect(){}
  });
  const assets=["portrait","alternate","stage"].map(name=>({id:name,name,content:{sha256:name}} as Asset));
  const bindings=assets.map(({id},index)=>({node_id:"hero",asset_id:id,order:index,primary:index!==1,
    stage_id:index===2?"stage":null,role:"portrait",crop:fullCrop}));
  const readImage=vi.fn().mockRejectedValue(new Error("missing"));
  const api={loadImages:async()=>({library:{assets,bindings}}),readImage} as unknown as ImageClient;
  render(<WorkspaceImages api={api} session="s">
    <OwnerImage node="dialogue" alternates={["unknown","hero"]}/>
    <OwnerImage node="hero" stage="stage"/>
    <OwnerImage node="unknown"/>
  </WorkspaceImages>);
  expect(await screen.findByTitle("View image: portrait")).toBeTruthy();
  expect(screen.getByTitle("View image: stage")).toBeTruthy();
  expect(readImage).not.toHaveBeenCalled();
  reveal.forEach(show=>show());
  vi.unstubAllGlobals();
  expect(readImage.mock.calls.map(([id,original])=>[id,original])).toEqual([["portrait",false],["stage",false]]);
});

it("keeps the editor crop separate from the full Story preview and reserves an empty square",async()=>{
  const binding={node_id:"hero",asset_id:"art",order:0,primary:true,stage_id:null,role:"portrait",crop:{...fullCrop,left:.3}};
  const assets=[{id:"art",name:"Portrait",content:{sha256:"digest"}}];
  const readImage=vi.fn().mockRejectedValue(new Error("offline"));
  const api={loadImages:async()=>({library:{assets,bindings:[binding]}}),readImage} as unknown as ImageClient;
  vi.stubGlobal("IntersectionObserver",undefined);
  try{
    render(<WorkspaceImages api={api} session="test"><ImageSource.Provider value={api}>
      <EditorThumbnail kind="Character" node="hero" title="Mara"/>
      <EditorThumbnail kind="Quest" node="quest" title="Gate"/>
      <StoryImage node="hero"/>
    </ImageSource.Provider></WorkspaceImages>);
    await screen.findAllByTitle("View image: Portrait");
    expect(screen.getByRole("button",{name:"Images: Gate"}).querySelector("svg")).toBeTruthy();
    expect(readImage.mock.calls.map(args=>args[3])).toEqual([binding,undefined]);
  }finally{vi.unstubAllGlobals();}
});
