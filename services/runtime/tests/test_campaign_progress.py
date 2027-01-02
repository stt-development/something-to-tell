"""Exercise real adventure choices and actor resources, without a browser-provided graph."""

from uuid import uuid4

import pytest

from services.runtime.stt_runtime.playback.campaign import Decision, Progress, advance, first_step
from services.runtime.stt_runtime.schemas.playback_checks import RollInput
from services.runtime.stt_runtime.tabletop.campaign import CampaignError
from services.runtime.tests.test_campaign_identity import keep, prepare


def choose(current, owner, face=None):
    roll = None
    if face is not None:
        choice = next(c for c in current.cursor.step.choices if c.transition_id == owner)
        roll = RollInput(token=choice.check.token, actor_id="lyra", source="manual", faces=[face])
    return Decision(command_id=uuid4(), session_id=current.run.sessions[-1].id,
                    expected_revision=current.revision, kind="transition", owner_id=owner, check=roll)


@pytest.mark.parametrize("face,route", [(11, "cross"), (10, "dry")])
def test_restore_step_without_entry_replay(keep, face, route):
    run, _ = prepare(keep, {})
    doc = keep[2]
    first = first_step(doc, run)
    oath = advance(doc, first, choose(first, "approach"))
    decision = choose(oath, "persuade", face)
    result = advance(doc, Progress.model_validate_json(oath.model_dump_json()), decision)
    assert result.receipt.outcome.success == (face == 11)
    assert result.cursor.trace[-1].check_result.outcome == result.receipt.outcome
    with pytest.raises(CampaignError, match="stale"):
        advance(doc, result, decision)
    vault = advance(doc, result, choose(result, route))
    assert vault.run.state.item_holders["stone"].node_id == "lyra"
    well = advance(doc, vault, choose(vault, "return"))
    assert well.run.state.item_holders["stone"].node_id == "village"
    assert first.run.state.item_holders["stone"].node_id == "ruins"


def with_call(doc):
    """Call a short side flow, returning from a named exit into the bridge."""
    from services.runtime.stt_runtime.schemas.project_document import create_project_document

    data = doc.model_dump()
    flow = data["story_flows"][0]
    common = {key: flow[key] for key in ("project_id", "created_at", "updated_at")}
    data["story_flows"].append(dict(flow, id="side", kind="standalone", name="Side",
                                    normalized_name="side", entry_node_id="crypt"))
    data["story_flow_nodes"].extend(dict(common, id="side-" + node, flow_id="side", node_id=node,
                                            presentation_order=i, metadata={})
                                    for i, node in enumerate(("crypt", "trap")))
    data["flow_transitions"].append(dict(common, id="zz-side", flow_id="side", source_node_id="crypt",
                                         target_node_id="trap", priority=0, kind="next"))
    data["flow_invocations"] = [dict(common, id="call", source_node_id="chapel", source_flow_id="keep",
                                     target_flow_id="side", priority=5)]
    data["flow_exits"] = [dict(common, id="exit", key="out", flow_id="side", source_node_id="trap")]
    data["flow_exit_bindings"] = [dict(common, id="back", invocation_id="call", exit_id="exit", target_node_id="bridge")]
    return create_project_document(**data)


def test_return_from_persisted_call_frame(keep):
    from services.runtime.stt_runtime.tabletop.campaign import Party, start_run

    doc = with_call(keep[2])
    first = first_step(doc, start_run(doc, Party.create("One", ("lyra",)), "keep"))
    inside = advance(doc, first, choose(first, "call"))
    assert inside.cursor.call_stack[0].caller_flow_id == "keep"
    back = advance(doc, Progress.model_validate_json(inside.model_dump_json()), choose(inside, "zz-side"))
    assert not back.cursor.call_stack and back.cursor.current_node_id == "bridge"
