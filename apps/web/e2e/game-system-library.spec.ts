import type { GameTemplate } from "@something-to-tell/contracts/game-system";
import { expect, test } from "./temporaryProject";

test("saves a named template, edits a revision and restores it from the archive", async ({ page }) => {
  // Do not write to the developer's personal library. SQLite is covered at the API boundary.
  let saved: GameTemplate | undefined;
  let archived = false;
  let number = 0;
  await page.route("**/game-systems/library**", async route => {
    const req = route.request();
    if (req.method() === "GET") {
      if (!req.url().endsWith("/library")) return route.fulfill({ json: saved });
      const system = saved?.system;
      return route.fulfill({ json: system ? [{
        system_id: system.system_id, revision_id: system.revision_id, number, name: system.name, archived
      }] : [] });
    }
    const body = req.postDataJSON();
    if (req.url().endsWith("/archive")) {
      archived = body.archived;
      return route.fulfill({ json: null });
    }
    expect(body.action).toBe(saved ? "revise" : "create");
    saved = { language: body.language, bilingual: body.bilingual,
      system: { ...body.system, system_id: "local", revision_id: "rev" + ++number } };
    return route.fulfill({ json: saved });
  });

  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const create = async () => {
    await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
    for (const name of ["Create", "Tabletop RPG", "System builder"]) await button(name).click();
  };
  await create();
  await button("Copy example").click();
  await button("Save to library").click();
  await page.getByLabel("Template name").fill("Harbor");
  await button("Save as new template").click();
  await expect(page.getByText("Saved in library", { exact: false })).toBeVisible();
  await create();
  await page.getByLabel("Search templates").fill("HARB");
  await button("Edit template").click();
  await expect(page.getByLabel("English name")).toHaveValue("Harbor");
  await button("Checks").click();
  await expect(page.getByText("50%", { exact: true })).toBeVisible();
  await button("Save to library").click();
  await page.getByLabel("Template name").fill("Canals");
  await button("Save revision").click();
  await expect(page.getByText("Revision 2")).toBeVisible();
  await button("Archive template").click();
  await expect(button("Edit template")).toHaveCount(0);
  await page.getByLabel("Archived", { exact: true }).check();
  await button("Restore template").click();
  await expect(button("Restore template")).toHaveCount(0);
  await page.getByLabel("Archived", { exact: true }).uncheck();
  await button("Duplicate template").click();
  await expect(page.getByLabel("English name")).toHaveValue("Canals");
  await button("Save to library").click();
  await expect(button("Save revision")).toHaveCount(0);
  await page.keyboard.press("Escape");
  expect(number).toBe(2);
});
