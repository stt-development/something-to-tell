import { useRowMenu } from "./AuthoringMenu";
import { ListFilter, PanelRightOpen, X } from "lucide-react";
import { createContext, useContext, useEffect, useId, useRef, useState, type Dispatch, type SetStateAction, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { tr } from "../../localization/i18n";

type Panel = {
  host: HTMLDivElement | null;
  selected: string | null;
  select: Dispatch<SetStateAction<string | null>>;
};
const Selection = createContext<Panel | null>(null);

/** Keep the main viewport mounted while the selected owner supplies the side pane. */
export function SelectionLayout({ children }: { children: ReactNode }) {
  const menu = useRowMenu();
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [selected, select] = useState<string | null>(null);
  return <Selection.Provider value={{ host, selected, select }}>
    <div className="relative flex min-h-0 flex-1" onContextMenu={menu.open}>
      {menu.content}
      <div className="min-w-0 flex-1 overflow-auto">
        <div className="mx-auto max-w-screen-2xl p-5">{children}</div>
      </div>
      <div ref={setHost} hidden={!selected}
        className="absolute inset-y-0 right-0 z-10 w-full max-w-[24rem] shrink-0 border-l bg-white shadow-lg xl:static xl:shadow-none" />
    </div>
  </Selection.Provider>;
}

/** Mount expensive owner controls on first use. Hiding them retains unfinished form inputs. */
export function SelectionDetails({ name, children, condition, reveal }: { reveal?: string; name: string; children: ReactNode; condition?: boolean }) {
  const panel = useContext(Selection);
  const id = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [visited, setVisited] = useState(false);
  const open = panel?.selected === id;
  const select = panel?.select;
  // A diagnostic opens its owner once; ordinary rerenders must respect dismissal.
  useEffect(() => {
    if (!reveal || !select) return;
    setVisited(true);
    select(id);
  }, [reveal, select, id]);
  useEffect(() => {
    if (!open) return;
    close.current?.focus({ preventScroll: true });
    // Deleting the selected owner must not leave an empty pane.
    return () => select?.((active) => active === id ? null : active);
  }, [open, select, id]);
  if (!panel) return condition ? null : <>{children}</>;
  function dismiss() {
    select?.(null);
    opener.current?.focus();
  }
  const label = condition ? tr("rules.edit", { name }) : tr("editor.details", { name });
  return <>
    <button type="button" className="icon-button" data-turn-action={condition ? "condition" : "details"} ref={opener} aria-expanded={open}
      aria-label={label} data-tooltip={label} onClick={() => {
        if (open) return dismiss();
        setVisited(true);
        panel.select(id);
      }}>
      {condition ? <ListFilter size={15} /> : <PanelRightOpen size={16} />}
    </button>
    {(condition ? open : visited) && panel.host && createPortal(
      <aside id={id} hidden={!open} aria-label={label} className="h-full overflow-auto break-words p-4"
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.defaultPrevented) {
            event.stopPropagation();
            dismiss();
          }
        }}>
        <div className="mb-4 flex items-center justify-between gap-2">
          <h3 className="min-w-0 truncate text-sm font-semibold">{name}</h3>
          <button type="button" className="icon-button" ref={close} onClick={dismiss}
            aria-label={tr("editor.closeDetails")} data-tooltip={tr("editor.closeDetails")}><X size={16} /></button>
        </div>
        <div className="space-y-4">{children}</div>
      </aside>, panel.host)}
  </>;
}
