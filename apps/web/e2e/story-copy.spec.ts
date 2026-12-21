import { openAuroraFixture, openRussianAuroraFixture } from "./projectFixture";
import { expect, singleFixtureDirectory, test } from "./temporaryProject";

test("edits one Story line without leaving the document and undoes both fields", async ({ page }) => {
  await openAuroraFixture(page);
  await page.getByRole("button", { name: "Story", exact: true }).click();
  const line = page.locator(".story-dialogue-line").first();
  const initial = await line.innerText();
  await line.dblclick();
  const editor = page.getByRole("dialog", { name: "Edit text" });
  // Check real layout: the shared style bot normally uses a smaller square.
  const buttons = editor.locator(".story-copy-actions > button");
  await expect(buttons).toHaveCount(3);
  const dimensions = await buttons.evaluateAll(items => items.map(item => {
    const { top, height } = item.getBoundingClientRect();
    return [top, height, getComputedStyle(item).borderRadius];
  }));
  expect(dimensions[0]).toEqual(dimensions[2]);
  expect(dimensions[1]).toEqual(dimensions[2]);
  await editor.getByRole("textbox").fill("Wait for the signal.");
  await editor.getByRole("combobox").selectOption({ index: 1 });
  await editor.getByText("Save text").click();
  await expect(editor).toBeHidden();
  await expect(line).toContainText("Wait for the signal.");
  await page.getByRole("button", { name: /^Undo / }).first().click();
  await expect.poll(() => line.innerText()).toBe(initial);
  await line.dblclick();
  await editor.getByRole("textbox").fill("Discard this");
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  await expect(line.locator("..").getByRole("button", { name: "Edit text" })).toBeFocused();
  expect(await line.innerText()).toBe(initial);
});

test("updates a quest branch label without touching the stage", async ({ page }) => {
  await openAuroraFixture(page);
  await page.getByRole("button", { name: "Story", exact: true }).click();
  const branch = page.locator(".story-quest-branch").filter({ hasText: "Present the ledger" }).first();
  await branch.hover();
  await branch.getByRole("button", { name: "Edit text" }).click();
  const editor = page.getByRole("dialog", { name: "Edit text" });
  await editor.getByRole("textbox").fill("Hand over the ledger");
  await editor.getByText("Save text").click();
  await expect(editor).toBeHidden();
  await expect(page.locator(".story-quest-branch").getByText("Hand over the ledger").first()).toBeVisible();
  await expect(page.locator(".story-quest-outline").getByText("Secure the sealed ledger", {exact:true}).first()).toBeVisible();
});

test("returns from the specific quest branch to the same Story occurrence", async ({ page }) => {
  await openAuroraFixture(page);
  await page.getByRole("button", { name: "Story", exact: true }).click();
  const branch = page.locator(".story-quest-branch").filter({ hasText: "Present the ledger" }).first();
  await branch.hover();
  const open = branch.getByRole("button", {name: "Open full editor"});
  const before = await open.boundingBox();
  await open.click();
  await expect(page.locator('[role="dialog"] [data-canon-owner-id="branch-present-ledger"]')).toBeFocused();
  await page.getByRole("button", {name: "Back to workspace"}).click();
  await expect(open).toBeFocused();
  expect(Math.abs((await open.boundingBox())!.y - before!.y)).toBeLessThan(2);
});

test("opens the selected dialogue line in Script and restores its launcher", async ({ page }) => {
  await openAuroraFixture(page);
  await page.getByRole("button", { name: "Story", exact: true }).click();
  const line = page.locator(".story-dialogue-lines .story-copy-row").filter({hasText:"Your guild forged"}).first();
  await line.hover();
  const open = line.getByRole("button", {name: "Open full editor"});
  await open.click();
  await expect(page.locator('[role="dialog"] [data-canon-owner-id="line-mara-challenge"]')).toBeFocused();
  await page.getByRole("button", {name: "Back to workspace"}).click();
  await expect(open).toBeFocused();
});

for (const ru of [false, true]) {
  test(`persists Story edits after reopening Aurora (${ru ? "RU narrow" : "EN desktop"})`, async ({ page }) => {
    await page.setViewportSize(ru ? { width: 1024, height: 720 } : { width: 1440, height: 900 });
    await (ru ? openRussianAuroraFixture : openAuroraFixture)(page);
    const directory = singleFixtureDirectory(page);
    const story = page.getByRole("button", { name: ru ? "История" : "Story", exact: true });
    await story.click();
    const line = page.locator(".story-dialogue-line").first();
    const branches = page.locator(".story-quest-branch");
    const edit = ru ? "Изменить текст" : "Edit text";
    const dialog = page.getByRole("dialog", { name: edit });
    const text = ru ? "Жди сигнала." : "Wait for the signal.";
    const label = ru ? "Передать книгу" : "Hand over the ledger";
    for (const [target, value] of [
      [line, text], [branches.filter({ hasText: "Present the ledger" }).first(), label]
    ] as const) {
      await target.dblclick();
      await dialog.getByRole("textbox").fill(value);
      await dialog.getByText(ru ? "Сохранить текст" : "Save text").click();
      await expect(dialog).toBeHidden();
    }
    const branch = branches.filter({ hasText: label }).first();
    await branch.hover();
    const open = branch.getByRole("button", { name: ru ? "Открыть полный редактор" : "Open full editor" });
    await open.click();
    await expect(page.locator('[role="dialog"] [data-canon-owner-id="branch-present-ledger"]')).toBeFocused();
    await page.getByRole("button", { name: ru ? "Назад в рабочую область" : "Back to workspace" }).click();
    await expect(open).toBeFocused();

    await page.getByTitle(ru ? "Закрыть проект" : "Close project").click();
    await page.getByRole("button", { name: ru ? "Сохранить" : "Save", exact: true }).click();
    // The outgoing project rail also offers Open until the runtime releases the session.
    await page.getByTestId("empty-project-start").getByRole("button", { name: /^(Open|Открыть)$/ }).click();
    await page.getByLabel(/^(Projects directory|Папка проектов)$/).fill(directory);
    await page.getByRole("button", { name: /^(Refresh project list|Обновить список проектов)$/ }).click();
    await page.getByRole("button", { name: /Project Aurora/ }).filter({ hasText: directory }).click();
    await story.click();
    await expect(line).toContainText(text);
    await expect(branch).toBeVisible();
  });
}
