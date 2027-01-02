import { expect, it, vi } from "vitest";
import { createDefaultProjectSettings, PROJECT_FORMAT_VERSION, PROJECT_SETTINGS_VERSION } from "@something-to-tell/contracts/project-manifest";
import { RuntimeApiError } from "../../runtime/transport";
import { saveSettings } from "./saveSettings";

const baseline = {
  format_version: PROJECT_FORMAT_VERSION, project_id: "aurora", name: "Aurora", description: "",
  created_at: "", updated_at: "", saved_revision: 3, settings_version: PROJECT_SETTINGS_VERSION,
  settings: createDefaultProjectSettings(), asset_paths: []
};
const command = { name: baseline.name, description: "", settings: baseline.settings, expected_history_revision: 2 };
const stale = new RuntimeApiError("stale", "history_revision_stale", 409, null, {history_revision: 3});

it("does not overwrite a changed provider after a history conflict", async () => {
  const latest = structuredClone(baseline);
  latest.settings.agent_providers.default_provider_profile_id = "another-profile";
  const api = {
    updateProjectSettings: vi.fn().mockRejectedValue(stale),
    inspectProjectSession: vi.fn().mockResolvedValue({document: {manifest: latest}})
  };
  await expect(saveSettings(api, "session", baseline, command)).rejects.toBe(stale);
  expect(api.updateProjectSettings).toHaveBeenCalledTimes(1);
});

it("never repeats a failed retry or an ambiguous write", async () => {
  const api = {
    updateProjectSettings: vi.fn().mockRejectedValue(stale),
    inspectProjectSession: vi.fn().mockResolvedValue({document: {manifest: baseline}})
  };
  await expect(saveSettings(api, "session", baseline, command)).rejects.toBe(stale);
  expect(api.updateProjectSettings).toHaveBeenCalledTimes(2);
  expect(api.updateProjectSettings).toHaveBeenLastCalledWith("session", {...command, expected_history_revision: 3});
  api.updateProjectSettings.mockClear().mockRejectedValue(new Error("offline"));
  await expect(saveSettings(api, "session", baseline, command)).rejects.toThrow("offline");
  expect(api.updateProjectSettings).toHaveBeenCalledTimes(1);
});
