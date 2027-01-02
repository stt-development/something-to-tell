import { createContext } from "react";
import { Dices } from "lucide-react";
import { tr } from "../../localization/i18n";
import { checkSummary, resolved, type CheckScope } from "./checkAuthoring";

// No rule subscription per edge for projects without checks.
export const RouteChecks = createContext<Map<string,string> | undefined>(undefined);

/** One read-only label for every occurrence, including stale references. */
export function CheckSummary({scope}:{scope:CheckScope}) {
  if (!scope.saved) return null;
  return <div className="flex min-w-0 max-w-full items-start gap-2 text-xs text-teal-800">
    <Dices className="shrink-0" size={16}/>
    <div className="min-w-0 [overflow-wrap:anywhere]">
      {checkSummary(scope,scope.saved)}
      {!resolved(scope,scope.saved) && <p role="alert" className="text-amber-800">{tr("stepCheck.invalid")}</p>}
    </div>
  </div>;
}
