import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { CheckOffer } from "./contracts";
import { CheckPrompt, CheckResult } from "./CheckPrompt";

const actor={id:"lyra",name:"Lyra",modifier:4,target:15};
const offer:CheckOffer={token:"visit",actors:[actor],select_actor:false,name:"Persuasion",comparison:">=",
  count:2,sides:20,mode:"highest",manual:false,bonus:1};
const click=(name:string)=>fireEvent.click(screen.getByRole("button",{name}));

it("skips the prompt entirely for deterministic checks",()=>{
  const submit=vi.fn();
  render(<CheckPrompt offer={{...offer,count:0}} label="Cross" disabled={false} submit={submit}/>);
  click("Cross");
  expect(submit).toHaveBeenCalledWith({token:"visit",actor_id:"lyra"});
  expect(screen.queryByText("Roll dice")).toBeNull();
});

it("requires a party selection and never invents physical faces for virtual-only checks",()=>{
  const submit=vi.fn();
  render(<CheckPrompt offer={{...offer,select_actor:true}} label="Cross" disabled={false} submit={submit}/>);
  click("Cross");
  expect(screen.queryByText("Manual")).toBeNull();
  click("Roll dice");
  expect(submit).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("combobox"),{target:{value:"lyra"}});
  click("Roll dice");
  expect(submit).toHaveBeenCalledWith({token:"visit",actor_id:"lyra",source:"virtual"});
});

it("requires every physical face in range and reports the recorded outcome without recalculating it",()=>{
  const submit=vi.fn();
  render(<CheckPrompt offer={{...offer,manual:true}} label="Ask" disabled={false} submit={submit}/>);
  click("Ask");
  click("Manual");
  for (const [i,v] of ["1","21"].entries()) fireEvent.change(screen.getByLabelText("Die "+(i+1)),{target:{value:v}});
  click("Calculate");
  expect(submit).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Die 2"),{target:{value:"11"}});
  click("Calculate");
  expect(submit).toHaveBeenCalledWith({token:"visit",actor_id:"lyra",source:"manual",faces:[1,11]});
  render(<CheckResult report={{actor,name:"Persuasion",comparison:">=",destination:"Bridge",
    outcome:{success:false,total:16,overridden:true,roll:{source:"manual",dice_id:"die",bonus:1,
      faces:[1,11],kept_indices:[1],kept:[11],total:12}},changes:[{name:"Health",before:8,after:6}]}}/>);
  const text=screen.getByLabelText("Check result").textContent;
  expect(text).toContain("Failure");
  expect(text).toContain("Kept: 11");
  expect(text).toContain("Health: 8 → 6");
});

it("opens from the check details without submitting or toggling from form controls",()=>{
  const submit=vi.fn();
  render(<CheckPrompt offer={{...offer,manual:true}} label="Cross" disabled={false} submit={submit}/>);
  const summary=screen.getByRole("button",{name:"Cross"});
  fireEvent.click(screen.getByText(/Persuasion/));
  expect(summary.getAttribute("aria-expanded")).toBe("true");
  click("Manual");
  fireEvent.click(screen.getByLabelText("Die 1"));
  click("Cancel");
  expect(summary.getAttribute("aria-expanded")).toBe("false");
  expect(submit).not.toHaveBeenCalled();
});
