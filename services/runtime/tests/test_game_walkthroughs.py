"""The shipped adventure and an independent percentile game use the same playback contract."""

from pathlib import Path

import pytest

from services.runtime.stt_runtime.canon.engine import CanonRuleEngine
from services.runtime.stt_runtime.images.storage import LocalOriginals
from services.runtime.stt_runtime.playback.traversal_service import PlaybackSessionService
from services.runtime.stt_runtime.project_fixture import import_project_fixture
from services.runtime.stt_runtime.project_session.playback_rules import resolve_playback, rule_token
from services.runtime.stt_runtime.project_session.service import ProjectSessionRegistry
from services.runtime.stt_runtime.schemas.game_system import ACTORS_KEY, TABLETOP_KEY
from services.runtime.stt_runtime.schemas.image_library import ImageLibrary, LIBRARY_KEY
from services.runtime.stt_runtime.schemas.playback import PlaybackDefinition
from services.runtime.stt_runtime.schemas.playback_checks import RollInput
from services.runtime.stt_runtime.schemas.project_document import create_project_document
from services.runtime.stt_runtime.schemas.rule_bindings import BINDINGS_KEY
from services.runtime.tests.test_game_exchange import dark_city
from services.runtime.tests.test_rule_bindings import gate


def test_keep_save_reopen(tmp_path):
    source = Path(__file__).parents[3] / "fixtures/projects/the-sunken-keep.v1.json"
    path = tmp_path / "Keep.narrative"
    initial = import_project_fixture(source, path).document
    registry = ProjectSessionRegistry()
    try:
        session = registry.open(path).session
        registry.save(session.session_id, expected_revision=session.saved_revision, reason="manual")
        registry.close(session.session_id)
        opened = registry.open(path)
        doc = opened.document
        assert doc.project_metadata == initial.project_metadata
        assert doc.tabletop.language == doc.manifest.settings.content_locale == "en"
        assert set(doc.project_metadata[ACTORS_KEY]) == {"lyra", "edric", "torren"}
        assert doc.flow_transitions == initial.flow_transitions
        library = ImageLibrary.model_validate(doc.project_metadata[LIBRARY_KEY])
        assert library.bindings[0].node_id == "chapel"
        assert LocalOriginals(path, doc.manifest.project_id).get(library.assets[0].content) == (
            source.with_name("the-sunken-keep.png").read_bytes())
        snapshot = registry.capture_canon_input(opened.session.session_id)
        assert not [i for i in CanonRuleEngine().evaluate(snapshot) if i.rule_id == "rule.invalid-check"]
    finally:
        registry.close_all()


def city_story(gate, sanity):
    """Reuse the empty project and four flow members, not the Gate rules or any 5e sheet."""
    registry, session = gate
    data = registry.inspect(session.session_id).document.model_dump()
    data["manifest"]["settings"]["project_mode"] = "tabletop"
    system = dark_city()
    system["definitions"].append(dict(
        kind="check", id="vision", name=dict(en="Hallucination", ru="Галлюцинация"),
        value=dict(kind="field", field_id="san"), comparison="<=", target=dict(kind="constant", value=20)))
    titles = dict(dock="The book", gate="The clue", seal="Whispers", open="Hallucination")
    for row in data["nodes"]:
        row.update(type="Event", metadata={}, title=titles[row["id"]])
    data["nodes"].append(dict(data["nodes"][0], id="reader", type="Character", title="Investigator"))
    route = dict(data["flow_transitions"][0], kind="optional", is_default=False)
    data["flow_transitions"] = [
        dict(route, id="read", source_node_id="dock", target_node_id="gate", label="Read the book"),
        dict(route, id="listen", source_node_id="seal", target_node_id="open", label="Listen"),
    ]
    common = dict(flow_id="main", owner_kind="flow_transition", actor_id="reader")
    data["project_metadata"] = {
        TABLETOP_KEY: dict(version=1, language="en", bilingual=True, system=system),
        ACTORS_KEY: {"reader": dict(version=1, overrides={"san": sanity})},
        BINDINGS_KEY: dict(version=1, bindings=[], checks=[
            dict(common, owner_id="read", check_id="book", success=dict(kind="node", id="gate"),
                 failure=dict(kind="node", id="seal", effects=[
                     dict(resource_id="san", operation="decrease", amount=10)])),
            dict(common, owner_id="listen", check_id="vision", success=dict(kind="node", id="open"),
                 failure=dict(kind="end")),
        ]),
    }
    for key in ("nodes", "flow_transitions"):
        data[key].sort(key=lambda row: row["id"])
    doc = create_project_document(**data)
    definition = PlaybackDefinition(
        project_id=session.project_id, source_revision=doc.checksum, rule_token=rule_token((doc, 1)),
        flow_snapshot={"flow": doc.story_flows[0].model_dump(exclude={"normalized_name"}),
                       "nodes": data["story_flow_nodes"], "transitions": data["flow_transitions"]},
        canonical_nodes=[n.model_dump(exclude={"created_at", "updated_at"}) for n in doc.nodes])
    return resolve_playback((doc, 1), definition)


@pytest.mark.parametrize("sanity,face,remaining", [(80, 80, 80), (80, 81, 70), (31, 32, 21), (30, 31, 20), (5, 6, 0)])
def test_dark_city_live_threshold_and_retry(gate, sanity, face, remaining):
    definition, plan = city_story(gate, sanity)
    service = PlaybackSessionService()
    start = service.start(definition, rules=plan)
    offer = start.step.choices[0].check
    assert offer.actors[0].target == sanity
    rev = dict(source_revision=start.source_revision)
    roll = RollInput(token=offer.token, actor_id="reader", source="manual", faces=[face])
    read = service.choose(start.id, "read", check=roll, **rev)
    assert service.choose(start.id, "read", check=roll, **rev) == read
    if face <= sanity:
        assert read.current_node_id == "gate"
        assert not read.trace[-1].check_result.changes
    else:
        assert read.current_node_id == "seal"
        assert read.trace[-1].check_result.changes[0].after == remaining
        threshold = read.step.choices[0].check
        assert threshold.count == 0
        result = service.choose(start.id, "listen", **rev,
                                check=RollInput(token=threshold.token, actor_id="reader"))
        assert (result.current_node_id == "open") == (remaining <= 20)
        assert result.status == "ended"
    assert service.restart(start.id, definition).step.choices[0].check.actors[0].target == sanity
