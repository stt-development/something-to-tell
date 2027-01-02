import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { flowNodeToRuntimePayload, runtimeNodeToFlowNode } from "../../runtime/projections";
import type { StoryFlowSnapshot } from "../../story-flow/contracts";
import { encounterCopy, type Template } from "../../campaign/encounter";
import { EncounterFields } from "./EncounterFields";

afterEach(cleanup);

const base = {id:"gate",type:"Event",title:"Gate",body:"",summary:"",metadata:{},
  project_id:"keep",status:"canon",created_at:"",updated_at:""};

it("saves canonical participants and only the outgoing routes of the edited Event", () => {
  const flow = {flow:{name:"Main"},transitions:[
    {id:"win",source_node_id:"gate",label:"Advance"},
    {id:"other",source_node_id:"exit",label:"Leave"}
  ]} as unknown as StoryFlowSnapshot;
  const actor = runtimeNodeToFlowNode({...base,id:"lyra",type:"Character",title:"Lyra"});
  let saved:Template|undefined;
  function Form() {
    const [value,set] = useState<Template>();
    return <EncounterFields id="gate" nodes={[actor]} flows={[flow]} value={value}
      change={v => { saved=v;set(v); }}/>;
  }
  render(<Form/>);
  fireEvent.click(screen.getByLabelText(encounterCopy().title));
  fireEvent.click(screen.getByLabelText("Lyra"));
  fireEvent.change(screen.getByLabelText(/Advance/),{target:{value:"negotiation"}});
  expect(screen.queryByLabelText(/Leave/)).toBeNull();
  expect(saved).toEqual({mode:"combat",participants:["lyra"],outcomes:{win:"negotiation"}});
  const node = runtimeNodeToFlowNode({...base,metadata:{stt_encounter:saved}});
  expect(flowNodeToRuntimePayload("keep",node).metadata.stt_encounter).toEqual(saved);
  node.data.encounter = undefined;
  expect(flowNodeToRuntimePayload("keep",node).metadata).not.toHaveProperty("stt_encounter");
});
