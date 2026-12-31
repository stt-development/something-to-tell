import { expect, it } from "vitest";
import { rulesFilename, rulesError } from "./RuleExchange";
import { RuntimeApiError } from "../../runtime/transport";
import { tr } from "../../localization/i18n";

it("keeps Unicode names but never uses the file name as a path", () => {
  expect(rulesFilename("../Город: 5e", 3)).toBe("Город 5e-v3.sttrules");
  expect(rulesFilename("../", 1)).toBe("rules-v1.sttrules");
  expect(rulesFilename("A".repeat(300), 11)).toBe("A".repeat(80) + "-v11.sttrules");
});

it("localizes format errors without printing raw transport payloads", () => {
  expect(rulesError(new RuntimeApiError("internal", "gameSystem.duplicateKey", 422)))
    .toBe(tr("gameSystem.duplicateKey"));
  expect(rulesError(new Error("internal"))).toBe(tr("library.failed"));
});
