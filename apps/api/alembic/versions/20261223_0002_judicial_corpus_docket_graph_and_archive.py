"""Add judicial corpus docket graph, registry codes, Option 1 spend ledger, and archive columns.

Revision ID: 20261223_0002
Revises: 20261223_0001
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.

Introduces the Phase 1 (Option 1) tenant-independent judicial corpus foundation:

1. ``court_registry_codes``: bridges eCourts CNR prefixes, S3 High Court
   partition codes, and national tribunal codes onto ``courts``, ``benches``,
   and ``forum_catalog_entries``. Idempotently seeded with the Supreme Court,
   all 25 High Courts, and major national tribunals.
2. ``public_case_dockets``: canonical public judicial case master keyed by
   ``canonical_docket_key`` and unique nullable ``normalized_cnr``, carrying
   DPDP Act 2023 / RTBF ``takedown_status`` and ``sensitivity_status`` fields.
3. ``public_case_identifiers``: O(1) normalized lookup index mapping CNR,
   case/filing/registration/diary numbers, neutral citations, and provider
   case IDs to ``public_case_dockets``.
4. ``public_case_lineage_edges``: directed cross-court appeal, SLP, writ,
   revision, and transfer edges with deferred auto-backlinking by normalized
   target identifier.
5. ``corpus_pipeline_spend_months``: atomic IST monthly INR budget ledger
   enforcing the owner-approved INR 10,000/month (1,000,000 paise) Option 1
   ceiling across paid corpus stages.
6. Additive columns and concurrent indexes on ``authority_documents`` for
   docket linkage, CNR, immutable GCS/local archive pointers, OCR provenance,
   substantive-judgment gating, and RTBF/sensitivity enforcement.

MIGRATION-LOCK-RISK: acknowledged. New tables are empty on creation. Additive
columns on ``authority_documents`` are either nullable or use non-volatile
constant defaults (metadata-only DDL on PostgreSQL 17). The optional FK
``fk_authority_documents_docket_id`` is added ``NOT VALID`` and validated with
``SHARE UPDATE EXCLUSIVE``; all three new ``authority_documents`` indexes are
created outside a transaction block via ``CREATE INDEX CONCURRENTLY IF NOT EXISTS``
with ``indisvalid AND indisready`` verification so reads and writes are never
blocked.
MIGRATION-ROLLBACK: restore-forward. Downgrade refuses before any DDL so
public docket graph, RTBF tombstone, and spend-ledger records are rolled
forward rather than dropped in place.
"""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid4

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "20261223_0002"
down_revision = "20261223_0001"
branch_labels = None
depends_on = None

_JSONB = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")

# Statically resolvable literal DDL for governance index-inventory parsing.
POSTGRES_CONCURRENT_INDEXES: tuple[tuple[str, str], ...] = (
    (
        "ix_authority_documents_docket_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_authority_documents_docket_id "
        "ON authority_documents (docket_id)",
    ),
    (
        "ix_authority_documents_cnr_number",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_authority_documents_cnr_number "
        "ON authority_documents (cnr_number)",
    ),
    (
        "ix_authority_documents_takedown_sensitivity",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_authority_documents_takedown_sensitivity "
        "ON authority_documents (takedown_status, sensitivity_status)",
    ),
)

_INDEX_HEALTH = sa.text(
    "SELECT i.indisvalid AND i.indisready "
    "FROM pg_index AS i "
    "JOIN pg_class AS c ON c.oid = i.indexrelid "
    "JOIN pg_namespace AS n ON n.oid = c.relnamespace "
    "WHERE n.nspname = current_schema() AND c.relname = :name"
)

