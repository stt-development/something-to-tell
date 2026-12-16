class PlaybackSessionServiceError(ValueError):
    """Stable command error shared by ordinary and draft-only traversal."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
