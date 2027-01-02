import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GenerateImage } from "./GenerateImage";

// Playwright covers native modality. Here we exercise provider failures and teardown.
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value(this: HTMLDialogElement) { this.open = false; } });
  vi.stubGlobal("URL", { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
});

function start(generateImage: ReturnType<typeof vi.fn>) {
  const accept = vi.fn();
  render(<GenerateImage api={{generateImage}} accept={accept} button=""/>);
  fireEvent.click(screen.getByText("Generate"));
  const modal = within(screen.getByRole("dialog"));
  fireEvent.change(modal.getByRole("textbox"), {target: {value: "Portrait"}});
  fireEvent.click(modal.getByText("Generate"));
  return {modal, accept};
}

it("retains the last good image and prompt on failure until explicitly accepted", async () => {
  const first = new File(["portrait"], "portrait.png");
  const generate = vi.fn().mockResolvedValueOnce(first).mockRejectedValueOnce(new Error("private details"));
  const {modal, accept} = start(generate);
  await modal.findByRole("img");
  fireEvent.change(modal.getByRole("textbox"), {target: {value: "Red scarf"}});
  fireEvent.click(modal.getByText("Apply changes"));
  expect(await modal.findByRole("alert")).not.toHaveTextContent("private details");
  expect(modal.getByRole("textbox")).toHaveValue("Red scarf");
  expect(generate.mock.calls[1]![1]).toBe(first);
  expect(accept).not.toHaveBeenCalled();
  fireEvent.click(modal.getByText("Use image"));
  expect(accept).toHaveBeenCalledWith(first);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:preview");
});

it("aborts pending preview reads on cancel without importing", () => {
  const generate = vi.fn(() => new Promise<File>(() => {}));
  const {modal, accept} = start(generate);
  fireEvent.click(modal.getByText("Cancel"));
  expect(vi.mocked(generate).mock.calls[0]).toEqual(["Portrait", undefined, expect.objectContaining({aborted: true})]);
  expect(accept).not.toHaveBeenCalled();
});