# Canonical seed records for Supreme Court, all 25 High Courts, and major tribunals.
# Shape: (code_system, code_value, court_name, bench_name, forum_level, state_code, state_name)
_SEED_COURT_REGISTRY_CODES: tuple[
    tuple[str, str, str, str | None, str, str | None, str | None], ...
] = (
    # Supreme Court of India
    ("cnr_prefix", "ESCR01", "Supreme Court of India", "New Delhi", "supreme_court", "DL", "Delhi"),
    ("cnr_prefix", "SCIN01", "Supreme Court of India", "New Delhi", "supreme_court", "DL", "Delhi"),
    (
        "ecourts_hc_code",
        "sc",
        "Supreme Court of India",
        "New Delhi",
        "supreme_court",
        "DL",
        "Delhi",
    ),
    # 25 High Courts — S3 partition codes (matching HC_COURT_CATALOG) + official CNR prefixes
    ("ecourts_hc_code", "7_26", "Delhi High Court", "New Delhi", "high_court", "DL", "Delhi"),
    ("cnr_prefix", "DLHC01", "Delhi High Court", "New Delhi", "high_court", "DL", "Delhi"),
    ("ecourts_hc_code", "27_1", "Bombay High Court", "Mumbai", "high_court", "MH", "Maharashtra"),
    ("cnr_prefix", "MHHC01", "Bombay High Court", "Mumbai", "high_court", "MH", "Maharashtra"),
    (
        "ecourts_hc_code",
        "36_29",
        "Telangana High Court",
        "Hyderabad",
        "high_court",
        "TS",
        "Telangana",
    ),
    ("cnr_prefix", "TSHC01", "Telangana High Court", "Hyderabad", "high_court", "TS", "Telangana"),
    ("ecourts_hc_code", "33_10", "Madras High Court", "Chennai", "high_court", "TN", "Tamil Nadu"),
    ("cnr_prefix", "TNHC01", "Madras High Court", "Chennai", "high_court", "TN", "Tamil Nadu"),
    (
        "ecourts_hc_code",
        "29_3",
        "Karnataka High Court",
        "Bengaluru",
        "high_court",
        "KA",
        "Karnataka",
    ),
    ("cnr_prefix", "KAHC01", "Karnataka High Court", "Bengaluru", "high_court", "KA", "Karnataka"),
    ("ecourts_hc_code", "10_8", "Patna High Court", "Patna", "high_court", "BR", "Bihar"),
    ("cnr_prefix", "BRHC01", "Patna High Court", "Patna", "high_court", "BR", "Bihar"),
    (
        "ecourts_hc_code",
        "19_16",
        "Calcutta High Court",
        "Kolkata",
        "high_court",
        "WB",
        "West Bengal",
    ),
    ("cnr_prefix", "WBHC01", "Calcutta High Court", "Kolkata", "high_court", "WB", "West Bengal"),
    (
        "ecourts_hc_code",
        "9_13",
        "Allahabad High Court",
        "Prayagraj",
        "high_court",
        "UP",
        "Uttar Pradesh",
    ),
    (
        "cnr_prefix",
        "UPHC01",
        "Allahabad High Court",
        "Prayagraj",
        "high_court",
        "UP",
        "Uttar Pradesh",
    ),
    (
        "cnr_prefix",
        "UPHC02",
        "Allahabad High Court",
        "Lucknow Bench",
        "high_court",
        "UP",
        "Uttar Pradesh",
    ),
    ("ecourts_hc_code", "24_17", "Gujarat High Court", "Ahmedabad", "high_court", "GJ", "Gujarat"),
    ("cnr_prefix", "GJHC01", "Gujarat High Court", "Ahmedabad", "high_court", "GJ", "Gujarat"),
    ("ecourts_hc_code", "32_4", "Kerala High Court", "Ernakulam", "high_court", "KL", "Kerala"),
    ("cnr_prefix", "KLHC01", "Kerala High Court", "Ernakulam", "high_court", "KL", "Kerala"),
    (
        "ecourts_hc_code",
        "3_22",
        "Punjab and Haryana High Court",
        "Chandigarh",
        "high_court",
        "PB",
        "Punjab",
    ),
    (
        "cnr_prefix",
        "PHHC01",
        "Punjab and Haryana High Court",
        "Chandigarh",
        "high_court",
        "PB",
        "Punjab",
    ),
    ("ecourts_hc_code", "8_9", "Rajasthan High Court", "Jodhpur", "high_court", "RJ", "Rajasthan"),
    ("cnr_prefix", "RJHC01", "Rajasthan High Court", "Jodhpur", "high_court", "RJ", "Rajasthan"),
    (
        "cnr_prefix",
        "RJHC02",
        "Rajasthan High Court",
        "Jaipur Bench",
        "high_court",
        "RJ",
        "Rajasthan",
    ),
    (
        "ecourts_hc_code",
        "23_23",
        "Madhya Pradesh High Court",
        "Jabalpur",
        "high_court",
        "MP",
        "Madhya Pradesh",
    ),
    (
        "cnr_prefix",
        "MPHC01",
        "Madhya Pradesh High Court",
        "Jabalpur",
        "high_court",
        "MP",
        "Madhya Pradesh",
    ),
    ("ecourts_hc_code", "20_7", "Jharkhand High Court", "Ranchi", "high_court", "JH", "Jharkhand"),
    ("cnr_prefix", "JHHC01", "Jharkhand High Court", "Ranchi", "high_court", "JH", "Jharkhand"),
    (
        "ecourts_hc_code",
        "28_2",
        "Andhra Pradesh High Court",
        "Amaravati",
        "high_court",
        "AP",
        "Andhra Pradesh",
    ),
    (
        "cnr_prefix",
        "APHC01",
        "Andhra Pradesh High Court",
        "Amaravati",
        "high_court",
        "AP",
        "Andhra Pradesh",
    ),
    ("ecourts_hc_code", "16_20", "Tripura High Court", "Agartala", "high_court", "TR", "Tripura"),
    ("cnr_prefix", "TRHC01", "Tripura High Court", "Agartala", "high_court", "TR", "Tripura"),
    (
        "ecourts_hc_code",
        "17_21",
        "Meghalaya High Court",
        "Shillong",
        "high_court",
        "ML",
        "Meghalaya",
    ),
    ("cnr_prefix", "MLHC01", "Meghalaya High Court", "Shillong", "high_court", "ML", "Meghalaya"),
    ("ecourts_hc_code", "14_25", "Manipur High Court", "Imphal", "high_court", "MN", "Manipur"),
    ("cnr_prefix", "MNHC01", "Manipur High Court", "Imphal", "high_court", "MN", "Manipur"),
    ("ecourts_hc_code", "11_24", "Sikkim High Court", "Gangtok", "high_court", "SK", "Sikkim"),
    ("cnr_prefix", "SKHC01", "Sikkim High Court", "Gangtok", "high_court", "SK", "Sikkim"),
    (
        "ecourts_hc_code",
        "5_15",
        "Uttarakhand High Court",
        "Nainital",
        "high_court",
        "UK",
        "Uttarakhand",
    ),
    (
        "cnr_prefix",
        "UKHC01",
        "Uttarakhand High Court",
        "Nainital",
        "high_court",
        "UK",
        "Uttarakhand",
    ),
    (
        "ecourts_hc_code",
        "22_18",
        "Chhattisgarh High Court",
        "Bilaspur",
        "high_court",
        "CG",
        "Chhattisgarh",
    ),
    (
        "cnr_prefix",
        "CGHC01",
        "Chhattisgarh High Court",
        "Bilaspur",
        "high_court",
        "CG",
        "Chhattisgarh",
    ),
    (
        "ecourts_hc_code",
        "2_5",
        "Himachal Pradesh High Court",
        "Shimla",
        "high_court",
        "HP",
        "Himachal Pradesh",
    ),
    (
        "cnr_prefix",
        "HPHC01",
        "Himachal Pradesh High Court",
        "Shimla",
        "high_court",
        "HP",
        "Himachal Pradesh",
    ),
    (
        "ecourts_hc_code",
        "1_12",
        "Jammu & Kashmir High Court",
        "Srinagar / Jammu",
        "high_court",
        "JK",
        "Jammu and Kashmir",
    ),
    (
        "cnr_prefix",
        "JKHC01",
        "Jammu & Kashmir High Court",
        "Srinagar / Jammu",
        "high_court",
        "JK",
        "Jammu and Kashmir",
    ),
    ("ecourts_hc_code", "21_11", "Orissa High Court", "Cuttack", "high_court", "OR", "Odisha"),
    ("cnr_prefix", "ORHC01", "Orissa High Court", "Cuttack", "high_court", "OR", "Odisha"),
    ("ecourts_hc_code", "18_6", "Gauhati High Court", "Guwahati", "high_court", "AS", "Assam"),
    ("cnr_prefix", "GAHC01", "Gauhati High Court", "Guwahati", "high_court", "AS", "Assam"),
    # Major National Tribunals
    ("tribunal_code", "NCLT", "National Company Law Tribunal", None, "tribunal", None, None),
    (
        "tribunal_code",
        "NCLAT",
        "National Company Law Appellate Tribunal",
        None,
        "tribunal",
        None,
        None,
    ),
    ("tribunal_code", "ITAT", "Income Tax Appellate Tribunal", None, "tribunal", None, None),
    ("tribunal_code", "NGT", "National Green Tribunal", None, "tribunal", None, None),
    ("tribunal_code", "CAT", "Central Administrative Tribunal", None, "tribunal", None, None),
    (
        "tribunal_code",
        "NCDRC",
        "National Consumer Disputes Redressal Commission",
        None,
        "tribunal",
        None,
        None,
    ),
    ("tribunal_code", "DRT", "Debts Recovery Tribunal", None, "tribunal", None, None),
    ("tribunal_code", "DRAT", "Debts Recovery Appellate Tribunal", None, "tribunal", None, None),
    (
        "tribunal_code",
        "CESTAT",
        "Customs, Excise and Service Tax Appellate Tribunal",
        None,
        "tribunal",
        None,
        None,
    ),
    ("tribunal_code", "SAT", "Securities Appellate Tribunal", None, "tribunal", None, None),
    (
        "tribunal_code",
        "TDSAT",
        "Telecom Disputes Settlement and Appellate Tribunal",
        None,
        "tribunal",
        None,
        None,
    ),
    ("tribunal_code", "AFT", "Armed Forces Tribunal", None, "tribunal", None, None),
)


