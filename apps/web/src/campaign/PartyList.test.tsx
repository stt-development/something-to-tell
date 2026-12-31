import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PartyList } from "./PartyList";
import { copy } from "./copy";

afterEach(cleanup);

function open(removable: boolean) {
  const submit = vi.fn();
  const party = {id:"run", name:"Rangers", scene:"Bridge", revision:9, archived:false, removable,
    meeting:{number:3, id:"meeting", ended:false}};
  render(<PartyList parties={[party]} busy={false} resume={vi.fn()} submit={submit}/>);
  fireEvent.click(screen.getByRole("button",{name:copy().manage + ": Rangers"}));
  return submit;
}

it("returns to the selected meeting, not the current one, only after confirmation", () => {
  const submit = open(true);
  fireEvent.click(screen.getByText(copy().rewind));
  fireEvent.change(screen.getByRole("combobox"),{target:{value:"2"}});
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:copy().rewind}));
  expect(submit).toHaveBeenCalledWith({path:"/run/manage",data:{action:"rewind",number:2,expected_revision:9}});
});

it("offers archive but not removal on restricted databases", () => {
  const submit = open(false);
  expect(screen.queryByText(copy().delete)).toBeNull();
  expect(screen.getByText(copy().restricted)).toBeVisible();
  fireEvent.click(screen.getByText(copy().archive));
  expect(submit).toHaveBeenCalledWith({path:"/run/manage",data:{action:"archive",expected_revision:9}});
});
