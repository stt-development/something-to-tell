import { test } from "node:test";
import assert from "node:assert/strict";
import { gateFixture } from "./aurora-gate.mjs";

test("isolates walkthroughs and binds a single one-time reward to the tunnel", () => {
  const draft = gateFixture();
  assert.notEqual(draft.manifest.project_id, gateFixture().manifest.project_id);
  assert.ok(draft.nodes.every(n => n.project_id === draft.manifest.project_id));
  const options = draft.dialogues[0].document.elements.find(e => e.kind === "choice").options;
  assert.equal(options.find(o => o.id === "answer-leave").next_element_id, null);
  const bindings = draft.narrative_effect_bindings.filter(b => b.owner_id === "branch-tunnel");
  assert.equal(bindings.length, 1);
  assert.equal(draft.narrative_effects.find(e => e.id === bindings[0].effect_id).repeat_policy, "once");
});
