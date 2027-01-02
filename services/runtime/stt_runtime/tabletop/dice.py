"""An explicit draw is separate from deterministic resolution and exact odds."""

from collections.abc import Callable
from random import randint
from typing import Literal, Self

from pydantic import Field, StrictInt, model_validator

from ..schemas.game_system import DefinitionData, Dice


class RollRequest(DefinitionData):
    dice: Dice
    source: Literal["manual", "virtual"]
    faces: tuple[StrictInt, ...] | None = Field(default=None, max_length=20)

    @model_validator(mode="after")
    def check_faces(self) -> Self:
        if self.source == "virtual":
            if self.faces is not None:
                raise ValueError("virtual roll cannot supply faces")
        elif (not self.dice.manual_allowed or self.faces is None
              or len(self.faces) != self.dice.count
              or any(not 1 <= value <= self.dice.sides for value in self.faces)):
            raise ValueError("invalid physical roll")
        return self


class Roll(DefinitionData):
    dice_id: str
    source: Literal["manual", "virtual"]
    faces: tuple[int, ...]
    kept_indices: tuple[int, ...]
    kept: tuple[int, ...]
    bonus: int
    total: int


def resolve(dice: Dice, source: Literal["manual", "virtual"], faces: tuple[int, ...]) -> Roll:
    """Resolve supplied faces without sampling. First occurrence wins ties."""
    if len(faces) != dice.count or any(type(v) is not int or not 1 <= v <= dice.sides for v in faces):
        raise ValueError("invalid faces")
    if dice.mode == "sum":
        indices = tuple(range(dice.count))
    else:
        selected = max(faces) if dice.mode == "highest" else min(faces)
        indices = (faces.index(selected),)
    kept = tuple(faces[i] for i in indices)
    return Roll(dice_id=dice.id, source=source, faces=faces, kept_indices=indices,
                kept=kept, bonus=dice.bonus, total=sum(kept) + dice.bonus)


def roll(request: RollRequest, draw: Callable[[int, int], int] = randint) -> Roll:
    """Only this command may draw. The injectable source is not an API field."""
    dice = request.dice
    faces = request.faces
    if faces is None:
        faces = tuple(draw(1, dice.sides) for _ in range(dice.count))
    return resolve(dice, request.source, faces)


def raw_distribution(dice: Dice) -> dict[int, int]:
    """Exact multiplicities before bonuses. Keep Icepool off the startup path."""
    import icepool

    die = icepool.d(dice.sides)
    if dice.mode == "sum":
        result = dice.count @ die
    elif dice.mode == "highest":
        result = die.highest(dice.count)
    else:
        result = die.lowest(dice.count)
    return dict(result.items())
