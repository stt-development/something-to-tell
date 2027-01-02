import { language } from "./copy";

const en = {
  title:"Party controls", actor:"Character", npc:"NPCs", speaker:"Speaker", current:"Current speaker",
  resource:"Resources", item:"Inventory", selectItem:"Item", recipient:"New holder", equipped:"Equipped",
  equip:"Equip on transfer", party:"Party", player:"Player", unowned:"Unowned", held:"Held by",
  field:"Resource", amount:"Amount", increase:"Add", decrease:"Subtract", set:"Set value", restore:"Fill",
  preview:"Preview change", apply:"Confirm change", back:"Edit", empty:"No resources in this system",
  noItems:"No items in this adventure", noChange:"This would not change the current value.",
  invalid:"Check the amount and the resource limits.", failed:"Unable to preview. Reopen the party and try again.",
  close:"Close party controls", operation:"Operation", limit:"Range", ownership:"Inventory"
};
const ru:typeof en = {
  title:"Управление группой", actor:"Персонаж", npc:"Неигровые персонажи", speaker:"Говорящий", current:"Сейчас говорит",
  resource:"Ресурсы", item:"Инвентарь", selectItem:"Предмет", recipient:"Новый владелец", equipped:"Экипировано",
  equip:"Экипировать при передаче", party:"Группа", player:"Игрок", unowned:"Без владельца", held:"Владелец",
  field:"Ресурс", amount:"Количество", increase:"Добавить", decrease:"Вычесть", set:"Задать", restore:"Восполнить",
  preview:"Предпросмотр", apply:"Подтвердить изменение", back:"Изменить", empty:"В этой системе нет ресурсов",
  noItems:"В приключении нет предметов", noChange:"Текущее значение не изменится.",
  invalid:"Проверьте количество и допустимый диапазон ресурса.", failed:"Предпросмотр недоступен. Откройте группу заново.",
  close:"Закрыть управление группой", operation:"Операция", limit:"Диапазон", ownership:"Инвентарь"
};
export const partyCopy = () => language() === "ru" ? ru : en;
