// @ts-expect-error Vitest supplies Node at runtime; production web types intentionally omit it.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { GameSystemV1 } from "@something-to-tell/contracts/game-system";
import { trialVariants } from "./dice";
import { finishDraft } from "./draft";
import { editTemplate, forkDraft } from "./library";
import { projectFixture } from "../../testFixtures/projectFixtures";
import { projectSessionToGraphSnapshot } from "../../runtime/projections";

// Exercise the actual offline files rather than a second set of UI fixtures.
function profile(name: string): GameSystemV1 {
  const path = "../../../../../services/runtime/stt_runtime/tabletop/presets/" + name + ".sttrules";
  return JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
}

test("settings hydrate the exact embedded revision without reading the catalog", () => {
  const response = projectFixture("aurora").response;
  expect(projectSessionToGraphSnapshot(response).projects[0]?.tabletop).toBeUndefined();
  const system = profile("basic-d20");
  const tabletop = { version: 1, system, language: "ru", bilingual: false } as const;
  const document = { ...response.document, project_metadata: { stt_tabletop: tabletop } };
  const project = projectSessionToGraphSnapshot({ ...response, document }).projects[0]!;
  expect(finishDraft(editTemplate(project.tabletop!))?.revision_id).toBe(system.revision_id);
});

test.each(["basic-d20", "5e-2024"])("copies %s without losing formulas or credits", name => {
  const system = profile(name);
  const draft = editTemplate({ system, language: "ru", bilingual: false });
  const copy = forkDraft(draft);
  expect(copy.system_id).not.toBe(system.system_id);
  expect(copy.origin?.system_id).toBe(system.system_id);
  const result = finishDraft(copy)!;
  expect(result.credits).toEqual(system.credits);
  expect(result.definitions).toEqual(expect.arrayContaining([...system.definitions]));
  const base = draft.dice[0]!;
  expect(trialVariants(draft.dice, base)?.high.mode).toBe("highest");
  expect(trialVariants(draft.dice, { ...base, bonus: "1" })).toBeUndefined();
});

test("shared bonuses remain editable after saving without changing the source", () => {
  const source = editTemplate({ system: profile("5e-2024"), language: "en", bilingual: false });
  const copy = forkDraft(source);
  expect(copy.skills.filter(s => s.linked)).toHaveLength(24);
  const skill = copy.skills[0]!;
  skill.linked!.enabled = false;
  skill.mode = "raw";
  skill.name = { ...skill.name, en: "Diplomacy" };
  const reopened = editTemplate({ ...copy, system: finishDraft(copy)! });
  expect(reopened.skills[0]).toEqual(skill);
  expect(source.skills[0]!.linked!.enabled).toBe(true);
});
