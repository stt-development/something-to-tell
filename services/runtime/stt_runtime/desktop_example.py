"""Install the offline walkthrough once per desktop user's default workspace."""

import json
import logging
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

EXAMPLE = Path(__file__).with_name("aurora-gate.json")
KEEP = Path(__file__).with_name("the-sunken-keep.v1.json")


def install_keep(directory: Path, already_present: bool) -> Path | None:
    """Seed an editable adventure once, independently of Gate and its upgrades."""
    marker = directory / ".sunken-keep-installed"
    target = directory / "The Sunken Keep.narrative"
    try:
        if marker.exists() or marker.is_symlink():
            return None
        # Respect manual imports under other names as well as occupied paths.
        if already_present or target.exists() or target.is_symlink():
            marker.touch(exist_ok=False)
            return None
        from .project_fixture import import_project_fixture

        with TemporaryDirectory(dir=directory, prefix=".keep-") as staging:
            project = Path(staging) / target.name
            import_project_fixture(KEEP, project)
            project.rename(target)
        marker.touch(exist_ok=False)
        return target
    except Exception as error:
        # Missing media or interrupted installation must not block other projects.
        logging.getLogger(__name__).warning("Keep example unavailable: %s", type(error).__name__)
        return None


def _legacy_gate(target: Path) -> bool:
    """Only offer a companion to a known local example missing the permit route."""
    config = target / "project.config.json"
    database = target / "project.sqlite"
    if target.is_symlink() or any(p.is_symlink() or not p.is_file() for p in (config, database)):
        return False
    manifest = json.loads(config.read_bytes())
    if (not manifest["project_id"].startswith("gate-")
            or manifest["settings"]["storage"]["mode"] != "local_sqlite"):
        return False
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True, timeout=0)) as db:
        routes = db.execute(
            "SELECT id FROM flow_transitions WHERE id IN "
            "('flow-transition-opening-dialogue', 'flow-transition-collect-permit')"
        ).fetchall()
    return routes == [("flow-transition-opening-dialogue",)]


def install_example(directory: Path) -> None:
    """Never replace a project or recreate an example the author removed."""
    previous = directory / ".aurora-gate-installed"
    marker = directory / ".aurora-gate-permit-installed"
    target = directory / "Project Aurora - Gate.narrative"
    try:
        if marker.exists() or marker.is_symlink():
            return
        # Older installations may contain user edits. Never migrate a playable
        # project in place, or resurrect an example that was moved or deleted.
        upgrade = previous.exists() or previous.is_symlink()
        if upgrade:
            if previous.is_symlink() or not _legacy_gate(target):
                marker.touch(exist_ok=False)
                return
            target = directory / "Project Aurora - Gate - Permit.narrative"
        if not target.exists() and not target.is_symlink():
            from .project_fixture import import_project_fixture

            # Only expose a complete, closed SQLite project to catalog readers.
            with TemporaryDirectory(dir=directory, prefix=".gate-") as staging:
                project = Path(staging) / target.name
                fixture = EXAMPLE
                if upgrade:
                    payload = json.loads(EXAMPLE.read_bytes())
                    payload["manifest"]["name"] += " (Permit)"
                    fixture = Path(staging) / "permit.json"
                    fixture.write_text(json.dumps(payload), encoding="utf-8")
                import_project_fixture(fixture, project, gate_art=True)
                project.rename(target)
        if not upgrade:
            previous.touch(exist_ok=False)
        marker.touch(exist_ok=False)
    except Exception as error:
        # A failed optional import must not prevent opening existing projects.
        logging.getLogger(__name__).warning("Gate example unavailable: %s", type(error).__name__)
