"""Automated daily AWS Open Data S3 sync for Supreme Court & all 25 High Courts.

Keeps CaseOps continuously data-rich without manual intervention by running
nightly on Cloud Run Jobs + Cloud Scheduler:

1. **Supreme Court Freshness (`s3://indian-supreme-court-judgments`):**
   Streams newly published English judgments for ``[current_year, current_year - 1]``
   (e.g., 2026 & 2025), automatically skipping already-indexed judgments by
   ``canonical_key``.
2. **All-25 High Courts Depth Expansion & Freshness (`s3://indian-high-court-judgments`):**
   Inspects live ``authority_documents`` counts & latest decision dates across
   all 25 canonical High Courts and prioritizes:
   - Stale High Courts whose latest decision date lags behind ``current_year - 1``
     (for example, Allahabad High Court frozen at 2020 -> pulls 2026..2021).
   - Thinnest High Courts with lowest document counts (Punjab & Haryana, Orissa,
     J&K, Manipur, Uttarakhand, Gujarat, Kerala, Rajasthan, MP, Patna, etc.).
   - Rotating Tier-1 High Courts (Bombay, Delhi, Madras, Telangana, Calcutta,
     Karnataka) on ``current_year`` so recent judgments never go stale.

Safety guards:
- Checks Cloud SQL disk headroom (``--min-disk-headroom-gb``) before every stage.
- Stops cleanly on ``voyage_daily_cap_exceeded`` or ``ai_money_budget_denied``.
- Enforces soft wall-clock runtime budget (``--max-runtime-minutes``).
- Persists an ``AuthorityIngestionRun`` record and refreshes planner stats.
"""

from __future__ import annotations

import argparse
import json
import logging
import shutil
import sys
import tempfile
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from caseops_api.core.observability import configure_logging
from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityIngestionRun,
    AuthorityIngestionStatus,
)
from caseops_api.db.session import get_session_factory
from caseops_api.scripts.ingest_missing_hcs_job import (
    STOP_THE_LINE_REASONS,
    collect_db_storage_snapshot,
)
from caseops_api.services.authorities import (
    _invalidate_corpus_metrics_cache,
    normalize_high_court_name,
)
from caseops_api.services.corpus_ingest import (
    HC_COURT_CATALOG,
    ingest_hc_from_s3,
    ingest_sc_from_s3,
    resolve_hc_courts,
)
from caseops_api.services.embeddings import EmbeddingProvider, build_provider

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class HighCourtSyncTarget:
    catalog_key: str
    court_name: str
    existing_docs: int
    latest_year: int | None
    years_to_sync: tuple[int, ...]
    priority_reason: str


def _emit(event: str, **fields: Any) -> None:
    print(json.dumps({"event": event, **fields}, sort_keys=True), flush=True)


def collect_hc_coverage_snapshot(session: Session) -> dict[str, tuple[int, int | None]]:
    """Return ``{canonical_hc_name: (doc_count, max_decision_year)}`` from the corpus."""
    rows = session.execute(
        select(
            AuthorityDocument.court_name,
            func.count(AuthorityDocument.id),
            func.max(AuthorityDocument.decision_date),
        )
        .where(AuthorityDocument.forum_level == "high_court")
        .where(AuthorityDocument.takedown_status == "active")
        .group_by(AuthorityDocument.court_name)
    ).all()
    snapshot: dict[str, tuple[int, int | None]] = {}
    for raw_name, count, max_dt in rows:
        canonical = normalize_high_court_name(str(raw_name or ""))
        if not canonical or canonical == "High Courts of India":
            continue
        yr = max_dt.year if max_dt is not None else None
        prev_cnt, prev_yr = snapshot.get(canonical, (0, None))
        best_yr = max(v for v in (prev_yr, yr) if v is not None) if (prev_yr or yr) else None
        snapshot[canonical] = (prev_cnt + int(count or 0), best_yr)
    return snapshot


_HC_ALIAS_KEYS = frozenset(
    {
        "mumbai",
        "chennai",
        "bangalore",
        "kolkata",
        "punjab-haryana",
        "himachal-pradesh",
        "odisha",
        "guwahati",
    }
)


def _canonical_hc_catalog() -> list[tuple[str, str]]:
    """Return all 25 unique canonical ``(catalog_key, display_name)`` pairs."""
    seen_codes: set[str] = set()
    entries: list[tuple[str, str]] = []
    for key, meta in HC_COURT_CATALOG.items():
        if key in _HC_ALIAS_KEYS:
            continue
        code = meta["code"]
        if code in seen_codes:
            continue
        seen_codes.add(code)
        entries.append((key, meta["display"]))
    return sorted(entries, key=lambda item: item[0])


