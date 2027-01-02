"""Private append-only campaign storage, outside authoring snapshots and Save As."""

from contextlib import contextmanager
from hashlib import sha256
from pathlib import Path

import sqlalchemy as sa
from sqlalchemy.orm import Session

from ..db.remote_ownership import campaign_records as records
from ..tabletop.campaign import CampaignError
from .remote_ownership import fence, lease_for


class Journal:
    """Immutable rows scoped to one project and one caller-owned transaction."""

    def __init__(self, session, project_id):
        self.session = session
        self.project_id = project_id
        self.scope = records.c.project_id == project_id

    def keys(self, prefix=""):
        query = sa.select(records.c.id).where(self.scope, records.c.id.startswith(prefix, autoescape=True))
        return list(self.session.scalars(query.order_by(records.c.id)))

    def history(self, run_id, revision, kind="trace"):
        """Read the selected prefix in one query, not one round trip per turn."""
        prefix = f"{kind}:{run_id}:"
        query = sa.select(records.c.checksum, records.c.payload).where(
            self.scope, records.c.id >= prefix, records.c.id < f"{prefix}{revision:020d}")
        for row in self.session.execute(query.order_by(records.c.id)):
            yield self._verified(row)

    def events(self, run_id, revision):
        """Public table activities share a fixed-width revision suffix, not a wall clock."""
        identifier = records.c.id
        ranges = [sa.and_(identifier >= prefix, identifier < f"{prefix}{revision:020d}")
                  for prefix in (f"dice:{run_id}:", f"party:{run_id}:", f"improv:{run_id}:",
                                 f"table:{run_id}:", f"encounter:{run_id}:", f"trace:{run_id}:", f"correction:{run_id}:", f"pending:{run_id}:")]
        query = sa.select(identifier, records.c.checksum, records.c.payload).where(
            self.scope, sa.or_(*ranges)).order_by(sa.func.substr(identifier, sa.func.length(identifier) - 19))
        for row in self.session.execute(query):
            yield int(row.id[-20:]), row.id.split(":")[0], self._verified(row)

    def get(self, key, *, optional=False):
        row = self.session.execute(sa.select(records.c.checksum, records.c.payload).where(
            self.scope, records.c.id == key)).one_or_none()
        if row is None:
            if optional:
                return None
            raise CampaignError("campaign_record_missing")
        return self._verified(row)

    @staticmethod
    def _verified(row):
        data = bytes(row.payload)
        if sha256(data).hexdigest() != row.checksum:
            raise CampaignError("campaign_record_corrupt")
        return data

    def append(self, key, data):
        self.session.execute(records.insert().values(
            project_id=self.project_id, id=key, checksum=sha256(data).hexdigest(), payload=data))

    def can_remove(self):
        return self.session.get_bind().dialect.name == "sqlite" or bool(self.session.scalar(
            sa.text("SELECT has_table_privilege('project_campaign_records', 'DELETE')")))

    def remove(self, keys):
        """One confirmed run or an exact deleted prefix during handoff; never bulk-clear a project."""
        if not self.can_remove():
            raise CampaignError("campaign_delete_denied")
        self.session.execute(records.delete().where(self.scope, records.c.id.in_(keys)))

    def retain(self, key, data):
        previous = self.get(key, optional=True)
        if previous is None:
            self.append(key, data)
        elif previous != data:
            raise CampaignError("campaign_record_conflict")


@contextmanager
def local_journal(path: Path, project_id: str, *, create=False):
    """SQLite sidecar: an authoring discard must never rewind a game."""
    if path.is_symlink() or path.parent.is_symlink():
        raise CampaignError("campaign_store_invalid")
    if not create and not path.is_file():
        raise CampaignError("campaign_store_missing")
    engine = sa.create_engine(sa.URL.create("sqlite", database=str(path)), hide_parameters=True)
    try:
        if create:
            # Commit the empty schema separately. A failed first write then leaves a
            # readable empty store, not an uninitialized file masquerading as a journal.
            table = sa.Table(records.name, sa.MetaData(), *(
                sa.Column(c.name, c.type, primary_key=c.primary_key, nullable=c.nullable) for c in records.c))
            table.create(engine, checkfirst=True)
        with Session(engine) as session, session.begin():
            connection = session.connection()
            connection.exec_driver_sql("BEGIN IMMEDIATE")
            if not create and not sa.inspect(connection).has_table(records.name):
                raise CampaignError("campaign_store_invalid")
            yield Journal(session, project_id)
    finally:
        engine.dispose()


def _owner(registry, active):
    if registry._require_session(active.state.session_id) is not active:
        raise CampaignError("campaign_owner_mismatch")
    if active.state.storage_mode == "local_sqlite":
        lock = registry._read_lock(registry._lock_path(active.path))
        if lock.get("session_id") != active.state.session_id:
            raise CampaignError("campaign_owner_mismatch")
    elif active.remote_state != "ready" or lease_for(active.session_factory) is None:
        raise CampaignError("campaign_owner_mismatch")


@contextmanager
def transaction(registry, session_id, *, create=False):
    """Check ownership before sampling and again immediately before commit."""
    with registry._guard:
        active = registry._require_session(session_id)
    with active.write_guard:
        _owner(registry, active)
        project = active.state.project_id
        if active.state.storage_mode == "local_sqlite":
            with local_journal(active.path / "campaigns.sqlite", project, create=create) as journal:
                yield active, journal
                _owner(registry, active)
        else:
            with active.session_factory() as session, session.begin():
                fence(session)
                yield active, Journal(session, project)
                _owner(registry, active)
                # The existing before_commit hook verifies the server-side lease again.
