import { openAuroraFixture } from "./projectFixture";
import { expect, test } from "./temporaryProject";

test("offers quest drop actions and only creates a connected stage on confirmation", async ({ page }) => {
  await openAuroraFixture(page);
  await page.getByRole("button", { name: "Quest: Smuggler Route", exact: true }).click();
  await page.getByTestId("rf__node-node-smuggler-route").locator(".narrative-node-title").dblclick();
  const map = page.getByRole("region", { name: "Stage map" });
  const undo = page.getByRole("button", { name: "Undo draft change" });
  const pane = map.locator(".react-flow__pane");
  const branch = map.locator('[data-handleid="branch-present-ledger"]');
  const menu = page.getByRole("menu");
  await branch.locator("..").getByRole("button").click({ button: "right" });
  await expect(menu.getByRole("menuitem", { name: "Delete branch" })).toBeVisible();
  await page.keyboard.press("Escape");
  await branch.dragTo(pane, { targetPosition: { x: 120, y: 80 } });
  await expect(menu.getByRole("menuitem", { name: "Internal target" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(undo).toBeDisabled();
  const plus = map.locator('[data-id="stage-secure-ledger"] .source').first();
  await plus.dragTo(pane, { targetPosition: { x: 120, y: 80 } });
  await menu.getByRole("menuitem", { name: "Internal target" }).click();
  await expect(menu.getByRole("menuitem", { name: "Choose the harbor route" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(undo).toBeDisabled();
  await plus.dragTo(pane, { targetPosition: { x: 120, y: 80 } });
  await menu.getByRole("menuitem", { name: "Connect to a new stage" }).click();
  await expect(map.locator(".react-flow__node")).toHaveCount(3);
  await expect(map.locator(".react-flow__edge")).toHaveCount(2);
  await undo.click();
  await expect(map.locator(".react-flow__node")).toHaveCount(2);
  await expect(map.locator(".react-flow__edge")).toHaveCount(1);
  await page.getByRole("button", { name: "Stage list" }).click();
  const row = page.locator('[data-canon-owner-id="branch-present-ledger"]');
  await row.click({ button: "right", position: { x: 4, y: 5 } });
  await expect(menu.getByRole("menuitem", { name: "Delete branch" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Delete stage" })).toHaveCount(0);
});

test("offers map commands for the exact dialogue answer and empty space", async ({ page }) => {
  await openAuroraFixture(page);
  await page.getByRole("button", { name: "Dialogue: Dockmaster Warning", exact: true }).click();
  await page.getByTestId("rf__node-node-dock-dialogue").locator(".narrative-node-title").dblclick();
  await page.getByRole("button", { name: "Dialogue map" }).click();
  const map = page.getByRole("region", { name: "Dialogue map" });
  const answer = map.locator('[data-map-owner="answer-show-ledger"] button');
  await answer.hover();
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await answer.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add choice" }).click();
  await map.getByLabel("Prompt").fill("Which way?");
  await map.getByRole("button", { name: "Create", exact: true }).click();
  await expect(map.getByLabel("Prompt")).toHaveValue("Which way?");
  await page.getByRole("button", { name: "Undo draft change" }).click();
  await map.locator(".react-flow__pane").click({ button: "right", position: { x: 20, y: 25 } });
  await expect(page.getByRole("menuitem", { name: "Add line" })).toBeVisible();
  await page.keyboard.press("Escape");
  await answer.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(page.getByText(/Delete this answer/)).toBeVisible();
});

for (const quest of [false, true]) {
  test("places a new " + (quest ? "stage" : "line") + " at the original right click after zoom", async ({ page }) => {
    await openAuroraFixture(page);
    const title = quest ? "Quest: Smuggler Route" : "Dialogue: Dockmaster Warning";
    await page.getByRole("button", { name: title, exact: true }).click();
    await page.getByTestId("rf__node-" + (quest ? "node-smuggler-route" : "node-dock-dialogue")).locator(".narrative-node-title").dblclick();
    if (!quest) await page.getByRole("button", { name: "Dialogue map" }).click();
    const map = page.getByRole("region", { name: quest ? "Stage map" : "Dialogue map" });
    await map.getByRole("button", { name: "Zoom out" }).click();
    const pane = map.locator(".react-flow__pane");
    const box = (await pane.boundingBox())!;
    const point = { x: Math.round(box.x + box.width - 110), y: Math.round(box.y + 75) };
    const cards = map.locator(".react-flow__node");
    const count = await cards.count();
    await page.mouse.click(point.x, point.y, { button: "right" });
    await page.getByRole("menuitem", { name: quest ? "Add stage" : "Add line" }).click();
    await expect(cards).toHaveCount(count + 1);
    await expect.poll(() => cards.evaluateAll((elements, p) => Math.min(...elements.map(el => {
      const b = el.getBoundingClientRect();
      return Math.hypot(b.x + b.width / 2 - p.x, b.y + b.height / 2 - p.y);
    })), point)).toBeLessThan(3);
  });
}