def select_hc_sync_plan(
    coverage_by_court: dict[str, tuple[int, int | None]],
    *,
    current_year: int,
    max_courts: int,
    day_of_year: int = 1,
    thin_threshold_docs: int = 5_000,
) -> list[HighCourtSyncTarget]:
    """Select which High Courts and years to ingest in this nightly run."""
    if max_courts <= 0:
        return []

    stale_targets: list[HighCourtSyncTarget] = []
    thin_targets: list[HighCourtSyncTarget] = []
    fresh_tier1_targets: list[HighCourtSyncTarget] = []

    for key, display_name in _canonical_hc_catalog():
        docs, max_yr = coverage_by_court.get(display_name, (0, None))
        if max_yr is not None and max_yr <= current_year - 2:
            # Stale court (e.g., Allahabad frozen at 2020) — prioritize missing years newest-first.
            missing_years = tuple(
                y for y in range(current_year, max(max_yr, current_year - 6), -1)
            )
            stale_targets.append(
                HighCourtSyncTarget(
                    catalog_key=key,
                    court_name=display_name,
                    existing_docs=docs,
                    latest_year=max_yr,
                    years_to_sync=missing_years[:4],
                    priority_reason=f"stale_since_{max_yr}",
                )
            )
        elif docs < thin_threshold_docs:
            thin_targets.append(
                HighCourtSyncTarget(
                    catalog_key=key,
                    court_name=display_name,
                    existing_docs=docs,
                    latest_year=max_yr,
                    years_to_sync=(current_year, current_year - 1, current_year - 2),
                    priority_reason="thin_coverage_expansion",
                )
            )
        else:
            fresh_tier1_targets.append(
                HighCourtSyncTarget(
                    catalog_key=key,
                    court_name=display_name,
                    existing_docs=docs,
                    latest_year=max_yr,
                    years_to_sync=(current_year, current_year - 1),
                    priority_reason="tier1_freshness_rotation",
                )
            )

    # Sort stale courts oldest-first, thin courts smallest-first, and rotate Tier-1 courts daily.
    stale_targets.sort(key=lambda t: (t.latest_year or 0, t.existing_docs, t.catalog_key))
    thin_targets.sort(key=lambda t: (t.existing_docs, t.catalog_key))
    if fresh_tier1_targets:
        rot = day_of_year % len(fresh_tier1_targets)
        fresh_tier1_targets = fresh_tier1_targets[rot:] + fresh_tier1_targets[:rot]

    plan: list[HighCourtSyncTarget] = []
    # Reserve up to 2 slots for rotating Tier-1 freshness when max_courts >= 4.
    tier1_slots = min(2, len(fresh_tier1_targets)) if max_courts >= 4 else 0
    non_tier1_budget = max_courts - tier1_slots
    for bucket in (stale_targets, thin_targets):
        for target in bucket:
            if len(plan) >= non_tier1_budget:
                break
            plan.append(target)
    for target in fresh_tier1_targets:
        if len(plan) >= max_courts:
            break
        plan.append(target)
    return plan


