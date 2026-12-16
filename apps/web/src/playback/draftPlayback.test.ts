import { expect, it, vi } from "vitest";
import type { RuntimePlaybackPersistence } from "../runtime/apiTypes";
import { DraftPlayback, prepareDraft, type DraftContext } from "./draftPlayback";

const context: DraftContext = { project: "p", state: null, nodes: [{ id: "quest", position: { x: 0, y: 0 },
  data: { title: "Gate", kind: "Quest", summary: "", label: "", tags: [] } }] };
const draft = { quest_version: 1 as const, quest_giver_node_id: null, prerequisite_node_ids: [], reward_node_ids: [],
  entry_stage_id: "one", objective: "Pass", stages: ["one", "two"].map(id => ({ id, title: id, description: "", branches: [] })) };
const command = prepareDraft(context, "quest", draft, "two", { permit: true });

it("bounds a temporary entry and flags without altering the authored graph", () => {
  expect(command.snapshot.transitions).toEqual([]);
  expect(command.quest_documents.quest?.entry_stage_id).toBe("two");
  expect(command.initial_state.flags).toEqual({ permit: true });
  expect(draft.entry_stage_id).toBe("one");
  expect(context.nodes[0]?.data.questDocument).toBeUndefined();
});

it("reclaims late sessions after the editor leaves without touching main playback", async () => {
  const closePlayback = vi.fn();
  const api = { preparePlayback: async () => ({ definition: {} }), closePlayback,
    startPlayback: async () => { await run.close(); return { id: "private" }; } };
  const run = new DraftPlayback(api as unknown as RuntimePlaybackPersistence);
  expect(await run.start(command, true)).toBeUndefined();
  await run.close();
  expect(closePlayback).toHaveBeenCalledTimes(1);
  expect(closePlayback).toHaveBeenCalledWith("private");
});
