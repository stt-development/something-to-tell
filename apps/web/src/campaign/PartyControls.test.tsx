import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { Table } from "../runtime/campaignClient";
import { holderLabel, PartySummary } from "./PartyControls";
import { partyCopy } from "./partyCopy";

afterEach(cleanup);

// Minimal frozen projection; the review must never look up the live graph.
const game = {
  members:[{id:"bard",name:"Lyra",resources:[{id:"xp",name:{en:"Experience",ru:"Опыт"}}]}],
  npcs:[{id:"ghost",name:"Edric",resources:[]}],places:[{id:"gate",kind:"location",name:"Gate"}],
  items:[{id:"ring",name:"Signet"}]
} as unknown as Table;

it("uses authored names for every holder and labels equipment separately", () => {
  expect(holderLabel(game,{kind:"character",node_id:"ghost",equipped:true})).toBe("Edric · "+partyCopy().equipped);
  expect(holderLabel(game,{kind:"location",node_id:"gate"})).toBe("Gate");
  expect(holderLabel(game,{kind:"party"})).toBe(partyCopy().party);
  expect(holderLabel(game,{kind:"unowned"})).toBe(partyCopy().unowned);
});

it("reviews a custom reward with the server's actual before and after values", () => {
  render(<PartySummary game={game} event={{meeting:2, before:90, after:100,
    edit:{kind:"resource",actor_id:"bard",resource_id:"xp",action:{operation:"increase",amount:50}}}}/>);
  expect(screen.getByText(/Lyra · (Experience|Опыт)/)).toBeVisible();
  expect(screen.getByText("100").parentElement).toHaveTextContent("90 → 100");
});
