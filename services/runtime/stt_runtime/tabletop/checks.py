"""One comparison policy for exact odds, deterministic checks and explicit rolls."""

import operator
from dataclasses import dataclass
from functools import lru_cache

from ..schemas.game_system import Check, DefinitionData, Dice
from .dice import Roll, raw_distribution
from .formulas import ActorValues

COMPARISONS = {">=": operator.ge, "<=": operator.le, ">": operator.gt, "<": operator.lt, "=": operator.eq}


class Outcome(DefinitionData):
    success: bool
    total: int
    overridden: bool
    roll: Roll | None = None


class Odds(DefinitionData):
    # Decimal strings preserve exact counts even for 20d100 in JavaScript.
    favorable: str
    possible: str


@lru_cache(maxsize=32)
def _weights(count: int, sides: int, mode: str) -> tuple[tuple[int, int], ...]:
    # Cache only the pool shape, never authored labels, IDs or actor data.
    pool = Dice(kind="dice", id="pool", name={"en": "Pool", "ru": "Набор"},
                count=count, sides=sides, mode=mode, manual_allowed=False)
    return tuple(raw_distribution(pool).items())


@dataclass(frozen=True)
class Trial:
    check: Check
    dice: Dice | None
    value: int
    target: int

    @classmethod
    def prepare(cls, actor: ActorValues, check: Check, dice: Dice | None, caller: int | None):
        """Reject ambiguous targets or overflow before consuming any dice."""
        if (dice.id if dice else None) != check.dice_id:
            raise ValueError("gameSystem.reference")
        if (check.target == "caller") != (caller is not None):
            raise ValueError("gameSystem.missingInput")
        target = actor.target(check.id) if caller is None else caller
        value = actor.value(check.id)
        if dice:
            count = dice.count if dice.mode == "sum" else 1
            base = value + dice.bonus
            if base + count < -(2**31) or base + count * dice.sides >= 2**31:
                raise ValueError("gameSystem.overflow")
        return cls(check, dice, value, target)

    def decide(self, raw: int, total: int) -> tuple[bool, bool]:
        # Validation permits overrides only for a single kept raw face.
        if raw in self.check.success_faces:
            return True, True
        if raw in self.check.failure_faces:
            return False, True
        return COMPARISONS[self.check.comparison](total, self.target), False

    def outcome(self, result: Roll | None = None) -> Outcome:
        if (result.dice_id if result else None) != self.check.dice_id:
            raise ValueError("gameSystem.reference")
        total = self.value + (result.total if result else 0)
        passed, overridden = self.decide(sum(result.kept) if result else 0, total)
        return Outcome(total=total, success=passed, overridden=overridden, roll=result)

    def odds(self) -> Odds | None:
        if not self.dice:
            return Odds(favorable=str(int(self.outcome().success)), possible="1")
        try:
            weights = _weights(self.dice.count, self.dice.sides, self.dice.mode)
        except (ImportError, NotImplementedError, ArithmeticError):
            return None
        possible = sum(weight for _, weight in weights)
        if possible != self.dice.sides ** self.dice.count:
            return None
        base = self.value + self.dice.bonus
        favorable = sum(weight for raw, weight in weights if self.decide(raw, raw + base)[0])
        return Odds(favorable=str(favorable), possible=str(possible))
