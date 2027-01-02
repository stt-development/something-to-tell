import type { ProjectSettings } from "@something-to-tell/contracts/project-manifest";
import { BookOpen, Dice5, Info } from "lucide-react";
import { useId, useState } from "react";
import { tr } from "../../localization/i18n";
import { GameSystemLauncher } from "./GameSystemBuilder";
import type { ProjectTabletop } from "@something-to-tell/contracts/game-system";

/** Keep all tabletop-only controls behind one gate, including in existing projects. */
export function ProjectModeFields({ settings, onChange, assigned, assign }: {
  assigned?: ProjectTabletop;
  assign(value: ProjectTabletop): void;
  settings: ProjectSettings;
  onChange(settings: ProjectSettings): void;
}) {
  const mode = settings.project_mode ?? "narrative";
  const [help, setHelp] = useState<ProjectSettings["project_mode"]>();
  const helpId = useId();
  return <div className="space-y-3">
    <div role="group" aria-label={tr("builder.mode")}
      onKeyDown={event => {
        if (help && event.key === "Escape") {
          event.stopPropagation();
          setHelp(undefined);
        }
      }}
      className="grid grid-cols-2 gap-1 rounded-md border border-slate-200 bg-slate-100 p-1">
      {(["narrative", "tabletop"] as const).map(value => {
        const Icon = value === "narrative" ? BookOpen : Dice5;
        const label = tr(`builder.${value}`);
        const hint = tr("builder.modeInfo", { mode: label });
        return <div key={value} className={`relative flex rounded ${mode === value ? "bg-white text-slate-950 shadow-sm" : "text-slate-600"}`}>
          <button type="button" aria-pressed={mode === value}
            disabled={!!assigned && value === "narrative"}
            title={assigned && value === "narrative" ? tr("tabletop_mode_required") : undefined}
            className="inline-flex min-h-9 w-full items-center justify-center gap-2 rounded pl-1 pr-9 text-sm font-semibold hover:text-slate-900 disabled:opacity-50 sm:pl-9"
            onClick={() => { setHelp(undefined); onChange({ ...settings, project_mode: value }); }}>
            <Icon size={16} aria-hidden="true" />{label}
          </button>
          <button type="button" aria-label={hint} title={hint} aria-expanded={help === value}
            aria-controls={help === value ? helpId : undefined}
            className="absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded text-slate-500 hover:text-sky-700 aria-expanded:text-sky-700"
            onClick={() => setHelp(help === value ? undefined : value)}>
            <Info size={16} aria-hidden="true" />
          </button>
        </div>;
      })}
      {/* Inline help stays readable inside the scrolling form even near a window edge. */}
      {help && <p id={helpId} role="status" className="col-span-2 px-3 py-2 text-sm leading-5 text-slate-700">
        <strong>{tr(`builder.${help}`)}. </strong>{tr(`builder.${help}Info`)}
      </p>}
    </div>
    {/* Switching back before submitting should not throw away a kept draft. */}
    <div hidden={mode !== "tabletop"}>
      <GameSystemLauncher locale={settings.content_locale} assigned={assigned} assign={assign} />
    </div>
  </div>;
}
