"""Migrate sparse defaults, never live counters, in the rules review transaction."""

from .actors import scores
from ..schemas.game_system import ACTORS_KEY, ActorSheet, Attribute, Resource


def migrate_actors(document, system, decisions, resolutions):
    original = document.project_metadata.get(ACTORS_KEY, {})
    old = document.tabletop.system
    members = {d.id: d for d in (*old.definitions, *system.definitions)}
    writable = {d.id for d in system.definitions if isinstance(d, (Attribute, Resource))}
    mapping = {key: value[4:] for key, value in decisions.items() if value.startswith("map:")}
    titles = {n.id: n.title for n in document.nodes if n.type == "Character"}
    if resolutions.keys() - original.keys():
        raise ValueError("unknown actor")
    sheets, impact = {}, []
    blocked = False
    for owner, raw in original.items():
        sheet = ActorSheet.model_validate(raw)
        fixes = resolutions.get(owner, {})
        overrides, lost, collisions = {}, set(), set()
        for key, value in sheet.overrides.items():
            dest = mapping.get(key, key)
            if dest not in writable:
                lost.add(key)
            elif dest in overrides and overrides[dest] != value:
                collisions.add(dest)
            else:
                overrides[dest] = value
        for key, value in fixes.items():
            if key not in writable and (key not in lost or value is not None):
                raise ValueError("invalid actor resolution")
            if value is None:
                overrides.pop(key, None)
            else:
                overrides[key] = value

        before = scores(old, sheet.overrides)
        after = scores(system, overrides)
        conflicts = (lost | collisions) - fixes.keys()
        errors = {key for key, row in after.items() if "error" in row}
        blocked |= bool(conflicts or errors)
        rows = []
        for key, member in members.items():
            previous = before.get(key, {})
            result = after.get(key, {})
            issue = key in conflicts or key in errors
            if (previous == result and not issue and key not in fixes and key not in lost
                    and not (errors and key in overrides)):
                continue
            rows.append(dict(id=key, name=member.name, previous=previous.get("value"),
                             result=result.get("value"), maximum=result.get("maximum"),
                             writable=key in writable, removed=key in lost, issue=issue))
        if rows:
            impact.append(dict(id=owner, title=titles[owner], rows=rows))
        updated = sheet.model_copy(update={"overrides": overrides})
        if updated != ActorSheet():
            sheets[owner] = updated.model_dump(mode="json")
    return sheets, impact, blocked
