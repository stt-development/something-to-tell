"""Stateless draft tools. Only an explicit virtual roll draws random faces."""

from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictInt, ValidationError

from ...schemas.game_system import Attribute, Check, Dice, Formula, GameSystemV1, Identifier, Number, Resource, Skill
from ...tabletop.checks import Odds, Outcome, Trial
from ...schemas.check_binding import ResourceStep
from ...tabletop.actors import defaults, scores
from ...tabletop.dice import Roll, RollRequest, roll
from ...tabletop.exchange import builtin_profiles
from ...tabletop.expression import Expression, InvalidExpression, Span
from ...tabletop.formulas import FormulaError, FormulaPlan
from ...tabletop.resources import ResourceAction, ResourceChange, ResourceError, propose_change

router = APIRouter(prefix="/game-systems", tags=["game-systems"])


@router.get("/presets", response_model_exclude_unset=True)
def game_system_presets() -> tuple[GameSystemV1, ...]:
    return builtin_profiles()


class SheetPreview(BaseModel):
    model_config = ConfigDict(extra="forbid")
    system: GameSystemV1
    overrides: dict[Identifier, Number]
    temporary: dict[Identifier, Number]
    effects: list[ResourceStep] | None = Field(default=None, max_length=64)


def _preview_steps(payload: SheetPreview):
    """Stop at a recorded amount: later resource caps may depend on that unknown value."""
    values = defaults(payload.system).with_changes(payload.overrides)
    members = {d.id: d for d in payload.system.definitions}
    changes = []
    for step in payload.effects:
        key = step.resource_id
        if not isinstance(members.get(key), Resource):
            raise ValueError("Invalid resource")
        if step.recorded:
            break
        change = propose_change(members[key], values.value(key), values.maximum(key), step)
        changes.append(change)
        values = values.with_changes({key: change.after})
    return {"changes": changes}


@router.post("/actors/preview")
def preview_actor_sheet(payload: SheetPreview):
    """Test counters never replace the validated starting values."""
    try:
        if payload.effects is not None:
            return _preview_steps(payload)
        start = scores(payload.system, payload.overrides)
        return {"start": start, "trial": scores(payload.system, payload.overrides, payload.temporary)
                if payload.temporary else None}
    except ValueError as exc:
        raise HTTPException(422, {"code": "actor.invalid"}) from exc


@router.post("/dice/roll")
def test_dice_roll(payload: RollRequest) -> Roll:
    return roll(payload)


class CheckSample(BaseModel):
    model_config = ConfigDict(extra="forbid")
    system: GameSystemV1
    check_id: Identifier
    values: dict[str, Number] = Field(max_length=256)
    caller: Number | None = None

    def prepare(self) -> Trial:
        members = {item.id: item for item in self.system.definitions}
        check = members.get(self.check_id)
        if not isinstance(check, Check):
            raise ValueError("gameSystem.reference")
        dice = members.get(check.dice_id)
        actor = FormulaPlan(self.system).actor(self.values)
        return Trial.prepare(actor, check, dice if isinstance(dice, Dice) else None, self.caller)


class CheckPreview(BaseModel):
    value: int | None = None
    target: int | None = None
    odds: Odds | None = None
    outcome: Outcome | None = None
    error: str | None = None


@router.post("/checks/preview")
def preview_game_check(payload: CheckSample) -> CheckPreview:
    try:
        trial = payload.prepare()
    except FormulaError as failure:
        return CheckPreview(error=failure.issue.code)
    except ValueError as failure:
        return CheckPreview(error=str(failure))
    return CheckPreview(value=trial.value, target=trial.target, odds=trial.odds(),
                        outcome=None if trial.dice else trial.outcome())


class CheckRoll(CheckSample):
    source: Literal["manual", "virtual"]
    faces: tuple[StrictInt, ...] | None = Field(default=None, max_length=20)


@router.post("/checks/roll")
def roll_game_check(payload: CheckRoll) -> Outcome:
    # Never trust a client-supplied total, bonus or dice set separate from the check.
    try:
        trial = payload.prepare()
        if trial.dice is None:
            raise ValueError("no dice")
        request = RollRequest(dice=trial.dice, source=payload.source, faces=payload.faces)
    except ValueError as failure:
        raise HTTPException(422, "gameSystem.invalid") from failure
    return trial.outcome(roll(request))


class PreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expression: str = Field(max_length=4096)
    attributes: list[Attribute] = Field(max_length=255)
    values: dict[str, Number] = Field(max_length=255)


