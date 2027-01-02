"""Private GM identities and starting state. Never embed these records in ProjectDocument."""

from typing import Literal
from uuid import UUID, uuid4

from pydantic import Field, model_validator

from ..schemas.game_system import ACTORS_KEY, ActorSheet, DefinitionData, Identifier, Number, Resource, Text
from ..schemas.playback import PlaybackState
from ..schemas.project_document import ProjectDocument
from .actors import defaults
from .encounter import Encounter
from .formulas import FormulaError


class CampaignError(ValueError):
    """Stable reason for refusing a start or continuation without modifying the saved run."""


class AdventureRevision(DefinitionData):
    project_id: Text
    saved_revision: int = Field(ge=0)
    checksum: str = Field(pattern=r"^[a-f0-9]{64}$")
    system_id: Identifier
    system_revision: Identifier
    semantics_version: int

    @classmethod
    def capture(cls, doc: ProjectDocument):
        rules = doc.tabletop
        if not rules:
            raise CampaignError("campaign_tabletop_required")
        return cls(project_id=doc.manifest.project_id, saved_revision=doc.manifest.saved_revision,
                   checksum=doc.checksum, system_id=rules.system.system_id,
                   system_revision=rules.system.revision_id, semantics_version=rules.system.semantics_version)


class Party(DefinitionData):
    """Party identity is independent of its display name and its current adventure."""
    id: UUID
    name: Text = Field(max_length=255)
    members: tuple[Text, ...] = Field(min_length=1)

    @classmethod
    def create(cls, name: str, members: tuple[str, ...]):
        # A missing ID on read is corruption, not a request for a new party.
        return cls(id=uuid4(), name=name.strip(), members=members)

    @model_validator(mode="after")
    def unique_members(self):
        if len(set(self.members)) != len(self.members):
            raise CampaignError("campaign_duplicate_member")
        return self


class TableSession(DefinitionData):
    id: UUID
    number: int = Field(ge=1)
    ended: bool
    start_revision: int | None = Field(default=None, ge=0)


class CampaignRun(DefinitionData):
    """One party playing one revision. Meetings never reset the party's state."""
    version: Literal[1]
    id: UUID
    archived: bool = False
    active_actor_id: Text | None = None
    traps: dict[str, Literal["detected", "disarmed", "triggered"]] = Field(default_factory=dict)
    encounter: Encounter | None = None
    detour_revision: int | None = Field(default=None, ge=0)
    source: AdventureRevision
    party: Party
    flow_id: Text
    sessions: tuple[TableSession, ...] = Field(min_length=1)
    counters: dict[str, dict[Identifier, Number]]
    state: PlaybackState

    @model_validator(mode="after")
    def validate_sessions(self):
        if (len({session.id for session in self.sessions}) != len(self.sessions)
                or any(session.number != i for i, session in enumerate(self.sessions, start=1))
                or any(not session.ended for session in self.sessions[:-1])):
            raise CampaignError("campaign_session_order")
        return self

    def begin_session(self):
        """Reopening a live meeting resumes it. Only an explicit end advances numbering."""
        if not self.sessions[-1].ended:
            return self
        meeting = TableSession(id=uuid4(), ended=False, number=len(self.sessions) + 1)
        return self.model_copy(deep=True, update={"sessions": (*self.sessions, meeting)})

    def end_session(self, session_id: UUID):
        current = self.sessions[-1]
        if current.id != session_id or current.ended:
            raise CampaignError("campaign_session_inactive")
        ended = current.model_copy(update={"ended": True})
        return self.model_copy(deep=True, update={"sessions": (*self.sessions[:-1], ended)})


def _actors(doc: ProjectDocument, party: Party, flow_id: str) -> set[str]:
    """The pinned roster and entry must exist in the adventure, never the current graph."""
    flow = next((f for f in doc.story_flows if f.id == flow_id), None)
    if not flow or not flow.entry_node_id or flow.status == "archived":
        raise CampaignError("campaign_entry_required")
    actors = {node.id for node in doc.nodes if node.type == "Character"}
    if set(party.members) - actors:
        raise CampaignError("campaign_unknown_member")

    return actors


def validate_run(doc: ProjectDocument, run: CampaignRun) -> None:
    """Refuse missing, extra or out-of-range live counters instead of defaulting on resume."""
    if AdventureRevision.capture(doc) != run.source:
        raise CampaignError("campaign_revision_mismatch")
    actors = _actors(doc, run.party, run.flow_id)
    if run.encounter and any(seat.actor not in actors for seat in run.encounter.order):
        raise CampaignError("campaign_unknown_member")
    if run.active_actor_id is not None and run.active_actor_id not in actors:
        raise CampaignError("campaign_unknown_member")
    try:
        if run.counters.keys() != actors or _counters(doc, actors, run.counters) != run.counters:
            raise CampaignError("campaign_invalid_counters")
    except FormulaError as exc:
        raise CampaignError("campaign_invalid_counters") from exc


def _counters(doc, actors, current=None):
    # NPCs can also be the fixed actor of a check, but do not become party members.
    system = doc.tabletop.system
    resources = {field.id for field in system.definitions if isinstance(field, Resource)}
    sheets = doc.project_metadata.get(ACTORS_KEY, {})
    counters = {}
    base = defaults(system)
    for actor in sorted(actors):
        sheet = ActorSheet.model_validate(sheets.get(actor, {}))
        values = base.with_changes(sheet.overrides)
        if current is not None:
            if current[actor].keys() != resources:
                raise CampaignError("campaign_invalid_counters")
            values = values.with_changes(current[actor])
        counters[actor] = {key: values.value(key) for key in sorted(resources)}
    return counters


def start_run(doc: ProjectDocument, party: Party, flow_id: str) -> CampaignRun:
    """Copy only writable resource values; other scores stay derived from the exact system."""
    source = AdventureRevision.capture(doc)
    counters = _counters(doc, _actors(doc, party, flow_id))
    initial = next((row for row in doc.flow_initial_states if row.flow_id == flow_id), None)
    return CampaignRun(
        version=1, id=uuid4(), source=source, party=party, flow_id=flow_id,
        sessions=(TableSession(id=uuid4(), ended=False, number=1),), counters=counters,
        state=PlaybackState.from_initial(initial) if initial else PlaybackState(),
    )
