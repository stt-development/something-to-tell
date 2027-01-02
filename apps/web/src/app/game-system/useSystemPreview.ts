import { useEffect, useState } from "react";
import { createRuntimeTransport } from "../../runtime/transport";

/** Debounce edits and never display a previous expression's result, even during a slow response. */
export function useSystemPreview<T>(kind: "formulas" | "skills" | "resources" | "checks" | "actors", body: string | null) {
  const [reply, setReply] = useState<{ body: string; data?: T }>();
  useEffect(() => {
    if (!body) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void createRuntimeTransport().requestJson<T>(`/game-systems/${kind}/preview`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body, signal: controller.signal
      }).then(data => {
        if (!controller.signal.aborted) setReply({ body, data });
      }).catch(() => {
        if (!controller.signal.aborted) setReply({ body });
      });
    }, 220);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [body, kind]);
  return reply?.body === body ? reply : undefined;
}
