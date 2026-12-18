import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DesktopUpdates } from "./DesktopUpdates";
import { tr } from "../localization/i18n";

afterEach(() => {
  cleanup();
  delete window.__TAURI_INTERNALS__;
  localStorage.removeItem("stt.application.updates");
});

// Simulate the shell's retained status independently from React renders.
function mount(mode: string, result: string) {
  localStorage.setItem("stt.application.updates", mode);
  let phase = "idle";
  const invoke = vi.fn(async (command: string, _args?: Record<string, unknown>) => {
    if (command === "check_update") phase = result;
    if (command === "cancel_update") phase = "cancelled";
    return { phase };
  });
  window.__TAURI_INTERNALS__ = { invoke };
  render(<main><DesktopUpdates blocked={false} hasProject={() => false}/></main>);
  return invoke;
}

it.each(["current", "offline", "invalid", "failed"] as const)(
  "keeps the background result %s inside the closed update menu",
  async (phase) => {
    const invoke = mount("automatic", phase);
    const menu = await screen.findByRole("button", { name: tr("updates.title") });
    expect(menu).toHaveTextContent(/^$/);
    expect(menu.parentElement).toHaveAttribute("data-tooltip", tr("updates.title"));
    // Wait for the poll after check_update, not just the initial idle read.
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(menu);
    expect(await screen.findByText(tr(`updates.${phase}`))).toBeVisible();
    fireEvent.click(menu);
    expect(screen.queryByRole("status")).toBeNull();
  },
);

it("manual checks are explicit and offline startup stays usable", async () => {
  const invoke = mount("manual", "offline");
  fireEvent.click(await screen.findByRole("button", { name: tr("updates.title") }));
  expect(invoke).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText(tr("updates.check")));
  await screen.findByText(tr("updates.offline"));
  expect(invoke).toHaveBeenCalledWith("check_update", { download: false });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "notify" } });
  expect(localStorage.getItem("stt.application.updates")).toBe("notify");
});

it("notify does not download without an explicit request", async () => {
  const invoke = mount("notify", "available");
  fireEvent.click(await screen.findByText(tr("updates.download")));
  expect(invoke).toHaveBeenCalledWith("check_update", { download: false });
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("check_update", { download: true }));
});

it("defaults to automatic and lets the author cancel a transfer", async () => {
  const invoke = mount("unknown", "downloading");
  await screen.findByRole("progressbar");
  expect(invoke).toHaveBeenCalledWith("check_update", { download: true });
  fireEvent.click(screen.getByText(tr("common.cancel")));
  await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  expect(invoke).not.toHaveBeenCalledWith("install_update");
});
