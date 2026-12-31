"""User-wide offline library. Never opens a project or resolves a live project link."""

import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path
from typing import Literal
from uuid import uuid4

from pydantic import StrictBool

from ..schemas.game_system import DefinitionData, GameSystemV1, Identifier, Labels, Resource
from .formulas import FormulaPlan


class Template(DefinitionData):
    system: GameSystemV1
    language: Literal["en", "ru"]
    bilingual: StrictBool


class SaveTemplate(Template):
    action: Literal["create", "copy", "revise"]


class ArchiveTemplate(DefinitionData):
    system_id: Identifier
    revision_id: Identifier
    archived: StrictBool


class Summary(ArchiveTemplate):
    name: Labels
    number: int


class Conflict(Exception):
    """The selected head no longer matches the editor's base revision."""


class TemplateLibrary:
    def __init__(self, path: Path):
        self.path = path.expanduser()

    @contextmanager
    def _open(self, *, write=False):
        if write:
            self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path, timeout=3)) as db, db:
            if write:
                # Compare and publish the head in one transaction across runtime processes.
                db.execute("BEGIN IMMEDIATE")
                db.execute("""CREATE TABLE IF NOT EXISTS revisions(
                    system TEXT NOT NULL, revision TEXT NOT NULL, number INTEGER NOT NULL,
                    payload TEXT NOT NULL, PRIMARY KEY(system, revision), UNIQUE(system, number))""")
                db.execute("""CREATE TABLE IF NOT EXISTS heads(
                    system TEXT PRIMARY KEY, revision TEXT NOT NULL, archived INTEGER NOT NULL)""")
            yield db

    def catalog(self) -> list[Summary]:
        if not self.path.exists():
            return []
        with self._open() as db:
            rows = db.execute("""SELECT system, revision, number, archived,
                json_extract(payload, '$.system.name'), json_extract(payload, '$.language'),
                json_extract(payload, '$.bilingual') FROM heads JOIN revisions USING(system, revision)
                ORDER BY revisions.rowid DESC""")
            result = []
            for key, revision, number, archived, name, language, bilingual in rows:
                labels = Labels.model_validate_json(name)
                # Hidden translations may still carry the name of the original preset.
                if not bilingual:
                    primary = labels.ru if language == "ru" else labels.en
                    labels = Labels(en=primary, ru=primary)
                result.append(Summary(system_id=key, revision_id=revision, number=number,
                                      archived=bool(archived), name=labels))
            return result

    def read(self, system: str, revision: str) -> Template | None:
        if not self.path.exists():
            return None
        with self._open() as db:
            row = db.execute("SELECT payload FROM revisions WHERE system=? AND revision=?", (system, revision)).fetchone()
            return Template.model_validate_json(row[0]) if row else None

    def matching_version(self, system: str, revision: str) -> str | None:
        """Recognize earlier imports by provenance, even after rename or archive."""
        if not self.path.exists():
            return None
        with self._open() as db:
            row = db.execute("""SELECT MAX(CASE WHEN (system=:id AND revision=:rev) OR
                    (json_extract(payload, '$.system.origin.system_id')=:id AND
                     json_extract(payload, '$.system.origin.revision_id')=:rev) THEN 2 ELSE 1 END)
                FROM revisions WHERE system=:id OR json_extract(payload, '$.system.origin.system_id')=:id""",
                {"id": system, "rev": revision}).fetchone()
            return {2: "same", 1: "different"}.get(row[0])

    def save(self, request: SaveTemplate) -> Template:
        source = request.system
        # A template must work at its own defaults, not just for a temporary sample.
        actor = FormulaPlan(source).preview()
        for item in source.definitions:
            if isinstance(item, Resource):
                actor.value(item.id)
        revise = request.action == "revise"
        key = source.system_id if revise else str(uuid4())
        origin = source.origin
        if request.action == "copy":
            origin = dict(system_id=source.system_id, revision_id=source.revision_id)
        system = GameSystemV1.model_validate({
            **source.model_dump(exclude_unset=True), "system_id": key, "revision_id": str(uuid4()),
            "origin": origin, "parent_revision_id": source.revision_id if revise else None,
        })
        entry = Template(system=system, language=request.language, bilingual=request.bilingual)
        with self._open(write=True) as db:
            number = 1
            if revise:
                head = db.execute("""SELECT number, payload FROM heads JOIN revisions USING(system, revision)
                    WHERE system=? AND revision=? AND archived=0""", (key, source.revision_id)).fetchone()
                if not head or Template.model_validate_json(head[1]).system.origin != source.origin:
                    raise Conflict()
                number = head[0] + 1
            db.execute("INSERT INTO revisions VALUES(?,?,?,?)",
                       (key, system.revision_id, number, entry.model_dump_json(exclude_unset=True)))
            db.execute("INSERT INTO heads VALUES(?,?,0) ON CONFLICT(system) DO UPDATE SET revision=excluded.revision",
                       (key, system.revision_id))
        return entry

    def archive(self, request: ArchiveTemplate) -> None:
        if not self.path.exists():
            raise Conflict()
        with self._open(write=True) as db:
            changed = db.execute("UPDATE heads SET archived=? WHERE system=? AND revision=? AND archived<>?",
                                 (request.archived, request.system_id, request.revision_id, request.archived))
            if not changed.rowcount:
                raise Conflict()
