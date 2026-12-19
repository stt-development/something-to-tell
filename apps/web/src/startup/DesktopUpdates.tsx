/** Native menu and notification for packaged desktops. The native flight outlives this view. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, ExternalLink, RefreshCw, RotateCw, X } from "lucide-react";
import { tr } from "../localization/i18n";
import { installFromStart } from "../runtime/updateHandoff";

type Mode = "automatic" | "notify" | "manual";
type Status = {
  phase: "idle" | "checking" | "available" | "downloading" | "ready" | "current"
    | "installing" | "cancelled" | "invalid" | "offline" | "failed" | "busy";
  version?: string;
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
    return saved === "manual" || saved === "automatic" ? saved : "notify";
  } catch { return "notify"; }
}

export function DesktopUpdates({ blocked, hasProject }: { blocked: boolean; hasProject: () => boolean }) {
  const { i18n } = useTranslation();
  const project = hasProject();
  const [linkFailed, setLinkFailed] = useState(false);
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
  const automatic = mode === "automatic" && phase === "ready" && !later && !blocked && !project;
  const idle = useRef(false);
  useLayoutEffect(() => {
    idle.current = !blocked;
    return () => { idle.current = false; };
  }, [blocked]);

  // A native command may arrive during a download. Reveal the existing flight
  // instead of starting another or replacing an already verified package.
  const currentPhase = useRef(phase);
  currentPhase.current = phase;
  useEffect(() => {
    const native = (window as Window & { __TAURI__?: { event: {
      listen: (name: string, handler: () => void) => Promise<() => void>
    } } }).__TAURI__;
    if (!native?.event || !invoke) return;
    let disposed = false;
    const subscription = native.event.listen("check-for-updates", () => {
      if (disposed) return;
      setExpanded(true);
      if (!["checking", "downloading", "ready", "installing"].includes(currentPhase.current ?? "")) {
        setRequest({ download: false });
      }
    });
    void subscription.then(() => {
      if (disposed) return;
      return invoke("update_menu_locale", { russian: i18n.language.startsWith("ru") });
    }).catch(() => undefined);
    return () => { disposed = true; void subscription.then(stop => stop()).catch(() => undefined); };
  }, [invoke, i18n.language]);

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
        if (initial && !project && value.phase === "idle" && readMode() !== "manual") {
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
  }, [invoke, request, project]);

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
  if (!attention && !expanded) return null;
  const showLink = Boolean(status.version) || ["invalid", "failed", "offline"].includes(phase);
  return <div ref={root} className="fixed bottom-5 right-5 z-50 w-96 max-w-[calc(100vw-2.5rem)] text-sm text-slate-700">
    <section aria-label={tr("updates.title")} className="max-h-[70vh] overflow-y-auto rounded-lg border border-slate-200 bg-white p-4 text-left shadow-lg">
      <button type="button" className="float-right rounded p-1 hover:bg-slate-100" aria-label={tr("common.close")}
        data-tooltip={tr("common.close")} onClick={postpone}><X size={16}/></button>
      <div role="status" className="flex flex-wrap items-center justify-between gap-2 font-semibold">
        <span>{tr(`updates.${phase}`)} {status.version}</span>
        {automatic && <span>{tr("updates.countdown", { seconds: remaining })}</span>}
      </div>
      {phase === "downloading" && <progress className="mt-2 h-2 w-full" aria-label={tr("updates.downloading")}
        max={status.total || undefined} value={status.total ? status.received : undefined}/>}
      {showLink && <button type="button" className="mt-2 inline-flex items-center gap-1 text-sky-700 hover:underline"
        onClick={() => void invoke?.("open_release_notes", { version: status.version ?? null }).catch(() => setLinkFailed(true))}>
        {tr("updates.notes")}<ExternalLink size={14} aria-hidden />
      </button>}
      {showLink && linkFailed && <p className="select-text break-all text-xs">
        https://github.com/stt-development/something-to-tell/releases/{status.version ? `tag/v${status.version}` : "latest"}
      </p>}
      {project && phase === "ready" && <p className="mt-2">{tr("updates.project")}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {!project && phase === "ready" && <button type="button" className={button} onClick={() => void install()}>
          <RotateCw size={15}/>{tr("updates.install")}</button>}
        {phase === "available" && <button type="button" className={button} onClick={() => check(true)}>
          <Download size={15}/>{tr("updates.download")}</button>}
        {busy && <button type="button" className={button} onClick={() => void invoke?.("cancel_update")}>{tr("common.cancel")}</button>}
        {attention && <button type="button" className={button} onClick={postpone}>{tr("updates.later")}</button>}
        {!busy && phase !== "available" && phase !== "ready" && phase !== "installing" &&
          <button type="button" className={button} onClick={() => check(false)}><RefreshCw size={14}/>{tr("updates.check")}</button>}
      </div>
      <label className="mt-3 flex flex-wrap items-center gap-2">
        {tr("updates.mode")}
        <select className={button} value={mode} onChange={event => {
          const next = event.target.value as Mode;
          setMode(next);
          try { localStorage.setItem(preference, next); } catch { /* session only */ }
        }}>
          {(["automatic","notify","manual"] as const).map(item =>
            <option key={item} value={item}>{tr(`updates.${item}`)}</option>)}
        </select>
      </label>
    </section>
  </div>;
}
