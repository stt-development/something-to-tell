"""A saved, scoped action can be edited without running the check or altering the actor."""

from fastapi.testclient import TestClient

from services.runtime.stt_runtime.app import create_app
from services.runtime.stt_runtime.domain.entities import (
    FlowTransitionEntity, NodeEntity, StoryFlowEntity, StoryFlowNodeEntity,
)
from services.runtime.stt_runtime.export.projection import ExportProjectionService
from services.runtime.stt_runtime.project_session.playback_rules import resolve_playback, rule_token
from services.runtime.stt_runtime.schemas.export import ExportOptionsV1
from services.runtime.stt_runtime.playback.check_run import CheckRun
from services.runtime.stt_runtime.project_format.manifest import ProjectSettings
from services.runtime.stt_runtime.project_session.service import ProjectSessionRegistry
from services.runtime.stt_runtime.schemas.check_binding import validate_check
from services.runtime.stt_runtime.schemas.playback import PlaybackState
from services.runtime.stt_runtime.schemas.rule_bindings import BINDINGS_KEY, RuleBindings
from services.runtime.tests.test_check_run import binding, command, gate, setup
from services.runtime.tests.test_project_tabletop import sample


def test_bind_replace_undo_and_reopen(tmp_path):
    registry = ProjectSessionRegistry()
    path = tmp_path / "Knight.narrative"
    try:
        session = registry.create(path, "Knight", settings=ProjectSettings(project_mode="tabletop"),
                                  tabletop=sample()).session
        project, sid = session.project_id, session.session_id
        with registry.unit_of_work(sid, mark_dirty=True) as uow:
            for node in ("dock", "gate", "lyra"):
                uow.nodes.add(NodeEntity(project_id=project, id=node, title=node,
                                         type="Character" if node == "lyra" else "Event"))
            uow.story_flows.add(StoryFlowEntity(project_id=project, id="main", name="Main", normalized_name="main", entry_node_id="dock"))
            for index, node in enumerate(["dock", "gate"]):
                uow.story_flow_nodes.add(StoryFlowNodeEntity(project_id=project, flow_id="main",
                                         node_id=node, presentation_order=index))
            uow.flow_transitions.add(FlowTransitionEntity(project_id=project, id="dock-gate", kind="optional", priority=0,
                                     flow_id="main", source_node_id="dock", target_node_id="gate"))
            uow.commit()
        app = create_app()
        app.state.project_sessions = registry
        endpoint = f"/api/narrative-state/projects/{project}"
        with TestClient(app, headers={"X-Project-Session-Id": sid}) as client:
            def edit(rev, row, action="setCheck"):
                return client.post(endpoint + "/rules", json=dict(action=action, revision=rev,
                                   binding=row.model_dump(mode="json")))

            for bad in [binding(actor_id="ghost"), binding(check_id="missing"), binding(target=None),
                        binding(success=dict(kind="node", id="lyra")),
                        binding(failure=dict(kind="end", effects=[dict(resource_id="cha", operation="restore")]))]:
                assert edit(0, bad).status_code == 422
            assert edit(0, binding()).status_code == 200
            assert edit(0, binding()).status_code == 409
            assert edit(1, binding(actor_id=None)).status_code == 200
            assert client.get(endpoint).json()["check_bindings"][0]["actor_id"] is None
            assert edit(2, binding(actor_id=None), "removeCheck").status_code == 200
            assert "check_bindings" not in client.get(endpoint).json()
            registry.undo_history(sid, expected_history_revision=3)
            registry.undo_history(sid, expected_history_revision=4)
            assert client.get(endpoint).json()["check_bindings"][0]["actor_id"] == "lyra"
            registry.redo_history(sid, expected_history_revision=5)
            registry.save(sid, expected_revision=session.saved_revision, reason="manual")
            registry.close(sid)
            assert RuleBindings.read(registry.open(path).document.project_metadata).checks == [binding(actor_id=None)]
    finally:
        registry.close_all()


def test_recorded_amount_uses_dice_without_actor_modifier(gate):
    doc, plan = setup(gate)
    use = binding(failure=dict(kind="end", effects=[dict(resource_id="hp", operation="decrease", recorded=True)]))
    validate_check(doc, use)
    run = CheckRun(doc, plan, [use])
    visit = run.enter("main", "dock", PlaybackState(), frame="root")
    cmd = command(visit, use, source="manual", faces=[3])
    result = run.submit(cmd)
    assert result.receipt.outcome.total == 7
    assert result.resources[0][1].after == 5
    assert run.submit(cmd) == result


def test_checked_paths_cannot_silently_run_or_export_as_unconditional(gate):
    doc, plan = setup(gate)
    doc.project_metadata[BINDINGS_KEY] = RuleBindings(version=1, bindings=[], checks=[binding()]).model_dump(mode="json")
    capture = doc, 1
    _, resolved = resolve_playback(capture, plan.definition.model_copy(update={"rule_token": rule_token(capture)}))
    assert resolved.checks == (binding(),)
    options = ExportOptionsV1(format="json", scope="whole_project", engine_tag_target="generic")
    result = ExportProjectionService().build(doc, options)
    assert any(d.code == "export.record.unsupported" for d in result.projection.diagnostics)


def test_preview_stops_before_a_roll_and_uses_previous_fixed_changes():
    with TestClient(create_app()) as client:
        response = client.post("/api/game-systems/actors/preview", json={
            "system": sample().system.model_dump(mode="json", exclude_unset=True),
            "overrides": {"hp": 8}, "temporary": {}, "effects": [
                {"resource_id": "hp", "operation": "decrease", "amount": 4},
                {"resource_id": "hp", "operation": "increase", "amount": 1},
                {"resource_id": "hp", "operation": "decrease", "recorded": True},
            ]})
        assert response.json() == {"changes": [dict(before=8, after=4, delta=-4), dict(before=4, after=5, delta=1)]}
