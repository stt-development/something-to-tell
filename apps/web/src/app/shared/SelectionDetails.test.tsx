import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SelectionDetails, SelectionLayout } from "./SelectionDetails";

function Example({ second = true }) {
  return <SelectionLayout>
    <SelectionDetails name="Line"><input aria-label="Identifier" /></SelectionDetails>
    {second && <SelectionDetails name="Answer">Effects</SelectionDetails>}
  </SelectionLayout>;
}

describe("authoring details", () => {
  it("lazily opens one owner, retains input and returns focus on Escape", () => {
    render(<Example />);
    expect(screen.queryByLabelText("Identifier")).toBeNull();
    const line = screen.getByRole("button", { name: "Details: Line" });
    fireEvent.click(line);
    expect(screen.getByRole("button", { name: "Close details" })).toHaveFocus();
    fireEvent.change(screen.getByLabelText("Identifier"), { target: { value: "dock" } });
    fireEvent.click(screen.getByRole("button", { name: "Details: Answer" }));
    expect(screen.getByRole("complementary")).toHaveTextContent("Effects");
    fireEvent.click(line);
    const input = screen.getByRole("textbox");
    expect(input).toHaveValue("dock");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(line).toHaveFocus();
  });

  it("opens the targeted effect once and respects dismissal until another target arrives", () => {
    const details = (target: string) => <SelectionLayout>
      <SelectionDetails name="Line">Line effects</SelectionDetails>
      <SelectionDetails name="Answer" reveal={target}>Answer effects</SelectionDetails>
    </SelectionLayout>;
    const view = render(details("first"));
    expect(screen.getByRole("complementary")).toHaveTextContent("Answer effects");
    expect(screen.queryByText("Line effects")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close details" }));
    view.rerender(details("first"));
    expect(screen.queryByRole("complementary")).toBeNull();
    view.rerender(details("second"));
    expect(screen.getByRole("complementary")).toHaveTextContent("Answer effects");
  });

  it("clears the panel when its owner is deleted", () => {
    const view = render(<Example />);
    fireEvent.click(screen.getByRole("button", { name: "Details: Answer" }));
    view.rerender(<Example second={false} />);
    expect(screen.queryByRole("complementary")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Details: Line" }));
    fireEvent.click(screen.getByRole("button", { name: "Close details" }));
    expect(screen.getByRole("button", { name: "Details: Line" })).toHaveFocus();
  });
});
