"""One disposable check timeline per Playback session, shared with isolated drafts."""

from dataclasses import dataclass
from uuid import uuid4

from ..schemas.playback import PlaybackSession, PlaybackState, PlaybackTraceEntry
from ..schemas.playback_checks import ActorOption, CheckOffer, CheckReport, CounterResult, RollInput
from .check_run import Applied, BlockedOutcome, CheckRun, Command, Selection, Visit
from .rule_execution import route_path
from .rule_plan import RulePlan
from .session_error import PlaybackSessionServiceError


@dataclass
class Prompt:
    run: CheckRun
    visit: Visit
    offer: CheckOffer
    slot: tuple


@dataclass
class Resolution:
    applied: Applied
    report: CheckReport
    state: PlaybackState
    counters: dict
    target: str | None


class Rehearsal:
    """Only accepted traversal steps publish counters. Back drops the abandoned occurrence."""

    def __init__(self, plan: RulePlan, *, party=None, counters=None):
        self.plan = plan
        doc = plan.check_document
        self.doc = doc
        self.labels = {node.id: node.title for node in doc.nodes}
        # Rehearsal has no campaign roster. All canonical characters are available to cast.
        self.party = list(party) if party is not None else [node.id for node in doc.nodes if node.type == "Character"]
        self.routes = {r.id: r for r in doc.flow_transitions}
        rules = doc.tabletop
        self.names = {d.id: getattr(d.name, rules.language) for d in rules.system.definitions}
        self.bindings = {b.slot: b for b in plan.checks}
        self.prompts = {}
        self.history = [counters or {}]
        self.receipt = None
        self.accepted = {}
        self.pending = None

    def refresh(self, session: PlaybackSession):
        """Read-only offer preparation, once at arrival. Inspect does not replace tokens."""
        self.prompts.clear()
        self.pending = None
        session.pending_check = None
        step = session.step
        if not step or session.status == "ended" or any(f.code == 'invalid_entry' for f in session.facts):
            return
        flow = session.current_flow_id
        for choice in step.choices:
            path = route_path(self.plan, flow, choice)
            stage = self.routes[choice.transition_id].metadata.get("quest_stage_id") if path[0][1] == "quest_branch" else None
            self._offer(session, choice, ("transition", choice.transition_id), path[0], stage)
        if step.dialogue:
            for option in step.dialogue.options:
                self._offer(session, option, ("dialogue", option.option_id),
                            (flow, "dialogue_option", step.node_id, option.option_id), option.choice_element_id)
        for branch in step.quest_branches:
            self._offer(session, branch, ("quest", branch.branch_id),
                        (flow, "quest_branch", step.node_id, branch.branch_id), step.quest_stage_id)
        if step.choices and any(c.check for c in step.choices):
            # An unmet actor requirement may unlock the ordinary fallback, unlike a failed roll.
            if not any(c.eligible for c in step.choices if not c.is_default):
                for choice in step.choices:
                    if choice.is_default and choice.fallback_ready:
                        choice.eligible = True
                        choice.disabled_reason = None

    def _offer(self, session, choice, key, slot, child):
        binding = self.bindings.get(slot)
        if not binding or not choice.eligible:
            return
        actors = []
        dice = None
        comparison = ""
        try:
            run = CheckRun(self.doc, self.plan, [binding], party=self.party)
            visit = run.enter(slot[0], session.current_node_id, session.state, counters=self.history[-1],
                              frame=session.call_stack[-1].invocation_id if session.call_stack else "root", child=child)
            for actor in [binding.actor_id] if binding.actor_id else self.party:
                try:
                    trial = run.prepare(Selection(slot=slot, actor_id=actor, visit=visit))
                except ValueError:
                    continue
                actors.append(ActorOption(id=actor, name=self.labels[actor], modifier=trial.value, target=trial.target))
                dice = trial.dice
                comparison = trial.check.comparison
        except ValueError:
            pass  # A broken reference disables only this action, never a sibling or fallback.
        # A restored decision retains its occurrence token. New arrivals have no offer yet.
        token = choice.check.token if choice.check else uuid4().hex
        offer = CheckOffer(token=token, name=self.names.get(binding.check_id, binding.check_id),
                           actors=tuple(actors), select_actor=binding.actor_id is None,
                           comparison=comparison,
                           count=dice.count if dice else 0, sides=dice.sides if dice else 0,
                           mode=dice.mode if dice else "", bonus=dice.bonus if dice else 0,
                           manual=bool(dice and dice.manual_allowed))
        choice.check = offer
        choice.eligible = bool(actors)
        if actors:
            self.prompts[key] = Prompt(run, visit, offer, slot)

    def resolve(self, key, roll: RollInput | None):
        prompt = self.prompts.get(key)
        if self.pending and self.pending != (key, roll):
            raise PlaybackSessionServiceError("playback_check_pending", "A result is already pending.")
        if not prompt and not roll:
            return None
        if not prompt or not roll or prompt.offer.token != roll.token:
            raise PlaybackSessionServiceError("playback_check_required", "Choose a current check.")
        actor = next((a for a in prompt.offer.actors if a.id == roll.actor_id), None)
        if actor is None:
            raise PlaybackSessionServiceError("playback_check_actor", "Choose an eligible character.")
        try:
            applied = prompt.run.submit(Command(visit=prompt.visit, slot=prompt.slot,
                command_id=roll.token, actor_id=actor.id, source=roll.source, faces=roll.faces))
        except BlockedOutcome as error:
            self.receipt = error.receipt
            self.pending = key, roll
            return self.report(prompt, actor, error.receipt, ())
        except ValueError as error:
            raise PlaybackSessionServiceError("playback_check_input", "Invalid roll input.") from error
        self.pending = key, roll
        self.receipt = applied.receipt
        state, counters = prompt.run.snapshot()
        return Resolution(applied, self.report(prompt, actor, applied.receipt, applied.resources),
                          state, counters, self.target(applied.receipt.destination))

    def target(self, destination):
        if destination.kind == "route":
            return self.routes[destination.id].target_node_id
        return destination.id

    def report(self, prompt, actor, receipt, changes):
        dest = receipt.destination
        label = self.labels.get(self.target(dest))
        if dest.kind == "element":
            dialogue = self.plan.definition.dialogue_documents[prompt.visit.node]
            element = next(e for e in dialogue.elements if e.id == dest.id)
            label = element.text if element.kind == "line" else element.prompt
        return CheckReport(name=prompt.offer.name, actor=actor, comparison=prompt.offer.comparison,
                           outcome=receipt.outcome, destination=label, changes=tuple(
                               CounterResult(name=self.names[k], before=c.before, after=c.after) for k, c in changes))

    def advance(self, session, result):
        if result:
            key, roll = self.pending
            self.accepted[roll.token] = (key, roll)
            session.trace[-1].check_result = result.report
        self.history.append(result.counters if result else self.history[-1])
        self.refresh(session)

    def back(self, session):
        self.history.pop()
        self.refresh(session)


def finish_checked_step(session: PlaybackSession, result: Resolution, key, timestamp):
    """Stop at explicit endings and quest draft exits without entering the external scene."""
    kind, owner = key
    session.trace.append(PlaybackTraceEntry(
        sequence=len(session.trace), node_id=session.current_node_id, timestamp=timestamp,
        quest_stage_before=session.step.quest_stage_id, quest_branch_id=owner if kind=="quest" else None,
        dialogue_option_id=owner if kind=="dialogue" else None, dialogue_path_before=session.dialogue_path,
        transition_id=owner if kind=="transition" else None, state_before=session.state, state_after=result.state,
        flow_id_before=session.current_flow_id, flow_id_after=session.current_flow_id,
        call_stack_before=session.call_stack, call_stack_after=session.call_stack,
        applied_effect_ids=[c.effect_id for c in result.applied.changes], state_changes=list(result.applied.changes),
    ))
    session.state = result.state
    session.status = "ended"
    session.step.choices = []
    session.step.quest_branches = []
    if session.step.dialogue:
        session.step.dialogue.complete = True
        session.step.dialogue.options = []
    session.facts = []
