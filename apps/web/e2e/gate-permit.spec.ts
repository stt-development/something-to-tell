import type { Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "./temporaryProject";

async function openGate(page:Page, projectDirectory:string){
  const root=fileURLToPath(new URL("../../../",import.meta.url));
  // Exercise the shipped walkthrough, including its real project state, not editor playtest flags.
  execFileSync("uv",["run","python","-c",[
    "from pathlib import Path",
    "import sys",
    "from services.runtime.scripts.build_desktop_runtime import prepare_example",
    "from services.runtime.stt_runtime import desktop_example",
    "folder=Path(sys.argv[1])",
    "prepare_example(folder)",
    "desktop_example.EXAMPLE=folder/'aurora-gate.json'",
    "desktop_example.install_example(folder)"
  ].join("\n"),projectDirectory],{cwd:root});
  await page.goto(`http://127.0.0.1:${Number(process.env.STT_E2E_WEB_PORT ?? 1420)}`);
  const button=(name:string|RegExp)=>page.getByRole("button",{name,exact:typeof name==="string"});
  await button("Open").click();
  const dialog=page.getByRole("heading",{name:"Open project"}).locator("../..");
  await dialog.getByLabel("Projects directory").fill(projectDirectory);
  await button("Refresh project list").click();
  const loaded=page.waitForResponse(r=>r.url().includes("/narrative-state/projects/") && r.ok());
  await button(/Project Aurora/).filter({hasText:projectDirectory}).click();
  await loaded;
  return button;
}

test("Gate earns a permit through a transition and resets it on restart", async ({page,projectDirectory})=>{
  const button=await openGate(page,projectDirectory);
  await button("Play Main Story").click();
  await button(/Collect a permit before inspection/).click();
  await button(/Show the permit/).click();
  await button(/Present the ledger/).click();
  await button(/Embargo disproved/).click();
  await expect(page.getByText("Ending reached",{exact:true})).toBeVisible();
  await button("Restart").click();
  await button(/Begin inspection/).click();
  await expect(button(/Show the permit/)).toBeDisabled();
  await expect(button(/Persuade Ilya/)).toBeEnabled();
});

test("selects an authored permit flag without typing a state path",async({page,projectDirectory})=>{
  const button=await openGate(page,projectDirectory);
  await button("Story").click();
  await button("Edit transition to Dockmaster Warning").first().click();
  const form=page.locator(".story-transition-inline");
  await form.getByRole("button",{name:/^Edit condition:/}).click();
  const raw=form.getByLabel("Condition",{exact:true});
  const type=form.getByRole("combobox",{name:"Type",exact:true});
  const object=form.getByLabel("Object",{exact:true});
  for (const kind of ["inventory","visited"]) {
    await type.selectOption(kind);
    await expect(button("Apply condition")).toBeDisabled();
    await object.selectOption({label:"Sealed Ledger"});
    await form.getByRole("checkbox",{name:"Sealed Ledger"}).check();
    await expect(form.getByText("Available",{exact:true})).toBeVisible();
  }
  await type.selectOption("quests");
  await object.selectOption({label:"Smuggler Route"});
  await form.getByLabel("Check").selectOption("completed");
  await form.getByRole("combobox",{name:"Smuggler Route"}).selectOption("completed");
  await expect(form.getByText("Available",{exact:true})).toBeVisible();
  await type.selectOption("flags");
  await form.getByLabel("Choose a project flag").selectOption({label:"permit"});
  await expect(form.getByText("Locked",{exact:true})).toBeVisible();
  await form.getByLabel("Check").selectOption({label:"Is not set"});
  await expect(form.getByText("Available",{exact:true})).toBeVisible();
  await expect(raw).toHaveValue("");
  await button("Apply condition").click();
  await expect(form.getByText("permit: Is not set")).toBeVisible();
  await raw.focus();
  await expect(raw).toHaveValue("(flags.permit == false)");
});

test("Story keeps the playback dividers clear of adjacent tools", async ({page,projectDirectory}) => {
  const button = await openGate(page, projectDirectory);
  await button("Story").click();
  const play = button("Play Main Story");
  await expect(play).toBeVisible();
  // Story ends the left toolbar at the divider, immediately before the history group.
  const gaps = await play.evaluate(element => {
    const wrapper = element.parentElement!;
    const left = wrapper.previousElementSibling!.getBoundingClientRect();
    const right = wrapper.nextElementSibling!.getBoundingClientRect();
    const undo = element.closest("header")!.querySelector(".history-controls button")!.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return [left.width, right.width, box.left - left.right, right.left - box.right, undo.left - right.right];
  });
  expect(gaps).toEqual([1, 1, 8, 8, 8]);
});
