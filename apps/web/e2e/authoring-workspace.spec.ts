import { openAuroraFixture } from "./projectFixture";
import { expect, test } from "./temporaryProject";

test("keeps the quest draft after a rejected write and returns to the same viewport", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openAuroraFixture(page);
  await page.getByRole("button", { name: "Quest: Smuggler Route", exact: true }).click();
  const node = page.getByTestId("rf__node-node-smuggler-route");
  await node.locator(".narrative-node-title").dblclick();
  const viewport = page.locator(".react-flow__viewport").first();
  const transform = await viewport.evaluate((el) => el.style.transform);
  const editor = page.getByRole("dialog", { name: "Edit quest: Smuggler Route" });
  await expect(editor).toBeVisible();
  expect(await editor.boundingBox()).toEqual({ x: 0, y: 0, width: 1280, height: 720 });
  const stages = editor.getByRole("region", { name: "Stage map" });
  await expect(stages.locator(".react-flow__node")).toHaveCount(2);
  await expect(stages.locator(".react-flow__edge").first()).toBeVisible();
  const objective = editor.getByLabel("Objective", { exact: true });
  const before = await objective.inputValue();
  await objective.fill("Keep the ledger safe");
  await editor.getByRole("button", { name: "Undo draft change" }).click();
  await expect(objective).toHaveValue(before);
  await editor.getByRole("button", { name: "Redo draft change" }).click();
  await expect(objective).toHaveValue("Keep the ledger safe");
  const details = editor.getByRole("button", { name: "Details: Smuggler Route", exact: true });
  await details.click();
  const panel = editor.getByRole("complementary", { name: "Details: Smuggler Route" });
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Close details" }).press("Escape");
  await expect(details).toBeFocused();
  await expect(objective).toHaveValue("Keep the ledger safe");
  // Reject the first aggregate write only. Snapshot reconciliation still uses the real runtime.
  await page.route("**/quests/node-smuggler-route", (route) =>
    route.fulfill({ status: 409, json: { detail: "Rejected test write" } }), { times: 1 });
  await editor.getByRole("button", { name: "Save quest" }).click();
  await expect(editor.getByText(/Could not save your edits/)).toBeVisible();
  await expect(objective).toHaveValue("Keep the ledger safe");
  await editor.getByRole("button", { name: "Back to workspace" }).click();
  await editor.getByRole("button", { name: "Cancel" }).click();
  await expect(objective).toHaveValue("Keep the ledger safe");
  await editor.getByRole("button", { name: "Save quest" }).click();
  await expect(editor).toBeHidden();
  await expect(node).toBeVisible();
  await expect.poll(() => viewport.evaluate((el) => el.style.transform)).toBe(transform);
});

test("writes a two-speaker exchange inline and reopens its continuation", async ({ page }) => {
  await openAuroraFixture(page);
  await page.getByRole("button", { name: "Dialogue: Dockmaster Warning", exact: true }).click();
  const title = page.getByTestId("rf__node-node-dock-dialogue").locator(".narrative-node-title");
  await title.dblclick();
  const editor = page.getByRole("dialog", { name: "Edit dialogue: Dockmaster Warning" });
  const lines = editor.locator("[data-script-turn]");
  await expect(lines).toHaveCount(4);
  const answer = editor.locator('[data-canon-owner-id="answer-show-ledger"]').getByRole("textbox", { name: /^Answer/ });
  await editor.getByRole("navigation", { name: "Branches" })
    .getByRole("button", { name: await answer.inputValue(), exact: true }).click();
  await expect(editor.locator('[data-canon-owner-id="line-ilya-concedes"]')).toBeFocused();
  await expect(editor.getByRole("button", { name: "Undo draft change" })).toBeDisabled();
  const second = await lines.nth(1).inputValue();
  await lines.nth(1).focus();
  await editor.getByRole("button", { name: "Dialogue map", exact: true }).click();
  const map = editor.getByRole("region", { name: "Dialogue map" });
  const selected = map.getByRole("button", { pressed: true });
  await expect(selected).toContainText(second);
  for (const name of ["Compact blocks", "Expand blocks", "Arrange blocks", "Fit map"]) {
    await map.getByRole("button", { name }).click();
  }
  await expect(selected).toContainText(second);
  await expect(map.locator(".react-flow__edge").first()).toBeVisible();
  await editor.getByRole("button", { name: "Script", exact: true }).click();
  await expect(lines.nth(1).locator("xpath=ancestor::article[1]")).toBeFocused();
  await expect(editor.getByRole("button", { name: "Undo draft change" })).toBeDisabled();
  await lines.first().fill("Who goes there?");
  await lines.first().press("Shift+Enter");
  await page.keyboard.type("Show your papers.");
  await lines.first().press("Enter");
  await expect(lines.nth(1)).toBeFocused();
  await lines.nth(1).fill("I carry the ledger.");
  const speakers = editor.getByLabel("Speaker", { exact: true });
  const alternate = await speakers.first().evaluate((el: HTMLSelectElement) => el.selectedIndex === 0 ? 1 : 0);
  await speakers.nth(1).selectOption({ index: alternate });
  await editor.getByRole("button", { name: "Save dialogue" }).click();
  await expect(editor).toBeHidden();
  await title.dblclick();
  await expect(lines).toHaveCount(5);
  await expect(lines.first()).toHaveValue("Who goes there?\nShow your papers.");
  await expect(lines.nth(1)).toHaveValue("I carry the ledger.");
  await expect(speakers.nth(1)).not.toHaveValue(await speakers.first().inputValue());
  await editor.getByRole("button", { name: "Back to workspace" }).click();
});

