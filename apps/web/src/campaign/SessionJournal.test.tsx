import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Table } from "../runtime/campaignClient";
import { copy } from "./copy";
import { HistoryButtons, SessionJournal } from "./SessionJournal";

afterEach(cleanup);

// Revision zero is a valid target. A null cursor means the stack is empty.
it("enables the first recorded action and blocks concurrent corrections", () => {
  const game = {undo:0,redo:null} as Table;
  const correct = vi.fn();
  const view = render(<HistoryButtons game={game} disabled={false} correct={correct}/>);
  const undo = screen.getByRole("button",{name:/#1$/});
  const redo = screen.getByRole("button",{name:/Redo|Повторить/});
  fireEvent.click(redo);
  fireEvent.click(undo);
  view.rerender(<HistoryButtons game={game} disabled correct={correct}/>);
  fireEvent.click(undo);
  expect(correct.mock.calls).toEqual([["undo"]]);
});

it("recaps the selected meeting in order without cancelled actions or corrections", () => {
  const game = {meeting:{number:2},log:[
    {index:0,meeting:1,scene:"Gate",action:"Arrive"},
    {index:1,meeting:1,scene:"Gate",action:"Retreat",cancelled:true},
    {index:2,meeting:1,scene:"Road",correction:"undo",target:1},
    {index:3,meeting:1,scene:"Gate",action:"Pay"},
    {index:4,meeting:2,scene:"Inn",action:"Rest"}
  ]} as unknown as Table;
  const {container} = render(<SessionJournal game={game}/>);
  expect(screen.getByText("Retreat")).toBeTruthy();
  fireEvent.click(screen.getByRole("button"));
  expect(screen.queryByText("Arrive")).toBeNull();
  fireEvent.change(screen.getByLabelText(copy().session),{target:{value:"1"}});
  expect(Array.from(container.querySelectorAll("section p"),p => p.textContent)).toEqual(["Arrive","Pay"]);
  expect(screen.queryByText("Road")).toBeNull();
});
