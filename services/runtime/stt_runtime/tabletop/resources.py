"""Pure resource proposals. Callers explicitly decide whether to apply a result."""

from typing import Literal

from pydantic import BaseModel, ConfigDict

from ..schemas.game_system import Identifier, Number, Resource


class ResourceAction(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    operation: Literal["set", "increase", "decrease", "restore", "recover"]
    amount: Number | None = None
    event_id: Identifier | None = None


class ResourceChange(BaseModel):
    model_config = ConfigDict(frozen=True)

    before: Number
    after: Number
    # The distance between two signed int32 values can exceed int32.
    delta: int


class ResourceError(ValueError):
    """Stable error code, independent of the client locale."""


def propose_change(resource: Resource, current: int, maximum: int, action: ResourceAction) -> ResourceChange:
    """Relative changes saturate. Only explicit set/restore may repair a stale counter."""
    minimum = resource.minimum
    if maximum < minimum:
        raise ResourceError("gameSystem.resourceMaximum")
    operation, amount = action.operation, action.amount
    if operation != "recover" and action.event_id is not None:
        raise ResourceError("gameSystem.reference")
    if operation in ("restore", "recover"):
        if amount is not None:
            raise ResourceError("gameSystem.resourceAmount")
        if operation == "recover" and (
            resource.recovery_event is None or resource.recovery_event.id != action.event_id
        ):
            raise ResourceError("gameSystem.reference")
        after = maximum
    elif amount is None:
        raise ResourceError("gameSystem.resourceAmount")
    elif operation == "set":
        if not minimum <= amount <= maximum:
            raise ResourceError("gameSystem.resourceAmount")
        after = amount
    else:
        if amount < 0:
            raise ResourceError("gameSystem.resourceAmount")
        if not minimum <= current <= maximum:
            raise ResourceError("gameSystem.resourceCurrent")
        after = min(maximum, current + amount) if operation == "increase" else max(minimum, current - amount)
    return ResourceChange(before=current, after=after, delta=after - current)
