"""Breadth-first, bench-balanced Cloud Run Job for vector-ingesting missing Indian High Courts.

Live production audits showed 7/25 Indian High Courts had vector-embedded
judgments in Cloud SQL and 18/25 High Courts had 0 rows. This job brings every
missing High Court into the vector database cleanly using the exact production
embedding space (``voyage-4-large``, 1024 dimensions, pgvector ``embedding_vector``
only — zero ``embedding_json`` bloat) in two waves:

Wave 1 (Fast 25/25 Coverage):
    Targets every canonical High Court with fewer than ``--wave1-target-docs``
    embedded documents (prioritizing 0-doc courts first). Streams reasoned
    judgments (``--min-chars 2500``, ``--bench-balanced``) from recent years
    (``2025, 2024, 2023``) until all 25 Indian High Courts have live vector
    coverage.

Wave 2 (Historical Depth Expansion):
    After Wave 1 completes, iterates year-by-year (``2025 -> 2020``) across the
    18 previously missing High Courts up to ``--wave2-limit`` per court-year
    until completed or halted cleanly by disk headroom, Voyage daily budget, or
    the configured wall-clock runtime budget.

Safety guards:
- Verifies PostgreSQL disk headroom before every batch (``--min-disk-headroom-gb``).
- Honors ``CASEOPS_VOYAGE_DAILY_CAP_USD`` (stops cleanly on ``voyage_daily_cap_exceeded``).
- Uses an isolated temporary staging root per ``(court, year)`` so one court's
  transient S3 error never blocks the remaining High Courts.
- Emits content-free structured JSON telemetry lines for Cloud Logging.
"""

from __future__ import annotations

import argparse
import json
import logging
import shutil
import sys
import tempfile
import time
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from caseops_api.db.models import AuthorityDocument, AuthorityDocumentChunk
from caseops_api.db.session import get_session_factory
from caseops_api.services.authorities import normalize_high_court_name
from caseops_api.services.corpus_ingest import (
    HC_COURT_CATALOG,
    IngestionSummary,
    ingest_hc_from_s3,
    resolve_hc_courts,
)
from caseops_api.services.embeddings import EmbeddingProvider, build_provider

logger = logging.getLogger(__name__)

# Ordered by litigation volume & regional coverage priority (18 missing HCs).
DEFAULT_MISSING_18_COURTS: tuple[str, ...] = (
    "gujarat",
    "kerala",
    "punjab",
    "rajasthan",
    "madhya-pradesh",
    "andhra-pradesh",
    "patna",
    "orissa",
    "gauhati",
    "jharkhand",
    "chhattisgarh",
    "uttarakhand",
    "himachal",
    "jammu-kashmir",
    "tripura",
    "meghalaya",
    "manipur",
    "sikkim",
)

STOP_THE_LINE_REASONS = frozenset(
    {
        "db_disk_headroom_low",
        "voyage_daily_cap_exceeded",
        "ai_money_budget_denied",
    }
)


def _emit(event: str, **fields: Any) -> None:
    payload = {"event": event, **fields}
    print(json.dumps(payload, sort_keys=True), flush=True)


def _is_postgres(session: Session) -> bool:
    bind = session.get_bind()
    return bind is not None and bind.dialect.name == "postgresql"


def collect_db_storage_snapshot(
    session: Session, *, db_disk_capacity_gb: float
) -> dict[str, Any]:
    if not _is_postgres(session):
        return {
            "dialect": str(getattr(getattr(session, "bind", None), "dialect", "unknown")),
            "db_used_gb": None,
            "db_disk_capacity_gb": db_disk_capacity_gb,
            "db_headroom_gb": None,
            "chunks_total_gb": None,
            "has_legacy_dual_stored_embedding_json": False,
        }
    db_bytes = session.scalar(text("SELECT pg_database_size(current_database())"))
    chunks_bytes = session.scalar(
        text("SELECT pg_total_relation_size('authority_document_chunks')")
    )
    has_dual = bool(
        session.scalar(
            text(
                "SELECT EXISTS ("
                "  SELECT 1 FROM authority_document_chunks "
                "  WHERE embedding_vector IS NOT NULL AND embedding_json IS NOT NULL"
                ")"
            )
        )
    )
    used_gb = round(float(db_bytes or 0) / (1024.0**3), 2)
    chunks_gb = round(float(chunks_bytes or 0) / (1024.0**3), 2)
    headroom_gb = round(db_disk_capacity_gb - used_gb, 2)
    return {
        "dialect": "postgresql",
        "db_used_gb": used_gb,
        "db_disk_capacity_gb": db_disk_capacity_gb,
        "db_headroom_gb": headroom_gb,
        "chunks_total_gb": chunks_gb,
        "has_legacy_dual_stored_embedding_json": has_dual,
    }


