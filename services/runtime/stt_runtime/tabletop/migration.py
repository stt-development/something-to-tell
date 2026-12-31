"""Pure three-way definition review. Nothing in this module writes a project."""

from dataclasses import dataclass

from ..schemas.game_system import Attribute, Check, Dice, GameSystemV1, Resource
from .exchange import portable_system
from .formulas import FormulaPlan


@dataclass
class Comparison:
    rows: list[dict]
    candidate: GameSystemV1 | None
    invalid: bool


def _references(value, mapping, used):
    """Rewrite only typed references. Member IDs, labels and literal text are not links."""
    if isinstance(value, list):
        return [_references(item, mapping, used) for item in value]
    if not isinstance(value, dict):
        return value
    result = {}
    for key, item in value.items():
        if key in ("field_id", "dice_id", "default_check_id") and isinstance(item, str):
            used.add(item)
            result[key] = mapping.get(item, item)
        else:
            result[key] = _references(item, mapping, used)
    return result


def _snapshot(system):
    actor = FormulaPlan(system).preview()
    result = {}
    for item in system.definitions:
        if isinstance(item, Dice):
            value = f"{item.count}d{item.sides} {item.mode} {item.bonus:+}"
        elif isinstance(item, Check):
            dc = "?" if item.target == "caller" else actor.target(item.id)
            value = f"{actor.value(item.id)} {item.comparison} {dc}"
        else:
            value = str(actor.value(item.id))
        cap = item.maximum if isinstance(item, Attribute) else (
            actor.maximum(item.id) if isinstance(item, Resource) else None)
        result[item.id] = (value, cap)
    return result


def compare(local, incoming, ancestor, choices, *, library):
    """Prefer independent edits; require a decision when the same member diverged."""
    old = {d.id: d for d in local.definitions}
    new = {d.id: d for d in incoming.definitions}
    base = {d.id: d for d in ancestor.definitions} if ancestor else {}
    ids = list(dict.fromkeys([*new, *old]))
    selected, mapping, reasons = {}, {}, {}
    for key in ids:
        left, right, prior = old.get(key), new.get(key), base.get(key)
        if left and right and left.kind != right.kind:
            raise ValueError("incompatible member kind")
        decision = choices.get(key)
        conflict = ancestor and left != right and left != prior and right != prior
        preserve = ancestor and right == prior and left != prior
        if conflict or (right is None and not preserve):
            reasons[key] = "conflict" if conflict else "removed"
        if decision and decision.startswith("map:"):
            target = decision[4:]
            if not left or right or target not in new or new[target].kind != left.kind:
                raise ValueError("invalid mapping")
            mapping[key] = target
        elif decision not in (None, "local", "incoming"):
            raise ValueError("invalid decision")
        if decision == "local" or (not decision and preserve):
            selected[key] = left
        else:
            selected[key] = right

    # A mapped deletion redirects remaining local formulas, never the source template.
    records = [_references(item.model_dump(mode="json", exclude_unset=True), mapping, set())
               for item in selected.values() if item is not None]
    data = local.model_dump(mode="json", exclude_unset=True)
    data["definitions"] = records
    if library:
        data["origin"] = dict(system_id=incoming.system_id, revision_id=incoming.revision_id)
        data["edition"] = incoming.edition
        data["credits"] = [c.model_dump() for c in dict.fromkeys((*local.credits, *incoming.credits))]
        if ancestor and local.name == ancestor.name:
            data["name"] = incoming.name.model_dump()
    else:
        data["name"] = incoming.name.model_dump()

    before = _snapshot(local)
    try:
        candidate = GameSystemV1.model_validate(data)
        portable_system(candidate.model_dump_json(exclude_unset=True).encode())
        after = _snapshot(candidate)
    except ValueError:
        # Keep conflict controls usable for a partially resolved, invalid combination.
        candidate, after = None, _snapshot(incoming)

    affected = {k for k in ids if old.get(k) != selected[k] or k in reasons}
    references = {}
    for item in (*local.definitions, *incoming.definitions):
        _references(item.model_dump(mode="json"), {}, references.setdefault(item.id, set()))
    # Include transitive dependents even when a formula happens to yield the same value.
    while True:
        extra = {key for key, refs in references.items() if refs & affected} - affected
        if not extra:
            break
        affected.update(extra)

    rows = []
    unresolved = False
    for key in ids:
        left, right = old.get(key), new.get(key)
        previous, cap = before.get(key, (None, None))
        result, limit = after.get(mapping.get(key, key), (None, None))
        if key not in affected and left == right:
            continue
        reason = reasons.get(key)
        if cap is not None and limit is not None and limit < cap and key not in mapping:
            reason = reason or "cap"
        if reason and key not in choices:
            unresolved = True
        rows.append(dict(id=key, kind=(left or right).kind, reason=reason,
            before=left.name if left else None, incoming=right.name if right else None,
            previous=previous, result=result, cap=cap, limit=limit,
            status="added" if not left else "removed" if not right else
                   "local" if ancestor and base.get(key) == right and left != right else
                   "changed" if left != right else "affected",
            targets=[dict(id=d.id, name=d.name) for d in new.values()
                     if not right and d.kind == left.kind]))
    return Comparison(rows, None if unresolved else candidate, candidate is None)
