import { openKeepFixture } from "./projectFixture";
import { expect, test } from "./temporaryProject";

for (const locale of ["en","ru"] as const) {
  test("private notes and GM detours in " + locale, async ({page}) => {
    await openKeepFixture(page,locale);
    const ru = locale === "ru";
    if (ru) await page.setViewportSize({width:960,height:680});
    const modal = page.locator("dialog.gm");
    const editor = modal.locator(".gm-improv");
    const button = (name:RegExp) => modal.getByRole("button",{name});
    const open = button(/^(Improvise|Импровизация)$/);
    const notes = button(/^(Private notes|Личные заметки)$/);
    const preview = editor.getByRole("button",{name:/Preview|Предпросмотр/});
    const confirm = editor.getByRole("button",{name:/^Confirm$|^Подтвердить$/});
    await page.getByRole("button",{name:/^(GM mode|Режим ведущего)$/}).click();
    await modal.getByLabel(/Party name|Название группы/).fill("Scouts");
    await modal.getByRole("checkbox",{name:/Lyra/}).check();
    await button(/Start session|Начать встречу/).click();
    await button(/Approach the knight/).click();
    // Unlike click(), press() does not wait for the pending move to finish.
    await expect(notes).toBeEnabled();
    await notes.press("Enter");
    await editor.getByRole("textbox").fill("A hidden curse");
    await button(/Save note|Сохранить заметку/).click();
    await open.click();
    await editor.getByRole("textbox").fill("The party makes camp");
    await preview.click();
    await confirm.click();
    await open.click();
    await button(/^Jump$|^Перейти$/).click();
    await editor.getByRole("combobox").selectOption("vault");
    await editor.getByRole("textbox").fill("Secret stairs");
    await preview.click();
    await expect(editor.locator("dl")).toContainText(/Persuasion|Убеждение/i);
    await confirm.click();
    await expect(button(/Return the stone/)).toBeEnabled();
    await open.click();
    await button(/Return from detour|Вернуться из ответвления/).click();
    await preview.click();
    await confirm.click();
    await expect(button(/Defend the village/)).toBeEnabled();
    await expect(modal.locator(".gm-party")).toContainText("Stone of Springs");
    await button(/Search the shield/).click();
    await button(/Give the signet/).click();
    await open.click();
    await button(/Override|Обойти условие/).click();
    await expect(preview).toBeDisabled();
    await editor.getByRole("textbox").fill("Edric recognizes the seal");
    await preview.click();
    await confirm.click();
    // The vault entry would transfer the same stone twice after this detour.
    await expect(modal.getByRole("heading",{name:"The Lowered Bridge"})).toBeVisible();
    await expect(modal.locator(".gm-party")).toContainText("Stone of Springs");
    await expect(modal).not.toContainText("A hidden curse");
    await expect(modal.locator(".gm-log")).toContainText("The party makes camp");
    await notes.click();
    await expect(editor.locator("article")).toContainText("A hidden curse");
    await page.keyboard.press("Escape");
    await expect(modal).not.toContainText("A hidden curse");
  });
}
