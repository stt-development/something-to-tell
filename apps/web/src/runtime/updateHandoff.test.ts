import { afterEach, expect, it, vi } from "vitest";
import { installFromStart, isInstallingUpdate } from "./updateHandoff";

afterEach(() => { delete window.__TAURI_INTERNALS__; document.body.replaceChildren(); });

it("cannot install from a detached, busy or dialog-covered start screen", async () => {
  const start = document.createElement("main");
  const invoke = vi.fn();
  window.__TAURI_INTERNALS__ = { invoke };
  await installFromStart(start, () => true);
  document.body.append(start);
  await installFromStart(start, () => false);
  start.innerHTML = "<dialog open></dialog>";
  await installFromStart(start, () => true);
  expect(invoke).not.toHaveBeenCalled();
});

it("reserves Open synchronously, releases on refusal, reconnects only after failed handoff", async () => {
  const start = document.createElement("main");
  document.body.append(start);
  const reconnect = vi.fn();
  const invoke = vi.fn().mockRejectedValueOnce("busy").mockRejectedValueOnce("unavailable");
  window.__TAURI_INTERNALS__ = { invoke };
  const first = installFromStart(start, () => true, reconnect);
  expect(isInstallingUpdate()).toBe(true);
  expect(start.inert).toBe(true);
  expect(await installFromStart(start, () => true, reconnect)).toBe("busy");
  expect(await first).toBe("busy");
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(start.inert).toBe(false);
  expect(reconnect).not.toHaveBeenCalled();
  expect(await installFromStart(start, () => true, reconnect)).toBe("failed");
  expect(reconnect).toHaveBeenCalledOnce();
});
