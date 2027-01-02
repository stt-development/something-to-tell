import { openAuroraFixture, openKeepFixture } from "./projectFixture";
import { expect, test } from "./temporaryProject";

// The English adventure does not change language with the operator's interface.
for (const locale of ["en", "ru"] as const) {
  test("The Sunken Keep: persuasion and detour in " + locale, async ({ page }) => {
    await openKeepFixture(page, locale);
    const ru = locale === "ru";
    const click = (name: RegExp) => page.getByRole("button", { name }).click();
    await click(/Play The Sunken Keep|Запустить «The Sunken Keep»/);
    await click(/Approach the knight/);
    for (const face of [10, 11]) {
      // Hit the card padding, not the label or the dice icon.
      await page.getByRole("button", { name: /Defend the village/ }).locator("..").click({ position: { x: 6, y: 6 } });
      await click(/^(Manual|Вручную)$/);
      await page.getByLabel(ru ? "Кубик 1" : "Die 1").fill(String(face));
      await click(/^(Calculate|Рассчитать)$/);
      const result = page.getByLabel(ru ? "Результат проверки" : "Check result").first();
      if (face === 10) {
        await expect(result).toContainText(ru ? "Провал" : "Failure");
        await expect(page.getByRole("button", { name: /Take the dry flagstones/ })).toBeEnabled();
        await click(/^(Back|Назад)$/);
      } else {
        await expect(result).toContainText(ru ? "Успех" : "Success");
        await click(/Cross the bridge/);
        await click(/Return the stone/);
        await expect(page.getByText(/At dawn the children sing again/).first()).toBeVisible();
      }
    }
  });
}

test("the signet follows Torren without rolling", async ({ page }) => {
  await openKeepFixture(page, "en");
  const click = (name: RegExp) => page.getByRole("button", { name }).click();
  await click(/Play The Sunken Keep/);
  await click(/Approach the knight/);
  await click(/Search the shield/);
  await expect(page.getByRole("button", { name: /Lyra shows/ })).toBeEnabled();
  await click(/Give the signet/);
  await expect(page.getByRole("button", { name: /Lyra shows/ })).toBeDisabled();
  await click(/Torren shows/);
  await expect(page.getByRole("button", { name: /Cross the bridge/ })).toBeEnabled();
});

test("a Narrative project still needs no check to proceed", async ({ page }) => {
  await openAuroraFixture(page);
  await page.getByRole("button", { name: /Play Main Story/ }).click();
  await page.getByRole("button", { name: /Begin inspection/ }).click();
  await expect(page.getByRole("button", { name: /Show Ilya the sealed ledger/ })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Manual", exact: true })).toHaveCount(0);
});

// Both detours converge at the same once-only reward.
for (const trap of [true, false]) {
  test("return through the crypt " + (trap ? "with darts" : "on dry stones"), async ({ page }) => {
    await openKeepFixture(page, "en");
    const click = (name: RegExp) => page.getByRole("button", { name }).click();
    await click(/Play The Sunken Keep/);
    await click(/Approach the knight/);
    await click(/Defend the village/);
    await click(/^Manual$/);
    await page.getByLabel("Die 1").fill("10");
    await click(/^Calculate$/);
    await click(trap ? /Wade into the pool/ : /Take the dry flagstones/);
    if (trap) await click(/Slip through the door/);
    await click(/Return the stone/);
    await expect(page.getByText(/At dawn the children sing again/).first()).toBeVisible();
  });
}
