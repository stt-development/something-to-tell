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

test("only the permit route grants the flag required by the reply", () => {
  const draft = gateFixture();
  const reply = draft.dialogues[0].document.elements.find(e => e.kind === "choice")
    .options.find(o => o.text === "Show the permit");
  const routes = draft.flow_transitions.filter(t => t.source_node_id === "node-opening"
    && t.target_node_id === "node-dock-dialogue" && !t.condition);
  assert.equal(routes.length, 2);
  assert.equal(draft.flow_initial_states.find(s => s.flow_id === "flow-main-story").flags.permit, undefined);
  const grant = draft.narrative_effects.find(e => e.operation === "set_flag" && "flags." + e.payload.flag === reply.condition);
  const owners = draft.narrative_effect_bindings.filter(b => b.effect_id === grant.id);
  assert.deepEqual(owners.map(b => [b.owner_kind, b.owner_id]), [
    ["flow_transition", routes.find(t => t.label === "Collect a permit before inspection").id]
  ]);
});

test("shares the ledger condition and opens the route only on the final transition", () => {
  const data = gateFixture();
  const { bindings } = data.project_metadata.narrative_rule_bindings;
  const checks = bindings.filter(b => b.kind === "Condition");
  assert.deepEqual(checks.map(b => b.definition_id), ["node-ledger-condition", "node-ledger-condition"]);
  assert.equal(new Set(checks.map(b => b.owner.owner_id)).size, 2);
  assert.equal(bindings.find(b => b.kind === "Consequence").owner.owner_id, "flow-transition-inspection-route");
});
