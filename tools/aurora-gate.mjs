/** Generate an isolated walkthrough from the reviewed fixture, never from a user's workspace. */
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function gateFixture() {
  const project = "gate-" + randomUUID();
  const data = JSON.parse(readFileSync(new URL("../fixtures/projects/project-aurora.v1.json", import.meta.url), "utf8"),
    (key, value) => key === "project_id" ? project : value);
  data.manifest.name = "Project Aurora · Gate";
  const turns = data.dialogues.find(d => d.node_id === "node-dock-dialogue").document.elements;
  const question = turns.find(t => t.id === "choice-mara-response");
  question.prompt = "How will you get past the guard?";
  const permit = question.options.find(o => o.id === "answer-show-ledger");
  Object.assign(permit, { text: "Show the permit", condition: "flags.permit" });
  question.options.unshift(
    { ...permit, id: "answer-persuade", text: "Persuade Ilya", condition: "" },
    { id: "answer-leave", text: "Walk away", condition: "", next_element_id: null });
  turns.find(t => t.id === "line-ilya-concedes").text = "Go ahead. Take the ledger with you.";
  // Full Playback starts from authored state, not the editor's temporary flags.
  const inspection = data.flow_transitions.find(t => t.id === "flow-transition-opening-dialogue");
  const collect = { ...inspection, id: "flow-transition-collect-permit", priority: 1,
    kind: "optional", label: "Collect a permit before inspection", is_default: false };
  data.flow_transitions.push(collect);
  data.flow_transitions.sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const grant = { ...data.narrative_effects[0], id: "effect-collect-permit", operation: "set_flag",
    payload: { flag: "permit" }, explanation: "Mara collects a harbor permit before meeting Ilya." };
  data.narrative_effects.push(grant);
  data.narrative_effect_bindings.push({ ...data.narrative_effect_bindings[0],
    id: "binding-collect-permit", effect_id: grant.id, owner_kind: "flow_transition",
    owner_id: collect.id, context_node_id: null, application_order: 0 });
  data.expected_validation.narrative_effect_count++;
  data.expected_validation.narrative_effect_binding_count++;
  const quest = data.quests.find(q => q.node_id === "node-smuggler-route").document;
  const entrance = quest.stages.find(s => s.id === quest.entry_stage_id);
  entrance.branches.push({ id: "branch-tunnel", label: "Take the tunnel", condition: "flags.map", target_stage_id: null });
  // Independent draft starts at initial custody, not the end of another playtest.
  const reward = structuredClone(data.narrative_effects.find(e => e.id === "effect-01-ledger-ilya-to-mara"));
  reward.id = "effect-tunnel-ledger";
  reward.explanation = "Ilya gives the party the ledger at the tunnel.";
  reward.payload.to_holder = { holder_version: 1, kind: "party" };
  data.narrative_effects.push(reward);
  const binding = data.narrative_effect_bindings.find(b => b.id === "binding-03-quest-reward");
  data.narrative_effect_bindings.push({ ...binding, id: "binding-tunnel", owner_id: "branch-tunnel",
    effect_id: reward.id, application_order: 0 });
  data.expected_validation.narrative_effect_count++;
  data.expected_validation.narrative_effect_binding_count++;
  // A single custody check governs both decisions; each transition remains editable.
  const present = data.flow_transitions.find(t => t.id === "flow-transition-dialogue-inspection");
  const reopen = data.flow_transitions.find(t => t.id === "flow-transition-inspection-route");
  const check = data.nodes.find(n => n.id === "node-ledger-condition");
  const result = data.nodes.find(n => n.id === "node-route-consequence");
  check.metadata.narrative_rule = { version: 1, kind: "Condition",
    expression: present.condition, clause_ids: ["mara-holds-ledger"] };
  present.condition = "visited.node-dock-dialogue";
  result.metadata.narrative_rule = { version: 1, kind: "Consequence", steps: [{
    id: "clear-embargo", operation: "set_flag", payload: { flag: "route_open" },
    repeat_policy: "per_visit", explanation: "Mara can now sail through Glass Harbor."
  }] };
  const bind = (id, route, node) => ({ id, definition_id: node.id, kind: node.type, flow_id: route.flow_id,
    owner: { owner_version: 1, owner_kind: "flow_transition", owner_id: route.id } });
  data.project_metadata.narrative_rule_bindings = { version: 1, bindings: [
    bind("present-ledger", present, check), bind("verify-ledger", reopen, check),
    bind("open-route", reopen, result)
  ] };
  return data;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(process.argv[2], JSON.stringify(gateFixture()), { flag: "wx" });
}
