"""Fence old writers before private campaign history can exist."""

from alembic import op
import sqlalchemy as sa

revision = "20261230_0014"
down_revision = "20261220_0013"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        bind.execute(sa.text("SET LOCAL lock_timeout='3s'"))
        bind.execute(sa.text("SELECT id FROM remote_storage_control WHERE id=1 FOR UPDATE"))
        if bind.scalar(sa.text("""SELECT EXISTS (SELECT 1 FROM project_storage_heads
                WHERE owner_token IS NOT NULL AND lease_expires_at > clock_timestamp())""")):
            raise RuntimeError("remote_upgrade_requires_stopped_writers")
    # See project_image_originals: SQLite uses a sidecar outside saved revisions.
    op.create_table(
        "project_campaign_records",
        sa.Column("project_id", sa.String(255), sa.ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("id", sa.String(160), primary_key=True),
        sa.Column("checksum", sa.String(64), nullable=False),
        sa.Column("payload", sa.LargeBinary, nullable=False),
    )


def downgrade():
    raise RuntimeError("campaign_downgrade_requires_verified_backup_restore")
