"""Install the offline walkthrough once per desktop user's default workspace."""

import logging
from pathlib import Path
from tempfile import TemporaryDirectory

EXAMPLE = Path(__file__).with_name("aurora-gate.json")


def install_example(directory: Path) -> None:
    """Never replace a project or recreate an example the author removed."""
    marker = directory / ".aurora-gate-installed"
    target = directory / "Project Aurora - Gate.narrative"
    try:
        if marker.exists() or marker.is_symlink():
            return
        if not target.exists() and not target.is_symlink():
            from .project_fixture import import_project_fixture

            # Only expose a complete, closed SQLite project to catalog readers.
            with TemporaryDirectory(dir=directory, prefix=".gate-") as staging:
                project = Path(staging) / target.name
                import_project_fixture(EXAMPLE, project, gate_art=True)
                project.rename(target)
        marker.touch(exist_ok=False)
    except Exception as error:
        # A failed optional import must not prevent opening existing projects.
        logging.getLogger(__name__).warning("Gate example unavailable: %s", type(error).__name__)