def run_regular_s3_sync(
    session: Session,
    *,
    sc_limit: int = 100,
    hc_courts_per_run: int = 8,
    hc_limit_per_court: int = 40,
    min_chars: int = 2500,
    batch_size: int = 15,
    min_disk_headroom_gb: float = 20.0,
    db_disk_capacity_gb: float = 200.0,
    max_runtime_minutes: float = 95.0,
    embedding_provider: EmbeddingProvider | None = None,
    current_year: int | None = None,
) -> dict[str, Any]:
    """Execute one bounded regular sync across Supreme Court + prioritized High Courts."""
    started_at = datetime.now(UTC)
    now_year = current_year or started_at.year
    deadline = time.monotonic() + max(1.0, max_runtime_minutes) * 60.0
    embedder = embedding_provider or build_provider()

    total_ingested = 0
    total_skipped = 0
    total_failed = 0
    stopped_reason: str | None = None
    sc_results: list[dict[str, Any]] = []
    hc_results: list[dict[str, Any]] = []

    def _check_guards() -> str | None:
        if time.monotonic() >= deadline:
            return "max_runtime_reached"
        storage = collect_db_storage_snapshot(session, db_disk_capacity_gb=db_disk_capacity_gb)
        headroom = storage.get("db_headroom_gb")
        if headroom is not None and float(headroom) < min_disk_headroom_gb:
            return "db_disk_headroom_low"
        return None

    stopped_reason = _check_guards()
    if stopped_reason is not None:
        _emit("corpus_s3_sync_halted_early", reason=stopped_reason)
        return {
            "started_at": started_at.isoformat(),
            "completed_at": datetime.now(UTC).isoformat(),
            "total_ingested": 0,
            "total_skipped": 0,
            "total_failed": 0,
            "stopped_reason": stopped_reason,
            "sc_results": [],
            "hc_results": [],
        }

    # Stage 1: Fresh Supreme Court English judgments (current_year, current_year - 1)
    # Cap Stage 1 both by newly inserted document count (`sc_limit`) and by at most
    # 30% (max 25 min) of total runtime so Stage 2 High Courts ALWAYS execute every run.
    if sc_limit > 0:
        sc_budget_seconds = min(25.0 * 60.0, max(60.0, max(1.0, max_runtime_minutes) * 60.0 * 0.30))
        sc_deadline = min(deadline, time.monotonic() + sc_budget_seconds)
        sc_remaining = sc_limit
        for yr in (now_year, now_year - 1):
            if sc_remaining <= 0 or time.monotonic() >= sc_deadline:
                break
            stopped_reason = _check_guards()
            if stopped_reason is not None:
                break
            workdir = Path(tempfile.mkdtemp(prefix=f"caseops_s3_sc_{yr}_"))
            try:
                summary = ingest_sc_from_s3(
                    session,
                    year=yr,
                    limit=sc_limit,
                    max_new_documents=sc_remaining,
                    deadline_monotonic=sc_deadline,
                    temp_root=workdir,
                    embedding_provider=embedder,
                    min_chars=min_chars,
                    language_suffixes=("EN",),
                )
                sc_remaining = max(0, sc_remaining - summary.inserted_documents)
                total_ingested += summary.inserted_documents
                total_skipped += summary.skipped_files
                total_failed += summary.failed_files
                sc_results.append(
                    {
                        "year": yr,
                        "ingested": summary.inserted_documents,
                        "skipped_existing": summary.skipped_files,
                        "failed": summary.failed_files,
                        "stopped_reason": summary.stop_reason,
                    }
                )
                _emit(
                    "corpus_s3_sc_year_done",
                    year=yr,
                    ingested=summary.inserted_documents,
                    skipped_existing=summary.skipped_files,
                    failed=summary.failed_files,
                    stopped_reason=summary.stop_reason,
                )
                if summary.stop_reason in STOP_THE_LINE_REASONS:
                    stopped_reason = summary.stop_reason
                    break
                if summary.stop_reason == "time_budget_reached":
                    break
            except Exception as exc:
                session.rollback()
                logger.warning("Supreme Court S3 sync failed for year=%s: %s", yr, exc)
                total_failed += 1
                sc_results.append({"year": yr, "error": str(exc)[:200]})
            finally:
                shutil.rmtree(workdir, ignore_errors=True)

    # Stage 2: Prioritized High Courts (stale -> thin -> rotating Tier-1 freshness)
    if stopped_reason is None and hc_courts_per_run > 0 and hc_limit_per_court > 0:
        coverage = collect_hc_coverage_snapshot(session)
        day_of_year = started_at.timetuple().tm_yday
        hc_plan = select_hc_sync_plan(
            coverage,
            current_year=now_year,
            max_courts=hc_courts_per_run,
            day_of_year=day_of_year,
        )
        _emit(
            "corpus_s3_hc_plan_selected",
            courts=[
                {
                    "court": t.catalog_key,
                    "existing_docs": t.existing_docs,
                    "latest_year": t.latest_year,
                    "years": list(t.years_to_sync),
                    "reason": t.priority_reason,
                }
                for t in hc_plan
            ],
        )
        for target in hc_plan:
            if stopped_reason is not None:
                break
            court_ingested = 0
            resolved_courts = resolve_hc_courts([target.catalog_key])
            for yr in target.years_to_sync:
                if court_ingested >= hc_limit_per_court:
                    break
                stopped_reason = _check_guards()
                if stopped_reason is not None:
                    break
                remaining = hc_limit_per_court - court_ingested
                workdir = Path(tempfile.mkdtemp(prefix=f"caseops_s3_hc_{target.catalog_key}_{yr}_"))
                try:
                    summary = ingest_hc_from_s3(
                        session,
                        year=yr,
                        hc_courts=resolved_courts,
                        limit=remaining,
                        batch_size=batch_size,
                        temp_root=workdir,
                        embedding_provider=embedder,
                        min_chars=min_chars,
                        bench_balanced=True,
                        skip_existing_before_limit=True,
                        deadline_monotonic=deadline,
                        min_disk_headroom_gb=min_disk_headroom_gb,
                        db_disk_capacity_gb=db_disk_capacity_gb,
                    )
                    court_ingested += summary.inserted_documents
                    total_ingested += summary.inserted_documents
                    total_skipped += summary.skipped_files
                    total_failed += summary.failed_files
                    hc_results.append(
                        {
                            "court": target.catalog_key,
                            "year": yr,
                            "reason": target.priority_reason,
                            "ingested": summary.inserted_documents,
                            "skipped_existing": summary.skipped_files,
                            "failed": summary.failed_files,
                            "stopped_reason": summary.stop_reason,
                        }
                    )
                    _emit(
                        "corpus_s3_hc_batch_done",
                        court=target.catalog_key,
                        year=yr,
                        ingested=summary.inserted_documents,
                        skipped_existing=summary.skipped_files,
                        stopped_reason=summary.stop_reason,
                    )
                    if summary.stop_reason in STOP_THE_LINE_REASONS:
                        stopped_reason = summary.stop_reason
                        break
                    if summary.stop_reason == "time_budget_reached":
                        stopped_reason = "max_runtime_reached"
                        break
                except Exception as exc:
                    session.rollback()
                    logger.warning(
                        "High Court S3 sync failed for court=%s year=%s: %s",
                        target.catalog_key,
                        yr,
                        exc,
                    )
                    total_failed += 1
                    hc_results.append(
                        {"court": target.catalog_key, "year": yr, "error": str(exc)[:200]}
                    )
                finally:
                    shutil.rmtree(workdir, ignore_errors=True)

    completed_at = datetime.now(UTC)
    if total_ingested > 0:
        try:
            session.rollback()
            session.add(
                AuthorityIngestionRun(
                    requested_by_membership_id=None,
                    source="aws-s3-regular-sync",
                    adapter_name="corpus-s3-regular-sync",
                    status=AuthorityIngestionStatus.COMPLETED,
                    summary=(
                        f"Regular S3 sync ingested {total_ingested} judgment(s) "
                        f"({len(sc_results)} SC batches, {len(hc_results)} HC batches)."
                    ),
                    imported_document_count=total_ingested,
                    started_at=started_at,
                    completed_at=completed_at,
                )
            )
            session.commit()
        except Exception as exc:
            session.rollback()
            logger.warning("Failed to record AuthorityIngestionRun for S3 sync: %s", exc)
        _invalidate_corpus_metrics_cache()
        if session.bind is not None and session.bind.dialect.name == "postgresql":
            try:
                session.execute(text("ANALYZE authority_documents"))
                session.commit()
            except Exception as exc:
                session.rollback()
                logger.warning("Post-S3 ANALYZE authority_documents skipped: %s", exc)

    report = {
        "started_at": started_at.isoformat(),
        "completed_at": completed_at.isoformat(),
        "total_ingested": total_ingested,
        "total_skipped": total_skipped,
        "total_failed": total_failed,
        "stopped_reason": stopped_reason,
        "sc_results": sc_results,
        "hc_results": hc_results,
    }
    _emit("corpus_s3_sync_complete", **report)
    return report