def _create_new_tables(existing_tables: set[str]) -> None:
    if "court_registry_codes" not in existing_tables:
        op.create_table(
            "court_registry_codes",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("code_system", sa.String(length=40), nullable=False),
            sa.Column("code_value", sa.String(length=80), nullable=False),
            sa.Column(
                "court_id",
                sa.String(length=36),
                sa.ForeignKey("courts.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "bench_id",
                sa.String(length=36),
                sa.ForeignKey("benches.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "forum_catalog_entry_id",
                sa.String(length=120),
                sa.ForeignKey("forum_catalog_entries.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("court_name", sa.String(length=255), nullable=False),
            sa.Column("bench_name", sa.String(length=255), nullable=True),
            sa.Column("forum_level", sa.String(length=40), nullable=False),
            sa.Column("state_code", sa.String(length=8), nullable=True),
            sa.Column("state_name", sa.String(length=120), nullable=True),
            sa.Column("district_code", sa.String(length=16), nullable=True),
            sa.Column("district_name", sa.String(length=120), nullable=True),
            sa.Column(
                "source_name",
                sa.String(length=120),
                nullable=False,
                server_default="ecourts_registry",
            ),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint(
                "code_system",
                "code_value",
                name="uq_court_registry_code_system_value",
            ),
        )
        op.create_index(
            "ix_court_registry_codes_state_forum",
            "court_registry_codes",
            ["state_code", "forum_level"],
            unique=False,
        )
        op.create_index(
            "ix_court_registry_codes_court_id",
            "court_registry_codes",
            ["court_id"],
            unique=False,
        )
        op.create_index(
            "ix_court_registry_codes_bench_id",
            "court_registry_codes",
            ["bench_id"],
            unique=False,
        )
        op.create_index(
            "ix_court_registry_codes_forum_entry_id",
            "court_registry_codes",
            ["forum_catalog_entry_id"],
            unique=False,
        )

    if "public_case_dockets" not in existing_tables:
        op.create_table(
            "public_case_dockets",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("canonical_docket_key", sa.String(length=120), nullable=False),
            sa.Column("cnr_number", sa.String(length=32), nullable=True),
            sa.Column("normalized_cnr", sa.String(length=32), nullable=True),
            sa.Column("case_number", sa.String(length=255), nullable=True),
            sa.Column("normalized_case_number", sa.String(length=255), nullable=True),
            sa.Column("case_type", sa.String(length=80), nullable=True),
            sa.Column("case_year", sa.Integer(), nullable=True),
            sa.Column("filing_number", sa.String(length=120), nullable=True),
            sa.Column("registration_number", sa.String(length=120), nullable=True),
            sa.Column("diary_number", sa.String(length=120), nullable=True),
            sa.Column("neutral_citation", sa.String(length=255), nullable=True),
            sa.Column(
                "court_id",
                sa.String(length=36),
                sa.ForeignKey("courts.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "bench_id",
                sa.String(length=36),
                sa.ForeignKey("benches.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "forum_catalog_entry_id",
                sa.String(length=120),
                sa.ForeignKey("forum_catalog_entries.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("court_registry_code", sa.String(length=80), nullable=True),
            sa.Column("court_name", sa.String(length=255), nullable=False),
            sa.Column("bench_name", sa.String(length=255), nullable=True),
            sa.Column("forum_level", sa.String(length=40), nullable=False),
            sa.Column("state_name", sa.String(length=120), nullable=True),
            sa.Column("district_name", sa.String(length=120), nullable=True),
            sa.Column("case_title", sa.String(length=500), nullable=True),
            sa.Column("current_status", sa.String(length=80), nullable=True),
            sa.Column("current_stage", sa.String(length=160), nullable=True),
            sa.Column("disposal_nature", sa.String(length=160), nullable=True),
            sa.Column("filing_date", sa.Date(), nullable=True),
            sa.Column("registration_date", sa.Date(), nullable=True),
            sa.Column("decision_date", sa.Date(), nullable=True),
            sa.Column("next_hearing_date", sa.Date(), nullable=True),
            sa.Column("parties_json", _JSONB, nullable=True),
            sa.Column("advocates_json", _JSONB, nullable=True),
            sa.Column("judges_json", _JSONB, nullable=True),
            sa.Column("acts_sections_json", _JSONB, nullable=True),
            sa.Column("fir_details_json", _JSONB, nullable=True),
            sa.Column("source_key", sa.String(length=120), nullable=False),
            sa.Column("source_url", sa.String(length=512), nullable=True),
            sa.Column("content_hash", sa.String(length=64), nullable=True),
            sa.Column(
                "sensitivity_status",
                sa.String(length=32),
                nullable=False,
                server_default="public",
            ),
            sa.Column(
                "takedown_status",
                sa.String(length=32),
                nullable=False,
                server_default="active",
            ),
            sa.Column("takedown_reason", sa.Text(), nullable=True),
            sa.Column("takedown_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint(
                "canonical_docket_key", name="uq_public_case_dockets_canonical_key"
            ),
            sa.UniqueConstraint("normalized_cnr", name="uq_public_case_dockets_normalized_cnr"),
            sa.CheckConstraint(
                "sensitivity_status IN ('public', 'held_sensitive', 'redacted')",
                name="ck_public_case_dockets_sensitivity",
            ),
            sa.CheckConstraint(
                "takedown_status IN ('active', 'removed')",
                name="ck_public_case_dockets_takedown",
            ),
        )
        op.create_index(
            "ix_public_case_dockets_norm_case_no",
            "public_case_dockets",
            ["normalized_case_number"],
            unique=False,
        )
        op.create_index(
            "ix_public_case_dockets_neutral_citation",
            "public_case_dockets",
            ["neutral_citation"],
            unique=False,
        )
        op.create_index(
            "ix_public_case_dockets_court_decision",
            "public_case_dockets",
            ["court_name", "decision_date"],
            unique=False,
        )
        op.create_index(
            "ix_public_case_dockets_forum_year",
            "public_case_dockets",
            ["forum_level", "case_year"],
            unique=False,
        )
        op.create_index(
            "ix_public_case_dockets_state_status",
            "public_case_dockets",
            ["state_name", "current_status"],
            unique=False,
        )
        op.create_index(
            "ix_public_case_dockets_takedown_sensitivity",
            "public_case_dockets",
            ["takedown_status", "sensitivity_status"],
            unique=False,
        )
        op.create_index(
            "ix_public_case_dockets_court_id",
            "public_case_dockets",
            ["court_id"],
            unique=False,
        )
        op.create_index(
            "ix_public_case_dockets_bench_id",
            "public_case_dockets",
            ["bench_id"],
            unique=False,
        )
        op.create_index(
            "ix_public_case_dockets_forum_entry_id",
            "public_case_dockets",
            ["forum_catalog_entry_id"],
            unique=False,
        )
        op.create_index(
            "ix_public_case_dockets_registry_code",
            "public_case_dockets",
            ["court_registry_code"],
            unique=False,
        )
        op.create_index(
            "ix_public_case_dockets_source_key",
            "public_case_dockets",
            ["source_key"],
            unique=False,
        )
        op.create_index(
            "ix_public_case_dockets_content_hash",
            "public_case_dockets",
            ["content_hash"],
            unique=False,
        )

    if "public_case_identifiers" not in existing_tables:
        op.create_table(
            "public_case_identifiers",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "docket_id",
                sa.String(length=36),
                sa.ForeignKey("public_case_dockets.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("identifier_kind", sa.String(length=40), nullable=False),
            sa.Column("raw_value", sa.String(length=255), nullable=False),
            sa.Column("normalized_value", sa.String(length=255), nullable=False),
            sa.Column("court_scope", sa.String(length=120), nullable=True),
            sa.Column("source_key", sa.String(length=120), nullable=False),
            sa.Column("is_primary", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint(
                "docket_id",
                "identifier_kind",
                "normalized_value",
                name="uq_public_case_identifier_docket_kind_val",
            ),
        )
        op.create_index(
            "ix_public_case_identifiers_kind_norm",
            "public_case_identifiers",
            ["identifier_kind", "normalized_value"],
            unique=False,
        )
        op.create_index(
            "ix_public_case_identifiers_norm",
            "public_case_identifiers",
            ["normalized_value"],
            unique=False,
        )

    if "public_case_lineage_edges" not in existing_tables:
        op.create_table(
            "public_case_lineage_edges",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "source_docket_id",
                sa.String(length=36),
                sa.ForeignKey("public_case_dockets.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "target_docket_id",
                sa.String(length=36),
                sa.ForeignKey("public_case_dockets.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("relation_type", sa.String(length=48), nullable=False),
            sa.Column("target_identifier_kind", sa.String(length=40), nullable=False),
            sa.Column("target_identifier_raw", sa.String(length=255), nullable=False),
            sa.Column("target_identifier_norm", sa.String(length=255), nullable=False),
            sa.Column("target_court_name", sa.String(length=255), nullable=True),
            sa.Column("target_order_date", sa.Date(), nullable=True),
            sa.Column("confidence", sa.Integer(), nullable=False, server_default="85"),
            sa.Column(
                "evidence_authority_id",
                sa.String(length=36),
                sa.ForeignKey("authority_documents.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("evidence_excerpt", sa.String(length=500), nullable=True),
            sa.Column("source_key", sa.String(length=120), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint(
                "source_docket_id",
                "relation_type",
                "target_identifier_norm",
                name="uq_public_case_lineage_source_rel_target",
            ),
        )
        op.create_index(
            "ix_public_case_lineage_target_docket",
            "public_case_lineage_edges",
            ["target_docket_id"],
            unique=False,
        )
        op.create_index(
            "ix_public_case_lineage_target_norm",
            "public_case_lineage_edges",
            ["target_identifier_norm"],
            unique=False,
        )
        op.create_index(
            "ix_public_case_lineage_evidence_auth",
            "public_case_lineage_edges",
            ["evidence_authority_id"],
            unique=False,
        )

    if "corpus_pipeline_spend_months" not in existing_tables:
        op.create_table(
            "corpus_pipeline_spend_months",
            sa.Column("month", sa.String(length=7), primary_key=True),
            sa.Column("stage", sa.String(length=40), primary_key=True),
            sa.Column("limit_minor", sa.Integer(), nullable=False),
            sa.Column("admitted_minor", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("units_admitted", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.CheckConstraint(
                "stage IN ('voyage_embed', 'stage_b_extract', "
                "'sarvam_ocr', 'ecourtsindia_proactive')",
                name="ck_corpus_pipeline_spend_stage",
            ),
            sa.CheckConstraint(
                "limit_minor >= 0 AND limit_minor <= 1000000",
                name="ck_corpus_pipeline_spend_limit_ceiling",
            ),
            sa.CheckConstraint(
                "admitted_minor >= 0 AND admitted_minor <= limit_minor",
                name="ck_corpus_pipeline_spend_within_limit",
            ),
            sa.CheckConstraint(
                "units_admitted >= 0",
                name="ck_corpus_pipeline_spend_units_nonneg",
            ),
        )


def _add_authority_document_columns(bind: sa.Connection, dialect: str) -> None:
    inspector = sa.inspect(bind)
    existing_cols = {col["name"] for col in inspector.get_columns("authority_documents")}

    if "docket_id" not in existing_cols:
        op.add_column(
            "authority_documents",
            sa.Column("docket_id", sa.String(length=36), nullable=True),
        )

    if dialect == "postgresql":
        has_fk = bind.scalar(
            sa.text(
                "SELECT 1 FROM pg_constraint WHERE conname = 'fk_authority_documents_docket_id'"
            )
        )
        if not has_fk:
            op.execute(
                "ALTER TABLE authority_documents "
                "ADD CONSTRAINT fk_authority_documents_docket_id "
                "FOREIGN KEY (docket_id) REFERENCES public_case_dockets(id) "
                "ON DELETE SET NULL NOT VALID"
            )
            op.execute(
                "ALTER TABLE authority_documents "
                "VALIDATE CONSTRAINT fk_authority_documents_docket_id"
            )
    elif dialect == "sqlite":
        existing_fks = inspector.get_foreign_keys("authority_documents")
        has_docket_fk = any(
            fk.get("referred_table") == "public_case_dockets"
            and fk.get("constrained_columns") == ["docket_id"]
            for fk in existing_fks
        )
        if not has_docket_fk:
            with op.batch_alter_table("authority_documents") as batch:
                batch.create_foreign_key(
                    "fk_authority_documents_docket_id",
                    "public_case_dockets",
                    ["docket_id"],
                    ["id"],
                    ondelete="SET NULL",
                )

    column_specs: tuple[tuple[str, sa.Column], ...] = (
        ("cnr_number", sa.Column("cnr_number", sa.String(length=32), nullable=True)),
        ("raw_pdf_gcs_uri", sa.Column("raw_pdf_gcs_uri", sa.String(length=512), nullable=True)),
        (
            "full_text_gcs_uri",
            sa.Column("full_text_gcs_uri", sa.String(length=512), nullable=True),
        ),
        ("ocr_provider", sa.Column("ocr_provider", sa.String(length=40), nullable=True)),
        (
            "ocr_confidence_min",
            sa.Column("ocr_confidence_min", sa.Numeric(precision=5, scale=4), nullable=True),
        ),
        (
            "is_substantive_judgment",
            sa.Column(
                "is_substantive_judgment",
                sa.Boolean(),
                nullable=False,
                server_default=sa.true(),
            ),
        ),
        (
            "sensitivity_status",
            sa.Column(
                "sensitivity_status",
                sa.String(length=32),
                nullable=False,
                server_default="public",
            ),
        ),
        (
            "takedown_status",
            sa.Column(
                "takedown_status",
                sa.String(length=32),
                nullable=False,
                server_default="active",
            ),
        ),
        ("takedown_reason", sa.Column("takedown_reason", sa.Text(), nullable=True)),
        ("takedown_at", sa.Column("takedown_at", sa.DateTime(timezone=True), nullable=True)),
    )
    for col_name, col_def in column_specs:
        if col_name not in existing_cols:
            op.add_column("authority_documents", col_def)


def _seed_court_registry_codes(bind: sa.Connection) -> None:
    now = datetime.now(UTC)
    existing_pairs = {
        (row[0], row[1])
        for row in bind.execute(
            sa.text("SELECT code_system, code_value FROM court_registry_codes")
        ).fetchall()
    }
    courts_by_lower_name: dict[str, str] = {}
    if "courts" in set(sa.inspect(bind).get_table_names()):
        for cid, cname in bind.execute(sa.text("SELECT id, name FROM courts")).fetchall():
            if cname:
                courts_by_lower_name[str(cname).strip().lower()] = str(cid)

    insert_stmt = sa.text(
        "INSERT INTO court_registry_codes ("
        "id, code_system, code_value, court_id, bench_id, forum_catalog_entry_id, "
        "court_name, bench_name, forum_level, state_code, state_name, "
        "district_code, district_name, source_name, is_active, created_at, updated_at"
        ") VALUES ("
        ":id, :code_system, :code_value, :court_id, NULL, NULL, "
        ":court_name, :bench_name, :forum_level, :state_code, :state_name, "
        "NULL, NULL, 'ecourts_registry', :is_active, :now, :now"
        ")"
    )
    for (
        code_system,
        code_value,
        court_name,
        bench_name,
        forum_level,
        state_code,
        state_name,
    ) in _SEED_COURT_REGISTRY_CODES:
        if (code_system, code_value) in existing_pairs:
            continue
        bind.execute(
            insert_stmt,
            {
                "id": str(uuid4()),
                "code_system": code_system,
                "code_value": code_value,
                "court_id": courts_by_lower_name.get(court_name.strip().lower()),
                "court_name": court_name,
                "bench_name": bench_name,
                "forum_level": forum_level,
                "state_code": state_code,
                "state_name": state_name,
                "is_active": True,
                "now": now,
            },
        )


def upgrade() -> None:
    bind = op.get_bind()
    dialect = bind.dialect.name
    if dialect not in {"postgresql", "sqlite"}:
        raise RuntimeError(
            "Unsupported dialect for judicial corpus docket graph and archive migration."
        )

    existing_tables = set(sa.inspect(bind).get_table_names())
    _create_new_tables(existing_tables)
    _add_authority_document_columns(bind, dialect)
    _seed_court_registry_codes(bind)

    if dialect == "postgresql":
        schema = bind.scalar(sa.text("SELECT current_schema()"))
        if not schema:
            raise RuntimeError("Active PostgreSQL schema is unavailable.")
        quoted_schema = bind.dialect.identifier_preparer.quote(schema)
        with op.get_context().autocommit_block():
            for index_name, ddl in POSTGRES_CONCURRENT_INDEXES:
                if bind.scalar(_INDEX_HEALTH, {"name": index_name}) is False:
                    quoted_index = bind.dialect.identifier_preparer.quote(index_name)
                    bind.exec_driver_sql(
                        f"DROP INDEX CONCURRENTLY IF EXISTS {quoted_schema}.{quoted_index}"
                    )
                op.execute(ddl)
                if bind.scalar(_INDEX_HEALTH, {"name": index_name}) is not True:
                    raise RuntimeError(
                        f"PostgreSQL judicial corpus index is not ready: {index_name}"
                    )
        return

    op.create_index(
        "ix_authority_documents_docket_id",
        "authority_documents",
        ["docket_id"],
        unique=False,
        if_not_exists=True,
    )
    op.create_index(
        "ix_authority_documents_cnr_number",
        "authority_documents",
        ["cnr_number"],
        unique=False,
        if_not_exists=True,
    )
    op.create_index(
        "ix_authority_documents_takedown_sensitivity",
        "authority_documents",
        ["takedown_status", "sensitivity_status"],
        unique=False,
        if_not_exists=True,
    )


def downgrade() -> None:
    raise RuntimeError(
        "Judicial corpus docket graph, RTBF tombstone, and spend-ledger migration "
        "is restore-forward only."
    )
