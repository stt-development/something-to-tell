import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RuleAtStep, RuleAuthoringSource, type RuleReview } from "./RuleAtStep";

const reply = {owner_version:1,owner_kind:"dialogue_option",context_node_id:"gate",owner_id:"pass"} as const;
const route = {owner_version:1,owner_kind:"flow_transition",owner_id:"dock"} as const;
const review: RuleReview = {
  revision:4,flowName:"Main",allowsGuard:true,
  definitions:[{id:"permit",name:"Access",kind:"Condition",usages:["Main / Dock","Side / Reply"]}],
  slots:[{kind:"Condition",id:"use",definitionId:"permit"}]
};
const click = (name:string)=>fireEvent.click(screen.getByRole("button",{name}));

it("keeps authoring off without the parity-gated provider",()=>{
  expect(render(<RuleAtStep flowId="main" owner={route}/>).container.childElementCount).toBe(0);
});

it("reviews all owners but detaches only the scoped reply on confirmation",()=>{
  const perform = vi.fn().mockResolvedValue(undefined);
  const api = {perform, inspect:()=>review};
  const panel = (owner:typeof route|typeof reply)=><RuleAuthoringSource.Provider value={api}>
    <RuleAtStep flowId="main" owner={owner}/>
  </RuleAuthoringSource.Provider>;
  const view = render(panel(route));
  click("Edit shared rule");
  const prompt = screen.getByText("Changes will affect these steps:").parentElement!;
  expect(within(prompt).getByText("Side / Reply")).toBeTruthy();
  expect(within(prompt).getByText("Main / Dock")).toBeTruthy();
  click("Cancel");
  click("Make rule independent");
  view.rerender(panel(reply));
  expect(screen.queryByRole("button",{name:"Accept"})).toBeNull();
  expect(perform).not.toHaveBeenCalled();
  click("Make rule independent");
  click("Accept");
  expect(perform).toHaveBeenCalledTimes(1);
  expect(perform).toHaveBeenCalledWith({flowId:"main",owner:reply},4,{type:"detach",bindingId:"use"});
});

it("selects by ID and keeps unsupported guards unavailable",()=>{
  const perform = vi.fn().mockResolvedValue(undefined);
  const panel = (allowsGuard:boolean)=><RuleAuthoringSource.Provider value={{perform,
    inspect:()=>({...review,allowsGuard,slots:[]})}}>
    <RuleAtStep flowId="main" owner={route}/>
  </RuleAuthoringSource.Provider>;
  const view = render(panel(false));
  expect(screen.getByText(/supports consequences only/)).toBeTruthy();
  expect(screen.queryByLabelText("Condition for this step")).toBeNull();
  view.rerender(panel(true));
  fireEvent.change(screen.getByLabelText("Condition for this step"),{target:{value:"permit"}});
  click("Link rule");
  expect(perform).not.toHaveBeenCalled();
  click("Accept");
  expect(perform).toHaveBeenCalledWith({flowId:"main",owner:route},4,{type:"link",definitionId:"permit"});
});
