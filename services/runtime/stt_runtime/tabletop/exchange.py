"""Portable rules are one v1 definition. No archive, file paths or external resolution."""

import re
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from pydantic_core import PydanticCustomError

from ..schemas.game_system import Check, Derived, GameSystemV1, Resource, Skill, parse_game_system
from .formulas import FormulaError, FormulaPlan


@lru_cache(maxsize=1)
def builtin_profiles() -> tuple[GameSystemV1, ...]:
    """Local package resources only. Validate on first access, not runtime startup."""
    root = Path(__file__).with_name("presets")
    return tuple(portable_system((root / filename).read_bytes())
                 for filename in ("basic-d20.sttrules", "5e-2024.sttrules"))


def _check_text(value: object, attribution: bool = False) -> None:
    if isinstance(value, dict):
        for key, child in value.items():
            _check_text(child, key == "credits" or attribution)
    elif isinstance(value, list):
        for child in value:
            _check_text(child, attribution)
    elif isinstance(value, str):
        text = value.strip()
        if re.match(r"^(?:[/\\]|[a-z]:[/\\]|~[/\\]|file:|data:|javascript:)", text, re.I) or "\0" in text:
            raise ValueError("gameSystem.invalid")
        if "://" in text:
            # URLs are inert references, only permitted in credits. Never dereference them.
            for reference in text.split():
                if "://" not in reference:
                    continue
                url = urlsplit(reference)
                if (not attribution or reference.count("://") != 1
                        or url.scheme not in ("https", "http") or not url.hostname
                        or url.username is not None or url.password is not None or url.query):
                    raise ValueError("gameSystem.invalid")


def portable_system(raw: bytes) -> GameSystemV1:
    """Preserve duplicate keys until the shared parser sees the original bytes."""
    try:
        system = parse_game_system(raw)
        _check_text(system.model_dump(mode="json", exclude_unset=True))
        actor = FormulaPlan(system).preview()
        for item in system.definitions:
            if isinstance(item, (Skill, Derived, Resource, Check)):
                actor.value(item.id)
            if isinstance(item, Check) and item.target != "caller":
                actor.target(item.id)
        return system
    except PydanticCustomError as error:
        raise ValueError(error.type) from error
    except FormulaError as error:
        raise ValueError(error.issue.code) from error
    except (ValueError, RecursionError) as error:
        raise ValueError("gameSystem.invalid") from error
