"""Manual turn order, independent of combat rules or character sheet conventions."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import Field, model_validator

from ..schemas.game_system import DefinitionData, Dice, Number, Text
from .dice import RollRequest, roll


class Seat(DefinitionData):
    actor: Text
    score: Number | None = None


class Initiative(DefinitionData):
    actor: Text
    score: Number
    rolled: bool


class Encounter(DefinitionData):
    node_id: Text
    mode: Literal["combat", "social"]
    order: tuple[Initiative, ...] = Field(min_length=1, max_length=100)
    round: int = Field(ge=1)
    turn: int = Field(ge=0)
    sides: Literal[4, 6, 8, 10, 12, 20, 100]

    @model_validator(mode="after")
    def valid_order(self):
        if self.turn >= len(self.order) or len({i.actor for i in self.order}) != len(self.order):
            raise ValueError("Invalid turn order")
        return self

    def advance(self):
        turn = (self.turn + 1) % len(self.order)
        return self.model_copy(update={"turn": turn, "round": self.round + int(turn == 0)})


class EncounterCommand(DefinitionData):
    command_id: UUID
    expected_revision: int = Field(ge=0)
    session_id: UUID
    action: Literal["start", "next", "leave"]
    seats: tuple[Seat, ...] = Field(default=(), max_length=100)
    mode: Literal["combat", "social"] = "combat"
    sides: Literal[4, 6, 8, 10, 12, 20, 100] = 20

    @model_validator(mode="after")
    def valid_seats(self):
        if bool(self.seats) != (self.action == "start") or len({s.actor for s in self.seats}) != len(self.seats):
            raise ValueError("Invalid participants")
        return self


class EncounterEvent(DefinitionData):
    time: datetime
    scene: str
    action: Literal["start", "next", "leave"]
    actor: str
    round: int
    order: tuple[Initiative, ...] = ()
    sides: int


def begin(node_id, command):
    """Stable sort preserves the GM's selected priority on equal scores."""
    request = RollRequest(source="virtual", dice=Dice(id="initiative", kind="dice",
                          name={"en": "Initiative", "ru": "Инициатива"}, count=1,
                          sides=command.sides, mode="sum", manual_allowed=True))
    order = [Initiative(actor=s.actor, score=s.score if s.score is not None else roll(request).total,
                        rolled=s.score is None) for s in command.seats]
    order.sort(key=lambda i: -i.score)
    return Encounter(node_id=node_id, mode=command.mode, order=tuple(order), round=1, turn=0, sides=command.sides)
