"""Support multi-number WhatsApp contacts and Email/WhatsApp password reset challenges.

Revision ID: 20261227_0001
Revises: 20261226_0001
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.

Changes:
1. ``notification_phone_contacts``: adds optional ``label`` and ``is_primary``
   columns, marks existing contacts as primary, drops the single-number
   ``uq_notification_phone_contact_membership`` constraint, and adds
   ``uq_notification_phone_contact_membership_phone`` on
   ``(company_id, membership_id, phone_number)`` so members can verify and use
   multiple WhatsApp/phone numbers independently.
2. ``password_reset_challenges``: adds short-lived password reset challenge
   table storing only keyed hashes (``destination_ref``, ``code_hash``,
   ``poll_key_hash``) for Email 6-digit codes and WhatsApp 1-tap inbound or
   outbound OTP password resets.

MIGRATION-LOCK-RISK: acknowledged. ``notification_phone_contacts`` is a small
opt-in preferences table (bounded lock/statement timeouts set on Postgres),
and ``password_reset_challenges`` is created empty with no scan of existing
tables.
MIGRATION-ROLLBACK: restore-forward. Downgrade refuses before any DDL so phone
consent records and active password reset audit evidence are never dropped.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20261227_0001"
down_revision = "20261226_0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    dialect = bind.dialect.name
    if dialect == "postgresql":
        op.execute("SET LOCAL lock_timeout = '5s'")
        op.execute("SET LOCAL statement_timeout = '30s'")

    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "notification_phone_contacts" in tables:
        columns = {col["name"] for col in inspector.get_columns("notification_phone_contacts")}
        uniques = {
            uc.get("name") for uc in inspector.get_unique_constraints("notification_phone_contacts")
        }
        if dialect == "sqlite":
            with op.batch_alter_table("notification_phone_contacts") as batch_op:
                if "label" not in columns:
                    batch_op.add_column(sa.Column("label", sa.String(length=80), nullable=True))
                if "is_primary" not in columns:
                    batch_op.add_column(
                        sa.Column(
                            "is_primary",
                            sa.Boolean(),
                            nullable=False,
                            server_default=sa.false(),
                        )
                    )
                if "uq_notification_phone_contact_membership" in uniques:
                    batch_op.drop_constraint(
                        "uq_notification_phone_contact_membership",
                        type_="unique",
                    )
                if "uq_notification_phone_contact_membership_phone" not in uniques:
                    batch_op.create_unique_constraint(
                        "uq_notification_phone_contact_membership_phone",
                        ["company_id", "membership_id", "phone_number"],
                    )
        else:
            if "label" not in columns:
                op.add_column(
                    "notification_phone_contacts",
                    sa.Column("label", sa.String(length=80), nullable=True),
                )
            if "is_primary" not in columns:
                op.add_column(
                    "notification_phone_contacts",
                    sa.Column(
                        "is_primary",
                        sa.Boolean(),
                        nullable=False,
                        server_default=sa.false(),
                    ),
                )
            if "uq_notification_phone_contact_membership" in uniques:
                op.drop_constraint(
                    "uq_notification_phone_contact_membership",
                    "notification_phone_contacts",
                    type_="unique",
                )
            if "uq_notification_phone_contact_membership_phone" not in uniques:
                op.create_unique_constraint(
                    "uq_notification_phone_contact_membership_phone",
                    "notification_phone_contacts",
                    ["company_id", "membership_id", "phone_number"],
                )
        if "is_primary" not in columns:
            op.execute(sa.text("UPDATE notification_phone_contacts SET is_primary = TRUE"))

    if "password_reset_challenges" not in tables:
        op.create_table(
            "password_reset_challenges",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "company_id",
                sa.String(length=36),
                sa.ForeignKey("companies.id", ondelete="CASCADE"),
                nullable=True,
            ),
            sa.Column(
                "user_id",
                sa.String(length=36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=True,
            ),
            sa.Column("membership_id", sa.String(length=36), nullable=True),
            sa.Column("channel", sa.String(length=16), nullable=False),
            sa.Column("verification_mode", sa.String(length=24), nullable=False),
            sa.Column("destination_ref", sa.String(length=64), nullable=False),
            sa.Column("code_hash", sa.String(length=64), nullable=False),
            sa.Column("poll_key_hash", sa.String(length=64), nullable=False),
            sa.Column(
                "attempts",
                sa.Integer(),
                nullable=False,
                server_default=sa.text("0"),
            ),
            sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint(
                "poll_key_hash",
                name="uq_password_reset_challenges_poll_key_hash",
            ),
            sa.ForeignKeyConstraint(
                ["membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_password_reset_challenges_membership_company",
                ondelete="CASCADE",
            ),
            sa.CheckConstraint(
                "channel IN ('email', 'whatsapp')",
                name="ck_password_reset_challenges_channel",
            ),
            sa.CheckConstraint(
                "verification_mode IN ('outbound_code', 'inbound_whatsapp')",
                name="ck_password_reset_challenges_mode",
            ),
            sa.CheckConstraint(
                "attempts >= 0",
                name="ck_password_reset_challenges_attempts",
            ),
        )
        op.create_index(
            "ix_password_reset_challenges_company_id",
            "password_reset_challenges",
            ["company_id"],
        )
        op.create_index(
            "ix_password_reset_challenges_user_id",
            "password_reset_challenges",
            ["user_id"],
        )
        op.create_index(
            "ix_password_reset_challenges_membership_company",
            "password_reset_challenges",
            ["membership_id", "company_id"],
        )
        op.create_index(
            "ix_password_reset_challenges_dest_mode",
            "password_reset_challenges",
            ["destination_ref", "channel", "verification_mode"],
        )
        op.create_index(
            "ix_password_reset_challenges_expires_at",
            "password_reset_challenges",
            ["expires_at"],
        )


def downgrade() -> None:
    raise RuntimeError(
        "Phone consent records and password reset audit state are retained; restore-forward only."
    )
