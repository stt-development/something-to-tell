"""Scoped portable and executable exports must not drop or broaden a rule."""

import os
import shutil

import pytest

from services.runtime.stt_runtime.export.executable_projection import ExecutableProjectionService
from services.runtime.stt_runtime.export.ink import InkExportService
from services.runtime.stt_runtime.export.ink_compiler import OfficialInkCompiler
from services.runtime.stt_runtime.export.projection import ExportProjectionService
from services.runtime.stt_runtime.export.serialization import JsonExportAdapter, YamlExportAdapter
from services.runtime.stt_runtime.export.yarn_spinner import OfficialYarnCompiler, YarnSpinnerExportService
from services.runtime.stt_runtime.schemas.rule_bindings import BINDINGS_KEY
from services.runtime.tests.test_export_projection import _changed, _options
from services.runtime.tests.test_rule_bindings import ENTRY, ROUTE, gate, use

ACTION = use("action", "flow_transition", "dock-gate", "open", "Consequence")


def projected(gate, bindings=(ROUTE, ACTION), repeat="per_visit"):
    registry, state = gate
    doc = registry.inspect(state.session_id).document
    nodes = doc.model_dump()["nodes"]
    for node in nodes:
        if node["id"] == "seal":
            node["metadata"]["narrative_rule"]["clause_ids"].append("start")
            node["metadata"]["narrative_rule"]["expression"] = "flags.permit and not visited.open and visited.dock"
        if node["id"] == "open":
            for step in node["metadata"]["narrative_rule"]["steps"]:
                step["repeat_policy"] = repeat
    route = next(t for t in doc.flow_transitions if t.id == "dock-gate")
    updated = _changed(doc, nodes=nodes,
        flow_transitions=[route.model_copy(update={"condition": "not flags.alarm", "label": "Enter"})],
        story_flow_nodes=[m for m in doc.story_flow_nodes if m.node_id in {"dock", "gate"}],
        project_metadata={BINDINGS_KEY: {"version": 1, "bindings": [b.model_dump() for b in bindings]}})
    return ExportProjectionService().build(updated, _options(scope="story_flows", flow_ids=["main"])).projection


@pytest.mark.parametrize("adapter", [JsonExportAdapter(), YamlExportAdapter()])
def test_portable_rules_close_over_unplaced_inputs(gate, adapter):
    result = projected(gate, (ROUTE,))
    assert {node.id for node in result.nodes} == {"dock", "gate", "seal", "open"}
    assert result.narrative_state.rule_bindings == [ROUTE]
    payload = adapter.serialize(result)
    assert adapter.deserialize(payload) == result
    assert payload == adapter.serialize(projected(gate, (ROUTE,)))


@pytest.mark.parametrize("renderer", [InkExportService, YarnSpinnerExportService])
def test_named_export_matches_inline_guard_and_ordered_steps(gate, renderer):
    source = projected(gate)
    executable = ExecutableProjectionService().build(source)
    inline = projected(gate, (ACTION,))
    routes = inline.story_flows.transitions
    routes[0] = routes[0].model_copy(update={"condition": "(not flags.alarm) and (flags.permit and not visited.open and visited.dock)"})
    assert executable.flows == ExecutableProjectionService().build(inline).flows
    assert [op.effect.payload.flag for op in executable.operations] == ["open", "alarm"]
    assert source.story_flows.transitions[0].condition == "not flags.alarm"
    rendered = renderer(compiler_policy="disabled").build(executable)
    assert rendered.payload, rendered.diagnostics
    if renderer is YarnSpinnerExportService:
        variable = renderer._state_variable(["visited", "dock"])
        assert f"<<set ${variable} = true>>".encode() in rendered.payload
    # In pinned compiler CI exercise these exact bytes, not just a legacy golden.
    ink = os.getenv("STT_TEST_INKLECATE") or shutil.which("inklecate")
    yarn = shutil.which("ysc")
    if renderer is InkExportService and ink:
        result = OfficialInkCompiler(ink).validate(rendered.payload)
        assert result.status == "valid", (result.detail, rendered.payload)
    if renderer is YarnSpinnerExportService and yarn:
        result = OfficialYarnCompiler(yarn).validate(rendered.payload)
        assert result.status == "valid", (result.detail, rendered.payload)


@pytest.mark.parametrize("binding,reason", [(ENTRY, "entry"), (ACTION, "atomic")])
def test_unrepresentable_semantics_block_both_targets(gate, binding, reason):
    executable = ExecutableProjectionService().build(projected(gate, (binding,), "once"))
    for renderer in (InkExportService, YarnSpinnerExportService):
        rendered = renderer(compiler_policy="disabled").build(executable)
        assert rendered.payload is None
        assert any(d.message_key == "export.diagnostic.rule-" + reason and d.owner.id == binding.owner.owner_id
                   for d in rendered.diagnostics)
