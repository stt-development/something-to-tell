import type { DiceRoll, ProjectTabletop, SystemLabels } from "@something-to-tell/contracts/game-system";
import { language } from "./copy";

export type Band = {low:number;high:number;text:string};
export type RollTable = {sides:number;rows:Band[]};
type Test = {check:string;target?:number|null};
export type Trap = {detect:Test;disarm:Test;resource:string;loss:number};
export type Presets = {rollTable?:RollTable;trap?:Trap};
export type TableMove = {node_id:string;action:"table"|"detect"|"disarm";actor?:string;faces?:number[]};
export type TableResult = {
  title:string;action:TableMove["action"];roll:DiceRoll|null;text:string;actor:string;
  check?:SystemLabels;total:number;comparison:string;target:number;success:boolean;
  resource?:SystemLabels;before:number;after:number;
};
export type TableTools = {
  tables:{id:string;title:string;sides:number}[];
  trap:null|{id:string;status:"hidden"|"detected"|"invalid"|"triggered"|"disarmed";check?:SystemLabels;
    resource?:SystemLabels;loss:number;target:number|null;dice?:{count:number;sides:number;manual:boolean}};
};

export const tableCopy = () => language()==="ru" ? {
  table:"Таблица событий",trap:"Ловушка",die:"Кубик",from:"От",to:"До",result:"Результат",
  add:"Добавить диапазон",remove:"Удалить диапазон",gap:"Есть пропуск",overlap:"Диапазоны пересекаются",
  invalid:"Укажите целые границы в пределах кубика и текст результата.",missing:"Нужны проверка и ресурс игровой системы.",
  detect:"Обнаружить",disarm:"Обезвредить",target:"Сложность",loss:"Потеря",resource:"Ресурс",
  hint:"Провал любой из двух проверок активирует ловушку и списывает ресурс один раз.",
  triggered:"Ловушка сработала",detected:"Ловушка обнаружена",disarmed:"Ловушка обезврежена",
  roll:"Бросить",manual:"Вручную",apply:"Применить",actor:"Персонаж",face:"Грань",noRules:"Проверьте настройки ловушки в Event."
} : {
  table:"Roll table",trap:"Trap",die:"Die",from:"From",to:"To",result:"Result",
  add:"Add range",remove:"Remove range",gap:"Missing range",overlap:"Overlapping ranges",
  invalid:"Use whole numbers within the die range and enter a result.",missing:"Requires a check and a resource in the game system.",
  detect:"Detect",disarm:"Disarm",target:"Difficulty",loss:"Loss",resource:"Resource",
  hint:"Failing either check triggers the trap and deducts the resource once.",
  triggered:"Trap triggered",detected:"Trap detected",disarmed:"Trap disarmed",
  roll:"Roll",manual:"Manual",apply:"Apply",actor:"Character",face:"Face",noRules:"Review the trap settings on the Event."
};

// Intervals are inclusive. Check in display order so the author can fix the first broken boundary.
export function tableError(table:RollTable) {
  const t = tableCopy();
  let next = 1;
  for (const {low,high,text} of table.rows) {
    if (!Number.isInteger(low) || !Number.isInteger(high) || low<1 || high<low || high>table.sides) return t.invalid;
    if (low!==next) return low>next ? t.gap+": "+next : t.overlap+": "+low;
    if (!text.trim()) return t.invalid;
    next=high+1;
  }
  return next===table.sides+1 ? "" : t.gap+": "+next;
}

export function invalidPresets({rollTable,trap}:Presets, rules:ProjectTabletop) {
  if (rollTable && tableError(rollTable)) return true;
  if (!trap) return false;
  const defs = rules.system.definitions;
  return !Number.isInteger(trap.loss) || trap.loss<1 || trap.loss>2147483647 ||
    !defs.some(d=>d.kind==="resource" && d.id===trap.resource) ||
    [trap.detect,trap.disarm].some(test=>!defs.some(d=>d.kind==="check" && d.id===test.check &&
      (d.target==="caller" ? Number.isInteger(test.target) && test.target!>=-2147483648 && test.target!<=2147483647 : test.target==null)));
}
