import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { tr } from "../localization/i18n";
import { DiceTray } from "./DiceTray";
import { copy } from "./copy";

afterEach(cleanup);

function mount() {
  const send = vi.fn();
  const {container} = render(<DiceTray busy={false} send={send}/>);
  // Native keyboard dismissal is covered separately in Chromium.
  container.querySelector("dialog")!.open = true;
  return send;
}

it("limits quantity and modifier and never sends virtual faces", () => {
  const send = mount();
  const count = screen.getByLabelText(tr("dice.count"));
  const roll = screen.getByText(tr("dice.roll"));
  for (const value of ["0","21","1.5"]) {
    fireEvent.change(count,{target:{value}});
    expect(roll).toBeDisabled();
  }
  fireEvent.change(count,{target:{value:"20"}});
  fireEvent.click(screen.getByText("d100"));
  const bonus = screen.getByLabelText(copy().modifier);
  fireEvent.change(bonus,{target:{value:"2147483647"}});
  expect(roll).toBeDisabled();
  fireEvent.change(bonus,{target:{value:"-1"}});
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(roll);
  expect(send).toHaveBeenCalledWith({source:"virtual",dice:expect.objectContaining({
    count:20,sides:100,bonus:-1,mode:"sum"
  })});
});

it("disadvantage accepts exactly two physical dice and clears them after confirmation", () => {
  const send = mount();
  fireEvent.click(screen.getByText(copy().disadvantage));
  fireEvent.click(screen.getByText(tr("dice.manual")));
  expect(screen.getByLabelText(tr("dice.count"))).toBeDisabled();
  const submit = screen.getByText(tr("dice.calculate"));
  fireEvent.change(screen.getByLabelText(tr("dice.die")+" 1"),{target:{value:"12"}});
  expect(submit).toBeDisabled();
  fireEvent.change(screen.getByLabelText(tr("dice.die")+" 2"),{target:{value:"3"}});
  fireEvent.click(submit);
  expect(send).toHaveBeenCalledWith({source:"manual",faces:[12,3],dice:expect.objectContaining({
    count:2,mode:"lowest"
  })});
  expect(submit).toBeDisabled();
});
