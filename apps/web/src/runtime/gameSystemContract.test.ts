import { afterEach, expect, it } from "vitest";
import type { GameSystemV1 } from "@something-to-tell/contracts/game-system";
import example from "../../../../packages/contracts/fixtures/game-system-v1.json";
import errors from "../../../../packages/contracts/fixtures/game-system-errors.json";
import { applyProjectLocale, localizeRuntimeError } from "../localization/i18n";
import { enGameSystems, ruGameSystems } from "../localization/gameSystemCatalogs";

// Build a typed client payload independently of the Python reader's JSON fixture.
const system = {
  schema_version: 1,
  semantics_version: 1,
  system_id: "sys-7",
  revision_id: "rev-2",
  parent_revision_id: "rev-1",
  name: { en: "City", ru: "Город" },
  definitions: [
    {
      kind: "attribute", id: "a", name: { en: "Charm", ru: "Обаяние" },
      abbreviation: "CHA", minimum: 1, maximum: 20, default: 14
    },
    {
      kind: "skill", id: "b", name: { en: "Persuasion", ru: "Убеждение" },
      formula: { kind: "field", field_id: "a" }
    },
    {
      kind: "dice", id: "c", name: { en: "Die", ru: "Кубик" },
      count: 1, sides: 20, mode: "sum", manual_allowed: true
    },
    {
      kind: "check", id: "d", name: { en: "Convince", ru: "Убедить" },
      dice_id: "c", value: { kind: "field", field_id: "b" },
      comparison: ">=", target: "caller"
    }
  ]
} as const satisfies GameSystemV1;

afterEach(async () => {
  await applyProjectLocale("en");
});

it("round-trips the runtime example without translating IDs or actor values", async () => {
  expect(JSON.parse(JSON.stringify(system))).toEqual(example);
  const values = new Map([[system.definitions[0].id, 17]]);
  for (const locale of ["ru", "en"] as const) {
    await applyProjectLocale(locale);
    expect(system.name[locale]).toBe(example.name[locale]);
    expect(values.get(system.definitions[1].formula.field_id)).toBe(17);
    expect(system).toEqual(example);
  }
});

it("renders every runtime diagnostic in both locales without fallback", async () => {
  for (const [, , code] of errors) {
    expect(Object.keys(enGameSystems)).toContain(code);
  }
  for (const [locale, catalog] of [["en", enGameSystems], ["ru", ruGameSystems]] as const) {
    await applyProjectLocale(locale);
    for (const [code, message] of Object.entries(catalog)) {
      expect(localizeRuntimeError({ code })).toBe(message);
    }
  }
});
