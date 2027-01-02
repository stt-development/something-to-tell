from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response, status

from ...playback.consequence_preview import ConsequencePreview, ConsequencePreviewCommand, preview_consequence
from ...playback.condition_preview import ConditionPreview, PreviewCommand, preview_condition
from ...playback.traversal_service import (
    PlaybackSessionService,
    PlaybackSessionServiceError,
)
from ...schemas.playback import PlaybackPreparation, PlaybackSession
from ...schemas.playback_api import (
    PlaybackChooseCommand,
    PlaybackPrepareCommand,
    PlaybackRestartCommand,
    PlaybackRevisionCommand,
    PlaybackStartCommand,
)
from ..crud import api_error
from ..dependencies import PROJECT_SESSION_HEADER, get_playback_sessions
from ...project_session.playback_rules import capture_rules, resolve_playback, rule_token
from ...project_session.errors import ProjectSessionError

router = APIRouter(prefix="/playback", tags=["playback"])
PlaybackDep = Annotated[PlaybackSessionService, Depends(get_playback_sessions)]


@router.post("/conditions/preview", response_model=ConditionPreview)
def preview_playback_condition(payload: PreviewCommand) -> ConditionPreview:
    """Explain one draft rule without preparing a flow or touching a live session."""
    try:
        return preview_condition(payload)
    except ValueError as exc:
        raise api_error(422, "condition_preview_limit", "Condition exceeds preview limits") from exc


@router.post("/consequences/preview", response_model=ConsequencePreview)
def preview_playback_consequence(payload: ConsequencePreviewCommand) -> ConsequencePreview:
    """Apply ordered draft operations to the supplied state only."""
    try:
        return preview_consequence(payload)
    except ValueError as exc:
        raise api_error(422, "invalid_consequence_preview", "Invalid consequence or flow") from exc


@router.post("/prepare", response_model=PlaybackPreparation)
def prepare_playback(
    payload: PlaybackPrepareCommand,
    request: Request,
    sessions: PlaybackDep,
) -> PlaybackPreparation:
    preparation = sessions.prepare(payload)
    if preparation.definition:
        capture = capture_rules(request.app.state.project_sessions, request.headers.get(PROJECT_SESSION_HEADER),
                                preparation.definition)
        preparation.definition.rule_token = rule_token(capture)
    return preparation


def _resolve(request, definition, draft_root):
    capture = capture_rules(request.app.state.project_sessions, request.headers.get(PROJECT_SESSION_HEADER), definition)
    try:
        return resolve_playback(capture, definition, draft_root)
    except ProjectSessionError as error:
        raise api_error(409, error.code, "Prepare Playback again") from error
    except ValueError as error:
        raise api_error(422, "invalid_rule_projection", "Check the selected rule owners") from error


@router.post(
    "/sessions",
    response_model=PlaybackSession,
    status_code=status.HTTP_201_CREATED,
)
def start_playback(
    payload: PlaybackStartCommand,
    request: Request,
    sessions: PlaybackDep,
) -> PlaybackSession:
    try:
        definition, rules = _resolve(request, payload.definition, payload.draft_root)
        return sessions.start(
            definition, rules=rules, draft_root=payload.draft_root,
            draft_quest=payload.draft_quest,
            initial_state=payload.initial_state,
            visit_threshold=payload.visit_threshold,
        )
    except PlaybackSessionServiceError as error:
        raise _playback_api_error(error) from error


@router.get("/sessions/{session_id}", response_model=PlaybackSession)
def inspect_playback(
    session_id: str,
    source_revision: str,
    sessions: PlaybackDep,
) -> PlaybackSession:
    try:
        return sessions.inspect(session_id, source_revision)
    except PlaybackSessionServiceError as error:
        raise _playback_api_error(error) from error


@router.post("/sessions/{session_id}/choices", response_model=PlaybackSession)
def choose_playback_transition(
    session_id: str,
    payload: PlaybackChooseCommand,
    sessions: PlaybackDep,
) -> PlaybackSession:
    try:
        return sessions.choose(
            session_id,
            payload.transition_id,
            quest_branch_id=payload.quest_branch_id, check=payload.check,
            dialogue_option_id=payload.dialogue_option_id,
            source_revision=payload.source_revision,
            allow_visit_threshold=payload.allow_visit_threshold,
        )
    except PlaybackSessionServiceError as error:
        raise _playback_api_error(error) from error


@router.post("/sessions/{session_id}/back", response_model=PlaybackSession)
def back_playback(
    session_id: str,
    payload: PlaybackRevisionCommand,
    sessions: PlaybackDep,
) -> PlaybackSession:
    try:
        return sessions.back(
            session_id,
            source_revision=payload.source_revision,
        )
    except PlaybackSessionServiceError as error:
        raise _playback_api_error(error) from error


@router.post("/sessions/{session_id}/restart", response_model=PlaybackSession)
def restart_playback(
    session_id: str,
    payload: PlaybackRestartCommand,
    request: Request,
    sessions: PlaybackDep,
) -> PlaybackSession:
    try:
        definition, _ = _resolve(request, payload.definition, sessions.draft_root(session_id))
        return sessions.restart(
            session_id,
            definition,
            initial_state=payload.initial_state,
            visit_threshold=payload.visit_threshold,
        )
    except PlaybackSessionServiceError as error:
        raise _playback_api_error(error) from error


@router.delete(
    "/sessions/{session_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def close_playback(
    session_id: str,
    sessions: PlaybackDep,
) -> Response:
    try:
        sessions.close(session_id)
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except PlaybackSessionServiceError as error:
        raise _playback_api_error(error) from error


def _playback_api_error(error: PlaybackSessionServiceError):
    status_code = (
        status.HTTP_404_NOT_FOUND
        if error.code == "playback_session_not_found"
        else status.HTTP_409_CONFLICT
    )
    return api_error(status_code, error.code, str(error))
