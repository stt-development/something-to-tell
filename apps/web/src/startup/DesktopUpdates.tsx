/** Mounted only on the packaged start screen. The native flight outlives this view. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, RefreshCw, RotateCw } from "lucide-react";
import { tr } from "../localization/i18n";
import { installFromStart } from "../runtime/updateHandoff";

type Mode = "automatic" | "notify" | "manual";
type Status = {
  phase: "idle" | "checking" | "available" | "downloading" | "ready" | "current"
    | "installing" | "cancelled" | "invalid" | "offline" | "failed" | "busy";
  version?: string;
  notes?: string;
  received?: number;
  total?: number;
};

const preference = "stt.application.updates";
const seconds = 15;
const button = "inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-semibold hover:bg-slate-100";
// Never persist deferral or the downloaded package to a project.
let deferred = false;
function readMode(): Mode {
  try {
    const saved = localStorage.getItem(preference);
    return saved === "manual" || saved === "notify" ? saved : "automatic";
  } catch { return "automatic"; }
}

export function DesktopUpdates({ blocked, hasProject }: { blocked: boolean; hasProject: () => boolean }) {
  useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState(readMode);
  const [status, setStatus] = useState<Status>();
  const [request, setRequest] = useState<{download:boolean}>();
  const [expanded, setExpanded] = useState(false);
  const [later, setLater] = useState(deferred);
  const [remaining, setRemaining] = useState(seconds);
  const invoke = window.__TAURI_INTERNALS__?.invoke;
  const phase = status?.phase;
  const busy = phase === "checking" || phase === "downloading";
  const automatic = mode === "automatic" && phase === "ready" && !later && !blocked;
  const idle = useRef(false);
  useLayoutEffect(() => {
    idle.current = !blocked;
    return () => { idle.current = false; };
  }, [blocked]);

  // Read once on return from a project. Poll only while native work is running.
  useEffect(() => {
    if (!invoke) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    let pending = false;
    function start(download:boolean) {
      pending = true;
      setStatus({ phase:"checking" });
      void invoke!("check_update", { download }).then(() => {
        pending = false;
      }).catch(() => {
        if (disposed) return;
        disposed = true;
        clearTimeout(timer);
        setStatus({phase:"offline"});
      });
    }
    async function read(initial:boolean) {
      try {
        const value = await invoke!("update_status") as Status | {phase:"disabled"} | null;
        if (disposed || !value || value.phase === "disabled") return;
        if (initial && value.phase === "idle" && readMode() !== "manual") {
          start(readMode() === "automatic");
        } else if (!pending || value.phase === "checking" || value.phase === "downloading") {
          setStatus(value);
        }
        if (pending || value.phase === "checking" || value.phase === "downloading") {
          timer = setTimeout(() => void read(false), 350);
        }
      } catch { if (!disposed && (pending || request)) setStatus({ phase: "offline" }); }
    }
    if (request) start(request.download);
    void read(!request);
    return () => { disposed = true; clearTimeout(timer); };
  }, [invoke, request]);

  function check(download: boolean) {
    // Keep the result visible for an explicit check or download.
    setExpanded(true);
    setRequest({download});
  }

  function postpone() {
    deferred = true;
    setLater(true);
    setExpanded(false);
  }

  async function install() {
    const main = root.current?.closest("main");
    if (!main || !idle.current || hasProject()) return;
    postpone();
    setStatus({phase: "installing"});
    const result = await installFromStart(main, () => idle.current && !hasProject());
    if (result !== "restarting") {
      setStatus({phase: result});
      setExpanded(true);
    }
  }

  useEffect(() => {
    setRemaining(seconds);
    if (!automatic) return;
    const timer = setInterval(() => setRemaining(previous => Math.max(0, previous - 1)), 1000);
    return () => clearInterval(timer);
  }, [automatic]);
  useEffect(() => {
    if (automatic && !remaining && !deferred) void install();
  }, [automatic, remaining]);

  if (!status || !phase || blocked) return null;
  // Background checks only interrupt the start screen for a newer release.
  const attention = !later && ["available", "ready", "downloading"].includes(phase);
  return <div ref={root} className="contents text-sm text-slate-700">
    <span className="tooltip-wrapper" data-tooltip={tr("updates.title")}>
      <button type="button" className="inline-flex size-[46px] items-center justify-center rounded-md border border-slate-300 bg-white hover:bg-slate-50 hover:text-slate-950"
        aria-label={tr("updates.title")} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <RefreshCw size={18} aria-hidden />
      </button>
    </span>
    {(attention || expanded) && <section className="max-h-56 min-w-0 basis-full overflow-y-auto rounded-md border border-slate-200 bg-white p-3 text-left">
      <div role="status" className="flex flex-wrap items-center justify-between gap-2 font-semibold">
        <span>{tr(`updates.${phase}`)} {status.version}</span>
        {automatic && <span>{tr("updates.countdown", { seconds: remaining })}</span>}
      </div>
      {phase === "downloading" && <progress className="mt-2 h-2 w-full" aria-label={tr("updates.downloading")}
        max={status.total || undefined} value={status.total ? status.received : undefined}/>}
      {["invalid","failed","offline"].includes(phase) && <p className="mt-2 select-text break-all text-xs">
        https://github.com/stt-development/something-to-tell/releases/latest
      </p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {phase === "ready" && <button type="button" className={button} onClick={() => void install()}>
          <RotateCw size={15}/>{tr("updates.install")}</button>}
        {phase === "available" && <button type="button" className={button} onClick={() => check(true)}>
          <Download size={15}/>{tr("updates.download")}</button>}
        {busy && <button type="button" className={button} onClick={() => void invoke?.("cancel_update")}>{tr("common.cancel")}</button>}
        {attention && <button type="button" className={button} onClick={postpone}>{tr("updates.later")}</button>}
        {expanded && !busy && phase !== "ready" && phase !== "installing" &&
          <button type="button" className={button} onClick={() => check(mode === "automatic")}>{tr("updates.check")}</button>}
      </div>
      {expanded && <label className="mt-3 flex flex-wrap items-center gap-2">
        {tr("updates.mode")}
        <select className={button} value={mode} onChange={event => {
          const next = event.target.value as Mode;
          setMode(next);
          try { localStorage.setItem(preference, next); } catch { /* session only */ }
        }}>
          {(["automatic","notify","manual"] as const).map(item =>
            <option key={item} value={item}>{tr(`updates.${item}`)}</option>)}
        </select>
      </label>}
      {status.notes && <details className="mt-2"><summary className="cursor-pointer">{tr("updates.notes")}</summary>
        <p className="whitespace-pre-wrap break-words">{status.notes}</p></details>}
    </section>}
  </div>;
}
