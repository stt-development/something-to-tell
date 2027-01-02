import { language } from "./copy";

const en = {
  title:"Improvise", notes:"Private notes", note:"New private note", save:"Save note", close:"Close",
  action:"Record action", jump:"Jump", override:"Override", return:"Return from detour",
  reason:"Reason for the journal", detail:"Action for the journal", destination:"Destination", route:"Blocked route",
  preview:"Preview", confirm:"Confirm", edit:"Edit", skipped:"Skipped checks and conditions",
  effects:"Effects", frames:"Called flows", none:"None", root:"Main flow", empty:"No private notes yet",
  failed:"Could not preview this move. Check entry requirements, item ownership and return routes.",
  noteError:"Could not load notes.", unavailable:"No blocked routes at this step.",
  jumpHint:"Return restores the interrupted step and keeps progress made on the detour.",
  returnHint:"Return to the interrupted step without applying its entry effects again.",
  noDestination:"No other steps in this flow."
};
const ru:typeof en = {
  title:"Импровизация", notes:"Личные заметки", note:"Новая личная заметка", save:"Сохранить заметку", close:"Закрыть",
  action:"Записать действие", jump:"Перейти", override:"Обойти условие", return:"Вернуться из ответвления",
  reason:"Причина для журнала", detail:"Действие для журнала", destination:"Куда перейти", route:"Заблокированный переход",
  preview:"Предпросмотр", confirm:"Подтвердить", edit:"Изменить", skipped:"Пропущенные проверки и условия",
  effects:"Последствия", frames:"Вложенные потоки", none:"Нет", root:"Основной поток", empty:"Личных заметок пока нет",
  failed:"Переход недоступен. Проверьте условия входа, владельцев предметов и пути возврата.",
  noteError:"Не удалось загрузить заметки.", unavailable:"На этом шаге нет заблокированных переходов.",
  jumpHint:"При возврате вы продолжите с прерванного шага. Изменения в ответвлении сохранятся.",
  returnHint:"Возврат к прерванному шагу без повторного применения эффектов входа.",
  noDestination:"В этом потоке нет других шагов."
};
export const improvCopy = () => language() === "ru" ? ru : en;
