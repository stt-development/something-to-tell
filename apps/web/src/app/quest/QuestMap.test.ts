import { connectStage } from "./QuestMapEditor";
import { expect, it } from "vitest";
import { createQuestDocument, type QuestStage } from "../../quest/contracts";
import { projectQuest } from "./QuestMap";

function stage(id: string, ...targets: (string | null)[]): QuestStage {
  return { id, title: id, description: "", branches: targets.map((target_stage_id, i) => ({
    id: id + i, label: "Route", condition: "", target_stage_id
  })) };
}

it("places a shared destination once, terminates loops and separates disconnected stages", () => {
  const draft = { ...createQuestDocument("Gate", ""), entry_stage_id: "gate",
    stages: [stage("gate", "door", "tunnel"), stage("tunnel", "report"), stage("door", "report"),
      stage("report", "gate", null), stage("lost", "lost")] };
  const before = JSON.stringify(draft);
  const map = projectQuest(draft);
  expect(map.depth.get("report")).toBe(2);
  expect(map.routes.filter((edge) => edge.target === "report")).toHaveLength(2);
  expect(map.depth.has("lost")).toBe(false);
  expect(map.owner.get("tunnel0")).toBe("tunnel");
  expect(map.positions[1]).not.toEqual(map.positions[2]);
  expect(JSON.stringify(draft)).toBe(before);
});

it("does not invent stages, effects or an entry for an empty document", () => {
  const draft = { ...createQuestDocument("Gate", ""), entry_stage_id: null, stages: [] };
  expect(projectQuest(draft).positions).toEqual([]);
  expect(draft.stages).toEqual([]);
});

it("creates two paths to one delivery stage and retargets a single branch into a loop", () => {
  const draft = { ...createQuestDocument("Gate", ""), entry_stage_id: "gate",
    stages: [stage("gate", "door", "tunnel"), stage("tunnel"), stage("door"), stage("report")] };
  const joined = connectStage(connectStage(draft, "door", null, "report"), "tunnel", null, "report");
  expect(projectQuest(joined).routes.filter((r) => r.target === "report")).toHaveLength(2);
  expect(joined.stages).toHaveLength(4);
  const branch = joined.stages[1]!.branches[0]!.id;
  expect(connectStage(joined, "tunnel", branch, "tunnel")).toBe(joined);
  expect(connectStage(joined, "door", branch, "gate")).toBe(joined);
  const loop = connectStage(joined, "tunnel", branch, "gate");
  expect(projectQuest(loop).routes).toContainEqual({ source: "tunnel", origin: branch, target: "gate" });
  expect(joined.stages[1]!.branches[0]?.target_stage_id).toBe("report");
});
