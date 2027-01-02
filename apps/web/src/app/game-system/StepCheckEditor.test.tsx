import type { ProjectTabletop, CheckBinding } from "@something-to-tell/contracts/game-system";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { StoryFlowSnapshot } from "../../story-flow/contracts";
import type { NarrativeNodeData } from "../../types";
import { checkAuthoring, checkSummary } from "./checkAuthoring";
import { StepCheckEditor } from "./StepCheckEditor";
import { RuleAuthoringSource } from "../shared/RuleAtStep";
import { StoryRules } from "../story/StoryRules";
import { ruleAuthoring } from "../shared/ruleAuthoring";

const name=(en:string)=>({en,ru:en});
const rules={language:"en",system:{definitions:[
  {kind:"check",id:"ask",name:name("Persuasion"),comparison:">=",target:"caller",dice_id:"die"},
  {kind:"check",id:"resist",name:name("Resist"),comparison:"<=",target:{kind:"field",field_id:"hp"}},
  {kind:"resource",id:"hp",name:name("Health")},
  {kind:"skill",id:"speech",name:name("Speaking")}
]}} as unknown as ProjectTabletop;
const nodes=new Map(Object.entries({
  hero:{kind:"Character",title:"Lyra"}, ring:{kind:"Item",title:"Signet"},
  quest:{kind:"Quest",title:"Quest",questDocument:{stages:[{id:"start",branches:[{id:"path"}]}]}},
  talk:{kind:"Dialogue",title:"Knight",dialogueDocument:{elements:[{kind:"line",id:"reply",text:"Pass."}]}},
  gate:{kind:"Event",title:"Open gate"}
})) as unknown as Map<string,NarrativeNodeData>;
const flows=[{flow:{id:"main",name:"Main"},nodes:[{node_id:"talk"},{node_id:"gate"}],transitions:[
  {id:"open",kind:"branch",metadata:{}},{id:"automatic",kind:"next",metadata:{}},
  {id:"default",is_default:true,kind:"branch",metadata:{}},
  {id:"route",source_node_id:"quest",target_node_id:"gate",kind:"branch",
    metadata:{quest_branch_id:"path",quest_stage_id:"start"}}
]}] as unknown as StoryFlowSnapshot[];
const route={flowId:"main",owner:{owner_kind:"flow_transition",owner_id:"open",owner_version:1}} as const;
const click=(name:string)=>fireEvent.click(screen.getByRole("button",{name}));
const pick=(name:string,value:string)=>fireEvent.change(screen.getByRole("combobox",{name}),{target:{value}});

it("limits outcomes to deliberate owners and canonical continuations",()=>{
  const inspect=checkAuthoring(rules,nodes,flows,[],vi.fn());
  for(const id of ["default","automatic","route"])
    expect(inspect({...route,owner:{...route.owner,owner_id:id}})).toBeUndefined();
  expect([...inspect(route)!.destinations.keys()]).toEqual(["talk","gate"]);
  const option=inspect({...route,owner:{owner_version:1,owner_kind:"dialogue_option",context_node_id:"talk",owner_id:"a"}});
  expect([...option!.destinations.keys()]).toEqual(["reply"]);
  const quest=inspect({...route,owner:{owner_version:1,owner_kind:"quest_branch",context_node_id:"quest",owner_id:"path"}});
  expect([...quest!.destinations.keys()]).toEqual(["route"]);
});

it("cancels without changes and saves an intrinsic check with equipment and writable resources only",async()=>{
  const commit=vi.fn().mockResolvedValue(undefined);
  render(<StepCheckEditor scope={checkAuthoring(rules,nodes,flows,[],commit)(route)!}/>);
  click("Add check");
  pick("Checks","ask");
  expect(screen.getByLabelText("Target")).toBeTruthy();
  click("Cancel");
  expect(commit).not.toHaveBeenCalled();
  click("Add check");
  pick("Checks","resist");
  expect(screen.queryByLabelText("Target")).toBeNull();
  expect(screen.getByText("Target: <= [Health]")).toBeTruthy();
  pick("Success","gate");
  click("Requirement");
  pick("Requirement","item");
  pick("Action","equipped");
  fireEvent.click(screen.getAllByRole("button",{name:"Resource"})[1]!);
  expect(screen.getByRole("combobox",{name:"Resource"}).textContent).toBe("Health");
  click("Save");
  await waitFor(()=>expect(commit).toHaveBeenCalledTimes(1));
  expect(commit.mock.calls[0]![0]).toMatchObject({check_id:"resist",target:null,actor_id:null,
    requires:[{kind:"item",item_id:"ring",custody:"equipped"}],success:{id:"gate"},
    failure:{kind:"end",effects:[{resource_id:"hp",operation:"increase",amount:1}]}});
});

it("uses one summary in Story and on both canvases, and can unlink a broken reference",async()=>{
  const saved:CheckBinding={version:1,flow_id:"main",owner_kind:"flow_transition",owner_id:"open",
    actor_id:"hero",check_id:"ask",target:15,requires:[],success:{kind:"node",id:"missing",effects:[]},
    failure:{kind:"end",effects:[]}};
  const edit=vi.fn().mockResolvedValue({bindings:[]});
  const publishChecks=vi.fn();
  const api=ruleAuthoring({project:"p",revision:2,flows,nodes:Array.from(nodes,([id,data])=>({id,data,position:{x:0,y:0}})),
    edit,bindings:[],publish:vi.fn(),checks:[saved],tabletop:rules,publishChecks});
  const scope=api.inspect(route)!.check!;
  const summary=checkSummary(scope,saved);
  expect(api.routeChecks?.get("open")).toBe(summary);
  const view=render(<RuleAuthoringSource.Provider value={api}><StoryRules {...route}/></RuleAuthoringSource.Provider>);
  expect(view.container.textContent).toContain(summary);
  expect(screen.getByRole("alert")).toBeTruthy();
  view.rerender(<StepCheckEditor scope={scope}/>);
  click("Remove check");
  await waitFor(()=>expect(publishChecks).toHaveBeenCalledWith([]));
  expect(edit).toHaveBeenCalledWith("p",{action:"removeCheck",revision:2,binding:saved});
});
