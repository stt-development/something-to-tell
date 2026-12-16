import { openAuroraFixture } from "./projectFixture";
import { expect, test } from "./temporaryProject";

test("keeps script and stage list readable and navigable as the workspace resizes", async ({ page }) => {
  await openAuroraFixture(page);
  for (const [kind, name, id] of [
    ["Dialogue", "Dockmaster Warning", "node-dock-dialogue"],
    ["Quest", "Smuggler Route", "node-smuggler-route"]
  ] as const) {
    await page.getByRole("button", { name: kind + ": " + name, exact: true }).click();
    await page.getByTestId("rf__node-" + id).locator(".narrative-node-title").dblclick();
    const editor = page.getByRole("dialog", { name: "Edit " + kind.toLowerCase() + ": " + name });
    if (kind === "Quest") {
      await editor.getByRole("button", { name: "Stage list" }).click();
      const outline = editor.getByRole("navigation", { name: "Stages" });
      await outline.getByRole("button").last().click();
      await expect(editor.locator("article[data-canon-owner-id]").last()).toBeFocused();
    }
    for (const width of [1920, 1280, 1024]) {
      await page.setViewportSize({ width, height: 800 });
      const body = editor.locator(".authoring-body");
      await expect(body).toBeVisible();
      const bounds = await body.evaluate((el) => ({ width: el.clientWidth, overflow: el.scrollWidth - el.clientWidth }));
      expect(bounds.width).toBeLessThanOrEqual(860);
      expect(bounds.overflow).toBeLessThanOrEqual(1);
    }
    await expect(editor.getByRole("button", { name: "Undo draft change" })).toBeDisabled();
    await editor.getByRole("button", { name: "Back to workspace" }).click();
  }
});
