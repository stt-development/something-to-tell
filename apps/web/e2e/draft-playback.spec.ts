import { openAuroraFixture, openGateFixture } from "./projectFixture";
import { expect, test } from "./temporaryProject";

for (const quest of [false, true]) {
  test("playtests and discards a private " + (quest ? "quest" : "dialogue") + " draft", async ({ page }) => {
    await openAuroraFixture(page);
    const title = quest ? "Quest: Smuggler Route" : "Dialogue: Dockmaster Warning";
    await page.getByRole("button", { name: title, exact: true }).click();
    await page.getByTestId("rf__node-" + (quest ? "node-smuggler-route" : "node-dock-dialogue")).locator(".narrative-node-title").dblclick();
    const editor = page.getByRole("dialog", { name: /^Edit/ });
    const text = quest ? editor.getByLabel("Objective", { exact: true }) : editor.locator("[data-script-turn]").first();
    await text.fill("Temporary edit");
    const writes: string[] = [];
    page.on("request", r => {
      if (/\/(quests|dialogues|project-sessions)\//.test(r.url()) && ["PUT","PATCH","POST"].includes(r.method())) writes.push(r.url());
    });
    await editor.getByRole("button", { name: "Playtest" }).click();
    const panel = page.getByRole("dialog", { name: "Playtest" });
    const from = panel.getByLabel("Start from");
    const initial = await from.inputValue();
    const notice = panel.getByText(/skips node entry checks and effects/);
    await expect(notice).toHaveCount(0);
    await from.selectOption({index:1});
    await expect(notice).toBeVisible();
    await panel.getByRole("button", { name: "Start playtest" }).click();
    await expect(panel.getByRole("button", { name: "Restart" })).toBeVisible();
    await expect(notice).toBeVisible();
    await panel.getByRole("button", { name: "Restart" }).click();
    await from.selectOption(initial);
    await expect(notice).toHaveCount(0);
    const prepared = page.waitForResponse(r => r.url().endsWith("/playback/prepare") && r.request().method() === "POST");
    await panel.getByRole("button", { name: "Start playtest" }).click();
    const result = await (await prepared).json();
    expect(result.definition, JSON.stringify(result.facts ?? result.detail)).toBeTruthy();
    await expect(panel.getByRole("button", { name: "Restart" })).toBeVisible();
    if (!quest) {
      await expect(panel.getByText("Temporary edit", { exact: false })).toBeVisible();
      await panel.getByRole("button", { name: /^Show Ilya the sealed ledger/ }).click();
      await expect(panel.getByText("Ending reached")).toBeVisible();
      await panel.getByRole("button", { name: "Back", exact: true }).click();
      await expect(panel.getByRole("button", { name: /^Show Ilya the sealed ledger/ })).toBeVisible();
    }
    const restarted = page.waitForResponse(r => r.request().method() === "DELETE" && r.url().includes("/playback/sessions/"));
    await panel.getByRole("button", { name: "Restart" }).click();
    expect((await restarted).ok()).toBe(true);
    await expect(panel.getByLabel("Start from")).toBeVisible();
    await panel.getByRole("button", { name: "Start playtest" }).click();
    const closed = page.waitForResponse(r => r.request().method() === "DELETE" && r.url().includes("/playback/sessions/"));
    await panel.getByRole("button", { name: quest ? "Edit" : /^Edit: Show Ilya/ , exact: true }).click();
    expect((await closed).ok()).toBe(true);
    await expect(editor.locator("[data-canon-owner-id]:focus")).toHaveCount(1);
    await expect(text).toHaveValue("Temporary edit");
    await expect(editor.getByRole("button", { name: "Undo draft change" })).toBeEnabled();
    expect(writes).toEqual([]);
    await editor.getByRole("button", { name: "Back to workspace" }).click();
    await editor.getByRole("button", { name: /Discard/ }).click();
  });
}

test("tests a quest draft condition with a temporary flag and returns to the first stage", async ({ page }) => {
  await openAuroraFixture(page);
  await page.getByRole("button", { name: "Quest: Smuggler Route", exact: true }).click();
  await page.getByTestId("rf__node-node-smuggler-route").locator(".narrative-node-title").dblclick();
  const editor = page.getByRole("dialog", { name: /^Edit quest/ });
  await editor.getByRole("button", { name: "Stage list" }).click();
  const row = editor.locator('[data-canon-owner-id="branch-present-ledger"]');
  await row.getByLabel("Condition", { exact: true }).fill("flags.permit");
  await row.getByLabel("Branch label").fill("Cross the gate");
  for (const permit of [false, true]) {
    await editor.getByRole("button", { name: "Playtest" }).click();
    const modal = page.getByRole("dialog", { name: "Playtest" });
    await expect(modal.getByLabel("Start from")).toHaveValue("stage-secure-ledger");
    if (permit) {
      await modal.getByRole("checkbox", { name: "permit" }).check();
    }
    await modal.getByRole("button", { name: "Start playtest" }).click();
    const branch = modal.getByRole("button", { name: "Cross the gate", exact: true });
    if (permit) {
      await branch.click();
      await expect(modal.getByText(/→ Cross the gate/)).toBeVisible();
      await modal.getByRole("button", { name: "Back", exact: true }).click();
      await expect(branch).toBeEnabled();
    } else {
      await expect(branch).toBeDisabled();
      await expect(modal.getByText(/Locked:/).first()).toBeVisible();
    }
    await modal.getByRole("button", { name: "Close dialog" }).click();
  }
  await editor.getByRole("button", { name: "Back to workspace" }).click();
  await editor.getByRole("button", { name: /Discard/ }).click();
});

for (const [width, height] of [[1280, 720], [1440, 900]] as const) {
  test("walks the gate routes at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openGateFixture(page);
    for (const [title, id, flag, choice] of [
      ["Dialogue: Dockmaster Warning", "node-dock-dialogue", "permit", "Show the permit"],
      ["Dialogue: Dockmaster Warning", "node-dock-dialogue", "", "Persuade Ilya"],
      ["Dialogue: Dockmaster Warning", "node-dock-dialogue", "", "Walk away"],
      ["Quest: Smuggler Route", "node-smuggler-route", "map", "Take the tunnel"]
    ] as const) {
      await page.getByRole("button", { name: title, exact: true }).click();
      await page.getByTestId("rf__node-" + id).locator(".narrative-node-title").dblclick();
      const editor = page.getByRole("dialog", { name: /^Edit/ });
      await editor.getByRole("button", { name: "Playtest" }).press("Enter");
      const modal = page.getByRole("dialog", { name: "Playtest" });
      if (flag) {
        await modal.getByRole("checkbox", { name: flag }).check();
      }
      await modal.getByRole("button", { name: "Start playtest" }).click();
      await modal.getByRole("button", { name: choice, exact: true }).press("Enter");
      await expect(modal.getByText("Ending reached")).toBeVisible();
      if (flag === "map") await expect(modal.getByText(/Sealed Ledger: .*→ Party/)).toHaveCount(1);
      else await expect(modal.getByText(/Go ahead/)).toHaveCount(choice === "Walk away" ? 0 : 1);
      await expect(modal).not.toContainText("holder_version");
      if (choice === "Persuade Ilya") await expect(modal).toContainText(/Sealed Ledger: .*→ Mara Vale/);
      await page.keyboard.press("Escape");
      await editor.getByRole("button", { name: "Back to workspace" }).click();
    }
  });
}
