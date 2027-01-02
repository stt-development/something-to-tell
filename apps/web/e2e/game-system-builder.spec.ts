import { expect, test } from "./temporaryProject";
import { openAuroraFixture } from "./projectFixture";

test("tests check odds, cancels and retries a tie without recording it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  for (const action of ["Create", "Tabletop RPG", "System builder", "Copy example", "Checks"])
    await button(action).click();
  const dialog = page.getByRole("dialog", { name: "System builder" });
  const text = (value: string) => dialog.getByText(value, { exact: true });
  await expect(text("50%")).toBeVisible();
  await button("Manual").click();
  await dialog.getByLabel("Die 1").fill("11");
  // Hold a real response until after cancellation, then retry with the same faces.
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/checks/roll", async route => {
    const response = await route.fetch();
    await gate;
    await route.fulfill({ response });
  }, { times: 1 });
  const sent = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith("/checks/roll"));
  await button("Calculate").click();
  await sent;
  await dialog.getByRole("button", { name: "Cancel", exact: true }).first().click();
  release();
  await expect(dialog.getByLabel("Die 1")).toHaveValue("");
  await dialog.getByLabel("Die 1").fill("11");
  await button("Calculate").click();
  await expect(text("Success")).toBeInViewport();
  await expect(dialog.locator("output")).toHaveText("11 + 4 = 15");
  await text("Special faces before bonuses").click();
  await dialog.getByLabel("Automatic success").fill("1");
  await dialog.getByLabel("Automatic failure").fill("1");
  await expect(button("Keep draft")).toBeDisabled();
  await dialog.getByLabel("Automatic failure").fill("20");
  await expect(text("50%")).toBeVisible();
  await button("Stay calm").click();
  await expect(text("80%")).toBeVisible();
  await button("Lucky escape").click();
  await expect(text("16.67%")).toBeVisible();
  await button("Balance").click();
  await expect(text("Failure")).toBeVisible();
  await expect(button("Roll dice")).toHaveCount(0);
  await dialog.getByRole("combobox", { name: "Target", exact: true }).selectOption("$caller");
  await dialog.getByLabel("Test target").fill("10");
  await expect(text("Success")).toBeVisible();
  await button("Keep draft").click();
  await button("System builder").click();
  await button("Checks").click();
  await button("Balance").click();
  await expect(dialog.getByLabel("Test target")).toHaveValue("15");
});

test("rolls dice only on request and keeps physical faces out of the draft", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/game-systems/dice/roll"))
      requests.push(request.postDataJSON().source);
  });
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  for (const action of ["Create", "Tabletop RPG", "System builder", "Copy example", "Dice", "Manual"])
    await button(action).click();
  const dialog = page.getByRole("dialog", { name: "System builder" });
  await dialog.getByLabel("Die 1").fill("12");
  await dialog.getByLabel("Die 2").fill("21");
  await expect(button("Calculate")).toBeDisabled();
  await dialog.getByLabel("Die 2").fill("18");
  expect(requests).toEqual([]);
  await button("Calculate").click();
  await expect(dialog.locator("output")).toHaveText("18 + 3 = 21");
  await expect(dialog.locator("s")).toHaveText("12");
  await dialog.getByLabel("Allow physical dice").uncheck();
  await expect(button("Manual")).toHaveCount(0);
  await expect(dialog.locator("output")).toHaveCount(0);
  await button("Roll dice").click();
  await expect(dialog.locator("output")).toContainText("+ 3 =");
  await button("Keep draft").click();
  await button("System builder").click();
  await button("Dice").click();
  await expect(dialog.getByLabel("Allow physical dice")).not.toBeChecked();
  await expect(dialog.locator("output")).toHaveCount(0);
  expect(requests).toEqual(["manual", "virtual"]);
});

