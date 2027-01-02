import { expect, test } from "./temporaryProject";
import type { Page } from "@playwright/test";

const will = "Resistance to the whispers from beyond the abandoned lighthouse";

/** Exercise the world builder with different project definitions. */
async function openWorldNode(page: Page, projectDirectory: string, mode: "5e" | "horror" | "narrative", item = false) {
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await click("Create");
  if (mode !== "narrative") {
    await click("Tabletop RPG");
    await click("System builder");
    if (mode === "5e") await click("Duplicate template: 5e (2024)");
    else {
      const rules = {
        schema_version: 1, semantics_version: 1, system_id: "horror", revision_id: "v1",
        name: { en: "Horror", ru: "Ужас" }, edition: "1", credits: [],
        definitions: [{ kind: "attribute", id: "will", name: { en: will, ru: "Воля" },
          abbreviation: "WILL", minimum: 0, maximum: 100, default: 50 }]
      };
      await page.locator('input[accept=".sttrules"]').setInputFiles({
        name: "horror.sttrules", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(rules))
      });
      await page.getByLabel("Name for this copy").fill("Lighthouse");
      await click("Use in project");
    }
    await click("Keep draft");
  }
  const form = page.getByRole("heading", { name: "Create project" }).locator("../..");
  await form.getByLabel("Parent directory").fill(projectDirectory);
  await form.getByLabel("Name", { exact: true }).fill("Party");
  await form.getByRole("button", { name: "Create", exact: true }).click();
  await click("Build world");
  const world = page.getByRole("heading", { name: "Build world" }).locator("../..");
  await world.getByRole("combobox").selectOption(item ? "Item" : "Character");
  const title = item ? "Signet" : "Mara";
  await world.getByLabel("Name").fill(title);
  await world.getByLabel("Description").fill(item ? "Two swans" : "Harbor pilot");
  await world.getByRole("button", { name: "Create node" }).click();
  const worldNode = page.getByRole("article", { name: title, exact: true });
  await worldNode.dblclick();
  return worldNode;
}

test("keeps optional item details across edits without losing zero or fractional weight", async ({ page, projectDirectory }) => {
  const item = await openWorldNode(page, projectDirectory, "5e", true);
  const fields = { Value: "0", Weight: "0.25", Rarity: "Rare", Properties: "Silver seal" };
  const field = (name: string) => page.getByRole(["Value", "Weight"].includes(name) ? "spinbutton" : "textbox", { name, exact: true });
  for (const [label, value] of Object.entries(fields)) await field(label).fill(value);
  await page.locator("form").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByLabel("Weight", { exact: true })).toHaveCount(0);
  await item.dblclick();
  for (const [label, value] of Object.entries(fields)) await expect(field(label)).toHaveValue(value);
});

test("edits a narrow character sheet by keyboard without persisting trial hit points", async ({ page, projectDirectory }) => {
  const worldNode = await openWorldNode(page, projectDirectory, "5e");
  await page.setViewportSize({ width: 430, height: 820 });
  const sheet = page.locator("summary").filter({ hasText: "Character sheet" });
  await sheet.press("Enter");
  const charm = page.getByLabel("Charisma", { exact: true });
  await charm.fill("18");
  const trial = page.getByLabel(/^Trial resources/).first();
  await trial.fill("2");
  await page.locator("summary").filter({ hasText: "Calculated values" }).first().press("Enter");
  await expect(page.locator('output[aria-label="Persuasion"]')).toHaveText("6");
  expect(await sheet.locator("..").evaluate(d => d.scrollWidth <= d.clientWidth + 1)).toBe(true);
  await page.locator("form").getByRole("button", { name: "Save", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await worldNode.dblclick();
  await sheet.press("Enter");
  await expect(charm).toHaveValue("18");
  await expect(trial).toHaveValue("");
});

test("uses custom horror fields and wraps long names", async ({ page, projectDirectory }) => {
  await openWorldNode(page, projectDirectory, "horror");
  await page.setViewportSize({ width: 430, height: 820 });
  const sheet = page.locator("summary").filter({ hasText: "Character sheet" });
  await sheet.press("Enter");
  await expect(page.getByLabel(will)).toHaveAttribute("placeholder", "50");
  await expect(page.getByLabel("Charisma")).toHaveCount(0);
  expect(await sheet.locator("..").evaluate(d => d.scrollWidth <= d.clientWidth + 1)).toBe(true);
});

test("narrative characters only have the ordinary editor", async ({ page, projectDirectory }) => {
  await openWorldNode(page, projectDirectory, "narrative");
  await expect(page.locator("form").getByLabel("Label", { exact: true })).toHaveValue("Mara");
  await expect(page.getByText(/Character sheet/)).toHaveCount(0);
});
