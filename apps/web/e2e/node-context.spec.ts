import { selectFullNode } from "./canvasNodeInteractions";
import { openAuroraFixture } from "./projectFixture";
import { expect, test } from "./temporaryProject";

test("follows a character appearance and returns to the dossier", async ({page}) => {
  await openAuroraFixture(page);
  await page.getByTestId("rf__node-node-hero").dblclick();
  await page.locator("summary").filter({hasText:"Appearances"}).click();
  await page.getByRole("button",{name:/Your guild forged/}).click();
  await expect(page.locator('[role="dialog"] [data-canon-owner-id="line-mara-challenge"]')).toBeFocused();
  await page.getByRole("button",{name:"Back to workspace"}).click();
  await expect(page.getByRole("textbox",{name:"Label",exact:true})).toHaveValue("Mara Vale");
});

test("distinguishes authored ledger transfers from possible quest rewards", async ({page}) => {
  await openAuroraFixture(page);
  await page.getByTestId("rf__node-node-sealed-ledger").dblclick();
  await expect(page.getByText("Initial holder: Ilya Voss")).toBeVisible();
  const alternatives = page.locator("details").filter({hasText:"Possible transfers"});
  await alternatives.locator("summary").click();
  await expect(alternatives).toContainText("Show Ilya the sealed ledger");
  await expect(alternatives).not.toContainText("Order the crew");
  await expect(page.locator("summary").filter({hasText:"Quest usage"})).toBeVisible();
  await alternatives.getByRole("button",{name:"Open source"}).first().click();
  await expect(page.locator('[role="dialog"] [data-canon-owner-id="line-ilya-concedes"]')).toBeFocused();
});

test("focuses an existing nested placement from the scene", async ({page}) => {
  await openAuroraFixture(page);
  const scene = page.getByTestId("rf__node-node-opening");
  await selectFullNode(scene);
  await scene.locator(".narrative-node-title-text").dblclick();
  const contents = page.locator("details").filter({has:page.locator("summary",{hasText:"Contents"})});
  await contents.locator("summary").click();
  await contents.getByRole("button",{name:/Dockmaster Warning/}).click();
  await expect(page.getByTestId("rf__node-node-dock-dialogue")).toHaveClass(/selected/);
});

test("follows an explicit Lore reference and returns to the original fact", async ({page}) => {
  await openAuroraFixture(page);
  await page.getByTestId("rf__node-node-embargo").dblclick();
  const links = page.locator("details").filter({has:page.locator("summary",{hasText:"Explicit references"})});
  await links.locator("summary").click();
  await links.getByRole("button",{name:/Opening Dock/}).click();
  await page.getByRole("button",{name:"Back to Silver Embargo"}).click();
  await expect(page.getByRole("textbox",{name:"Label",exact:true})).toHaveValue("Silver Embargo");
});