test("previews resource limits and applies only confirmed changes to the sample", async ({ page }) => {
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  for (const action of ["Create", "Tabletop RPG", "System builder", "Copy example", "Resources"]) await button(action).click();
  const dialog = page.getByRole("dialog");
  const operation = dialog.getByRole("combobox", { name: "Action" });
  const proposed = dialog.locator("output");
  await dialog.getByLabel("Amount").fill("99");
  await expect(proposed).toHaveText("80 → 0 (-80)");
  await expect(dialog.getByText("80 / 100").first()).toBeVisible();
  await button("Apply to sample").click();
  await operation.selectOption("recover");
  await expect(proposed).toHaveText("0 → 100 (+100)");
  await button("Apply to sample").click();
  await expect(dialog.getByLabel("Initial", { exact: true })).toHaveValue("80");
  await dialog.getByRole("button", { name: /Mana/ }).click();
  await dialog.getByRole("textbox", { name: "INT", exact: true }).fill("6");
  await expect(dialog.getByRole("alert")).toContainText("outside the new range");
  await expect(button("Apply to sample")).toBeDisabled();
  await operation.selectOption("restore");
  await expect(proposed).toHaveText("40 → 30 (-10)");
  await button("Apply to sample").click();
  await dialog.getByLabel("Initial", { exact: true }).fill("60");
  await expect(dialog.getByRole("alert")).toContainText("template maximum");
  await expect(button("Keep draft")).toBeDisabled();
  await dialog.getByLabel("Initial", { exact: true }).fill("40");
  await button("Keep draft").click();
  await button("System builder").click();
  await button("Resources").click();
  await expect(dialog.getByRole("button", { name: /Mana/ })).toContainText("40 / 50");
  await expect(dialog.getByRole("button", { name: /Sanity/ })).toContainText("80 / 100");
});

test("isolates skill bonuses, repairs a lost reference and snapshots a custom formula", async ({ page }) => {
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  for (const action of ["Create", "Tabletop RPG", "System builder", "Copy example", "Skills"]) await click(action);
  const dialog = page.getByRole("dialog");
  const persuasion = dialog.locator('output[aria-label="Persuasion"]');
  const stealth = dialog.locator('output[aria-label="Stealth"]');
  await expect(persuasion).toHaveText("+4");
  await dialog.getByLabel("Enable bonus: Proficiency").uncheck();
  await expect(persuasion).toHaveText("+2");
  await expect(stealth).toHaveText("0");
  await click("Attributes");
  await dialog.getByRole("button", { name: "Delete", exact: true }).nth(1).click();
  await click("Skills");
  await expect(dialog.getByRole("alert")).toContainText("Persuasion");
  await expect(stealth).toHaveText("0");
  await expect(dialog.getByRole("button", { name: "Keep draft" })).toBeDisabled();
  await click("Undo draft change");
  await expect(persuasion).toHaveText("+2");
  await click("Formulas");
  await click("Expression");
  await dialog.getByLabel("Formula expression").fill("[CHA] - 3");
  await click("Create skill");
  await dialog.getByLabel("English name").last().fill("Trade");
  await expect(dialog.locator('output[aria-label="Trade"]')).toHaveText("+11");
  await dialog.getByRole("textbox", { name: "CHA", exact: true }).fill("9");
  await expect(dialog.locator('output[aria-label="Trade"]')).toHaveText("+6");
  await expect(persuasion).toHaveText("-1");
  await expect(stealth).toHaveText("0");
});

test("builds a modifier visually and preserves valid and broken source between modes", async ({ page }) => {
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  const click = (name: string) => page.getByRole("button", { name, exact: true }).last().click();
  await click("Create");
  await click("Tabletop RPG");
  await click("System builder");
  await click("Copy example");
  await click("Formulas");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Search attributes").fill("char");
  for (const key of ["floor(", "(", "Charisma · CHA", "-", "1", "0", ")", "/", "2", ")"]) await click(key);
  const score = dialog.getByRole("textbox", { name: "CHA", exact: true });
  await score.fill("16");
  await expect(dialog.locator("output")).toHaveText("+3");
  await score.fill("9");
  await expect(dialog.locator("output")).toHaveText("-1");
  await expect(dialog.getByText("-1/2", { exact: true })).toBeVisible();
  await click("Expression");
  const input = dialog.getByLabel("Formula expression");
  await expect(input).toHaveValue("floor(([CHA]-10)/2)");
  await input.fill("1 / (2 - 2)");
  await expect(dialog.getByRole("alert")).toContainText("divisor is zero");
  await expect(dialog.getByRole("alert")).toContainText("2 - 2");
  await input.fill("broken(");
  await click("Visual");
  await expect(dialog.getByRole("alert")).toContainText("parentheses");
  await click("Expression");
  await expect(input).toHaveValue("broken(");
});

test("only tabletop projects expose the builder after creation", async ({ page, projectDirectory }) => {
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Create").click();
  await expect(button("Narrative")).toHaveAttribute("aria-pressed", "true");
  await expect(button("System builder")).toHaveCount(0);
  await button("Tabletop RPG").click();
  await expect(button("System builder")).toBeVisible();
  const form = page.getByRole("heading", { name: "Create project" }).locator("../..");
  await form.getByLabel("Parent directory").fill(projectDirectory);
  await form.getByLabel("Name", { exact: true }).fill("Tabletop draft");
  await form.getByRole("button", { name: "Create", exact: true }).click();
  await button("Project settings").click();
  await expect(button("Tabletop RPG")).toHaveAttribute("aria-pressed", "true");
  await expect(button("System builder")).toBeVisible();
  await button("Narrative").click();
  await expect(button("System builder")).toHaveCount(0);
});

