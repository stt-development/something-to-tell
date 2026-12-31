"""Session-bound GM commands. A retry resolves to the same run, not an old client cursor."""

from contextlib import contextmanager
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Response

from ...playback.improvisation import ImprovCommand
from ...playback.table_events import TableCommand
from ...playback.party_changes import PartyCommand
from ...playback.campaign import Decision
from ...playback.traversal_service import PlaybackSessionServiceError
from ...project_session.campaign_commands import FreeRoll, Meeting, Start, change_meeting, change_party, create_run, roll_dice, submit_decision
from ...project_session.campaign_commands import Correct, table_action, correct_run, encounter_turn, improvise, private_notes
from ...project_session.campaign_management import Command, manage_run
from ...project_session.campaign_view import catalog, illustration, workspace
from ...project_session.errors import ProjectSessionError
from ...project_session.service import ProjectSessionRegistry
from ...tabletop.encounter import EncounterCommand
from ...tabletop.campaign import CampaignError
from .project_sessions import get_project_session_registry

router = APIRouter(prefix="/campaigns", tags=["campaigns"])
Registry = Annotated[ProjectSessionRegistry, Depends(get_project_session_registry)]
SessionId = Annotated[str, Header(alias="X-Project-Session-Id")]


@contextmanager
def _guard():
    try:
        yield
    except (CampaignError, ProjectSessionError, PlaybackSessionServiceError) as error:
        code = str(error) if isinstance(error, CampaignError) else error.code
        raise HTTPException(409, detail={"code": code, "message_key": "campaign." + code, "parameters": {}}) from error


@router.get("")
def campaign_catalog(registry: Registry, session_id: SessionId):
    with _guard():
        return catalog(registry, session_id)


@router.get("/{run_id}")
def campaign_workspace(registry: Registry, session_id: SessionId, run_id: UUID):
    with _guard():
        return workspace(registry, session_id, run_id)


@router.get("/{run_id}/art")
def campaign_art(registry: Registry, session_id: SessionId, run_id: UUID, asset_id: str):
    with _guard():
        data, mime = illustration(registry, session_id, run_id, asset_id)
        return Response(data, media_type=mime, headers={"Cache-Control": "private, no-store"})


@router.post("")
def start_campaign(registry: Registry, session_id: SessionId, command: Start):
    with _guard():
        return {"id": create_run(registry, session_id, command).run.id}


@router.post("/{run_id}/decisions")
def campaign_decision(registry: Registry, session_id: SessionId, run_id: UUID, command: Decision):
    with _guard():
        return {"id": submit_decision(registry, session_id, run_id, command).run.id}


@router.post("/{run_id}/meetings")
def campaign_meeting(registry: Registry, session_id: SessionId, run_id: UUID, command: Meeting):
    with _guard():
        return {"id": change_meeting(registry, session_id, run_id, command).run.id}


@router.post("/{run_id}/manage")
def manage_campaign(registry: Registry, session_id: SessionId, run_id: UUID, command: Command):
    with _guard():
        return {"id": manage_run(registry, session_id, run_id, command)}


@router.post("/{run_id}/dice")
def campaign_dice(registry: Registry, session_id: SessionId, run_id: UUID, command: FreeRoll):
    with _guard():
        return {"id": roll_dice(registry, session_id, run_id, command).run.id}


@router.post("/{run_id}/party/preview")
def preview_campaign_party(registry: Registry, session_id: SessionId, run_id: UUID, command: PartyCommand):
    with _guard():
        return change_party(registry, session_id, run_id, command, preview=True)


@router.post("/{run_id}/party")
def campaign_party(registry: Registry, session_id: SessionId, run_id: UUID, command: PartyCommand):
    with _guard():
        return {"id": change_party(registry, session_id, run_id, command, preview=False).run.id}


@router.post("/{run_id}/improvise/preview")
def preview_campaign_improv(registry: Registry, session_id: SessionId, run_id: UUID, command: ImprovCommand):
    with _guard():
        return improvise(registry, session_id, run_id, command, preview=True)


@router.post("/{run_id}/improvise")
def campaign_improv(registry: Registry, session_id: SessionId, run_id: UUID, command: ImprovCommand):
    with _guard():
        return {"id": improvise(registry, session_id, run_id, command, preview=False).run.id}


@router.get("/{run_id}/notes")
def campaign_notes(registry: Registry, session_id: SessionId, run_id: UUID, response: Response):
    with _guard():
        response.headers["Cache-Control"] = "private, no-store"
        return private_notes(registry, session_id, run_id)


@router.post("/{run_id}/corrections")
def campaign_correction(registry: Registry, session_id: SessionId, run_id: UUID, command: Correct):
    with _guard():
        return {"id": correct_run(registry, session_id, run_id, command).run.id}


@router.post("/{run_id}/encounter")
def campaign_encounter(registry: Registry, session_id: SessionId, run_id: UUID, command: EncounterCommand):
    with _guard():
        return {"id": encounter_turn(registry, session_id, run_id, command).run.id}


@router.post("/{run_id}/table")
def campaign_table(registry: Registry, session_id: SessionId, run_id: UUID, command: TableCommand):
    with _guard():
        return {"id": table_action(registry, session_id, run_id, command).run.id}
