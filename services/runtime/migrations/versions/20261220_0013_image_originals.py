"""Gate older writers before introducing project image references."""

from alembic import op
import sqlalchemy as sa

revision = "20261220_0013"
down_revision = "20261022_0012"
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
    # Shared schema marker. Only remote stores use rows; SQLite uses a sidecar.
    op.create_table(
        "project_image_originals",
        sa.Column("project_id", sa.String(255), sa.ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("digest", sa.String(64), primary_key=True),
        sa.Column("original", sa.LargeBinary, nullable=False),
        sa.CheckConstraint("length(original) BETWEEN 1 AND 20971520", name="ck_original_size"),
    )


def downgrade():
    raise RuntimeError("image_downgrade_requires_verified_backup_restore")