test("starts in the content language and adds translations across the draft", async ({ page }) => {
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Create").click();
  await page.getByLabel("Content language").selectOption("ru");
  await button("Tabletop RPG").click();
  await button("System builder").click();
  const dialog = page.getByRole("dialog", { name: "System builder" });
  const language = dialog.getByLabel("Default language");
  await expect(language).toHaveValue("ru");
  await button("Copy example").click();
  await expect(dialog.getByLabel("English name")).toHaveCount(0);
  await dialog.getByLabel("Russian name").fill("Приключения");
  await button("Add language: English").click();
  await dialog.getByLabel("English name").fill("Adventures");
  await language.selectOption("en");
  await expect(dialog.getByLabel("Russian name")).toHaveValue("Приключения");
  await button("Attributes").click();
  await expect(dialog.getByLabel("Russian name")).toHaveCount(3);
  await expect(dialog.getByLabel("English name")).toHaveCount(3);
  await button("Keep draft").click();
  await button("System builder").click();
  await expect(language).toHaveValue("en");
  await expect(dialog.getByLabel("English name")).toHaveValue("Adventures");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByLabel("Content language")).toHaveValue("ru");
});

test("keeps the longer Russian discard actions on one row", async ({ page }) => {
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  await page.getByLabel("Interface language").selectOption("ru");
  for (const name of ["Создать", "Игровой", "Конструктор системы", "Создать из примера"]) {
    await page.getByRole("button", { name, exact: true }).click();
  }
  await page.keyboard.press("Escape");
  const prompt = page.getByRole("alertdialog");
  await expect(prompt).toBeVisible();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const [back, discard] = await prompt.getByRole("button").evaluateAll(buttons =>
      buttons.map(button => button.getBoundingClientRect().toJSON()));
    expect(back.top).toBe(discard.top);
    expect(back.right).toBeLessThan(discard.left);
    expect(discard.right).toBeLessThanOrEqual(width);
  }
});

test("discards a blank-system edit without closing project settings", async ({ page }) => {
  await openAuroraFixture(page);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Project settings").click();
  await expect(button("System builder")).toHaveCount(0);
  await button("Tabletop RPG").click();
  await button("System builder").click();
  const dialog = page.getByRole("dialog", { name: "System builder" });
  await dialog.getByLabel("English name").fill("Temporary");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await button("Keep editing").click();
  await expect(dialog.getByLabel("English name")).toHaveValue("Temporary");
  const cross = dialog.getByRole("button", { name: "Close dialog" });
  const prompt = page.getByRole("alertdialog", { name: "Discard changes to this draft?" });
  await cross.click();
  await expect(prompt).toBeVisible();
  await expect(button("Keep editing")).toBeFocused();
  await expect(dialog.locator("footer")).toContainText("Keep draft");
  await page.keyboard.press("Escape");
  await expect(prompt).not.toBeVisible();
  await expect(cross).toBeFocused();
  await expect(dialog.getByLabel("English name")).toHaveValue("Temporary");
  await cross.click();
  await prompt.getByRole("button", { name: "Discard" }).click();
  await button("System builder").click();
  await expect(dialog.getByLabel("English name")).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Project settings" })).toBeVisible();
});

test("edits a disposable system without submitting the enclosing project form", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Create").click();
  await button("Tabletop RPG").click();
  await button("System builder").click();
  const dialog = page.getByRole("dialog", { name: "System builder" });
  await button("Copy example").click();
  await button("Attributes").click();
  await button("Add attribute").click();
  const names = dialog.getByLabel("English name");
  await names.last().fill("Wisdom");
  await names.last().press("Enter");
  await dialog.getByLabel("Abbreviation").last().fill("cha");
  await expect(button("Keep draft")).toBeDisabled();
  await dialog.getByLabel("Abbreviation").last().fill("WIS");
  await button("Move up").last().click();
  await expect(names.nth(2)).toHaveValue("Wisdom");
  await button("Undo draft change").click();
  await expect(names.nth(2)).toHaveValue("Intelligence");
  await button("Keep draft").click();
  await button("System builder").click();
  await button("Attributes").click();
  await names.nth(1).fill("Charm");
  await expect(dialog.getByRole("complementary")).toContainText("Charm");
  await page.keyboard.press("Escape");
  await button("Discard").click();
  await button("System builder").click();
  await button("Attributes").click();
  await expect(names.nth(1)).toHaveValue("Charisma");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("heading", { name: "Create project" })).toBeVisible();
});
