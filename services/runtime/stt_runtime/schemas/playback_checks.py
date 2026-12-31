"""Rehearsal wire types. Clients select an offered actor and supply only physical faces."""

from typing import Literal

from pydantic import Field

from .game_system import DefinitionData, Number, Text
from ..tabletop.checks import Outcome


class RollInput(DefinitionData):
    token: Text
    actor_id: Text
    source: Literal["manual", "virtual"] | None = None
    faces: tuple[Number, ...] | None = Field(default=None, max_length=20)


class ActorOption(DefinitionData):
    id: Text
    name: str
    modifier: int
    target: int


class CheckOffer(DefinitionData):
    token: Text
    name: str
    actors: tuple[ActorOption, ...]
    comparison: str
    count: int
    sides: int
    mode: str
    bonus: int
    manual: bool
    select_actor: bool


class CounterResult(DefinitionData):
    name: str
    before: int
    after: int


class CheckReport(DefinitionData):
    name: str
    actor: ActorOption
    comparison: str
    outcome: Outcome
    destination: str | None
    changes: tuple[CounterResult, ...]
