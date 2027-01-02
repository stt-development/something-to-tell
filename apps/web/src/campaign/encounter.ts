import { language } from "./copy";

export const outcomes = ["victory","retreat","negotiation"] as const;
export type Outcome = typeof outcomes[number];
export type Template = {
  mode:"combat"|"social"; participants:string[]; outcomes:Record<string,Outcome>;
};
export type Seat = {actor:string;score:number;rolled:boolean};
export type Encounter = Pick<Template,"mode"> & {order:Seat[];turn:number;round:number;sides:number};
export type Turn = {action:"next"|"leave"} |
  {action:"start"; mode:Template["mode"]; sides:number; seats:{actor:string;score:number|null}[]};
export type TurnEvent = Pick<Encounter,"order"|"round"|"sides"> & {action:Turn["action"];actor:string};

export const encounterCopy = () => language()==="ru" ? {
  title:"Столкновение", combat:"Бой", social:"Без боя", mode:"Тип столкновения",
  victory:"Победа", retreat:"Отступление", negotiation:"Переговоры", other:"Другой исход",
  routes:"Исходы", empty:"Добавьте исходящие переходы в потоке истории.",
  roster:"Участники", die:"Кубик инициативы", roll:"Бросок", score:"Инициатива",
  hint:"Пустое поле — бросок при старте. При равенстве первым ходит тот, кто выше в списке.",
  up:"Повысить приоритет", down:"Понизить приоритет", round:"Раунд", start:"Начать столкновение",
  next:"Следующий ход", leave:"Покинуть столкновение", left:"Столкновение завершено без перехода",
  active:"Сейчас ходит", stale:"Некоторые участники или переходы больше не доступны.",
  cancel:"Отмена", resource:"Ресурс", change:"Изменить значение", apply:"Применить"
} : {
  title:"Encounter", combat:"Combat", social:"Non-combat", mode:"Encounter type",
  victory:"Victory", retreat:"Retreat", negotiation:"Negotiation", other:"Other outcome",
  routes:"Outcomes", empty:"Add outgoing transitions in Story Flow.",
  roster:"Participants", die:"Initiative die", roll:"Roll", score:"Initiative",
  hint:"Leave a score blank to roll at start. Ties follow the order shown here.",
  up:"Raise priority", down:"Lower priority", round:"Round", start:"Start encounter",
  next:"Next turn", leave:"Leave encounter", left:"Encounter ended without moving",
  active:"Current turn", stale:"Some participants or routes are no longer available.",
  cancel:"Cancel", resource:"Resource", change:"Change value", apply:"Apply"
};
