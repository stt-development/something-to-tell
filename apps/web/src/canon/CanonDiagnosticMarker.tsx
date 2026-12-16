import type { NarrativeEffectOwnerRef } from "@something-to-tell/contracts/narrative-state";
import type { CanonIssueProjection, CanonOwnerRef } from "@something-to-tell/contracts/canon-check";
import { ShieldAlert } from "lucide-react";
import { localizeRuntimeText, tr } from "../localization/i18n";
import { CanonIssueInlineDetail } from "./CanonIssueActions";

export interface CanonDiagnosticFocus {
  issue: CanonIssueProjection;
  owner: CanonOwnerRef;
  effectOwner?: NarrativeEffectOwnerRef | null;
}

/** Reveal the lazy panel containing the effect, keeping the marker on the effect itself. */
export function effectPanelTarget(focus: CanonDiagnosticFocus | null | undefined, id: string,
  ...kinds: NarrativeEffectOwnerRef["owner_kind"][]) {
  const owner = focus?.effectOwner;
  return owner?.owner_id === id && kinds.includes(owner.owner_kind) ? focus?.owner.owner_id : undefined;
}

/** Matches the exact selected owner rather than every record in its parent editor. */
export function canonFocusMatches(focus: CanonDiagnosticFocus | null, ownerId: string): boolean {
  return focus?.owner.owner_id === ownerId;
}

/** Compact marker exposes full localized diagnostic detail to hover and keyboard users. */
export function CanonDiagnosticMarker({ focus }: { focus: CanonDiagnosticFocus }) {
  const message = localizeRuntimeText(
    focus.issue.metadata.message_key,
    focus.issue.metadata.message_parameters,
    focus.issue.title
  );
  const recommendation = focus.issue.metadata.recommendation_key
    ? localizeRuntimeText(
        focus.issue.metadata.recommendation_key,
        focus.issue.metadata.recommendation_parameters,
        focus.issue.description
      )
    : tr("canon.noRecommendation");
  const detail = `${message} ${recommendation}`;
  return (
    <details className="canon-owner-diagnostic-control">
      <summary aria-label={detail} className="canon-owner-diagnostic-marker tooltip-wrapper tooltip-top" data-severity={focus.issue.severity} data-tooltip={detail}>
        <span aria-label={detail} role="status" tabIndex={0}><ShieldAlert size={12} aria-hidden="true" />{tr("dialogue.canonIssue")}</span>
      </summary>
      <CanonIssueInlineDetail issue={focus.issue} />
    </details>
  );
}
