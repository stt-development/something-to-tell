import { fireEvent, render, screen } from "@testing-library/react";
import { Pencil } from "lucide-react";
import { expect, it, vi } from "vitest";
import { AuthoringMenu, menuPosition } from "./AuthoringMenu";

it("keeps a menu opened at the bottom right inside the viewport", () => {
  const { innerWidth: x, innerHeight: y } = window;
  expect(menuPosition({ x, y }, 240, 280)).toEqual({ left: x - 248, top: y - 288 });
});

it("skips unavailable commands and dismisses without executing on Escape", () => {
  const close = vi.fn(), run = vi.fn();
  render(<AuthoringMenu point={{ x: 10, y: 10 }} close={close} commands={
    ["first", "disabled", "last"].map(label => ({ label, run, disabled: label === "disabled", icon: Pencil }))
  } />);
  fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowDown" });
  expect(screen.getByText("last")).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
  expect(close).toHaveBeenCalledOnce();
  expect(run).not.toHaveBeenCalled();
});
