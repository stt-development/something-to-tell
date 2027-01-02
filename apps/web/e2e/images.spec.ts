import { openAuroraFixture } from "./projectFixture";
import type { Locator } from "@playwright/test";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "./temporaryProject";

// The replaced element itself must fit; overflow:hidden can mask an oversized image.
async function expectContained(preview: Locator) {
  await expect(preview.locator("img")).toBeVisible();
  expect(await preview.evaluate(button=>{
    const image=button.querySelector("img")!;
    const outer=button.getBoundingClientRect(), inner=image.getBoundingClientRect();
    return getComputedStyle(image).objectFit==="contain" &&
      inner.left>=outer.left-1 && inner.top>=outer.top-1 &&
      inner.right<=outer.right+1 && inner.bottom<=outer.bottom+1;
  })).toBe(true);
}

test("imports a project image, changes credits and confirms removal", async ({page, projectDirectory}) => {
  await page.setViewportSize({width:1024, height:720});
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  await page.getByRole("button", {name:"Create", exact:true}).click();
  const dialog = page.getByRole("heading", {name:"Create project"}).locator("../..");
  await dialog.getByLabel("Parent directory").fill(projectDirectory);
  await dialog.getByLabel("Name").fill("Illustrated");
  await dialog.getByRole("button", {name:"Create", exact:true}).click();
  await page.getByRole("button",{name:"Create story event"}).click();
  const header = page.locator("main > header");
  await expect(header.evaluate(el => el.scrollWidth <= el.clientWidth)).resolves.toBe(true);
  await header.getByRole("button", {name:"Image library"}).click();
  const library = page.getByRole("heading", {name:"Image library"}).locator("../..");
  await expect(library.getByText("No images yet")).toBeVisible();
  // Repository-owned icon, no external artwork or network.
  await library.locator('input[type="file"]').setInputFiles(fileURLToPath(new URL("../public/app-icon.png", import.meta.url)));
  await expect(library.getByRole("img").first()).toBeVisible();
  await expect.poll(() => library.locator("img").first().evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  await page.setViewportSize({width:720,height:640});
  await expect.poll(()=>library.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  const thumb=library.getByTitle("View image: app-icon.png");
  await expectContained(thumb);
  await thumb.focus();
  await thumb.press("Enter");
  const viewer=page.getByRole("dialog",{name:"View image"});
  await expect(viewer.locator("img")).toBeVisible();
  await viewer.getByTitle("Zoom in").click();
  await viewer.getByTitle("Actual size").click();
  await expect(viewer.getByTitle("Actual size")).toHaveText("100%");
  await viewer.getByTitle("Fullscreen").click();
  await page.keyboard.press("Escape");
  await expect(viewer.getByTitle("Fullscreen")).toHaveAttribute("aria-pressed","false");
  await page.keyboard.press("Escape");
  await expect(thumb).toBeFocused();
  await library.getByLabel("Name", {exact:true}).fill("Night sky");
  await library.getByRole("button", {name:"Save", exact:true}).click();
  await expect(library.getByText("Night sky")).toBeVisible();
  const images = readdirSync(projectDirectory, {recursive: true, encoding: "utf8"})
    .filter(path => /[\\/]assets[\\/]images-[^\\/]+[\\/].+\.png$/.test(path));
  expect(images).toEqual([expect.stringMatching(/Night sky-[0-9a-f]{8}\.png$/)]);
  await library.getByLabel("Unused only").check();
  await library.getByRole("button",{name:"Delete"}).click();
  await library.getByRole("alert").getByRole("button",{name:"Delete"}).click();
  await expect(library.getByText("No images yet")).toBeVisible();
});

for (const [action,title] of [["Create story event","Opening Event"],["Create first scene","Opening Scene"]] as const)
test("cancels, attaches, crops and inspects an image: "+title, async ({page, projectDirectory}) => {
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  await page.getByRole("button", {name:"Create", exact:true}).click();
  const dialog = page.getByRole("heading", {name:"Create project"}).locator("../..");
  await dialog.getByLabel("Parent directory").fill(projectDirectory);
  await dialog.getByLabel("Name").fill("Gallery");
  await dialog.getByRole("button", {name:"Create", exact:true}).click();
  await page.getByRole("button",{name:action}).click();
  await page.getByRole("button",{name:"Graph",exact:true}).click();
  await page.getByTestId(/rf__node-/).filter({hasText:title}).first().dblclick();
  const launch = page.getByRole("button",{name:"Images: "+title});
  const panel = page.getByRole("dialog",{name:"Edit images"});
  const upload = () => panel.locator("input[type=file]").setInputFiles(fileURLToPath(new URL("../public/app-icon.png",import.meta.url)));
  await expect(launch.locator("svg.lucide-image-off")).toBeVisible();
  await launch.click();
  const cancelPicker = async () => {
    const picker = page.waitForEvent("filechooser");
    await panel.getByRole("button", {name: "Import image"}).click();
    // Playwright intercepts the system picker, so reproduce its native cancel event.
    await (await picker).element().dispatchEvent("cancel", {bubbles: true, cancelable: false});
    await expect(panel).toBeVisible({timeout: 2000});
  };
  await cancelPicker();
  await expect(panel.getByText("Assigned images (0)")).toBeVisible();
  await upload();
  await expect(panel.getByText("app-icon.png")).toBeVisible();
  await cancelPicker();
  await expect(panel.getByText("app-icon.png")).toBeVisible();
  await panel.getByRole("button",{name:"Cancel"}).click();
  await launch.click();
  await expect(panel.getByText("Assigned images (0)")).toBeVisible();
  await expect(panel.locator("input[type=file]")).toBeEnabled();
  for (const type of ["paste","drop"]) {
    const consumed = await panel.evaluate((element,{type,data})=>{
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(data), c=>c.charCodeAt(0))],"icon.png",{type:"image/png"}));
      return !element.dispatchEvent(type==="paste"
        ? new ClipboardEvent(type,{clipboardData:transfer,bubbles:true,cancelable:true})
        : new DragEvent(type,{dataTransfer:transfer,bubbles:true,cancelable:true}));
    },{type,data:readFileSync(new URL("../public/app-icon.png",import.meta.url)).toString("base64")});
    expect(consumed).toBe(true);
    await expect(panel.getByText("Assigned images (1)")).toBeVisible();
    if(type==="paste") await panel.getByTitle("Unlink").click();
  }
  await panel.getByTitle("Thumbnail crop").click();
  await panel.getByRole("slider",{name:"Left"}).press("ArrowRight");
  await panel.getByRole("button",{name:"Save",exact:true}).click();
  await expect(panel).toBeHidden();
  await expectContained(launch);
  await launch.click();
  const viewer=page.getByRole("dialog",{name:"View image"});
  await expect(viewer.locator("img")).toBeVisible();
  await viewer.getByRole("button",{name:"Images",exact:true}).click();
  await expect(viewer).toBeHidden();
  await expect(panel.getByText("Assigned images (1)")).toBeVisible();
  await panel.getByTitle("Thumbnail crop").click();
  await expect(panel.getByRole("slider",{name:"Left"})).toHaveValue("0.01");
  await panel.getByRole("button",{name:"Cancel"}).click();
  await page.getByRole("button",{name:"Close dialog"}).first().click();
  const card=page.getByTestId(/rf__node-/).filter({hasText:title}).first();
  const thumb=card.getByTitle("View image: icon.png");
  await expect(thumb.locator("img")).toBeVisible();
  if(title==="Opening Scene"){
    const header=await card.locator(".narrative-node-title").boundingBox();
    const cover=await thumb.boundingBox();
    expect(cover!.width).toBeGreaterThan(cover!.height);
    expect(cover!.y+cover!.height).toBeLessThanOrEqual(header!.y+header!.height);
  }
  const before=await card.boundingBox();
  await thumb.click();
  await expect(page.getByRole("dialog",{name:"View image"}).locator("img")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(thumb).toBeFocused();
  expect(await card.boundingBox()).toEqual(before);
  await expect(launch).toBeHidden();
  await page.getByRole("button",{name:"Story",exact:true}).click();
  const story=page.locator(".story-document-workspace");
  const art=story.getByTitle("View image: icon.png");
  await expectContained(art);
  await story.getByTitle("Show illustrations").click();
  await expect(art).toHaveCount(0);
  await story.getByTitle("Show illustrations").click();
  await expect(art).toBeVisible();
});