test("edits one map answer and cancels a provisional turn without orphaning it", async ({ page }) => {
  await openAuroraFixture(page);
  await page.getByRole("button", { name: "Dialogue: Dockmaster Warning", exact: true }).click();
  await page.getByTestId("rf__node-node-dock-dialogue").locator(".narrative-node-title").dblclick();
  const editor = page.getByRole("dialog", { name: "Edit dialogue: Dockmaster Warning" });
  const button = editor.getByRole("button", { name: "Dialogue map", exact: true });
  await button.click();
  const map = editor.getByRole("region", { name: "Dialogue map" });
  const port = map.locator('[data-handleid="answer-show-ledger"]');
  await port.dragTo(map.locator(".react-flow__pane"), { targetPosition: { x: 25, y: 25 } });
  await expect(map.getByRole("button", { name: "Add line" })).toBeVisible();
  await map.getByRole("button", { name: "Add line" }).click();
  await map.getByRole("textbox").fill("Temporary");
  await map.getByRole("button", { name: "Cancel" }).click();
  await expect(editor.getByRole("button", { name: "Undo draft change" })).toBeDisabled();
  const target = map.locator('[data-nodeid="line-mara-orders-run"].target');
  // Target handles accept pointer events only after the pointer crosses the drag threshold.
  const box = await target.boundingBox();
  if (!box) throw new Error("Missing destination port");
  await port.hover();
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
  await page.mouse.up();
  const undo = editor.getByRole("button", { name: "Undo draft change" });
  await expect(undo).toBeEnabled();
  await undo.click();
  await port.locator("..").getByRole("button").press("Enter");
  await map.getByRole("combobox", { name: "Next" }).selectOption("line-mara-orders-run");
  await map.getByRole("button", { name: "External outcomes" }).click();
  await expect(editor.getByLabel("Outcomes for answer-show-ledger")).toBeFocused();
  const next = editor.locator('[data-canon-owner-id="answer-show-ledger"]').getByRole("combobox", { name: "Next" });
  await expect(next).toHaveValue("line-mara-orders-run");
  await editor.getByRole("button", { name: "Undo draft change" }).click();
  await expect(next).toHaveValue("line-ilya-concedes");
  await editor.getByRole("button", { name: "Back to workspace" }).click();
  await expect(editor).toBeHidden();
});

test("reopens two separate reply outcomes pointing at one existing event", async ({ page }) => {
  await openAuroraFixture(page);
  await page.getByRole("button", { name: "Dialogue: Dockmaster Warning", exact: true }).click();
  const title = page.getByTestId("rf__node-node-dock-dialogue").locator(".narrative-node-title");
  await title.dblclick();
  const editor = page.getByRole("dialog", { name: "Edit dialogue: Dockmaster Warning" });
  const owners = ["answer-show-ledger", "answer-run-blockade"];
  for (const owner of owners) {
    const area = editor.getByLabel("Outcomes for " + owner);
    await area.getByRole("button", { name: "Add outcome" }).click();
    await area.getByLabel("Target node").selectOption("node-mara-runs-blockade");
    await area.getByLabel("Outcome label").last().fill("Open gate");
    const saved = page.waitForResponse((response) =>
      response.request().method() === "POST" && response.url().endsWith("/dialogue-transitions"));
    await area.getByRole("button", { name: "Create outcome" }).click();
    expect((await saved).ok()).toBe(true);
  }
  await editor.getByRole("button", { name: "Save dialogue" }).click();
  await expect(editor).toBeHidden();
  await title.dblclick();
  for (const owner of owners) {
    const area = editor.getByLabel("Outcomes for " + owner);
    await expect(area.locator('input[value="Open gate"]')).toHaveCount(1);
  }
  await editor.getByRole("button", { name: "Back to workspace" }).click();
});