class Intermediate(BaseModel):
    span: Span
    value: str


class Preview(BaseModel):
    formula: Formula | None = None
    steps: list[Intermediate] = Field(default_factory=list)
    result: int | None = None
    error: str | None = None
    span: Span | None = None


@router.post("/formulas/preview")
def preview_game_formula(payload: PreviewRequest) -> Preview:
    try:
        parsed = Expression(payload.expression, payload.attributes)
    except InvalidExpression as error:
        return Preview(error=error.code, span=error.span)

    # The temporary root cannot collide with an author's field.
    ids = {field.id for field in payload.attributes}
    root = next(f"preview{i}" for i in range(len(ids) + 1) if f"preview{i}" not in ids)
    name = {"en": "Preview", "ru": "Пример"}
    try:
        system = GameSystemV1.model_validate({
            "schema_version": 1, "semantics_version": 1, "system_id": "preview",
            "revision_id": "draft", "name": name,
            "definitions": [*payload.attributes, {
                "id": root, "kind": "derived", "name": name, "formula": parsed.formula,
            }],
        })
    except ValidationError as error:
        code = error.errors(include_input=False)[0]["type"]
        return Preview(error=code if code.startswith("gameSystem.") else "gameSystem.invalid")

    trace = {}
    preview = Preview(formula=parsed.formula)
    try:
        actor = FormulaPlan(system).actor(payload.values)
        preview.result = actor.trace(root, trace)
    except FormulaError as failure:
        issue = failure.issue
        preview.error = issue.code
        if issue.field_id == root:
            preview.span = parsed.spans.get(issue.path[1:])
        else:
            preview.span = next((span for span in parsed.spans.values()
                                 if parsed.refs.get(span.start) == issue.field_id), None)
    preview.steps = [
        Intermediate(span=parsed.spans[path], value=str(value))
        for path, value in trace.items() if path
    ]
    return preview


class SkillPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    system: GameSystemV1
    values: dict[str, Number] = Field(max_length=256)


class SkillScore(BaseModel):
    base: int | None = None
    total: int | None = None
    error: str | None = None


@router.post("/skills/preview")
def preview_game_skills(payload: SkillPreviewRequest) -> dict[str, SkillScore]:
    """One plan per request; a missing actor input only blocks its dependents."""
    plan = FormulaPlan(payload.system)
    actor = plan.actor({item.id: payload.values[item.id] for item in payload.system.definitions
                        if isinstance(item, Attribute) and item.id in payload.values})
    scores = {}
    for skill in payload.system.definitions:
        if isinstance(skill, Skill):
            try:
                base, total = actor.skill_score(skill.id)
                scores[skill.id] = SkillScore(base=base, total=total)
            except FormulaError as failure:
                scores[skill.id] = SkillScore(error=failure.issue.code)
    return scores


class ResourcePreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    system: GameSystemV1
    values: dict[str, Number] = Field(max_length=256)
    resource_id: Identifier | None = None
    current: Number | None = None
    action: ResourceAction | None = None


class ResourcePreview(BaseModel):
    template_maximum: int | None = None
    template_error: str | None = None
    maximum: int | None = None
    error: str | None = None
    change: ResourceChange | None = None


@router.post("/resources/preview")
def preview_game_resources(payload: ResourcePreviewRequest) -> dict[str, ResourcePreview]:
    """Validate defaults separately from the sample actor and propose at most one edit."""
    plan = FormulaPlan(payload.system)
    template = plan.preview()
    actor = plan.actor({item.id: payload.values[item.id] for item in payload.system.definitions
                        if isinstance(item, Attribute) and item.id in payload.values})
    results = {}
    for item in payload.system.definitions:
        if not isinstance(item, Resource):
            continue
        row = results[item.id] = ResourcePreview()
        try:
            row.template_maximum = template.maximum(item.id)
            if item.initial > row.template_maximum:
                row.template_error = "gameSystem.resourceInitial"
        except FormulaError as failure:
            row.template_error = failure.issue.code
        try:
            row.maximum = actor.maximum(item.id)
            if row.maximum < item.minimum:
                row.error = "gameSystem.resourceMaximum"
            elif payload.resource_id == item.id and payload.action:
                current = item.initial if payload.current is None else payload.current
                row.change = propose_change(item, current, row.maximum, payload.action)
        except FormulaError as failure:
            row.error = failure.issue.code
        except ResourceError as failure:
            row.error = str(failure)
    return results
