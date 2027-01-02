"""Private GM projections. Never return the adventure snapshot or authoring configuration."""

from ..playback.effect_application import current_holder
from ..playback.improvisation import Intervention, destinations
from ..playback.party_changes import PartyEvent, actor_values
from ..playback.campaign import Progress
from ..playback.table_events import TableEvent, tools_for
from ..tabletop.encounter import EncounterEvent
from ..tabletop.campaign import CampaignError
from .campaign_commands import DiceEvent, _load, _read, _recover
from .campaign_timeline import Pending
from .campaign_store import transaction


def _parties(registry, sid):
    try:
        with transaction(registry, sid) as (_, journal):
            # Sorted fixed-width revisions: only hydrate the last cursor for each party.
            latest = {key.split(":")[1]: key for key in journal.keys("turn:")}
            removable = journal.can_remove()
            for key in latest.values():
                progress = Progress.model_validate_json(journal.get(key))
                run = progress.run
                yield dict(id=run.id, name=run.party.name, meeting=run.sessions[-1],
                           revision=progress.revision, archived=run.archived, removable=removable,
                           scene=progress.cursor.step.title if progress.cursor.step else "")
    except CampaignError as exc:
        if str(exc) != "campaign_store_missing":
            raise


def catalog(registry, sid):
    with registry.readonly_document_guard(sid) as (doc, _):
        if not doc.tabletop:
            raise CampaignError("campaign_tabletop_required")
        clean = registry._require_session(sid).state.save_status == "clean"
        flows = [dict(id=f.id, name=f.name) for f in doc.story_flows if f.entry_node_id and f.status != "archived"]
        actors = [dict(id=n.id, name=n.title) for n in doc.nodes if n.type == "Character"]
    return dict(checksum=doc.checksum if clean else None, flows=flows, actors=actors,
                parties=list(_parties(registry, sid)))


def _illustration(doc, step):
    if not step:
        return None
    bindings = [b for b in doc.image_library.bindings if b.primary and b.node_id == step.node_id
                and b.stage_id in (None, step.quest_stage_id)]
    return next((b.asset_id for b in sorted(bindings, key=lambda b: b.stage_id is None)), None)


def illustration(registry, sid, run_id, asset_id):
    """Only serve the current illustration, even if a different party retained other artwork."""
    with transaction(registry, sid) as (_, journal):
        progress = _read(journal, run_id)
        doc = _recover(journal, progress)
        if _illustration(doc, progress.cursor.step) != asset_id:
            raise CampaignError("campaign_media_unavailable")
        content = next(a.content for a in doc.image_library.assets if a.id == asset_id)
        return journal.get("art:" + content.sha256), content.mime


def _log(doc, nodes, trace):
    """Option IDs are local to a dialogue; names must come from the pinned document."""
    routes = {r.id: r.label or nodes[r.target_node_id].title for r in doc.flow_transitions
              if r.target_node_id in nodes}
    # Calls are executable choices too, even though they are not flow transitions.
    for call in getattr(doc, "flow_invocations", ()):
        routes[call.id] = call.label or next(f.name for f in doc.story_flows if f.id == call.target_flow_id)
    replies = {(d.node_id, option.id): option.text for d in doc.dialogues
               for element in d.document.elements for option in getattr(element, "options", ())}
    entries = []
    for event in trace:
        reply = replies.get((event.node_id, event.dialogue_option_id))
        entries.append(dict(scene=nodes[event.node_id].title, action=reply or routes.get(event.transition_id),
                            time=event.timestamp, result=event.check_result))
    return entries


def _journal(doc, nodes, timeline):
    """The audit retains cancelled actions. Only the effective branch feeds the recap."""
    types = {"dice": DiceEvent, "party": PartyEvent, "improv": Intervention, "pending": Pending, "encounter": EncounterEvent, "table": TableEvent}
    traces = iter(_log(doc, nodes, [e for _, kind, e in timeline.events.values() if kind == "trace"]))
    for index, (meeting, kind, event) in timeline.events.items():
        row = dict(index=index, meeting=meeting, action=None, result=None,
                   cancelled=kind != "correction" and index not in timeline.active)
        if kind == "trace":
            row.update(next(traces), changes=[dict(explanation=c.explanation, before=c.before, after=c.after)
                                               for c in event.state_changes])
        elif kind == "correction":
            row.update(scene=event.scene, time=event.time, correction=event.action, target=event.target)
        else:
            activity = types[kind].model_validate_json(event)
            row.update(scene=activity.scene, time=activity.time)
            if kind == "pending":
                row.update(result=activity.result, blocked=True)
            else:
                row[kind] = activity
        yield row


def workspace(registry, sid, run_id):
    with transaction(registry, sid) as (_, journal):
        progress, timeline = _load(journal, run_id)
        doc = _recover(journal, progress)
    run, cursor = progress.run, progress.cursor
    step = cursor.step
    nodes = {n.id: n for n in doc.nodes}
    system = doc.tabletop.system
    resources = {d.id: d for d in system.definitions if d.kind == "resource"}
    actors = {}
    for key, counters in run.counters.items():
        values = actor_values(doc, system, run, key)
        actors[key] = dict(name=nodes[key].title, id=key,
                           resources=[dict(id=k, name=resources[k].name, value=v,
                                           minimum=resources[k].minimum, maximum=values.maximum(k))
                                      for k, v in counters.items()])
    members = [actors[key] for key in run.party.members]
    npcs = [actor for key, actor in actors.items() if key not in run.party.members]
    items = [dict(id=n.id, name=n.title, holder=current_holder(run.state, n.id))
             for n in doc.nodes if n.type == "Item"]
    places = [dict(id=n.id, name=n.title, kind=n.type.lower())
              for n in doc.nodes if n.type in {"Location", "Faction"}]
    quests = [nodes[key].title for key, status in run.state.quest_states.items()
              if status == "active" and key in nodes]
    labels = {}
    if step:
        labels = {c.target_node_id: nodes[c.target_node_id].title for c in step.choices if c.target_node_id in nodes}
        if step.dialogue:
            for turn in step.dialogue.turns:
                speaker = getattr(turn, "speaker_node_id", None)
                if speaker in nodes:
                    labels[speaker] = nodes[speaker].title
    event = nodes.get(step.node_id) if step else None
    template = event.metadata.get("stt_encounter", {}) if event and event.type == "Event" else None
    return dict(**tools_for(doc, progress), encounter=run.encounter, encounter_template=template, id=run.id, archived=run.archived, revision=progress.revision, name=run.party.name, meeting=run.sessions[-1],
                destinations=destinations(doc, cursor), can_return=run.detour_revision is not None,
                active_actor=run.active_actor_id or run.party.members[0], items=items, places=places,
                members=members, npcs=npcs, quests=quests, step=step, labels=labels, status=cursor.status,
                body=nodes[step.node_id].body if step else "", art=_illustration(doc, step),
                trace_count=progress.trace_count, log=list(_journal(doc, nodes, timeline)), pending=cursor.pending_check,
                undo=timeline.target("undo"), redo=timeline.target("redo"))