def reclaim_legacy_embedding_json_batches(
    session: Session,
    *,
    batch_rows: int = 25_000,
    max_batches: int = 20,
) -> int:
    """Clear redundant embedding_json on chunks that already have pgvector embedding_vector."""
    if not _is_postgres(session):
        return 0
    total_cleared = 0
    for _ in range(max_batches):
        result = session.execute(
            text(
                "UPDATE authority_document_chunks "
                "SET embedding_json = NULL "
                "WHERE id IN ("
                "  SELECT id FROM authority_document_chunks "
                "  WHERE embedding_vector IS NOT NULL AND embedding_json IS NOT NULL "
                "  LIMIT :batch_rows"
                ")"
            ),
            {"batch_rows": batch_rows},
        )
        updated = int(result.rowcount or 0)
        session.commit()
        total_cleared += updated
        if updated < batch_rows:
            break
    return total_cleared


def fetch_high_court_document_counts(session: Session) -> dict[str, int]:
    """Return canonical High Court display name -> document count."""
    counts: dict[str, int] = {meta["display"]: 0 for meta in HC_COURT_CATALOG.values()}
    rows = session.execute(
        select(AuthorityDocument.court_name, func.count(AuthorityDocument.id))
        .where(AuthorityDocument.court_name.is_not(None))
        .group_by(AuthorityDocument.court_name)
    ).all()
    for raw_name, count in rows:
        canonical = normalize_high_court_name(str(raw_name))
        if canonical and canonical in counts:
            counts[canonical] += int(count or 0)
    return counts


def _parse_int_list(raw: str) -> list[int]:
    return [int(part.strip()) for part in raw.split(",") if part.strip()]


def _parse_str_list(raw: str) -> list[str]:
    return [part.strip() for part in raw.split(",") if part.strip()]


def _run_court_year(
    session: Session,
    *,
    court_code: str,
    court_display: str,
    year: int,
    limit: int,
    batch_size: int,
    min_chars: int,
    min_disk_headroom_gb: float,
    db_disk_capacity_gb: float,
    embedding_provider: EmbeddingProvider,
    base_temp_root: Path,
) -> IngestionSummary:
    slot_root = Path(tempfile.mkdtemp(prefix=f"hc-{court_code}-{year}-", dir=str(base_temp_root)))
    try:
        return ingest_hc_from_s3(
            session,
            year=year,
            limit=limit,
            batch_size=batch_size,
            temp_root=slot_root,
            embedding_provider=embedding_provider,
            hc_courts=[(court_code, court_display)],
            min_chars=min_chars,
            bench_balanced=True,
            min_disk_headroom_gb=min_disk_headroom_gb,
            db_disk_capacity_gb=db_disk_capacity_gb,
        )
    finally:
        # Cloud Run container storage is ephemeral; clear each isolated court-year
        # temp root once finished so container /tmp stays tiny across all 18 courts.
        shutil.rmtree(slot_root, ignore_errors=True)


