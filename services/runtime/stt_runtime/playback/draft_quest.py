"""Stage traversal is opt-in and bounded by one immutable draft document."""

from collections.abc import Callable
from datetime import datetime
from typing import TYPE_CHECKING

from ..schemas.playback import (
    PlaybackDefinition, PlaybackFact, PlaybackQuestBranch, PlaybackSession,
    PlaybackStep, PlaybackTraceEntry,
)
from .condition_evaluator import ConditionEvaluator
from .effect_application import apply_playback_effects
from .session_error import PlaybackSessionServiceError


if TYPE_CHECKING:
    from .rule_plan import RulePlan


class DraftQuest:
    def __init__(self, evaluator: ConditionEvaluator, owned_ids: Callable[..., list[str]]) -> None:
        self.evaluate = evaluator.evaluate
        self.owned_ids = owned_ids

    def begin(self, definition: PlaybackDefinition, session: PlaybackSession, rules: "RulePlan | None" = None) -> None:
        snapshot = definition.flow_snapshot
        quest = definition.quest_documents.get(session.current_node_id)
        if (not quest or not quest.entry_stage_id or len(snapshot.nodes) != 1
                or snapshot.transitions or (definition.composition and
                (definition.composition.invocations or definition.composition.exits))):
            raise PlaybackSessionServiceError("playback_invalid_draft", "Expected one isolated Quest with an entry.")
        # Entry effect failure must not be hidden by a successful stage projection.
        if not any(f.level == "error" for f in session.facts):
            self.show(definition, session, quest.entry_stage_id, rules)

    def show(self, definition: PlaybackDefinition, session: PlaybackSession, stage_id: str, rules: "RulePlan | None" = None) -> None:
        node = session.current_node_id
        stage = next(s for s in definition.quest_documents[node].stages if s.id == stage_id)
        branches = []
        for branch in stage.branches:
            result = self.evaluate({"condition_version": 1, "expression": branch.condition}, session.state) if branch.condition.strip() else None
            if rules:
                result = rules.child_guard((session.flow_id, "quest_branch", node, branch.id), session.state, result)
            branches.append(PlaybackQuestBranch(
                branch_id=branch.id, label=branch.label, target_stage_id=branch.target_stage_id,
                condition_result=result, eligible=result is None or result.status == "true",
            ))
        session.step = PlaybackStep(
            node_id=node, node_kind="Quest", title=stage.title, summary=stage.description,
            quest_stage_id=stage_id, quest_branches=branches,
        )
        session.facts = []
        session.status = "active" if any(b.eligible for b in branches) else "blocked" if branches else "ended"

    def choose(self, definition: PlaybackDefinition, session: PlaybackSession, branch_id: str | None,
               override: bool, timestamp: datetime, rules: "RulePlan | None" = None) -> PlaybackSession:
        step = session.step
        choice = next((b for b in step.quest_branches if b.branch_id == branch_id), None)
        if not choice or not choice.eligible:
            raise PlaybackSessionServiceError("playback_invalid_branch", "Branch unavailable at this stage.")
        target = choice.target_stage_id
        if target and not override:
            visits = sum(t.quest_stage_before == target for t in session.trace) + int(step.quest_stage_id == target)
            if visits >= session.visit_threshold:
                session.status = "blocked"
                session.facts = [PlaybackFact(code="visit_threshold", level="error", flow_id=session.flow_id,
                    message="Stage visit threshold reached.", action="Go back or confirm another visit.")]
                return session.model_copy(deep=True)

        # Validate both phases before advancing. An invalid outcome cannot commit a partial branch.
        state = session.state.model_copy(deep=True)
        changes = []
        for kind in (["quest_branch"] if target else ["quest_branch", "quest_outcome"]):
            ids = (rules.child_effects((session.flow_id, kind, step.node_id, branch_id)) if rules else
                   self.owned_ids(definition, kind, branch_id, context_node_id=step.node_id))
            application = apply_playback_effects(definition, state, ids)
            if not application.success:
                session.status = "blocked"
                session.facts = application.facts
                return session.model_copy(deep=True)
            changes.extend(application.changes)
            state = application.state_after
        session.trace.append(PlaybackTraceEntry(
            sequence=len(session.trace), node_id=step.node_id, timestamp=timestamp,
            quest_stage_before=step.quest_stage_id, quest_branch_id=branch_id,
            condition_results=[choice.condition_result] if choice.condition_result else [],
            state_before=session.state, state_after=state.model_copy(deep=True),
            applied_effect_ids=[c.effect_id for c in changes], state_changes=changes,
        ))
        session.state = state
        if target:
            self.show(definition, session, target, rules)
        else:
            session.status = "ended"
            session.facts = []
            step.quest_branches = []
        return session.model_copy(deep=True)
