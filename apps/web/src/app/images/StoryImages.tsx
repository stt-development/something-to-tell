import { Image, ImageOff } from "lucide-react";
import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { tr } from "../../localization/i18n";
import { OwnerImage } from "./WorkspaceImages";

const preference="stt.story.illustrations";
const Visible=createContext(true);

/** Keep the same text DOM (including unsaved editors) and compensate for artwork above it. */
export function StoryImages({children}:{children:ReactNode}){
  const [shown,set]=useState(()=>{try{return localStorage.getItem(preference)!=="off";}catch{return true;}});
  const anchor=useRef<{root:HTMLElement;row:Element;top:number}|null>(null);
  useLayoutEffect(()=>{
    const a=anchor.current;
    if(a)a.root.scrollTop+=a.row.getBoundingClientRect().top-a.top;
    anchor.current=null;
  },[shown]);
  const Icon=shown?Image:ImageOff;
  return <Visible.Provider value={shown}>
    <div className="sticky top-2 z-10 ml-auto mr-2 h-0 w-fit">
      <button type="button" className="icon-button bg-white" aria-pressed={shown} title={tr("images.illustrations")}
        onMouseDown={e=>e.preventDefault()} onClick={e=>{
          const root=e.currentTarget.closest<HTMLElement>(".story-document-workspace");
          if(root){
            const edge=root.getBoundingClientRect().top;
            const row=Array.from(root.querySelectorAll("h3,.story-specialized-step,.story-quest li,form,.story-beat-summary"))
              .find(item=>item.getBoundingClientRect().bottom>edge);
            if(row)anchor.current={root,row,top:row.getBoundingClientRect().top};
          }
          try{localStorage.setItem(preference,shown?"off":"on");}catch{/* Session only. */}
          set(!shown);
        }}><Icon size={16}/></button>
    </div>
    {children}
  </Visible.Provider>;
}

export function StoryImage({node,stage,portrait=false}:{node:string;stage?:string;portrait?:boolean}){
  return useContext(Visible)?<OwnerImage uncropped node={node} stage={stage}
    className={portrait?"float-left mr-2 size-8":"my-2 h-36 w-full"}/>:null;
}
