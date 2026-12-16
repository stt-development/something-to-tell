/** Only the empty start screen may request a handoff. Runtime checks again
 * after acquiring the native close slot, before releasing the owned process. */
let installing = false;
export function isInstallingUpdate() { return installing; }

export async function installFromStart(
  start: HTMLElement, idle: () => boolean, reconnect = () => window.location.reload()
): Promise<"busy" | "failed" | "restarting"> {
  const invoke = window.__TAURI_INTERNALS__?.invoke;
  if (!invoke || installing || !start.isConnected || !idle()
      || document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"]')) return "busy";

  // No await before making Open/Create inert, including keyboard activation.
  installing = true;
  start.inert = true;
  try {
    await invoke("install_update");
    return "restarting";
  } catch (reason) {
    installing = false;
    start.inert = false;
    // Native admission refusals preserve the child. After a failed installer
    // the idle shell needs fresh credentials; native Failed prevents a retry loop.
    if (reason === "unavailable") reconnect();
    return reason === "busy" ? "busy" : "failed";
  }
}
