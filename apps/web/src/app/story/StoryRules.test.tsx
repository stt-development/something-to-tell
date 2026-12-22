import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RuleAuthoringSource, type RuleReview } from "../shared/RuleAtStep";
import { StoryRules } from "./StoryRules";

it("keeps the shared requirement and independent outcomes at their own occurrences",()=>{
  const perform = vi.fn();
  const owner = {owner_version:1,owner_kind:"dialogue_option",context_node_id:"gate",owner_id:"show"} as const;
  const inspect = ({flowId}:{flowId:string}):RuleReview=>({
    revision:1,flowName:flowId,allowsGuard:true,
    definitions:[{id:"rule",name:"Permission",kind:"Condition",usages:["Main"],rule:{
      version:1,kind:"Condition",expression:"flags.permit",clause_ids:["permit"]
    }}],
    slots:flowId==="main" ? [{kind:"Condition",id:"a",definitionId:"rule"}] : [{
      id:"b",kind:"Consequence",local:{version:1,kind:"Consequence",steps:["Take key","Open gate"].map((explanation,i)=>({
        id:String(i),effect_version:1,operation:"set_flag",payload:{flag:"flag"+i},repeat_policy:"once",explanation
      }))}
    }]
  });
  const original = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype,"showModal");
  Object.defineProperty(HTMLDialogElement.prototype,"showModal",{configurable:true,value(this:HTMLDialogElement){this.open=true;}});
  try {
    render(<RuleAuthoringSource.Provider value={{inspect,perform}}>
      <StoryRules flowId="main" owner={owner}/><StoryRules flowId="side" owner={owner}/>
    </RuleAuthoringSource.Provider>);
    expect(screen.getAllByRole("button",{name:"View rule: Permission"})).toHaveLength(1);
    fireEvent.click(screen.getByRole("button",{name:/View rule: Independent/}));
    expect(screen.getAllByRole("listitem").map(row=>row.textContent)).toEqual(["Take key","Open gate"]);
    expect(perform).not.toHaveBeenCalled();
  } finally {
    if(original) Object.defineProperty(HTMLDialogElement.prototype,"showModal",original);
    else Reflect.deleteProperty(HTMLDialogElement.prototype,"showModal");
  }
});
