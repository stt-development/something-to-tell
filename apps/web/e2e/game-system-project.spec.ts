import { fileURLToPath } from "node:url";
import { expect, test } from "./temporaryProject";

test("assigns at creation and edits only the embedded project copy", async ({ page, projectDirectory }) => {
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const click = (name: string) => button(name).click();
  for (const action of ["Create", "Tabletop RPG", "System builder", "Duplicate template: 5e (2024)", "Keep draft"])
    await click(action);
  const form = page.getByRole("heading", { name: "Create project" }).locator("../..");
  await form.getByLabel("Parent directory").fill(projectDirectory);
  await form.getByLabel("Name", { exact: true }).fill("Harbor");
  await form.getByRole("button", { name: "Create", exact: true }).click();
  await click("Project settings");
  await expect(button("Narrative")).toBeDisabled();
  await click("Compare with library");
  await expect(button("Save settings")).toBeDisabled();
  await button("Cancel").click();
  await expect(button("Save settings")).toBeEnabled();
  // Neither opening the copy nor committing a local edit needs the author's library.
  const calls: string[] = [];
  await page.route("**/game-systems/library**", route => {
    calls.push(route.request().method());
    return route.abort();
  });
  await click("System builder");
  const name = page.getByRole("dialog", { name: "System builder" }).getByLabel("English name");
  await expect(name).toHaveValue("5e (2024)");
  await expect(button("Save to library")).toHaveCount(0);
  await expect(button("Save as new template")).toBeVisible();
  await name.fill("Harbor rules");
  await click("Attributes");
  await page.getByLabel("Maximum", { exact: true }).first().fill("25");
  await click("Keep draft");
  await expect(page.getByText("Maximum: 30 → 25")).toBeVisible();
  await expect(button("Save settings")).toBeDisabled();
  await page.getByLabel("Choose resolution: Strength").selectOption("incoming");
  await click("Save settings");
  await expect(page.getByRole("heading", { name: "Project settings" })).toHaveCount(0);
  await click("Project settings");
  await click("System builder");
  await expect(name).toHaveValue("Harbor rules");
  await click("Attributes");
  await expect(page.getByLabel("Maximum", { exact: true }).first()).toHaveValue("25");
  expect(calls).toEqual([]);
});

test("imports a system into the draft without publishing a template", async ({ page }) => {
  const writes: string[] = [];
  page.on("request", req => {
    if (req.method() === "POST" && req.url().endsWith("/game-systems/library")) writes.push(req.url());
  });
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  for (const action of ["Create", "Tabletop RPG", "System builder"]) await click(action);
  const file = new URL("../../../services/runtime/stt_runtime/tabletop/presets/basic-d20.sttrules", import.meta.url);
  await page.locator('input[accept=".sttrules"]').setInputFiles(fileURLToPath(file));
  await page.getByLabel("Name for this copy").fill("Personal adventure");
  await click("Use in project");
  await expect(page.getByLabel("English name")).toHaveValue("Personal adventure");
  await click("Keep draft");
  await expect(page.getByText("Draft: Personal adventure", { exact: false })).toBeVisible();
  expect(writes).toEqual([]);
});
