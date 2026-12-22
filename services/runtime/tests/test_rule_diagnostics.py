"""Canonical diagnostics and dependency projection share editable rule scopes."""

import pytest

from services.runtime.stt_runtime.api.crud import update_node
from services.runtime.stt_runtime.project_history.service import ProjectHistoryError
from services.runtime.stt_runtime.schemas.resources import NodeUpdate

from services.runtime.stt_runtime.canon.engine import CanonRuleEngine
from services.runtime.stt_runtime.canon.rule_conflicts import conflicting_parts
from services.runtime.stt_runtime.impact.projection import ProjectDependencyProjector
from services.runtime.stt_runtime.project_session.rule_commands import edit_rule_binding
from services.runtime.stt_runtime.schemas.narrative_rules import ConditionRule
from services.runtime.tests.test_rule_bindings import ENTRY, ROUTE, gate


@pytest.mark.parametrize("expression,expected", [
    ("flags.x and not flags.x", True),
    ("flags.x == false and flags.x", True),
    ("not (flags.x or not flags.x)", True),
    ("flags.x or not flags.x", False),
    ("not (flags.x and not flags.x)", False),
    ("flags.x and not flags.y", False),
])
def test_only_mandatory_conflicts(expression, expected):
    rule = ConditionRule(version=1, kind="Condition", expression=expression, clause_ids=["one", "two"])
    assert conflicting_parts(rule) == ({"one", "two"} if expected else set())


def test_single_issue_links_every_consumer_then_detaches(gate):
    registry, state = gate
    session = state.session_id

    def change(revision, binding, **options):
        return edit_rule_binding(registry, session, project_id=state.project_id, revision=revision,
                                 binding=binding, **options)

    def report():
        check = registry.capture_canon_input(session)
        issues = [i for i in CanonRuleEngine().evaluate(check) if i.rule_id.startswith("rule.")]
        index = ProjectDependencyProjector().project(check.document)
        links = {(d.source.owner_id, d.target.owner_id) for d in index.dependencies
                 if d.kind.startswith("rule.")}
        return issues, links

    change(0, ENTRY)
    change(1, ROUTE)
    issues, links = report()
    assert links == {("seal", "gate"), ("seal", "dock-gate")}
    assert len(issues) == 1
    assert issues[0].rule_id == "rule.invalid-reference"
    assert {t.owner_id for t in issues[0].targets} == {"seal", "gate", "dock-gate"}
    assert issues[0].evidence[0].field_path.endswith(".key")
    change(2, ROUTE, detach=True)
    issues, links = report()
    assert links == {("seal", "gate")}
    assert {i.scope.owner_id for i in issues} == {"seal", "dock-gate"}
    assert all(len(i.targets) == (2 if i.scope.owner_id == "seal" else 1) for i in issues)

    # A new shared input must reach only the remaining owner through the definition.
    with registry.authoring_unit_of_work(session, command_kind="update_node", label_key="history.command.updateNode",
                                         expected_history_revision=3) as uow:
        update_node(uow, "seal", NodeUpdate(project_id=state.project_id, type="Condition", title="Visited",
                    metadata={"narrative_rule": {"kind": "Condition", "version": 1, "clause_ids": ["one", "two"],
                                                 "expression": "visited.dock and not visited.dock"}}))
    with pytest.raises(ProjectHistoryError, match="history_revision_stale"):
        change(3, ENTRY, unlink=True)
    issues, links = report()
    assert links == {("dock", "seal"), ("seal", "gate")}
    assert {(i.scope.owner_id, i.rule_id) for i in issues} == {
        ("seal", "rule.contradiction"), ("dock-gate", "rule.invalid-reference")}
    assert len(next(i for i in issues if i.scope.owner_id == "seal").evidence) == 2
