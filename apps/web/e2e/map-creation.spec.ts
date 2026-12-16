import { openAuroraFixture } from "./projectFixture";
import { expect, test } from "./temporaryProject";

test("starts a blank dialogue on the map and adds a separate connected turn", async ({ page }) => {
  await openAuroraFixture(page);
  await page.route("**/dialogues/node-dock-dialogue", (route) => route.fulfill({ json: {
    dialogue_version: 1, participants: [], entry_element_id: null, elements: []
  } }));
  await page.getByRole("button", { name: "Dialogue: Dockmaster Warning", exact: true }).click();
  await page.getByTestId("rf__node-node-dock-dialogue").locator(".narrative-node-title").dblclick();
  const editor = page.getByRole("dialog", { name: "Edit dialogue: Dockmaster Warning" });
  await editor.getByRole("button", { name: "Dialogue map" }).click();
  const map = editor.getByRole("region", { name: "Dialogue map" });
  const add = map.getByRole("button", { name: "Add line" });
  await add.click();
  await map.getByLabel("Text", { exact: true }).fill("Hello");
  await add.click();
  await map.getByLabel("Text", { exact: true }).fill("Welcome");
  await map.getByRole("button", { name: "Create", exact: true }).click();
  const cards = map.locator(".react-flow__node");
  await expect(cards).toHaveCount(2);
  await expect(cards.last()).toContainText("Welcome");
  await expect(map.locator(".react-flow__edge")).toHaveCount(1);
  await editor.getByRole("button", { name: "Undo draft change" }).click();
  await expect(cards).toHaveCount(1);
  await editor.getByRole("button", { name: "Redo draft change" }).click();
  await expect(cards).toHaveCount(2);
  await editor.getByRole("button", { name: "Back to workspace" }).click();
  await editor.getByRole("button", { name: /Discard/ }).click();
});

test("redirects an existing quest arrow and keeps branch controls aligned", async ({ page }) => {
  await openAuroraFixture(page);
  await page.getByRole("button", { name: "Quest: Smuggler Route", exact: true }).click();
  await page.getByTestId("rf__node-node-smuggler-route").locator(".narrative-node-title").dblclick();
  const editor = page.getByRole("dialog", { name: "Edit quest: Smuggler Route" });
  await editor.getByRole("button", { name: /^Rewards \(/ }).click();
  await expect(editor.getByLabel("Search Rewards")).toBeFocused();
  const map = editor.getByRole("region", { name: "Stage map" });
  await map.getByRole("button", { name: "Add stage" }).click();
  await map.getByLabel("Title", { exact: true }).fill("Alternate");
  await map.getByRole("button", { name: "Close details" }).click();
  await map.getByRole("button", { name: "Fit map" }).click();
  const target = map.locator(".react-flow__node").filter({ hasText: "Alternate" }).locator(".target");
  // Fit map schedules a frame. Wait for the new target to be on screen and stable before measuring it.
  await expect(target).toBeInViewport();
  await target.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const box = await target.boundingBox();
  if (!box) throw new Error("Missing stage input");
  const arrow = map.locator(".react-flow__edgeupdater-target").first();
  await arrow.hover({ timeout: 5000 });
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 15 });
  await page.mouse.up();
  await expect(map.getByLabel("Internal target").locator("option:checked")).toHaveText("Alternate");
  await expect(map.locator(".react-flow__edge")).toHaveCount(1);
  await expect(map.getByRole("button", { name: "State effects" })).toBeVisible();
  await map.getByLabel("Internal target").selectOption({ index: 0 });
  await expect(map.getByRole("button", { name: "Add outcome" })).toBeEnabled();
  await editor.getByRole("button", { name: "Stage list" }).click();
  const row = editor.locator('[aria-current=true] .authoring-answer').first();
  const tops = await row.locator("input,select").evaluateAll((fields) => fields.map((el) => el.getBoundingClientRect().top));
  expect(tops.length).toBe(3);
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(1);
  await editor.getByRole("button", { name: "Back to workspace" }).click();
  await editor.getByRole("button", { name: /Discard/ }).click();
});
