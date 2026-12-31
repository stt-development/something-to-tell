"""Only validated rules and language preferences cross the library boundary."""

import sqlite3
from contextlib import contextmanager
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from starlette.concurrency import run_in_threadpool

from ...schemas.game_system import MAX_BYTES, DefinitionData, GameSystemV1, Identifier
from ...tabletop.exchange import portable_system
from ...tabletop.library import ArchiveTemplate, Conflict, SaveTemplate, Summary, Template

router = APIRouter(prefix="/game-systems/library", tags=["game-systems"])


class ImportPreview(DefinitionData):
    system: GameSystemV1
    same_name: bool
    version: Literal["same", "different"] | None


def _validated(raw: bytes) -> GameSystemV1:
    try:
        return portable_system(raw)
    except ValueError as exc:
        raise HTTPException(422, {"code": str(exc)}) from exc


def _preview(request: Request, raw: bytes) -> ImportPreview:
    system = _validated(raw)
    names = {label.strip().casefold() for label in (system.name.en, system.name.ru)}
    with library(request) as store:
        same = any(label.strip().casefold() in names
                   for row in store.catalog() for label in (row.name.en, row.name.ru))
        return ImportPreview(system=system, same_name=same,
                             version=store.matching_version(system.system_id, system.revision_id))


@router.post("/preview", response_model_exclude_unset=True)
async def preview_game_import(request: Request) -> ImportPreview:
    # Bound chunked uploads too. Do not let a JSON middleware discard duplicate keys.
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > MAX_BYTES:
            raise HTTPException(413, {"code": "gameSystem.limit"})
        raw.extend(chunk)
    return await run_in_threadpool(_preview, request, bytes(raw))


@router.get("/{system_id}/{revision_id}/export")
def export_game_template(request: Request, system_id: Identifier, revision_id: Identifier) -> str:
    # Return the exact validated UTF-8 content via the existing JSON transport.
    entry = get_game_template(request, system_id, revision_id)
    content = entry.system.model_dump_json(exclude_unset=True)
    _validated(content.encode())
    return content


@contextmanager
def library(request: Request):
    # Never expose the local database path in transport errors.
    try:
        yield request.app.state.game_library
    except Conflict as error:
        raise HTTPException(409, "gameLibrary.conflict") from error
    except ValueError as error:
        raise HTTPException(422, "gameLibrary.invalid") from error
    except (sqlite3.Error, OSError) as error:
        raise HTTPException(503, "gameLibrary.unavailable") from error


@router.get("")
def list_game_templates(request: Request) -> list[Summary]:
    with library(request) as store:
        return store.catalog()


@router.get("/{system_id}/{revision_id}", response_model_exclude_unset=True)
def get_game_template(request: Request, system_id: Identifier, revision_id: Identifier) -> Template:
    with library(request) as store:
        entry = store.read(system_id, revision_id)
        if entry is None:
            raise HTTPException(404, "gameLibrary.missing")
        return entry


@router.post("", response_model_exclude_unset=True)
def save_game_template(request: Request, payload: SaveTemplate) -> Template:
    with library(request) as store:
        return store.save(payload)


@router.post("/archive")
def archive_game_template(request: Request, payload: ArchiveTemplate) -> None:
    with library(request) as store:
        store.archive(payload)
