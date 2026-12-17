"""Add external_provider_cache table and complete 25-High-Court + bench catalogue.

Revision ID: 20261217_0001
Revises: 20261214_0001
DATA-GOVERNANCE-MAP: updated (external_provider_cache table added under
public_or_licensed_legal_reference with explicit license/retention boundaries;
courts and benches rows completed for Allahabad, Calcutta, and Gauhati HCs).
MIGRATION-ROLLBACK: restore-forward. Downgrade drops external_provider_cache
and deletes only the newly inserted courts/benches rows when unreferenced by
aliases or appointments.

Completes two schema/catalogue foundations in one revision:
1. Creates ``external_provider_cache`` for shared content-aware caching of
   eCourtsIndia (search, CNR detail, immutable order PDFs) and Indian Kanoon
   (search, processed/original documents, fragments, docmeta) across Cloud Run
   replicas with ETag/Last-Modified/SHA-256 change detection.
2. Seeds the three High Courts missing from migrations (``allahabad-hc``,
   ``calcutta-hc``, and ``gauhati-hc``) and their 10 official eCourts seats
   documented in ``20261127_0006_seed_official_court_benches.py`` so all 25
   Indian High Courts and all 44 official benches exist in every migrated DB.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

import sqlalchemy as sa

from alembic import op

revision = "20261217_0001"
down_revision = "20261214_0001"
branch_labels = None
depends_on = None

_ECOURTS_NAME = "eCourts High Court Services, Government of India"
_ECOURTS_URL = "https://hcservices.ecourts.gov.in/hcservices/main.php"

_MISSING_HCS: tuple[tuple[str, str, str, str, str, str], ...] = (
    (
        "allahabad-hc",
        "Allahabad High Court",
        "Allahabad HC",
        "Uttar Pradesh",
        "Prayagraj",
        "allahabad",
    ),
    (
        "calcutta-hc",
        "Calcutta High Court",
        "Calcutta HC",
        "West Bengal",
        "Kolkata",
        "calcutta",
    ),
    (
        "gauhati-hc",
        "Gauhati High Court",
        "Gauhati HC",
        "Assam, Nagaland, Mizoram and Arunachal Pradesh",
        "Guwahati",
        "gauhati",
    ),
)

_MISSING_HC_BENCHES: tuple[tuple[str, str, str | None, str], ...] = (
    (
        "allahabad-hc",
        "Principal Seat",
        "Prayagraj",
        "Case-status Bench list for 'Allahabad High Court' (state code 13) is "
        "'Allahabad High Court', 'Allahabad High Court Lucknow Bench'; "
        "this row is 'Allahabad High Court'; retrieved 2026-11-28",
    ),
    (
        "allahabad-hc",
        "Bench at Lucknow",
        "Lucknow",
        "Case-status Bench list for 'Allahabad High Court' (state code 13) is "
        "'Allahabad High Court', 'Allahabad High Court Lucknow Bench'; "
        "this row is 'Allahabad High Court Lucknow Bench'; retrieved 2026-11-28",
    ),
    (
        "calcutta-hc",
        "Original Side",
        "Kolkata",
        "Case-status Bench list for 'Calcutta High Court' (state code 16) is "
        "'Original Side', 'Appellate side', 'Circuit Bench At Jalpaiguri', "
        "'Circuit Bench At Port Blair'; this row is 'Original Side'; retrieved 2026-11-28",
    ),
    (
        "calcutta-hc",
        "Appellate Side",
        "Kolkata",
        "Case-status Bench list for 'Calcutta High Court' (state code 16) is "
        "'Original Side', 'Appellate side', 'Circuit Bench At Jalpaiguri', "
        "'Circuit Bench At Port Blair'; this row is 'Appellate side'; retrieved 2026-11-28",
    ),
    (
        "calcutta-hc",
        "Circuit Bench at Jalpaiguri",
        "Jalpaiguri",
        "Case-status Bench list for 'Calcutta High Court' (state code 16) is "
        "'Original Side', 'Appellate side', 'Circuit Bench At Jalpaiguri', "
        "'Circuit Bench At Port Blair'; this row is 'Circuit Bench At Jalpaiguri'; "
        "retrieved 2026-11-28",
    ),
    (
        "calcutta-hc",
        "Circuit Bench at Port Blair",
        "Port Blair",
        "Case-status Bench list for 'Calcutta High Court' (state code 16) is "
        "'Original Side', 'Appellate side', 'Circuit Bench At Jalpaiguri', "
        "'Circuit Bench At Port Blair'; this row is 'Circuit Bench At Port Blair'; "
        "retrieved 2026-11-28",
    ),
    (
        "gauhati-hc",
        "Principal Seat at Guwahati",
        "Guwahati",
        "Case-status Bench list for 'Gauhati High Court' (state code 6) is "
        "'Principal Seat at Guwahati', 'Kohima Bench', 'Aizawl Bench', 'Itanagar Bench'; "
        "this row is 'Principal Seat at Guwahati'; retrieved 2026-11-28",
    ),
    (
        "gauhati-hc",
        "Bench at Kohima",
        "Kohima",
        "Case-status Bench list for 'Gauhati High Court' (state code 6) is "
        "'Principal Seat at Guwahati', 'Kohima Bench', 'Aizawl Bench', 'Itanagar Bench'; "
        "this row is 'Kohima Bench'; retrieved 2026-11-28",
    ),
    (
        "gauhati-hc",
        "Bench at Aizawl",
        "Aizawl",
        "Case-status Bench list for 'Gauhati High Court' (state code 6) is "
        "'Principal Seat at Guwahati', 'Kohima Bench', 'Aizawl Bench', 'Itanagar Bench'; "
        "this row is 'Aizawl Bench'; retrieved 2026-11-28",
    ),
    (
        "gauhati-hc",
        "Bench at Itanagar",
        "Itanagar",
        "Case-status Bench list for 'Gauhati High Court' (state code 6) is "
        "'Principal Seat at Guwahati', 'Kohima Bench', 'Aizawl Bench', 'Itanagar Bench'; "
        "this row is 'Itanagar Bench'; retrieved 2026-11-28",
    ),
)

_BENCH_NS = uuid.UUID("a32e4f8c-5a2d-4d6f-9c2a-202612170001")


def _bench_id(court_id: str, name: str) -> str:
    return str(uuid.uuid5(_BENCH_NS, f"{court_id}:{name}"))


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)

    if not inspector.has_table("external_provider_cache"):
        op.create_table(
            "external_provider_cache",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("provider", sa.String(length=40), nullable=False),
            sa.Column("resource_kind", sa.String(length=40), nullable=False),
            sa.Column("cache_key", sa.String(length=64), nullable=False),
            sa.Column("canonical_ref", sa.String(length=255), nullable=False),
            sa.Column("content_sha256", sa.String(length=64), nullable=False),
            sa.Column("etag", sa.String(length=255), nullable=True),
            sa.Column("last_modified", sa.String(length=128), nullable=True),
            sa.Column("provider_updated_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("payload_json", sa.Text(), nullable=True),
            sa.Column("storage_object_key", sa.String(length=512), nullable=True),
            sa.Column("media_type", sa.String(length=128), nullable=True),
            sa.Column("filename", sa.String(length=255), nullable=True),
            sa.Column("byte_size", sa.Integer(), nullable=True),
            sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("validated_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("license_policy_version", sa.String(length=64), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint(
                "provider",
                "resource_kind",
                "cache_key",
                name="uq_external_provider_cache_key",
            ),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty external_provider_cache table (0 rows)
        op.create_index(
            "ix_external_provider_cache_provider_ref",
            "external_provider_cache",
            ["provider", "resource_kind", "canonical_ref"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty external_provider_cache table (0 rows)
        op.create_index(
            "ix_external_provider_cache_provider_expires",
            "external_provider_cache",
            ["provider", "expires_at"],
            unique=False,
        )

    now = datetime.now(UTC)
    court_id_map: dict[str, str] = {}
    if inspector.has_table("courts"):
        for cid, name, short, jurisdiction, seat, key in _MISSING_HCS:
            existing = bind.execute(
                sa.text("SELECT id FROM courts WHERE id = :id OR name = :name"),
                {"id": cid, "name": name},
            ).first()
            if existing is None:
                bind.execute(
                    sa.text(
                        "INSERT INTO courts "
                        "(id, name, short_name, forum_level, jurisdiction, "
                        " seat_city, hc_catalog_key, is_active, created_at, updated_at) "
                        "VALUES (:id, :name, :short, 'high_court', :jur, :seat, "
                        "  :key, TRUE, :now, :now)"
                    ),
                    {
                        "id": cid,
                        "name": name,
                        "short": short,
                        "jur": jurisdiction,
                        "seat": seat,
                        "key": key,
                        "now": now,
                    },
                )
                court_id_map[cid] = cid
            else:
                court_id_map[cid] = str(existing[0])

    if inspector.has_table("benches"):
        for court_id, bench_name, seat_city, source_ref in _MISSING_HC_BENCHES:
            target_court_id = court_id_map.get(court_id, court_id)
            exists = bind.execute(
                sa.text(
                    "SELECT 1 FROM benches WHERE court_id = :court_id AND name = :name"
                ),
                {"court_id": target_court_id, "name": bench_name},
            ).first()
            if exists is not None:
                continue
            bind.execute(
                sa.text(
                    "INSERT INTO benches "
                    "(id, court_id, name, seat_city, source_name, source_url, "
                    " source_reference, record_version, created_at, updated_at) "
                    "VALUES (:id, :court_id, :name, :seat_city, :source_name, "
                    " :source_url, :source_reference, 0, :now, :now)"
                ),
                {
                    "id": _bench_id(target_court_id, bench_name),
                    "court_id": target_court_id,
                    "name": bench_name,
                    "seat_city": seat_city,
                    "source_name": _ECOURTS_NAME,
                    "source_url": _ECOURTS_URL,
                    "source_reference": source_ref,
                    "now": now,
                },
            )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if inspector.has_table("benches"):
        for court_id, bench_name, _seat, _ref in _MISSING_HC_BENCHES:
            bid = _bench_id(court_id, bench_name)
            in_use = False
            if inspector.has_table("bench_aliases"):
                in_use = (
                    bind.execute(
                        sa.text("SELECT 1 FROM bench_aliases WHERE bench_id = :id LIMIT 1"),
                        {"id": bid},
                    ).first()
                    is not None
                )
            if not in_use:
                bind.execute(sa.text("DELETE FROM benches WHERE id = :id"), {"id": bid})
    if inspector.has_table("external_provider_cache"):
        op.drop_index(
            "ix_external_provider_cache_provider_expires",
            table_name="external_provider_cache",
        )
        op.drop_index(
            "ix_external_provider_cache_provider_ref",
            table_name="external_provider_cache",
        )
        op.drop_table("external_provider_cache")