test("reopens a single shared delivery stage after editing two routes on the quest map", async ({ page }) => {
  await openAuroraFixture(page);
  await page.getByRole("button", { name: "Quest: Smuggler Route", exact: true }).click();
  const title = page.getByTestId("rf__node-node-smuggler-route").locator(".narrative-node-title");
  await title.dblclick();
  const editor = page.getByRole("dialog", { name: "Edit quest: Smuggler Route" });
  const map = editor.getByRole("region", { name: "Stage map" });
  for (const stage of ["Delivery", "Gate", "Tunnel"]) {
    await map.getByRole("button", { name: "Add stage" }).click();
    await map.getByLabel("Title").fill(stage);
    if (stage !== "Delivery") {
      await map.getByRole("button", { name: "Add branch" }).click();
      await map.getByLabel("Branch label").fill(stage + " route");
      await map.getByLabel("Internal target").selectOption({ label: "Delivery" });
    }
  }
  await editor.getByRole("button", { name: "Save quest" }).click();
  await expect(editor).toBeHidden();
  await title.dblclick();
  await expect(map.getByRole("button", { name: "Delivery", exact: true })).toHaveCount(1);
  await expect(map.locator(".react-flow__edge")).toHaveCount(3);
  await map.getByRole("button", { name: "Tunnel route", exact: true }).click();
  await editor.getByRole("button", { name: "Stage list" }).click();
  const branch = editor.locator('[aria-current=true][data-canon-owner-id]');
  await expect(branch).toBeFocused();
  await expect(branch.getByLabel("Branch label")).toHaveValue("Tunnel route");
  await editor.getByRole("button", { name: "Stage map" }).click();
  await expect(map.getByRole("button", { name: "Tunnel route", pressed: true })).toBeVisible();
  await map.getByRole("button", { name: "Delivery", exact: true }).click();
  await map.getByRole("button", { name: "Delete stage" }).click();
  await expect(editor.getByRole("alert")).toContainText("Incoming paths becoming endings: 2");
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  await editor.getByRole("button", { name: "Back to workspace" }).click();
});

for (const [width, height] of [[1280, 720], [1440, 900]] as const) {
test("parks a quest draft and camera while saving or discarding a linked dialogue at " + width, async ({ page }) => {
  await page.setViewportSize({ width, height });
  const label = "Talk to guard " + "at the harbor gate ".repeat(6).trim();
  await openAuroraFixture(page);
  await page.getByRole("button", { name: "Quest: Smuggler Route", exact: true }).click();
  await page.getByTestId("rf__node-node-smuggler-route").locator(".narrative-node-title").dblclick();
  const quest = page.getByRole("dialog", { name: "Edit quest: Smuggler Route" });
  await quest.getByRole("button", { name: "Stage list" }).click();
  const stage = quest.locator('[data-canon-owner-id="stage-secure-ledger"]');
  await stage.getByRole("button", { name: "Add branch" }).click();
  const branch = stage.locator("[data-canon-owner-id]").last();
  await branch.getByLabel("Branch label").fill(label);
  await branch.getByRole("button", { name: "Add outcome" }).click();
  await branch.getByRole("combobox").filter({ has: page.locator('option[value="node-dock-dialogue"]') }).selectOption("node-dock-dialogue");
  await branch.getByLabel("Outcome label").fill("Ask for entry");
  const write = page.waitForResponse((response) => response.url().endsWith("/quest-transitions"));
  await branch.getByRole("button", { name: "Create outcome" }).click();
  expect((await write).ok()).toBe(true);
  await quest.getByRole("button", { name: "Stage map" }).click();
  await quest.getByLabel("Objective", { exact: true }).fill("Uncommitted objective");
  const map = quest.getByRole("region", { name: "Stage map" });
  await expect(quest.getByText(/changed elsewhere/)).toHaveCount(0);
  await map.getByRole("button", { name: label }).click();
  const viewport = map.locator(".react-flow__viewport");
  const camera = await viewport.evaluate((el) => el.style.transform);
  for (const save of [false, true]) {
    const opener = map.getByRole("button", { name: "Open dialogue: Dockmaster Warning" });
    await expect(opener, "Linked dialogue before save=" + save).toBeVisible();
    await opener.click();
    const child = page.getByRole("dialog", { name: "Edit dialogue: Dockmaster Warning" });
    await child.locator("[data-script-turn]").first().fill("Request entry");
    if (save) await child.getByRole("button", { name: "Save dialogue" }).click();
    else {
      await child.getByRole("button", { name: "Smuggler Route" }).click();
      await child.getByRole("button", { name: /Discard/ }).click();
    }
    await expect(quest.getByLabel("Objective", { exact: true })).toHaveValue("Uncommitted objective");
    await expect(map.getByRole("button", { name: label, pressed: true })).toBeVisible();
    await expect.poll(() => viewport.evaluate((el) => el.style.transform)).toBe(camera);
  }
  await quest.getByRole("button", { name: "Back to workspace" }).click();
  await quest.getByRole("button", { name: /Discard/ }).click();
});
}
