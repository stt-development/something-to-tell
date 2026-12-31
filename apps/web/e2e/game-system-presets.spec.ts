import { expect, test } from "./temporaryProject";

test("copies packaged rules, cancels opposite roll variants and edits a skill locally", async ({ page }) => {
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  for (const action of ["Create", "Tabletop RPG", "System builder", "Duplicate template: 5e (2024)", "Checks"])
    await click(action);
  const odds = (value: string) => expect(page.getByText(value, { exact: true })).toBeVisible();
  await odds("50%");
  await page.getByRole("checkbox", { name: "Advantage", exact: true }).check();
  await odds("75%");
  await page.getByRole("checkbox", { name: "Disadvantage", exact: true }).check();
  await odds("50%");
  await page.getByRole("checkbox", { name: "Advantage", exact: true }).uncheck();
  await odds("25%");
  await click("Skills");
  const row = page.locator('[data-skill="persuasion"]');
  await row.getByLabel("English name").fill("Diplomacy");
  await row.getByLabel("Enable bonus").uncheck();
  await expect(page.locator('output[aria-label="Diplomacy"]')).toHaveText("+2");
  await row.getByRole("combobox", { name: "Base", exact: true }).selectOption("raw");
  await expect(page.locator('output[aria-label="Diplomacy"]')).toHaveText("+14");
  // Switching profiles must not leave the former profile's attributes behind.
  await click("General");
  await click("Duplicate template: Basic d20");
  await click("Attributes");
  await expect(page.getByLabel("English name").first()).toHaveValue("Might");
  await expect(page.locator('input[value="Armor class" i]')).toHaveCount(0);
});