def main(argv: list[str] | None = None) -> int:
    configure_logging()
    parser = argparse.ArgumentParser(
        prog="caseops-sync-corpus-s3",
        description=(
            "Regular AWS Open Data S3 sync for Supreme Court and all 25 Indian High Courts."
        ),
    )
    parser.add_argument("--sc-limit", type=int, default=100)
    parser.add_argument("--hc-courts-per-run", type=int, default=8)
    parser.add_argument("--hc-limit-per-court", type=int, default=40)
    parser.add_argument("--min-chars", type=int, default=2500)
    parser.add_argument("--batch-size", type=int, default=15)
    parser.add_argument("--min-disk-headroom-gb", type=float, default=20.0)
    parser.add_argument("--db-disk-capacity-gb", type=float, default=200.0)
    parser.add_argument("--max-runtime-minutes", type=float, default=95.0)
    args = parser.parse_args(argv)

    session_factory = get_session_factory()
    with session_factory() as session:
        run_regular_s3_sync(
            session,
            sc_limit=max(0, args.sc_limit),
            hc_courts_per_run=max(0, args.hc_courts_per_run),
            hc_limit_per_court=max(0, args.hc_limit_per_court),
            min_chars=max(0, args.min_chars),
            batch_size=max(1, args.batch_size),
            min_disk_headroom_gb=float(args.min_disk_headroom_gb),
            db_disk_capacity_gb=float(args.db_disk_capacity_gb),
            max_runtime_minutes=float(args.max_runtime_minutes),
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
