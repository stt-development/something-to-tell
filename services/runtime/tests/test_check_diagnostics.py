"""Broken checks are repairable, never silently exported as successful actions."""

import pytest

from services.runtime.stt_runtime.canon.engine import CanonRuleEngine
from services.runtime.stt_runtime.export.projection import ExportProjectionService
from services.runtime.stt_runtime.impact.projection import ProjectDependencyProjector
from services.runtime.stt_runtime.schemas.export import ExportOptionsV1
from services.runtime.stt_runtime.schemas.project_document import create_project_document
from services.runtime.stt_runtime.schemas.rule_bindings import BINDINGS_KEY, RuleBindings
from services.runtime.tests.test_check_run import binding, gate, setup


def checked(gate, kind="Event", **options):
    doc, _ = setup(gate, kind)
    doc.project_metadata[BINDINGS_KEY] = RuleBindings(
        version=1, bindings=[], checks=[binding(**options)]).model_dump(mode="json")
    return create_project_document(**doc.model_dump())


@pytest.mark.parametrize("reason,options", [
    ("actor", dict(actor_id="removed")),
    ("definition", dict(check_id="removed")),
    ("outcome", dict(failure=dict(kind="node", id="removed"))),
])
def test_canon_points_to_broken_choice(gate, reason, options):
    doc = checked(gate, **options)
    registry, session = gate
    snapshot = registry.capture_canon_input(session.session_id).model_copy(update={"document": doc})
    issue, = [i for i in CanonRuleEngine().evaluate(snapshot) if i.rule_id == "rule.invalid-check"]
    assert issue.scope.owner_id == "dock-gate"
    assert issue.recommendation_key.endswith(f".{reason}.recommendation")


def test_impact_covers_custody_and_both_destinations(gate):
    doc = checked(gate, requires=[dict(kind="item", item_id="ring", custody="held")],
                  failure=dict(kind="node", id="dock"))
    index = ProjectDependencyProjector().project(doc)
    assert {d.source.owner_id for d in index.dependencies
            if d.kind == "rule.input" and d.target.owner_id == "dock-gate"} == {"ring", "lyra", "dock", "gate"}


@pytest.mark.parametrize("target", ["ink", "yarn_spinner"])
def test_export_blocks_at_check_owner(gate, target):
    options = ExportOptionsV1(format=target, scope="whole_project", engine_tag_target=target)
    projection = ExportProjectionService().build(checked(gate), options).projection
    error, = [d for d in projection.diagnostics if d.parameters.get("record_type") == "tabletop_check"]
    assert error.severity == "error"
    assert (error.owner.kind, error.owner.id) == ("flow_transition", "dock-gate")


@pytest.mark.parametrize("kind,owner,dest,target", [
    ("Dialogue", "dialogue_option", "element", "yes"),
    ("Quest", "quest_branch", "route", "dock-gate"),
])
def test_nested_sources_keep_context(gate, kind, owner, dest, target):
    doc = checked(gate, kind, owner_kind=owner, owner_id="ask", context_node_id="dock",
                  success=dict(kind=dest, id=target))
    deps = ProjectDependencyProjector().project(doc).dependencies
    assert {d.source.owner_id for d in deps if d.kind == "rule.input" and d.target.owner_id == "ask"} == {
        "lyra", target}
    options = ExportOptionsV1(format="ink", scope="story_flows", story_flow_ids=["main"], engine_tag_target="ink")
    errors = ExportProjectionService().build(doc, options).projection.diagnostics
    issue, = [d for d in errors if d.parameters.get("record_type") == "tabletop_check"]
    assert (issue.owner.kind, issue.owner.context_id, issue.owner.id) == (owner, "dock", "ask")
