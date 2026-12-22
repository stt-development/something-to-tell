import { useContext, useState } from "react";
import { ConsequenceBuilder } from "../../narrative-state/ConsequenceBuilder";
import { consequence, openSteps } from "../../narrative-state/consequence";
import { validDraft } from "../../narrative-state/EffectEditor";
import type { Rule } from "../../narrative-state/ruleContracts";
import { tr } from "../../localization/i18n";
import { ConditionBuilder } from "./ConditionField";
import { DraftSource } from "./DraftPlaytest";

/** Edit a copy in place without replacing the unsaved dialogue or quest editor. */
export function BoundRuleEditor({rule,busy,save}:{rule:Rule;busy:boolean;save:(rule:Rule)=>void}) {
  const source = useContext(DraftSource);
  const [steps,setSteps] = useState(()=>openSteps(rule,source?.project ?? ""));
  if (!source) return null;
  return <fieldset disabled={busy} className="min-w-0">
    {rule.kind==="Condition" ?
      <ConditionBuilder requireValue previous={rule} value={rule.expression} applyRule={next=>{if(next) save(next);}}/> :
      <>
        <ConsequenceBuilder source={source} steps={steps} change={setSteps}/>
        <button type="button" className="rounded-md bg-slate-900 px-3 py-1 text-white"
          disabled={!steps.length || steps.some(step=>!validDraft(step.draft))}
          onClick={()=>save(consequence(steps,source.project))}>{tr("common.save")}</button>
      </>}
  </fieldset>;
}