def run_missing_hc_ingest(
    *,
    courts: Sequence[str] = DEFAULT_MISSING_18_COURTS,
    wave1_years: Sequence[int] = (2025, 2024, 2023),
    wave1_target_docs: int = 40,
    wave1_limit: int = 60,
    wave2_years: Sequence[int] = (2025, 2024, 2023, 2022, 2021, 2020),
    wave2_limit: int = 150,
    wave1_only: bool = False,
    min_chars: int = 2500,
    batch_size: int = 15,
    min_disk_headroom_gb: float = 30.0,
    db_disk_capacity_gb: float = 200.0,
    reclaim_if_headroom_below_gb: float = 45.0,
    reclaim_max_batches: int = 10,
    max_runtime_seconds: int = 36_000,
    embedding_provider: EmbeddingProvider | None = None,
    session_factory: Any | None = None,
    base_temp_root: Path | None = None,
) -> dict[str, Any]:
    started = time.monotonic()
    factory = session_factory or get_session_factory()
    resolved_courts = resolve_hc_courts(list(courts))
    embedder = embedding_provider or build_provider()

    temp_dir_owned = base_temp_root is None
    work_root = base_temp_root or Path(tempfile.mkdtemp(prefix="caseops-missing-hc-job-"))
    work_root.mkdir(parents=True, exist_ok=True)

    total_inserted_docs = 0
    total_inserted_chunks = 0
    total_skipped = 0
    total_failed = 0
    stop_reason: str | None = None
    reclaimed_rows = 0

    try:
        with factory() as session:
            storage = collect_db_storage_snapshot(
                session, db_disk_capacity_gb=db_disk_capacity_gb
            )
            counts = fetch_high_court_document_counts(session)
            session.rollback()

            if (
                storage["has_legacy_dual_stored_embedding_json"]
                and storage["db_headroom_gb"] is not None
                and storage["db_headroom_gb"] < reclaim_if_headroom_below_gb
            ):
                reclaimed_rows = reclaim_legacy_embedding_json_batches(
                    session, max_batches=reclaim_max_batches
                )
                storage = collect_db_storage_snapshot(
                    session, db_disk_capacity_gb=db_disk_capacity_gb
                )
                session.rollback()

        covered_start = sum(1 for v in counts.values() if v > 0)
        missing_start = [name for name, v in sorted(counts.items()) if v == 0]
        _emit(
            "missing_hc_ingest_start",
            embedding_provider=embedder.name,
            embedding_model=embedder.model,
            embedding_dimensions=embedder.dimensions,
            target_courts=len(resolved_courts),
            covered_high_courts_start=covered_start,
            missing_high_courts_start=len(missing_start),
            reclaimed_legacy_embedding_json_rows=reclaimed_rows,
            **storage,
        )

        # Wave 1: prioritize 0-doc courts first, then any target court below wave1_target_docs.
        prioritized = sorted(
            resolved_courts,
            key=lambda item: (0 if counts.get(item[1], 0) == 0 else 1, counts.get(item[1], 0)),
        )

        for court_code, court_display in prioritized:
            if stop_reason:
                break
            if (time.monotonic() - started) >= max_runtime_seconds:
                stop_reason = "runtime_budget_reached"
                break
            current_docs = counts.get(court_display, 0)
            if current_docs >= wave1_target_docs:
                continue

            for year in wave1_years:
                if (time.monotonic() - started) >= max_runtime_seconds:
                    stop_reason = "runtime_budget_reached"
                    break
                if current_docs >= wave1_target_docs:
                    break
                try:
                    with factory() as session:
                        summary = _run_court_year(
                            session,
                            court_code=court_code,
                            court_display=court_display,
                            year=year,
                            limit=wave1_limit,
                            batch_size=batch_size,
                            min_chars=min_chars,
                            min_disk_headroom_gb=min_disk_headroom_gb,
                            db_disk_capacity_gb=db_disk_capacity_gb,
                            embedding_provider=embedder,
                            base_temp_root=work_root,
                        )
                except Exception as exc:
                    total_failed += 1
                    _emit(
                        "missing_hc_bucket_error",
                        wave=1,
                        court=court_display,
                        court_code=court_code,
                        year=year,
                        error_type=type(exc).__name__,
                    )
                    continue

                total_inserted_docs += summary.inserted_documents
                total_inserted_chunks += summary.inserted_chunks
                total_skipped += summary.skipped_files
                total_failed += summary.failed_files
                current_docs += summary.inserted_documents
                counts[court_display] = current_docs

                _emit(
                    "missing_hc_bucket_done",
                    wave=1,
                    court=court_display,
                    court_code=court_code,
                    year=year,
                    inserted_docs=summary.inserted_documents,
                    inserted_chunks=summary.inserted_chunks,
                    skipped=summary.skipped_files,
                    failed=summary.failed_files,
                    court_docs_now=current_docs,
                    stop_reason=summary.stop_reason,
                )
                if summary.stop_reason in STOP_THE_LINE_REASONS:
                    stop_reason = summary.stop_reason
                    break

        with factory() as session:
            counts_after_w1 = fetch_high_court_document_counts(session)
            storage_after_w1 = collect_db_storage_snapshot(
                session, db_disk_capacity_gb=db_disk_capacity_gb
            )
            session.rollback()

        _emit(
            "missing_hc_wave1_complete",
            covered_high_courts=sum(1 for v in counts_after_w1.values() if v > 0),
            missing_high_courts=sum(1 for v in counts_after_w1.values() if v == 0),
            total_inserted_documents=total_inserted_docs,
            total_inserted_chunks=total_inserted_chunks,
            stop_reason=stop_reason,
            **storage_after_w1,
        )

        # Wave 2: historical breadth+depth across all target courts and years.
        if not wave1_only and not stop_reason:
            for year in wave2_years:
                if stop_reason:
                    break
                for court_code, court_display in resolved_courts:
                    if (time.monotonic() - started) >= max_runtime_seconds:
                        stop_reason = "runtime_budget_reached"
                        break
                    try:
                        with factory() as session:
                            summary = _run_court_year(
                                session,
                                court_code=court_code,
                                court_display=court_display,
                                year=year,
                                limit=wave2_limit,
                                batch_size=batch_size,
                                min_chars=min_chars,
                                min_disk_headroom_gb=min_disk_headroom_gb,
                                db_disk_capacity_gb=db_disk_capacity_gb,
                                embedding_provider=embedder,
                                base_temp_root=work_root,
                            )
                    except Exception as exc:
                        total_failed += 1
                        _emit(
                            "missing_hc_bucket_error",
                            wave=2,
                            court=court_display,
                            court_code=court_code,
                            year=year,
                            error_type=type(exc).__name__,
                        )
                        continue

                    total_inserted_docs += summary.inserted_documents
                    total_inserted_chunks += summary.inserted_chunks
                    total_skipped += summary.skipped_files
                    total_failed += summary.failed_files

                    _emit(
                        "missing_hc_bucket_done",
                        wave=2,
                        court=court_display,
                        court_code=court_code,
                        year=year,
                        inserted_docs=summary.inserted_documents,
                        inserted_chunks=summary.inserted_chunks,
                        skipped=summary.skipped_files,
                        failed=summary.failed_files,
                        stop_reason=summary.stop_reason,
                    )
                    if summary.stop_reason in STOP_THE_LINE_REASONS:
                        stop_reason = summary.stop_reason
                        break

        with factory() as session:
            final_counts = fetch_high_court_document_counts(session)
            final_storage = collect_db_storage_snapshot(
                session, db_disk_capacity_gb=db_disk_capacity_gb
            )
            total_embedded_chunks = int(
                session.scalar(
                    select(func.count(AuthorityDocumentChunk.id)).where(
                        AuthorityDocumentChunk.embedded_at.is_not(None)
                    )
                )
                or 0
            )
            session.rollback()

        result = {
            "covered_high_courts": sum(1 for v in final_counts.values() if v > 0),
            "missing_high_courts": [name for name, v in sorted(final_counts.items()) if v == 0],
            "total_inserted_documents": total_inserted_docs,
            "total_inserted_chunks": total_inserted_chunks,
            "total_skipped_files": total_skipped,
            "total_failed_files": total_failed,
            "total_embedded_chunks": total_embedded_chunks,
            "stop_reason": stop_reason,
            "elapsed_seconds": round(time.monotonic() - started, 1),
            **final_storage,
        }
        _emit("missing_hc_ingest_complete", **result)
        return result
    finally:
        if temp_dir_owned:
            shutil.rmtree(work_root, ignore_errors=True)


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="caseops-ingest-missing-hcs-job")
    parser.add_argument(
        "--courts",
        default=",".join(DEFAULT_MISSING_18_COURTS),
        help="Comma-separated High Court keys from HC_COURT_CATALOG.",
    )
    parser.add_argument("--wave1-years", default="2025,2024,2023")
    parser.add_argument("--wave1-target-docs", type=int, default=40)
    parser.add_argument("--wave1-limit", type=int, default=60)
    parser.add_argument("--wave2-years", default="2025,2024,2023,2022,2021,2020")
    parser.add_argument("--wave2-limit", type=int, default=150)
    parser.add_argument("--wave1-only", action="store_true")
    parser.add_argument("--min-chars", type=int, default=2500)
    parser.add_argument("--batch-size", type=int, default=15)
    parser.add_argument("--min-disk-headroom-gb", type=float, default=30.0)
    parser.add_argument("--db-disk-capacity-gb", type=float, default=200.0)
    parser.add_argument("--reclaim-if-headroom-below-gb", type=float, default=45.0)
    parser.add_argument("--reclaim-max-batches", type=int, default=10)
    parser.add_argument("--max-runtime-seconds", type=int, default=36_000)
    parser.add_argument("--verbose", "-v", action="store_true")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _build_parser().parse_args(argv)
    logging.basicConfig(
        level=logging.INFO if args.verbose else logging.WARNING,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    run_missing_hc_ingest(
        courts=_parse_str_list(args.courts),
        wave1_years=_parse_int_list(args.wave1_years),
        wave1_target_docs=args.wave1_target_docs,
        wave1_limit=args.wave1_limit,
        wave2_years=_parse_int_list(args.wave2_years),
        wave2_limit=args.wave2_limit,
        wave1_only=args.wave1_only,
        min_chars=args.min_chars,
        batch_size=args.batch_size,
        min_disk_headroom_gb=args.min_disk_headroom_gb,
        db_disk_capacity_gb=args.db_disk_capacity_gb,
        reclaim_if_headroom_below_gb=args.reclaim_if_headroom_below_gb,
        reclaim_max_batches=args.reclaim_max_batches,
        max_runtime_seconds=args.max_runtime_seconds,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
