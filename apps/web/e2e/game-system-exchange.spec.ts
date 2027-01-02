import { readFile } from "node:fs/promises";
import { expect, test } from "./temporaryProject";

test("cancelling the file picker leaves a clean or edited system open", async ({ page }) => {
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  for (const action of ["Create", "Tabletop RPG", "System builder"]) await click(action);
  const builder = page.getByRole("dialog", { name: "System builder" });
  for (const name of ["", "Unfinished system"]) {
    if (name) await builder.getByLabel("English name").fill(name);
    const picker = page.waitForEvent("filechooser");
    await click("Import .sttrules");
    // Playwright intercepts the OS picker. Reproduce its bubbling, non-cancelable event.
    await (await picker).element().dispatchEvent("cancel", { bubbles: true, cancelable: false });
    await expect(builder).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(builder.getByLabel("English name")).toHaveValue(name);
  }
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toBeVisible();
});

test("downloads a revision and confirms only an independent copy after review", async ({ page }) => {
  const copies: unknown[] = [];
  const system = JSON.parse(await readFile(new URL("../../../packages/contracts/fixtures/game-system-v1.json", import.meta.url), "utf8"));
  const content = JSON.stringify(system);
  const api = "**/game-systems/library";
  // Exercise actual file selection, downloads and the runtime parser. Never mutate the user's library.
  await page.route(api, async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: [{
      name: system.name, system_id: system.system_id, revision_id: system.revision_id, archived: false, number: 2
    }] });
    copies.push(route.request().postDataJSON());
    return route.fulfill({ json: { system } });
  });
  await page.route(api + "/sys-7/rev-2/export", route => route.fulfill({ json: content }));
  await page.route(api + "/preview", async route => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    await route.fulfill({ response, json: { ...await response.json(), same_name: true, version: "same" } });
  });

  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  for (const action of ["Create", "Tabletop RPG", "System builder"]) await button(action).click();
  await page.getByLabel("English name").fill("Work in progress");
  const download = page.waitForEvent("download");
  await button("Export .sttrules").click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("City-v2.sttrules");
  expect(JSON.parse(await readFile(await file.path(), "utf8"))).toEqual(system);
  async function upload(text: string) {
    const picker = page.waitForEvent("filechooser");
    await button("Import .sttrules").click();
    await (await picker).setFiles({ name: file.suggestedFilename(), mimeType: "application/octet-stream",
      buffer: Buffer.from(text) });
  }
  await upload(content.replace('"City"', '"City","en":"Other"'));
  await expect(page.getByRole("alert")).toContainText("occurs twice");
  await upload(content);
  const review = page.getByRole("dialog", { name: "Import game system" });
  await expect(review).toContainText("This revision is already in your library");
  await expect(review.getByLabel("Name for this copy")).toHaveValue("City (copy)");
  await page.keyboard.press("Escape");
  await expect(review).toBeHidden();
  expect(copies).toHaveLength(0);
  await upload(content);
  await review.getByLabel("Name for this copy").fill("City 2");
  await button("Import as copy").click();
  await expect(page.getByText("Copy imported: City 2")).toBeVisible();
  expect(copies).toEqual([expect.objectContaining({ action: "copy", system: {
    ...system, name: { ...system.name, en: "City 2" }
  } })]);
  await expect(page.getByLabel("English name")).toHaveValue("Work in progress");
});
