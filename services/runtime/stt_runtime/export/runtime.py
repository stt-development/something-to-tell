"""Initialize the compiler and projection stack only when an export is requested."""

from __future__ import annotations

from threading import Lock
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from ..core.config import RuntimeSettings
    from ..project_session.service import ProjectSessionRegistry
    from .coordinator import ExportCoordinator


class ExportRuntime:
    """Own one lazily initialized coordinator for the runtime's lifetime."""

    def __init__(self, sessions: ProjectSessionRegistry, settings: RuntimeSettings) -> None:
        self._sessions = sessions
        self._settings = settings
        self._guard = Lock()
        self._coordinator: ExportCoordinator | None = None

    def get(self) -> ExportCoordinator:
        with self._guard:
            if self._coordinator is None:
                from .coordinator import ExportCoordinator
                from .ink import InkExportService
                from .ink_compiler import OfficialInkCompiler
                from .yarn_spinner import OfficialYarnCompiler, YarnSpinnerExportService

                settings = self._settings
                self._coordinator = ExportCoordinator(
                    self._sessions,
                    ink=InkExportService(
                        OfficialInkCompiler(str(settings.ink_compiler_path) if settings.ink_compiler_path else None),
                        compiler_policy=settings.ink_compiler_policy,
                    ),
                    yarn_spinner=YarnSpinnerExportService(
                        OfficialYarnCompiler(str(settings.yarn_compiler_path) if settings.yarn_compiler_path else None),
                        compiler_policy=settings.yarn_compiler_policy,
                    ),
                )
            return self._coordinator

    def clear_session(self, session_id: str, project_id: str) -> None:
        with self._guard:
            if self._coordinator is not None:
                self._coordinator.clear_session(session_id, project_id)

    def clear_all(self) -> None:
        with self._guard:
            if self._coordinator is not None:
                self._coordinator.clear_all()
