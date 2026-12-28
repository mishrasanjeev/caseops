"""Add Pine Labs checkout, UPI AutoPay mandate, INR prepaid wallet, and automated GST invoicing.

Revision ID: 20261228_0001
Revises: 20261227_0001
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.

Changes:
1. ``billing_seller_profiles``: stores CaseOps seller entity details
   (Orchestrum Technologies LLP, GSTIN 09AANCM5923C1ZD, Uttar Pradesh state code 09,
   SAC 998314) for automated tax-filing GST invoices and payment receipts.
2. ``billing_invoice_sequences``: gapless financial-year counters for SaaS GST
   invoices (CO-INV-FYxxxx-nnnn) and payment receipts (CO-RCP-FYxxxx-nnnn).
3. ``billing_wallet_ledger``: atomic double-entry INR prepaid wallet ledger with
   timestamped usage narrations, categories, matter/case attribution, and running balance.
4. ``billing_accounts``: adds ``provider_customer_id``, ``pan``, ``billing_state``,
   ``billing_state_code``, ``wallet_balance_minor`` (>= 0), ``billing_mode``, and
   ``low_balance_alert_minor``.
5. ``billing_subscriptions``: adds UPI AutoPay mandate lifecycle fields
   (``mandate_status``, ``mandate_payment_mode``, ``mandate_max_amount_minor``,
   ``mandate_next_debit_at``, ``mandate_last_debited_at``).
6. ``billing_payment_orders``: adds ``payment_mode``, ``payment_method_summary``,
   ``acquirer_rrn``, ``provider_subscription_id``, ``client_platform``, ``invoice_id``.
7. ``billing_manual_invoices``: adds automated GST tax-invoice breakdown columns
   (``invoice_type``, ``payment_order_id``, ``checkout_session_id``, ``financial_year``,
   ``receipt_number``, ``sac_code``, ``place_of_supply``, ``place_of_supply_code``,
   ``tax_rate_bps``, ``cgst_amount_minor``, ``sgst_amount_minor``, ``igst_amount_minor``,
   ``payment_mode``, ``payment_utr``, ``payment_link_id``, ``payment_link_url``,
   ``payment_link_expires_at``, ``seller_snapshot_json``, ``buyer_snapshot_json``,
   ``line_items_json``, ``invoice_emailed_at``, ``receipt_emailed_at``).

MIGRATION-LOCK-RISK: acknowledged. Existing billing tables are low-row tenant account,
subscription, order, and invoice tables; PostgreSQL lock_timeout (5s) and
statement_timeout (30s) are set, and all new columns are nullable or constant-default.
MIGRATION-ROLLBACK: restore-forward. Downgrade refuses before any DDL so financial,
GST invoice, payment receipt, and wallet ledger audit records are never dropped.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "20261228_0001"
down_revision = "20261227_0001"
branch_labels = None
depends_on = None


def _jsonb() -> sa.JSON:
    return sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def _create_index_if_missing(
    index_name: str,
    table_name: str,
    columns: list[str],
    *,
    existing_indexes: set[str],
    unique: bool = False,
) -> None:
    if index_name not in existing_indexes:
        op.create_index(index_name, table_name, columns, unique=unique)


def upgrade() -> None:
    bind = op.get_bind()
    dialect = bind.dialect.name
    if dialect == "postgresql":
        op.execute("SET LOCAL lock_timeout = '5s'")
        op.execute("SET LOCAL statement_timeout = '30s'")

    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    # 1. billing_seller_profiles (seed Orchestrum Technologies LLP)
    if "billing_seller_profiles" not in tables:
        op.create_table(
            "billing_seller_profiles",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("legal_name", sa.String(length=255), nullable=False),
            sa.Column("trade_name", sa.String(length=160), nullable=False),
            sa.Column("gstin", sa.String(length=20), nullable=False),
            sa.Column("pan", sa.String(length=20), nullable=True),
            sa.Column("state_name", sa.String(length=80), nullable=False),
            sa.Column("state_code", sa.String(length=4), nullable=False),
            sa.Column("sac_code", sa.String(length=16), nullable=False),
            sa.Column("registered_address", sa.Text(), nullable=False),
            sa.Column("billing_email", sa.String(length=320), nullable=False),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        now = datetime.now(UTC)
        op.bulk_insert(
            sa.table(
                "billing_seller_profiles",
                sa.column("id", sa.String),
                sa.column("legal_name", sa.String),
                sa.column("trade_name", sa.String),
                sa.column("gstin", sa.String),
                sa.column("pan", sa.String),
                sa.column("state_name", sa.String),
                sa.column("state_code", sa.String),
                sa.column("sac_code", sa.String),
                sa.column("registered_address", sa.Text),
                sa.column("billing_email", sa.String),
                sa.column("is_active", sa.Boolean),
                sa.column("created_at", sa.DateTime(timezone=True)),
                sa.column("updated_at", sa.DateTime(timezone=True)),
            ),
            [
                {
                    "id": str(uuid.uuid4()),
                    "legal_name": "Orchestrum Technologies LLP",
                    "trade_name": "CaseOps",
                    "gstin": "09AANCM5923C1ZD",
                    "pan": "AANCM5923C",
                    "state_name": "Uttar Pradesh",
                    "state_code": "09",
                    "sac_code": "998314",
                    "registered_address": "Noida, Uttar Pradesh, India",
                    "billing_email": "billing@caseops.ai",
                    "is_active": True,
                    "created_at": now,
                    "updated_at": now,
                }
            ],
        )

    # 2. billing_invoice_sequences
    if "billing_invoice_sequences" not in tables:
        op.create_table(
            "billing_invoice_sequences",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("doc_kind", sa.String(length=24), nullable=False),
            sa.Column("financial_year", sa.String(length=16), nullable=False),
            sa.Column(
                "last_number",
                sa.Integer(),
                nullable=False,
                server_default=sa.text("0"),
            ),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint(
                "doc_kind", "financial_year", name="uq_billing_invoice_seq_kind_fy"
            ),
            sa.CheckConstraint(
                "doc_kind IN ('invoice', 'receipt')",
                name="ck_billing_invoice_sequences_doc_kind",
            ),
            sa.CheckConstraint(
                "last_number >= 0",
                name="ck_billing_invoice_sequences_last_number_nonneg",
            ),
        )

    # 3. billing_accounts extensions
    if "billing_accounts" in tables:
        existing_cols = {c["name"] for c in inspector.get_columns("billing_accounts")}
        existing_idx = {i["name"] for i in inspector.get_indexes("billing_accounts")}
        existing_checks = {
            c.get("name") for c in inspector.get_check_constraints("billing_accounts")
        }
        acct_columns = [
            sa.Column("pan", sa.String(length=20), nullable=True),
            sa.Column("billing_state", sa.String(length=80), nullable=True),
            sa.Column("billing_state_code", sa.String(length=4), nullable=True),
            sa.Column("provider_customer_id", sa.String(length=255), nullable=True),
            sa.Column(
                "wallet_balance_minor",
                sa.Integer(),
                nullable=False,
                server_default=sa.text("0"),
            ),
            sa.Column(
                "billing_mode",
                sa.String(length=32),
                nullable=False,
                server_default=sa.text("'subscription'"),
            ),
            sa.Column(
                "low_balance_alert_minor",
                sa.Integer(),
                nullable=False,
                server_default=sa.text("25000"),
            ),
        ]
        if dialect == "sqlite":
            with op.batch_alter_table("billing_accounts") as batch_op:
                for col in acct_columns:
                    if col.name not in existing_cols:
                        batch_op.add_column(col)
                if "ck_billing_accounts_wallet_balance_nonneg" not in existing_checks:
                    batch_op.create_check_constraint(
                        "ck_billing_accounts_wallet_balance_nonneg",
                        "wallet_balance_minor >= 0",
                    )
                if "ck_billing_accounts_billing_mode" not in existing_checks:
                    batch_op.create_check_constraint(
                        "ck_billing_accounts_billing_mode",
                        "billing_mode IN ('subscription', 'prepaid_wallet', 'hybrid')",
                    )
        else:
            for col in acct_columns:
                if col.name not in existing_cols:
                    op.add_column("billing_accounts", col)
            if "ck_billing_accounts_wallet_balance_nonneg" not in existing_checks:
                op.create_check_constraint(
                    "ck_billing_accounts_wallet_balance_nonneg",
                    "billing_accounts",
                    "wallet_balance_minor >= 0",
                )
            if "ck_billing_accounts_billing_mode" not in existing_checks:
                op.create_check_constraint(
                    "ck_billing_accounts_billing_mode",
                    "billing_accounts",
                    "billing_mode IN ('subscription', 'prepaid_wallet', 'hybrid')",
                )
        _create_index_if_missing(
            "ix_billing_accounts_provider_customer_id",
            "billing_accounts",
            ["provider_customer_id"],
            existing_indexes=existing_idx,
        )

    # 4. billing_subscriptions extensions
    if "billing_subscriptions" in tables:
        existing_cols = {c["name"] for c in inspector.get_columns("billing_subscriptions")}
        existing_checks = {
            c.get("name") for c in inspector.get_check_constraints("billing_subscriptions")
        }
        sub_columns = [
            sa.Column("mandate_status", sa.String(length=32), nullable=True),
            sa.Column("mandate_payment_mode", sa.String(length=32), nullable=True),
            sa.Column("mandate_max_amount_minor", sa.Integer(), nullable=True),
            sa.Column("mandate_next_debit_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("mandate_last_debited_at", sa.DateTime(timezone=True), nullable=True),
        ]
        mandate_check_sql = (
            "mandate_status IS NULL OR mandate_status IN "
            "('none', 'pending', 'active', 'paused', 'halted', 'cancelled', 'expired')"
        )
        if dialect == "sqlite":
            with op.batch_alter_table("billing_subscriptions") as batch_op:
                for col in sub_columns:
                    if col.name not in existing_cols:
                        batch_op.add_column(col)
                if "ck_billing_subscriptions_mandate_status" not in existing_checks:
                    batch_op.create_check_constraint(
                        "ck_billing_subscriptions_mandate_status",
                        mandate_check_sql,
                    )
        else:
            for col in sub_columns:
                if col.name not in existing_cols:
                    op.add_column("billing_subscriptions", col)
            if "ck_billing_subscriptions_mandate_status" not in existing_checks:
                op.create_check_constraint(
                    "ck_billing_subscriptions_mandate_status",
                    "billing_subscriptions",
                    mandate_check_sql,
                )

    # 5. billing_payment_orders extensions
    if "billing_payment_orders" in tables:
        existing_cols = {c["name"] for c in inspector.get_columns("billing_payment_orders")}
        existing_idx = {i["name"] for i in inspector.get_indexes("billing_payment_orders")}
        existing_fks = {
            fk.get("name") for fk in inspector.get_foreign_keys("billing_payment_orders")
        }
        order_columns = [
            sa.Column("payment_mode", sa.String(length=40), nullable=True),
            sa.Column("payment_method_summary", sa.String(length=160), nullable=True),
            sa.Column("acquirer_rrn", sa.String(length=80), nullable=True),
            sa.Column("provider_subscription_id", sa.String(length=255), nullable=True),
            sa.Column("client_platform", sa.String(length=24), nullable=True),
            sa.Column("invoice_id", sa.String(length=36), nullable=True),
        ]
        if dialect == "sqlite":
            with op.batch_alter_table("billing_payment_orders") as batch_op:
                for col in order_columns:
                    if col.name not in existing_cols:
                        batch_op.add_column(col)
                if "fk_billing_payment_orders_invoice" not in existing_fks:
                    batch_op.create_foreign_key(
                        "fk_billing_payment_orders_invoice",
                        "billing_manual_invoices",
                        ["invoice_id"],
                        ["id"],
                        ondelete="SET NULL",
                    )
        else:
            for col in order_columns:
                if col.name not in existing_cols:
                    op.add_column("billing_payment_orders", col)
            if "fk_billing_payment_orders_invoice" not in existing_fks:
                op.create_foreign_key(
                    "fk_billing_payment_orders_invoice",
                    "billing_payment_orders",
                    "billing_manual_invoices",
                    ["invoice_id"],
                    ["id"],
                    ondelete="SET NULL",
                )
        _create_index_if_missing(
            "ix_billing_payment_orders_acquirer_rrn",
            "billing_payment_orders",
            ["acquirer_rrn"],
            existing_indexes=existing_idx,
        )
        _create_index_if_missing(
            "ix_billing_payment_orders_provider_subscription_id",
            "billing_payment_orders",
            ["provider_subscription_id"],
            existing_indexes=existing_idx,
        )
        _create_index_if_missing(
            "ix_billing_payment_orders_invoice_id",
            "billing_payment_orders",
            ["invoice_id"],
            existing_indexes=existing_idx,
        )

    # 6. billing_manual_invoices extensions
    if "billing_manual_invoices" in tables:
        existing_cols = {c["name"] for c in inspector.get_columns("billing_manual_invoices")}
        existing_idx = {i["name"] for i in inspector.get_indexes("billing_manual_invoices")}
        existing_uqs = {
            u.get("name") for u in inspector.get_unique_constraints("billing_manual_invoices")
        }
        existing_fk_cols = {
            tuple(fk.get("constrained_columns") or ())
            for fk in inspector.get_foreign_keys("billing_manual_invoices")
        }
        inv_columns = [
            sa.Column("payment_order_id", sa.String(length=36), nullable=True),
            sa.Column("checkout_session_id", sa.String(length=36), nullable=True),
            sa.Column(
                "invoice_type",
                sa.String(length=32),
                nullable=False,
                server_default=sa.text("'manual'"),
            ),
            sa.Column("financial_year", sa.String(length=16), nullable=True),
            sa.Column("receipt_number", sa.String(length=80), nullable=True),
            sa.Column(
                "sac_code",
                sa.String(length=16),
                nullable=False,
                server_default=sa.text("'998314'"),
            ),
            sa.Column("place_of_supply", sa.String(length=80), nullable=True),
            sa.Column("place_of_supply_code", sa.String(length=4), nullable=True),
            sa.Column(
                "tax_rate_bps",
                sa.Integer(),
                nullable=False,
                server_default=sa.text("1800"),
            ),
            sa.Column(
                "cgst_amount_minor",
                sa.Integer(),
                nullable=False,
                server_default=sa.text("0"),
            ),
            sa.Column(
                "sgst_amount_minor",
                sa.Integer(),
                nullable=False,
                server_default=sa.text("0"),
            ),
            sa.Column(
                "igst_amount_minor",
                sa.Integer(),
                nullable=False,
                server_default=sa.text("0"),
            ),
            sa.Column("payment_mode", sa.String(length=40), nullable=True),
            sa.Column("payment_utr", sa.String(length=120), nullable=True),
            sa.Column("payment_link_id", sa.String(length=255), nullable=True),
            sa.Column("payment_link_url", sa.String(length=1000), nullable=True),
            sa.Column("payment_link_expires_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("seller_snapshot_json", _jsonb(), nullable=True),
            sa.Column("buyer_snapshot_json", _jsonb(), nullable=True),
            sa.Column("line_items_json", _jsonb(), nullable=True),
            sa.Column("invoice_emailed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("receipt_emailed_at", sa.DateTime(timezone=True), nullable=True),
        ]
        if dialect == "sqlite":
            with op.batch_alter_table("billing_manual_invoices") as batch_op:
                for col in inv_columns:
                    if col.name not in existing_cols:
                        batch_op.add_column(col)
                if ("payment_order_id",) not in existing_fk_cols:
                    batch_op.create_foreign_key(
                        "fk_billing_manual_invoices_payment_order_id",
                        "billing_payment_orders",
                        ["payment_order_id"],
                        ["id"],
                        ondelete="SET NULL",
                    )
                if ("checkout_session_id",) not in existing_fk_cols:
                    batch_op.create_foreign_key(
                        "fk_billing_manual_invoices_checkout_session_id",
                        "billing_checkout_sessions",
                        ["checkout_session_id"],
                        ["id"],
                        ondelete="SET NULL",
                    )
                if "uq_billing_manual_invoice_receipt_number" not in existing_uqs:
                    batch_op.create_unique_constraint(
                        "uq_billing_manual_invoice_receipt_number",
                        ["receipt_number"],
                    )
        else:
            for col in inv_columns:
                if col.name not in existing_cols:
                    op.add_column("billing_manual_invoices", col)
            if ("payment_order_id",) not in existing_fk_cols:
                op.create_foreign_key(
                    "fk_billing_manual_invoices_payment_order_id",
                    "billing_manual_invoices",
                    "billing_payment_orders",
                    ["payment_order_id"],
                    ["id"],
                    ondelete="SET NULL",
                )
            if ("checkout_session_id",) not in existing_fk_cols:
                op.create_foreign_key(
                    "fk_billing_manual_invoices_checkout_session_id",
                    "billing_manual_invoices",
                    "billing_checkout_sessions",
                    ["checkout_session_id"],
                    ["id"],
                    ondelete="SET NULL",
                )
            if "uq_billing_manual_invoice_receipt_number" not in existing_uqs:
                op.create_unique_constraint(
                    "uq_billing_manual_invoice_receipt_number",
                    "billing_manual_invoices",
                    ["receipt_number"],
                )
        _create_index_if_missing(
            "ix_billing_manual_invoices_payment_order_id",
            "billing_manual_invoices",
            ["payment_order_id"],
            existing_indexes=existing_idx,
        )
        _create_index_if_missing(
            "ix_billing_manual_invoices_checkout_session_id",
            "billing_manual_invoices",
            ["checkout_session_id"],
            existing_indexes=existing_idx,
        )
        _create_index_if_missing(
            "ix_billing_manual_invoices_invoice_type",
            "billing_manual_invoices",
            ["invoice_type"],
            existing_indexes=existing_idx,
        )
        _create_index_if_missing(
            "ix_billing_manual_invoices_financial_year",
            "billing_manual_invoices",
            ["financial_year"],
            existing_indexes=existing_idx,
        )
        _create_index_if_missing(
            "ix_billing_manual_invoices_payment_link_id",
            "billing_manual_invoices",
            ["payment_link_id"],
            existing_indexes=existing_idx,
        )

    # 7. billing_wallet_ledger
    if "billing_wallet_ledger" not in tables:
        op.create_table(
            "billing_wallet_ledger",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "company_id",
                sa.String(length=36),
                sa.ForeignKey("companies.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "billing_account_id",
                sa.String(length=36),
                sa.ForeignKey("billing_accounts.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "subscription_id",
                sa.String(length=36),
                sa.ForeignKey("billing_subscriptions.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("entry_type", sa.String(length=32), nullable=False),
            sa.Column("direction", sa.String(length=16), nullable=False),
            sa.Column("amount_minor", sa.Integer(), nullable=False),
            sa.Column("balance_after_minor", sa.Integer(), nullable=False),
            sa.Column("currency", sa.String(length=8), nullable=False),
            sa.Column("narration", sa.String(length=500), nullable=False),
            sa.Column("category", sa.String(length=64), nullable=False),
            sa.Column("feature_key", sa.String(length=80), nullable=True),
            sa.Column("provider_key", sa.String(length=80), nullable=True),
            sa.Column("quantity", sa.Integer(), nullable=False),
            sa.Column("unit", sa.String(length=40), nullable=False),
            sa.Column(
                "actor_membership_id",
                sa.String(length=36),
                sa.ForeignKey("company_memberships.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "matter_id",
                sa.String(length=36),
                sa.ForeignKey("matters.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "tracked_case_id",
                sa.String(length=36),
                sa.ForeignKey("tracked_cases.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "payment_order_id",
                sa.String(length=36),
                sa.ForeignKey("billing_payment_orders.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "invoice_id",
                sa.String(length=36),
                sa.ForeignKey("billing_manual_invoices.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("reference_code", sa.String(length=120), nullable=True),
            sa.Column("metadata_json", _jsonb(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.CheckConstraint(
                "entry_type IN ('wallet_topup', 'usage_debit', 'invoice_settlement', "
                "'manual_credit', 'refund_credit', 'adjustment')",
                name="ck_billing_wallet_ledger_entry_type",
            ),
            sa.CheckConstraint(
                "direction IN ('credit', 'debit')",
                name="ck_billing_wallet_ledger_direction",
            ),
            sa.CheckConstraint(
                "balance_after_minor >= 0",
                name="ck_billing_wallet_ledger_balance_nonneg",
            ),
            sa.ForeignKeyConstraint(
                ["actor_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_billing_wallet_ledger_actor_membership_company",
                match="SIMPLE",
                deferrable=True,
                initially="DEFERRED",
            ),
            sa.ForeignKeyConstraint(
                ["matter_id", "company_id"],
                ["matters.id", "matters.company_id"],
                name="fk_billing_wallet_ledger_matter_company",
                match="SIMPLE",
                deferrable=True,
                initially="DEFERRED",
            ),
            sa.ForeignKeyConstraint(
                ["tracked_case_id", "company_id"],
                ["tracked_cases.id", "tracked_cases.company_id"],
                name="fk_billing_wallet_ledger_tracked_case_company",
                match="SIMPLE",
                deferrable=True,
                initially="DEFERRED",
            ),
        )
        op.create_index(
            "ix_billing_wallet_ledger_company_id", "billing_wallet_ledger", ["company_id"]
        )
        op.create_index(
            "ix_billing_wallet_ledger_billing_account_id",
            "billing_wallet_ledger",
            ["billing_account_id"],
        )
        op.create_index(
            "ix_billing_wallet_ledger_subscription_id",
            "billing_wallet_ledger",
            ["subscription_id"],
        )
        op.create_index(
            "ix_billing_wallet_ledger_entry_type", "billing_wallet_ledger", ["entry_type"]
        )
        op.create_index(
            "ix_billing_wallet_ledger_direction", "billing_wallet_ledger", ["direction"]
        )
        op.create_index("ix_billing_wallet_ledger_category", "billing_wallet_ledger", ["category"])
        op.create_index(
            "ix_billing_wallet_ledger_payment_order_id",
            "billing_wallet_ledger",
            ["payment_order_id"],
        )
        op.create_index(
            "ix_billing_wallet_ledger_invoice_id",
            "billing_wallet_ledger",
            ["invoice_id"],
        )
        op.create_index(
            "ix_billing_wallet_ledger_reference_code",
            "billing_wallet_ledger",
            ["reference_code"],
        )
        op.create_index(
            "ix_billing_wallet_ledger_company_created_id",
            "billing_wallet_ledger",
            ["company_id", "created_at", "id"],
        )
        op.create_index(
            "ix_fk_billing_wallet_ledger_actor_membership_company",
            "billing_wallet_ledger",
            ["actor_membership_id", "company_id"],
        )
        op.create_index(
            "ix_fk_billing_wallet_ledger_matter_company",
            "billing_wallet_ledger",
            ["matter_id", "company_id"],
        )
        op.create_index(
            "ix_fk_billing_wallet_ledger_tracked_case_company",
            "billing_wallet_ledger",
            ["tracked_case_id", "company_id"],
        )


def downgrade() -> None:
    raise RuntimeError(
        "Migration 20261228_0001 is restore-forward only: financial, GST invoice, "
        "payment receipt, and prepaid wallet ledger tables cannot be dropped."
    )
