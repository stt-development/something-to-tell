"""Fold immutable GM events by revision. Corrections never delete the original action."""

from bisect import bisect_right
from datetime import datetime
from typing import Literal

from ..playback.campaign import Progress
from ..schemas.game_system import DefinitionData
from ..schemas.playback import PlaybackTraceEntry
from ..schemas.playback_checks import CheckReport
from ..tabletop.campaign import CampaignError


class Correction(DefinitionData):
    action: Literal["undo", "redo"]
    target: int
    time: datetime
    scene: str


class Pending(DefinitionData):
    """A failed destination has a rolled result but no normal traversal event."""
    result: CheckReport
    scene: str
    time: datetime


def _starts(journal, progress):
    starts = [0]
    for meeting in progress.run.sessions[1:]:
        start = meeting.start_revision
        if start is None:
            # Older meetings have no index. Find their first saved cursor without replay.
            lo, hi = starts[-1] + 1, progress.revision
            while lo < hi:
                mid = (lo + hi) // 2
                turn = Progress.model_validate_json(journal.get(f"turn:{progress.run.id}:{mid:020d}"))
                if len(turn.run.sessions) < meeting.number:
                    lo = mid + 1
                else:
                    hi = mid
            start = lo
        starts.append(start)
    return starts


class Timeline:
    """Only gameplay events participate. Notes and management operations stay independent."""

    def __init__(self, journal, progress):
        self.events = {}
        self.active = set()
        self.undo = []
        self.redo = []
        starts = _starts(journal, progress)
        previous = 1
        for index, kind, raw in journal.events(progress.run.id, progress.revision):
            meeting = bisect_right(starts, index)
            if meeting != previous:
                self.undo.clear()
                self.redo.clear()
                previous = meeting
            if index in self.events:
                raise CampaignError("campaign_journal_gap")
            if kind == "correction":
                event = Correction.model_validate_json(raw)
                if self.target(event.action) != event.target:
                    raise CampaignError("campaign_journal_gap")
                if event.action == "undo":
                    self.active.remove(self.undo.pop())
                    self.redo.append(event.target)
                else:
                    self.active.add(self.redo.pop())
                    self.undo.append(event.target)
            else:
                event = PlaybackTraceEntry.model_validate_json(raw) if kind == "trace" else raw
                self.active.add(index)
                self.undo.append(index)
                self.redo.clear()
            self.events[index] = (meeting, kind, event)
        if previous != len(starts) or progress.run.archived or progress.run.sessions[-1].ended:
            self.undo.clear()
            self.redo.clear()

    def target(self, action):
        stack = self.undo if action == "undo" else self.redo
        return stack[-1] if stack else None

    def trace(self):
        for index, (_, kind, event) in self.events.items():
            if kind == "trace" and index in self.active:
                yield event
