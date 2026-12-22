import type { ConditionPreview, EditableCondition, PlaybackConditionResult } from "../../playback/contracts";
import { tr } from "../../localization/i18n";
import { replyIds } from "./conditionDraft";
import { checkOptions, testHolder, type Choices } from "./ruleChoices";
import { visualParts, type Operand } from "./visualCondition";

/** Pair runtime verdicts with the parser's projection, not the editor's ungrouped rows. */
function unmet(rule:EditableCondition, result:PlaybackConditionResult):Operand[]{
  if(result.status==="true")return [];
  if(rule.kind==="operand")return [rule];
  while(result.children.length===1)result=result.children[0]!;
  return rule.children.flatMap((child,index)=>{
    const verdict=result.children[index];
    return verdict?unmet(child,verdict):[];
  });
}

export function UnmetChecks({response,values,choices}:{
  response:ConditionPreview;values:Map<string,string>;choices:Choices;
}){
  const failed=response.editable?unmet(response.editable,response.result):[];
  return <>
    <strong>{tr(response.result.status==="invalid"?"rules.invalid":"rules.locked")}</strong>
    {failed.map((operand,index)=>{
      const parts=visualParts(operand);
      if(!parts)return null;
      const {id,kind,check}=parts;
      const options=checkOptions(choices,kind,id);
      const name=choices[kind].get(id)??id;
      const expected=options.get(check)??check;
      const value=values.get(operand.path);
      let actual:string|undefined;
      if(kind==="items"){
        const holder=testHolder(values,id);
        actual=holder?choices.holders.get(holder):undefined;
      }else if(kind==="dialogue"){
        actual=replyIds(value).map(reply=>options.get(`reply:${reply}`)??reply).join(", ")||tr("rules.noChoice");
      }else if(kind==="quests"){
        actual=[...options].find(([key])=>key===value)?.[1];
      }else{
        const holder=kind==="inventory"?testHolder(values,id):"";
        const enabled=holder?holder==="holder:player"||holder==="holder:party":value==="true";
        actual=options.get(enabled?"on":"off");
      }
      return <p className="mt-1 break-words text-sm text-amber-900" key={index}>
        {tr("rules.expectedActual",{name,expected,actual:actual??tr("rules.unset")})}
      </p>;
    })}
  </>;
}