test("refines a generated scene cover before importing it", async ({page, projectDirectory}) => {
  // Intercept the paid boundary only. The gallery and image store are real.
  const png = readFileSync(new URL("../public/app-icon.png", import.meta.url));
  const requests: unknown[] = [];
  await page.route("**/images/generate", route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ contentType: "image/png", body: png });
  });
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  const dialog = page.getByRole("heading", { name: "Create project" }).locator("../..");
  await dialog.getByLabel("Parent directory").fill(projectDirectory);
  await dialog.getByLabel("Name").fill("Illustration");
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("button", { name: "Create first scene" }).click();
  await page.getByRole("button", { name: "Graph", exact: true }).click();
  await page.getByTestId(/rf__node-/).filter({ hasText: "Opening Scene" }).first().dblclick();
  const launch = page.getByRole("button", { name: "Images: Opening Scene" });
  await launch.click();
  const gallery = page.getByRole("dialog", { name: "Edit images" });
  await gallery.getByRole("button", { name: "Generate" }).click();
  const generator = page.getByRole("dialog", { name: "Image generator" });
  await generator.getByRole("textbox").fill("Castle");
  await generator.getByRole("button", { name: "Generate" }).click();
  await expect(generator.getByRole("img", {name: "Generated image preview"})).toBeVisible();
  await generator.getByRole("textbox").fill("At dusk");
  await generator.getByRole("button", { name: "Apply changes" }).click();
  await expect(generator.getByRole("textbox")).toHaveValue("");
  expect(requests).toEqual([{ prompt: "Castle" }, { prompt: "At dusk", previous: png.toString("base64") }]);
  await generator.getByRole("button", { name: "Use image" }).click();
  await expect(gallery.getByText("Assigned images (1)")).toBeVisible();
  await gallery.getByRole("button", { name: "Save", exact: true }).click();
  await expectContained(launch);
});

