import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { NarrativeNodeData } from "../../types";
import type { StoryDocumentSection } from "../../story-flow/storyDocument";
import { CopyRow, StoryCopyEditor } from "./StoryCopyEditor";
import { createQuestDocument } from "../../quest/contracts";
import { copyOwner, type CopyField } from "./storyCopy";
import { tr } from "../../localization/i18n";

// jsdom lacks top-layer behavior. Playwright covers real focus and modality.
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value(this: HTMLDialogElement) { this.open = false; } });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
});

function mount(choice?: "prompt" | "option") {
  const data: NarrativeNodeData = { kind: "Dialogue", title: "Gate", label: "Gate", tags: [], summary: "",
    dialogueDocument: { dialogue_version: 1, participants: ["a","b"], entry_element_id: "one",
      elements: [{ id: "one", kind: "line", text: "Wait", speaker_node_id: "a", next_element_id: null }] } };
  if (choice) data.dialogueDocument!.elements = [
    { kind:"choice", id:"one", prompt:"When?", options:["first","second"].map(id =>
      ({id, text:"Now", condition:"flags.permit", next_element_id:null})) }
  ];
  const section = { node: { id: "gate", data }, flowId: "main", callPath: [] } as unknown as StoryDocumentSection;
  const dialogue = vi.fn(async () => true);
  render(<StoryCopyEditor quest={vi.fn()} source={() => data} dialogue={dialogue}>
    <CopyRow field={choice ? {kind:choice,elementId:"one",optionId:"second"} : {kind:"line",elementId:"one"}} section={section}>Wait</CopyRow>
  </StoryCopyEditor>);
  fireEvent.click(screen.getByRole("button"));
  fireEvent.change(screen.getByRole("textbox"), {target:{value:"Proceed"}});
  return { data, dialogue, save: () => fireEvent.click(screen.getByText(tr("authoring.saveText"))) };
}

it("saves text and speaker as one command", async () => {
  const { dialogue, save } = mount();
  fireEvent.change(screen.getByRole("combobox"), {target:{value:"b"}});
  save();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(dialogue).toHaveBeenCalledTimes(1);
  expect(dialogue).toHaveBeenCalledWith("gate", expect.objectContaining({elements:[
    { id:"one", kind:"line", speaker_node_id:"b", text:"Proceed", next_element_id:null }
  ]}));
});

it("retains a stale draft when the source disappeared", () => {
  const { data, dialogue, save } = mount();
  data.dialogueDocument!.elements = [];
  save();
  expect(dialogue).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent(tr("editor.stale"));
  expect(screen.getByRole("textbox")).toHaveValue("Proceed");
});

it("keeps a rejected save available and cancels without a second write", async () => {
  const { dialogue, save } = mount();
  dialogue.mockResolvedValueOnce(false);
  save();
  expect(await screen.findByRole("alert")).toHaveTextContent(tr("editor.saveFailed"));
  expect(screen.getByRole("textbox")).toHaveValue("Proceed");
  fireEvent.click(screen.getByText(tr("common.cancel")));
  expect(dialogue).toHaveBeenCalledTimes(1);
});

it.each(["prompt", "option"] as const)("changes only the addressed %s", async kind => {
  const { dialogue, save } = mount(kind);
  save();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(dialogue).toHaveBeenCalledWith("gate", expect.objectContaining({elements:[
    { id:"one", kind:"choice", prompt:kind === "prompt" ? "Proceed" : "When?", options:[
      {id:"first", text:"Now", condition:"flags.permit", next_element_id:null},
      {id:"second", text:kind === "option" ? "Proceed" : "Now", condition:"flags.permit", next_element_id:null}
    ] }
  ]}));
});

it.each(["objective", "stage", "branch"] as const)("preserves quest logic when changing %s", async kind => {
  const document = createQuestDocument("Gate", "Open");
  document.reward_node_ids = ["key"];
  document.stages[0]!.branches.push({ id:"exit", label:"Enter", condition:"flags.open", target_stage_id:null });
  const data: NarrativeNodeData = { kind:"Quest", title:"Gate", label:"Gate", summary:"", tags:[], questDocument:document };
  const section = {node:{id:"q",data}, flowId:"main", callPath:[]} as unknown as StoryDocumentSection;
  const quest = vi.fn(async () => true);
  const field: CopyField = {kind,stageId:"stage-1",branchId:"exit"};
  render(<StoryCopyEditor source={() => data} dialogue={vi.fn()} quest={quest}>
    <CopyRow section={section} field={field}>Gate</CopyRow>
  </StoryCopyEditor>);
  fireEvent.click(screen.getByRole("button"));
  fireEvent.change(screen.getAllByRole("textbox")[0]!, {target:{value:"Next"}});
  if (kind === "stage") fireEvent.change(screen.getByLabelText(tr("common.description")), {target:{value:""}});
  fireEvent.click(screen.getByText(tr("authoring.saveText")));
  const expected = structuredClone(document);
  if (kind === "stage") Object.assign(expected.stages[0]!, {title:"Next",description:""});
  else if (kind === "branch") expected.stages[0]!.branches[0]!.label = "Next";
  else expected.objective = "Next";
  await waitFor(() => expect(quest).toHaveBeenCalledWith("q",expected));
});

it("addresses nested owners instead of the parent when opening the source editor", () => {
  expect(copyOwner({kind:"option",elementId:"choice",optionId:"reply"})).toBe("reply");
  expect(copyOwner({kind:"branch",stageId:"stage",branchId:"path"})).toBe("path");
  expect(copyOwner({kind:"line",elementId:"turn"})).toBe("turn");
  expect(copyOwner({kind:"objective"})).toBeNull();
});
