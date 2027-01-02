"""Evaluate sparse character defaults through the same arithmetic as the rule builder."""

from dataclasses import replace
from functools import lru_cache

from ..schemas.game_system import (
    ACTORS_KEY, TABLETOP_KEY, ActorSheet, Attribute, Check, Dice, GameSystemV1, ProjectTabletop, Resource, Skill,
)
from .formulas import FormulaError, FormulaPlan


@lru_cache(maxsize=8)
def defaults(system: GameSystemV1):
    # Never mutate the shared plan or its base snapshot. Each actor has a private cache.
    return FormulaPlan(system).preview()


def scores(system, overrides, temporary=None):
    """Report each numeric field independently so a bad cap can still be corrected."""
    actor = defaults(system).with_changes(overrides)
    if temporary:
        if temporary.keys() - {d.id for d in system.definitions if isinstance(d, Resource)}:
            raise ValueError("only resources can have temporary values")
        actor = actor.with_changes(temporary)
    rows = {}
    for item in system.definitions:
        if isinstance(item, Dice):
            continue
        row = rows[item.id] = {}
        try:
            if isinstance(item, Resource):
                row["maximum"] = actor.maximum(item.id)
            elif isinstance(item, Attribute):
                row["maximum"] = item.maximum
            row["value"] = actor.value(item.id)
            if isinstance(item, Skill):
                row["base"] = actor.skill_score(item.id)[0]
            if isinstance(item, Check) and item.target != "caller":
                row["target"] = actor.target(item.id)
        except FormulaError as exc:
            row["error"] = exc.issue.code
    return rows


def validate_sheet(system, sheet):
    if any("error" in row for row in scores(system, sheet.overrides).values()):
        raise ValueError("invalid actor values")


def store_sheet(uow, project, node_id, edit=None):
    """Called inside the canonical node transaction, including deletion and undo."""
    sheets = dict(project.metadata.get(ACTORS_KEY, {}))
    if edit:
        rules = ProjectTabletop.model_validate(project.metadata.get(TABLETOP_KEY))
        if rules.system.revision_id != edit.revision_id:
            raise ValueError("stale rules")
        validate_sheet(rules.system, edit.sheet)
    if edit and edit.sheet != ActorSheet():
        sheets[node_id] = edit.sheet.model_dump(mode="json")
    elif node_id in sheets:
        del sheets[node_id]
    else:
        return
    metadata = dict(project.metadata)
    if sheets:
        metadata[ACTORS_KEY] = sheets
    else:
        metadata.pop(ACTORS_KEY, None)
    uow.projects.update(replace(project, metadata=metadata))


def remove_sheet(uow, node):
    if node.type == "Character":
        store_sheet(uow, uow.projects.get(node.project_id), node.id)
