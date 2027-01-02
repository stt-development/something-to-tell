import type { GameSystemV1 } from "@something-to-tell/contracts/game-system";
import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { expect, test } from "./temporaryProject";

const action = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();

async function open(page: Page) {
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  for (const name of ["Create", "Tabletop RPG", "System builder"]) await action(page, name);
}

// The two examples use opposite comparison directions. Test the boundary, not just odds.
async function boundary(page: Page, pass: number, fail: number) {
  await action(page, "Manual");
  for (const [face, result] of [[pass, "Success"], [fail, "Failure"]] as const) {
    await page.getByLabel("Die 1").fill(String(face));
    await action(page, "Calculate");
    await expect(page.getByText(result, { exact: true })).toBeVisible();
    await action(page, "Reset roll");
  }
}

test("The Sunken Keep: Lyra can rehearse the knight encounter before authoring a story", async ({ page }) => {
  await open(page);
  await action(page, "Duplicate template: 5e (2024)");
  await action(page, "Checks");
  await page.getByLabel("Test target").fill("15");
  await expect(page.getByText("50%", { exact: true })).toBeVisible();
  await boundary(page, 11, 10);
});

test("Dark City: build, share and edit a character with no original library", async ({ page, browser, projectDirectory }) => {
  // Isolate library writes only. Real storage and export are exercised by test_game_exchange.
  let saved: GameSystemV1 | undefined;
  await page.route("**/game-systems/library**", route => {
    const req = route.request();
    if (req.url().endsWith("/export")) return route.fulfill({ json: JSON.stringify(saved) });
    if (req.method() === "GET") return route.fulfill({ json: saved ? [{
      system_id: saved.system_id, revision_id: saved.revision_id, number: 1, archived: false, name: saved.name
    }] : [] });
    const body = req.postDataJSON();
    saved = { ...body.system, system_id: "city", revision_id: "city-v1" };
    return route.fulfill({ json: { system: saved, language: body.language, bilingual: body.bilingual } });
  });
  await open(page);
  const click = (name: string) => action(page, name);
  const name = page.getByLabel("English name", { exact: true });
  await name.fill("Dark City");
  await click("Resources");
  await click("Add resource");
  await name.fill("Sanity");
  await page.getByLabel("Initial", { exact: true }).fill("80");
  await click("Dice");
  await click("Add dice");
  await name.fill("Percentile");
  const select = (name: string) => page.getByRole("combobox", { name, exact: true });
  await select("Die type").selectOption("100");
  await click("Checks");
  await click("Add check");
  await name.fill("Read the book");
  await select("Dice set").selectOption({ index: 1 });
  await select("Comparison").selectOption("<=");
  await select("Target").selectOption({ label: "Sanity" });
  await expect(page.getByText("80%", { exact: true })).toBeVisible();
  await boundary(page, 80, 81);
  await click("Save to library");
  await page.getByLabel("Template name").fill("Dark City");
  await click("Save as new template");
  await expect(page.getByText("Saved in library", { exact: false })).toBeVisible();
  await open(page);
  const download = page.waitForEvent("download");
  await click("Export .sttrules");
  const file = await download;
  const buffer = await readFile(await file.path());

  const recipient = await browser.newPage();
  try {
    await recipient.route("**/game-systems/library", route => route.fulfill({ json: [] }));
    await open(recipient);
    await recipient.locator('input[accept=".sttrules"]').setInputFiles({
      name: file.suggestedFilename(), mimeType: "application/octet-stream", buffer
    });
    await recipient.getByLabel("Name for this copy").fill("Night");
    await action(recipient, "Use in project");
    await action(recipient, "Keep draft");
    const form = recipient.getByRole("heading", { name: "Create project" }).locator("../..");
    await form.getByLabel("Parent directory").fill(projectDirectory);
    await form.getByLabel("Name", { exact: true }).fill("Night");
    await form.getByRole("button", { name: "Create", exact: true }).click();
    await action(recipient, "Build world");
    const world = recipient.getByRole("heading", { name: "Build world" }).locator("../..");
    await world.getByRole("combobox").selectOption("Character");
    await world.getByLabel("Name").fill("Investigator");
    await action(recipient, "Create node");
    const actor = recipient.getByRole("article", { name: "Investigator", exact: true });
    const sheet = recipient.locator("summary").filter({ hasText: "Character sheet" });
    const sanity = recipient.getByLabel("Sanity", { exact: true });
    await actor.dblclick();
    await sheet.click();
    await expect(sanity).toHaveAttribute("placeholder", "80");
    await sanity.fill("70");
    await recipient.locator("form").getByRole("button", { name: "Save", exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await actor.dblclick();
    await sheet.click();
    await expect(sanity).toHaveValue("70");
  } finally {
    await recipient.close();
  }
});
