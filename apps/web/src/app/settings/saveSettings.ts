import type { ProjectManifestV2 } from "@something-to-tell/contracts/project-manifest";
import type { ProjectSessionSettingsUpdate } from "@something-to-tell/contracts/project-session";
import type { RuntimeProjectSessionPersistence } from "../../runtime/apiTypes";
import { RuntimeApiError } from "../../runtime/transport";

/** A gallery edit can advance history before its refresh reaches the settings form. */
export async function saveSettings(
  api: Pick<RuntimeProjectSessionPersistence, "updateProjectSettings" | "inspectProjectSession">,
  session: string,
  baseline: ProjectManifestV2 | null,
  command: ProjectSessionSettingsUpdate
) {
  try {
    return await api.updateProjectSettings(session, command);
  } catch (error) {
    // Only retry a definite rejection. Rules approvals are revision-bound.
    if (!(error instanceof RuntimeApiError) || error.code !== "history_revision_stale"
      || !baseline || command.tabletop || command.migration) throw error;
    const revision = error.parameters.history_revision;
    if (typeof revision !== "number" || !Number.isSafeInteger(revision)
      || revision <= command.expected_history_revision) throw error;
    const { document } = await api.inspectProjectSession(session);
    const latest = document.manifest;
    if (latest.project_id !== baseline.project_id || latest.name !== baseline.name
      || latest.description !== baseline.description
      || JSON.stringify(latest.settings) !== JSON.stringify(baseline.settings)) throw error;
    // Keep the server's revision guard for any intervening changes. No retry loop.
    return api.updateProjectSettings(session, { ...command, expected_history_revision: revision });
  }
}
