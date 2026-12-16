import { useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { tr } from "../../localization/i18n";
import { createPortal } from "react-dom";
import { ChevronRight, Pencil, type LucideIcon } from "lucide-react";

type Command = { label: string; icon: LucideIcon; run: () => void; disabled?: boolean };
export type MenuPoint = { x: number; y: number; position?: { x: number; y: number }; owner?: string; drop?: boolean; choosing?: boolean };

/** The viewport, not a zoomed React Flow node, owns menu bounds. */
export function menuPosition(point: MenuPoint, width: number, height: number) {
  return { left: Math.max(8, Math.min(point.x, window.innerWidth - width - 8)),
    top: Math.max(8, Math.min(point.y, window.innerHeight - height - 8)) };
}

export function useAuthoringMenu(capture: (point: MenuPoint) => MenuPoint["position"]) {
  const [point, setPoint] = useState<MenuPoint | null>(null);
  function context(event: MouseEvent) {
    const target = event.target as Element;
    if (target.closest("input,textarea,select,[contenteditable=true]")) return;
    if (!target.closest(".react-flow__pane,.react-flow__node,.react-flow__edge")) return;
    event.preventDefault();
    event.stopPropagation();
    const owner = target.closest<HTMLElement>("[data-map-owner]")?.dataset.mapOwner
      ?? target.closest<HTMLElement>(".react-flow__node,.react-flow__edge")?.dataset.id;
    const point = { x: event.clientX, y: event.clientY, owner };
    setPoint({ ...point, position: capture(point) });
  }
  return { point, setPoint, context };
}

export function AuthoringMenu({ point, commands, close }: {
  point: MenuPoint; commands: Command[]; close: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const dismiss = useRef(close);
  dismiss.current = close;
  useLayoutEffect(() => {
    const el = ref.current!;
    const place = () => {
      const { left, top } = menuPosition(point, el.offsetWidth, el.offsetHeight);
      el.style.left = left + "px";
      el.style.top = top + "px";
    };
    place();
    el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
    const outside = (e: Event) => { if (!el.contains(e.target as Node)) dismiss.current(); };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      window.removeEventListener("resize", place);
    };
  }, [point]);
  return createPortal(<div ref={ref} role="menu"
    className="fixed z-[200] max-h-[calc(100dvh-16px)] w-60 max-w-[95vw] overflow-auto rounded-md border bg-white p-1 text-slate-800 shadow-lg"
    onContextMenu={e => e.preventDefault()} onKeyDown={e => {
      e.stopPropagation();
      if (e.key === "Escape") close();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(index + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
      }
    }}>
    {commands.map(({ icon: Icon, label, run, disabled }, i) => <button type="button" role="menuitem" key={i}
      className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm [overflow-wrap:anywhere] hover:bg-slate-100 focus-visible:bg-teal-50 disabled:opacity-40"
      disabled={disabled} onClick={() => { close(); run(); }}><Icon size={16} className="shrink-0"/>{label}</button>)}
  </div>, document.body);
}

/** Reuse visible row commands and confirmations. Nested answers must never
 * inherit destructive parent actions. Keep native menus inside inputs. */
export function useRowMenu() {
  const [menu, setMenu] = useState<{ point: MenuPoint; commands: Command[] } | null>(null);
  function open(event: MouseEvent) {
    const target = event.target as Element;
    if (target.closest("input,textarea,select,[contenteditable=true]")) return;
    const row = target.closest<HTMLElement>("[data-canon-owner-id]");
    if (!row?.closest(".authoring-body")) return;
    const owns = (el: Element) => el.closest("[data-canon-owner-id]") === row;
    const field = Array.from(row.querySelectorAll<HTMLElement>("textarea,input[type=text],input:not([type])")).find(owns);
    const commands: Command[] = field ? [{ label: tr("common.edit"), icon: Pencil, run: () => field.focus() }] : [];
    for (const button of Array.from(row.querySelectorAll("button"))) {
      if (!owns(button) || !button.getClientRects().length) continue;
      const label = button.title || button.getAttribute("aria-label") || button.textContent?.trim();
      if (label) commands.push({ label, icon: ChevronRight, disabled: button.disabled, run: () => button.click() });
    }
    if (!commands.length) return;
    event.preventDefault();
    event.stopPropagation();
    setMenu({ point: { x: event.clientX, y: event.clientY }, commands });
  }
  return { open, content: menu && <AuthoringMenu {...menu} close={() => setMenu(null)} /> };
}
