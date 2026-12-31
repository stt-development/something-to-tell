import i18next from "i18next";

// The GM's language never changes authored text or the saved adventure.
const en = {
  tray:"Dice tray", closeTray:"Close dice tray", modifier:"Modifier", advantage:"Advantage", disadvantage:"Disadvantage",
  total:"Total", latest:"Last roll", countError:"Use 1 to 20 dice.",
  manage:"Manage party", archived:"Archive", active:"Active", rename:"Rename", restore:"Restore",
  archive:"Archive run", restart:"Restart adventure", rewind:"Return to session start", delete:"Delete run",
  removeNote:"Permanently delete this run, including all its sessions and rolls? Other runs and backups are unaffected.",
  restartNote:"Start the original adventure again with this party. The current run will move to the archive.",
  rewindNote:"Resume from the start of the selected session. The full previous run will remain in the archive.",
  restricted:"This database role can archive runs but cannot delete them.",
  nextNote:"Continue from the same scene with all progress intact.",
  title: "GM mode", close: "Close GM mode", parties: "Parties", resume: "Resume", open: "Open",
  fresh: "New party", name: "Party name", flow: "Adventure", members: "Party members", start: "Start session",
  session: "Session", ended: "Ended", end: "End session", next: "Start next session",
  confirm: "End this session? The next session will continue from here.", cancel: "Cancel",
  log: "Session log", empty: "No decisions yet", quests: "Active quests", none: "No active quests",
  save: "Save the project before starting a new party.", missing: "Add a character and a flow with a starting node first.",
  error: "Could not load the saved game. Retry or reopen the party list.", retry: "Retry",
  actions: "Available actions", done: "End of adventure", blocked: "No available action at this step.",
  artError: "Illustration unavailable", busy: "Loading…", scene: "Scene"
};
const ru: typeof en = {
  tray:"Кубики", closeTray:"Закрыть панель кубиков", modifier:"Модификатор", advantage:"Преимущество", disadvantage:"Помеха",
  total:"Итого", latest:"Последний бросок", countError:"Выберите от 1 до 20 кубиков.",
  manage:"Управление группой", archived:"Архив", active:"Активные", rename:"Переименовать", restore:"Восстановить",
  archive:"В архив", restart:"Начать приключение заново", rewind:"Вернуться к началу встречи", delete:"Удалить прохождение",
  removeNote:"Навсегда удалить это прохождение со всеми встречами и бросками? Другие прохождения и резервные копии останутся.",
  restartNote:"Группа начнёт исходное приключение с начала. Текущее прохождение переместится в архив.",
  rewindNote:"Игра продолжится с начала выбранной встречи. Предыдущее прохождение целиком останется в архиве.",
  restricted:"Ваша роль в базе данных позволяет архивировать прохождения, но не удалять их.",
  nextNote:"Игра продолжится с той же сцены с сохранением прогресса.",
  title: "Режим ведущего", close: "Закрыть режим ведущего", parties: "Группы", resume: "Продолжить", open: "Открыть",
  fresh: "Новая группа", name: "Название группы", flow: "Приключение", members: "Состав группы", start: "Начать встречу",
  session: "Встреча", ended: "Завершена", end: "Завершить встречу", next: "Начать следующую встречу",
  confirm: "Завершить встречу? Следующая начнётся с этого места.", cancel: "Отмена",
  log: "Журнал встреч", empty: "Решений пока нет", quests: "Активные задания", none: "Нет активных заданий",
  save: "Сохраните проект перед началом игры с новой группой.", missing: "Добавьте персонажа и поток с начальным узлом.",
  error: "Не удалось загрузить игру. Повторите попытку или откройте список групп.", retry: "Повторить",
  actions: "Доступные действия", done: "Конец приключения", blocked: "На этом шаге нет доступных действий.",
  artError: "Иллюстрация недоступна", busy: "Загрузка…", scene: "Сцена"
};
export const language = () => i18next.language === "ru" ? "ru" : "en";
export const copy = () => language() === "ru" ? ru : en;
