import { expect, it } from "vitest";
import { storyStyle } from "./storyStyle";

it("targets only approved fields without guessing Scene from the flow", () => {
  const reply = storyStyle("d","Talk",{kind:"option",elementId:"c",optionId:"a"},"Yes")!;
  expect(reply.placementId).toBeNull();
  expect(reply.target).toEqual({kind:"dialogue_field",node_id:"d",element_id:"c",option_id:"a",field_kind:"option_text"});
  expect(storyStyle("q","Gate",{kind:"branch",stageId:"s",branchId:"b"},"Enter")).toBeNull();
  expect(storyStyle("q","Gate",{kind:"stage",stageId:"s"},"Enter")?.target)
    .toEqual({kind:"quest_field",node_id:"q",stage_id:"s",field_kind:"stage_description"});
});
