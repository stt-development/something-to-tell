import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CampaignClient, Table } from "../runtime/campaignClient";
import { blockedRoutes, Improvisation } from "./Improvisation";
import { improvCopy } from "./improvCopy";

// Playwright exercises native modality. Here we only need the dialog lifecycle.
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable:true, value(this:HTMLDialogElement){this.open=true;} });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable:true, value(this:HTMLDialogElement){this.open=false;} });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLDialogElement.prototype,"showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype,"close");
});

it("limits overrides to the blocked routes at the active dialogue or scene", () => {
  const dialogue = {complete:false, options:[{eligible:true},{eligible:false,option_id:"ask",text:"Ask"}]};
  const game = {step:{dialogue, choices:[{eligible:true},{eligible:false,transition_id:"go",label:"Go"}]}} as unknown as Table;
  expect(blockedRoutes(game)).toEqual([{id:"ask",name:"Ask"}]);
  dialogue.complete = true;
  expect(blockedRoutes(game)).toEqual([{id:"go",name:"Go"}]);
  expect(blockedRoutes({...game,status:"ended"})).toEqual([]);
});

it("reads archived secrets only on demand and drops them on close", async () => {
  const privateNotes = vi.fn(async () => [{text:"Hidden passage",time:"2026-12-30",meeting:1,scene:"Gate"}]);
  const game = {id:"run",archived:true} as Table;
  const t = improvCopy();
  render(<Improvisation game={game} api={{privateNotes} as unknown as CampaignClient} busy={false} send={vi.fn()}/>);
  expect(privateNotes).not.toHaveBeenCalled();
  expect(screen.queryByText(t.title)).toBeNull();
  fireEvent.click(screen.getByText(t.notes));
  await screen.findByText("Hidden passage");
  expect(privateNotes).toHaveBeenCalledWith("run");
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(screen.getByLabelText(t.close));
  expect(screen.queryByText("Hidden passage")).toBeNull();
});
