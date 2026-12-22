import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { useGraphStore } from "../state/graphStore";
import { loadProjectFixturesForTests, projectFixture } from "../testFixtures/projectFixtures";
import { emptyDraft } from "./EffectEditor";
import { consequence, openSteps, previewCommand, type Step } from "./consequence";
import { ConsequenceBuilder } from "./ConsequenceBuilder";

function setup() {
  loadProjectFixturesForTests();
  const project = "project-aurora";
  const nodes = useGraphStore.getState().graphs[project]!.nodes;
  const flow = projectFixture("aurora").storyFlows[0]!;
  const draft = emptyDraft(nodes);
  const steps: Step[] = [
    {id:"take", draft:{...draft, itemNodeId:"node-sealed-ledger", explanation:"Take the ledger",
      fromHolder:{holder_version:1,kind:"character",node_id:"node-hero"}}},
    {id:"open", draft:{...draft, action:"set_flag", flag:"gate", explanation:"Open gate"}},
    {id:"finish", draft:{...draft, action:"update_quest", questNodeId:"node-smuggler-route",
      questStatus:"completed", explanation:"Finish quest"}}
  ];
  return {source:{project,nodes,state:null,flows:[flow]},flow,steps};
}

it("includes off-route holders and quest documents without persisting project identity",()=>{
  const {source,flow,steps} = setup();
  const {definition,rule} = previewCommand(source,flow,steps);
  expect(definition.flow_snapshot).not.toHaveProperty("invocations");
  expect(definition.canonical_nodes.map(node=>node.id)).toContain("node-hero");
  expect(definition.quest_documents["node-smuggler-route"]).toBeDefined();
  expect(rule.steps[0]).not.toHaveProperty("project_id");
  const reordered = openSteps(rule,"copy").reverse();
  expect(consequence(reordered,"copy").steps).toEqual([...rule.steps].reverse());
});

it("marks a rejected transfer and clears its result after reorder or deletion",async()=>{
  const {source,steps} = setup();
  const previewConsequence = vi.fn().mockResolvedValue({changes:[],problems:[{step_id:"take",code:"stale_item_holder"}]});
  function Editor() {
    const [value,set] = useState(steps);
    return <ConsequenceBuilder source={{...source,api:{previewConsequence}}} steps={value} change={set}/>;
  }
  render(<Editor/>);
  fireEvent.click(screen.getByRole("button",{name:/preview/i}));
  expect((await screen.findByRole("alert")).textContent).toMatch(/holder/);
  fireEvent.click(screen.getAllByRole("button",{name:"Run later"})[0]!);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText("2. Take the ledger")).toBeTruthy();
  fireEvent.click(screen.getAllByRole("button",{name:"Remove"})[1]!);
  expect(screen.queryByText("2. Take the ledger")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:/preview/i}));
  expect(previewConsequence.mock.calls[1]![0].rule.steps.map((step: Step)=>step.id)).toEqual(["open","finish"]);
});