test("saves an image model and restores it when settings reopen", async ({page}) => {
  const profile = { profile_id: "art", provider: "openai", label: "Art" };
  const models = [{ id: "gpt-image-1", label: "GPT Image", capabilities: ["image_generation"] }];
  await page.route("**/canon-provider-profiles**", route => route.fulfill({
    json: route.request().url().includes("/models") ? { profile, models } : { profiles: [profile] }
  }));
  await openAuroraFixture(page);
  const button = (name: string) => page.getByRole("button", {name, exact: true});
  await button("Project settings").click();
  await expect(page.getByRole("heading", {name: "Image generator"})).toBeVisible();
  await expect(page.getByLabel("Image provider profile")).toBeVisible();
  const model = page.getByLabel("Image model");
  await expect(model).toBeVisible();
  await page.getByLabel("Default provider profile").selectOption("art");
  await model.selectOption("gpt-image-1");
  // A gallery write can finish before the workspace receives its new undo revision.
  let conflict = true;
  await page.route("**/project-sessions/*/settings", async route => {
    if (conflict) {
      conflict = false;
      const url = new URL(route.request().url());
      const session = url.pathname.split("/").at(-2)!;
      const imported = await page.request.post(new URL("/api/images/commands", url).href, {
        headers: {"X-Project-Session-Id": session},
        data: {command: {action: "import", revision: route.request().postDataJSON().expected_history_revision,
          credits: {name: "New illustration"}},
          data: readFileSync(new URL("../public/app-icon.png", import.meta.url)).toString("base64")}
      });
      expect(imported.ok()).toBe(true);
    }
    await route.continue();
  });
  await button("Save settings").click();
  await expect(page.getByRole("heading", {name: "Project settings"})).toHaveCount(0);
  expect(conflict).toBe(false);
  await button("Project settings").click();
  await expect(model).toBeVisible();
  await expect(model).toHaveValue("gpt-image-1");
  // A real failure must remain visible in the form without discarding the draft.
  await page.route("**/project-sessions/*/settings", route => route.fulfill({
    status: 409, json: {detail: {code: "project_settings_save_failed"}}
  }), {times: 1});
  await model.selectOption("");
  await button("Save settings").click();
  await expect(page.getByText("Project settings could not be saved.", {exact: true})).toBeVisible();
  await expect(model).toHaveValue("");
  await button("Save settings").click();
  await expect(page.getByRole("heading", {name: "Project settings"})).toHaveCount(0);
});
