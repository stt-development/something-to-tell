import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DesktopUpdates } from "./DesktopUpdates";
import { tr } from "../localization/i18n";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete window.__TAURI_INTERNALS__;
  localStorage.removeItem("stt.application.updates");
});

// Simulate the shell's retained status independently from React renders.
function mount(mode: string, result: string, project = false) {
  localStorage.setItem("stt.application.updates", mode);
  let phase = project ? result : "idle";
  vi.stubGlobal("__TAURI__", { event: { listen: async (name: string, handle: () => void) => {
    window.addEventListener(name, handle);
    return () => window.removeEventListener(name, handle);
  } } });
  const invoke = vi.fn(async (command: string, _args?: Record<string, unknown>) => {
    if (command === "check_update") phase = result;
    if (command === "cancel_update") phase = "cancelled";
    return { phase, version: phase === "available" ? "0.2.2" : undefined };
  });
  window.__TAURI_INTERNALS__ = { invoke };
  render(<main><DesktopUpdates blocked={false} hasProject={() => project}/></main>);
  return invoke;
}

it.each(["current", "offline", "invalid", "failed"] as const)(
  "keeps the background result %s inside the closed update menu",
  async (phase) => {
    const invoke = mount("automatic", phase);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("check_update", {download:true}));
    await waitFor(() => expect(invoke.mock.calls.filter(([cmd]) => cmd === "update_status")).toHaveLength(2));
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  },
);

it("manual checks are explicit and offline startup stays usable", async () => {
  const invoke = mount("manual", "offline");
  expect(invoke).not.toHaveBeenCalledWith("check_update", expect.anything());
  act(() => { window.dispatchEvent(new Event("check-for-updates")); });
  await screen.findByText(tr("updates.offline"));
  expect(invoke).toHaveBeenCalledWith("check_update", { download: false });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "notify" } });
  expect(localStorage.getItem("stt.application.updates")).toBe("notify");
});

it("notify does not download without an explicit request", async () => {
  const invoke = mount("unknown", "available");
  fireEvent.click(await screen.findByText(tr("updates.notes")));
  expect(invoke).toHaveBeenCalledWith("open_release_notes", { version: "0.2.2" });
  expect(screen.getByRole("combobox")).toHaveValue("notify");
  expect(invoke).not.toHaveBeenCalledWith("check_update", { download: true });
  fireEvent.click(await screen.findByText(tr("updates.download")));
  expect(invoke).toHaveBeenCalledWith("check_update", { download: false });
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("check_update", { download: true }));
});

it("respects saved automatic mode and lets the author cancel a transfer", async () => {
  const invoke = mount("automatic", "downloading");
  await screen.findByRole("progressbar");
  expect(invoke).toHaveBeenCalledWith("check_update", { download: true });
  fireEvent.click(screen.getByText(tr("common.cancel")));
  await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  expect(invoke).not.toHaveBeenCalledWith("install_update");
});

it("never offers a restart while editing a project", async () => {
  const invoke = mount("automatic", "ready", true);
  await screen.findByText(tr("updates.project"));
  expect(screen.queryByText(tr("updates.install"))).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith("install_update");
});
