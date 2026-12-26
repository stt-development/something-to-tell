from fastapi.routing import APIRoute

from services.runtime.stt_runtime.api.dependencies import (
    AUTHORING_METHODS,
    AUTHORING_HISTORY_COMMANDS,
    DIRECT_HISTORY_COMMANDS,
    HISTORY_EXCLUDED_MUTATIONS,
)
from services.runtime.stt_runtime.app import create_app


def test_every_mutating_route_is_coordinated_or_explicitly_excluded() -> None:
    """Fail when a new write-shaped API route has no declared history owner."""

    app = create_app()
    mutating_routes = {
        route.name
        for route in app.routes
        if isinstance(route, APIRoute) and route.methods & AUTHORING_METHODS
    }
    coordinated = AUTHORING_HISTORY_COMMANDS.keys() | DIRECT_HISTORY_COMMANDS.keys()
    excluded = HISTORY_EXCLUDED_MUTATIONS.keys()

    assert coordinated.isdisjoint(excluded)
    assert mutating_routes == coordinated | excluded
    assert all(reason.strip() for reason in HISTORY_EXCLUDED_MUTATIONS.values())


def test_rule_edits_require_remote_coordination_but_previews_do_not() -> None:
    """A read-only exemption for both routes would pass the inventory but bypass remote writes."""
    from services.runtime.stt_runtime.api.remote_storage import REMOTE_MUTATIONS

    assert "edit_rules" in DIRECT_HISTORY_COMMANDS
    assert "edit_rules" in REMOTE_MUTATIONS
    assert "preview_playback_consequence" in HISTORY_EXCLUDED_MUTATIONS
    assert "preview_playback_consequence" not in REMOTE_MUTATIONS
