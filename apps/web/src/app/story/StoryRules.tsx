import { CheckSummary } from "../game-system/CheckSummary";
import { useContext } from "react";
import type { NarrativeEffectOwnerRef } from "@something-to-tell/contracts/narrative-state";
import { tr } from "../../localization/i18n";
import { RuleSource } from "../../playback/RuleSource";
import { RuleAuthoringSource } from "../shared/RuleAtStep";

/** Look up the exact flow occurrence; detached slots have no shared definition. */
export function StoryRules({flowId,owner}:{flowId:string;owner:NarrativeEffectOwnerRef}) {
  const review = useContext(RuleAuthoringSource)?.inspect({flowId,owner});
  if (!review || (!review.slots.length && !review.check?.saved)) return null;
  return <div className="flex flex-col items-start gap-1">
    {review.check?.saved && <CheckSummary scope={review.check}/>}
    {review.slots.map(slot=>{
      const shared = "definitionId" in slot ? review.definitions.find(item=>item.id===slot.definitionId) : undefined;
      const rule = "local" in slot ? slot.local : shared?.rule;
      if (!rule) return <span key={slot.id}>{tr("rules.noSlot")}</span>;
      return <RuleSource key={slot.id} title={shared?.name ?? tr("rules.local")}
        expression={rule.kind==="Condition" ? rule.expression : undefined}
        steps={rule.kind==="Consequence" ? rule.steps.map(step=>step.explanation) : undefined}/>;
    })}
  </div>;
}
