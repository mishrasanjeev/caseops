"""Atomic Option 1 monthly INR budget guard for the judicial corpus pipeline.

Owner approval (Option 1 — Lean / Phase 1): CaseOps enforces a hard INR 10,000
(1,000,000 paise) monthly ceiling across paid judicial-corpus pipeline stages:

- ``voyage_embed``: default 350,000 paise (INR 3,500/month)
- ``stage_b_extract``: default 350,000 paise (INR 3,500/month)
- ``sarvam_ocr``: default 200,000 paise (INR 2,000/month)
- ``ecourtsindia_proactive``: default 0 paise (INR 0/month in Phase 1)

Every paid stage transport commits a conservative worst-case charge in its own
short-lived transaction BEFORE any external request is sent, locking the
month's rows in canonical stage order so concurrent workers cannot exceed
either the per-stage limit or the combined INR 10,000 monthly ceiling. Nothing
is refunded on timeout or malformed output, and automated test requests with
``paid_providers_blocked_for_request()`` are refused fail-closed.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta, timezone
from decimal import ROUND_CEILING, Decimal
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
from caseops_api.core.settings import get_settings
from caseops_api.db.models import CorpusPipelineSpendMonth
from caseops_api.db.session import get_session_factory
from caseops_api.services.ai_money_budget import AiMoneyBudgetError

_IST = timezone(timedelta(hours=5, minutes=30))

# Owner-approved Option 1 combined monthly ceiling across all paid corpus stages.
OPTION1_MONTHLY_CAP_MINOR = 1_000_000

CORPUS_STAGE_VOYAGE_EMBED = "voyage_embed"
CORPUS_STAGE_B_EXTRACT = "stage_b_extract"
CORPUS_STAGE_SARVAM_OCR = "sarvam_ocr"
CORPUS_STAGE_ECOURTSINDIA_PROACTIVE = "ecourtsindia_proactive"

CORPUS_PIPELINE_STAGES: tuple[str, ...] = (
    CORPUS_STAGE_ECOURTSINDIA_PROACTIVE,
    CORPUS_STAGE_SARVAM_OCR,
    CORPUS_STAGE_B_EXTRACT,
    CORPUS_STAGE_VOYAGE_EMBED,
)

# Conservative all-in INR per USD multiplier (consistent with gemini_spend_cap.py).
INR_PER_USD_ALL_IN = Decimal("110.0")
VOYAGE_USD_PER_MILLION_TOKENS = Decimal("0.18")
SARVAM_OCR_PAISE_PER_PAGE = 150  # INR 1.50/page conservative upper bound

_STAGE_B_USD_PER_MILLION: dict[str, tuple[Decimal, Decimal]] = {
    "gpt-5-nano": (Decimal("0.05"), Decimal("0.40")),
    "gpt-5-mini": (Decimal("0.25"), Decimal("2.00")),
    "gpt-5.4-nano": (Decimal("0.20"), Decimal("1.25")),
    "gpt-5.4-mini": (Decimal("0.75"), Decimal("4.50")),
    "gpt-5": (Decimal("1.25"), Decimal("10.00")),
    "gpt-5.1": (Decimal("2.00"), Decimal("10.00")),
    "gpt-5.4": (Decimal("2.50"), Decimal("15.00")),
    "gemini-3.5-flash-lite": (Decimal("0.30"), Decimal("2.50")),
    "gemini-3.8-flash": (Decimal("1.50"), Decimal("7.50")),
    "gemini-4-neon": (Decimal("3.75"), Decimal("15.00")),
}


class CorpusPipelineBudgetError(AiMoneyBudgetError):
    """A corpus pipeline stage cap or monthly INR ceiling refused transport."""


@dataclass(frozen=True, slots=True)
class CorpusSpendReservation:
    month: str
    stage: str
    reserved_minor: int
    units: int
    stage_admitted_minor: int
    stage_limit_minor: int
    month_total_admitted_minor: int
    month_total_limit_minor: int


def ist_month(now: datetime | None = None) -> str:
    moment = now or datetime.now(UTC)
    if moment.tzinfo is None:
        raise ValueError("ist_month requires a timezone-aware datetime.")
    return moment.astimezone(_IST).strftime("%Y-%m")


def configured_total_cap_minor() -> int:
    settings = get_settings()
    raw = int(getattr(settings, "corpus_pipeline_monthly_cap_minor", OPTION1_MONTHLY_CAP_MINOR))
    return max(0, min(raw, OPTION1_MONTHLY_CAP_MINOR))


def configured_stage_limits_minor() -> dict[str, int]:
    settings = get_settings()
    total_cap = configured_total_cap_minor()
    raw_limits = {
        CORPUS_STAGE_VOYAGE_EMBED: int(
            getattr(settings, "corpus_stage_cap_voyage_embed_minor", 350_000)
        ),
        CORPUS_STAGE_B_EXTRACT: int(
            getattr(settings, "corpus_stage_cap_stage_b_extract_minor", 350_000)
        ),
        CORPUS_STAGE_SARVAM_OCR: int(
            getattr(settings, "corpus_stage_cap_sarvam_ocr_minor", 200_000)
        ),
        CORPUS_STAGE_ECOURTSINDIA_PROACTIVE: int(
            getattr(settings, "corpus_stage_cap_ecourtsindia_proactive_minor", 0)
        ),
    }
    return {
        stage: max(0, min(limit, total_cap, OPTION1_MONTHLY_CAP_MINOR))
        for stage, limit in raw_limits.items()
    }


def estimate_voyage_embed_minor(*, token_count: int) -> int:
    if isinstance(token_count, bool) or not isinstance(token_count, int) or token_count < 0:
        raise CorpusPipelineBudgetError("Voyage embedding token count cannot be bounded.")
    if token_count == 0:
        return 1
    amount = (
        Decimal(token_count)
        * VOYAGE_USD_PER_MILLION_TOKENS
        * INR_PER_USD_ALL_IN
        * Decimal(100)
        / Decimal(1_000_000)
    ).to_integral_value(rounding=ROUND_CEILING)
    return max(1, int(amount))


def estimate_stage_b_minor(
    *, model: str, input_bytes: int, max_output_tokens: int
) -> int:
    rates = _STAGE_B_USD_PER_MILLION.get(model)
    if rates is None:
        raise CorpusPipelineBudgetError(
            f"Stage B pricing for model {model!r} is not reviewed. No external request was sent."
        )
    if (
        isinstance(input_bytes, bool)
        or not isinstance(input_bytes, int)
        or not 0 <= input_bytes <= 10_000_000
        or isinstance(max_output_tokens, bool)
        or not isinstance(max_output_tokens, int)
        or not 0 <= max_output_tokens <= 64_000
    ):
        raise CorpusPipelineBudgetError(
            "Stage B extraction cost cannot be bounded. No external request was sent."
        )
    input_rate, output_rate = rates
    # Conservative token ceiling: 1 token per 2 UTF-8 bytes for prose/JSON inputs.
    conservative_input_tokens = max(1, (input_bytes + 1) // 2)
    amount = (
        (
            Decimal(conservative_input_tokens) * input_rate
            + Decimal(max_output_tokens) * output_rate
        )
        * INR_PER_USD_ALL_IN
        * Decimal(100)
        / Decimal(1_000_000)
    ).to_integral_value(rounding=ROUND_CEILING)
    return max(1, int(amount))


def estimate_sarvam_ocr_minor(*, page_count: int) -> int:
    if (
        isinstance(page_count, bool)
        or not isinstance(page_count, int)
        or not 1 <= page_count <= 200
    ):
        raise CorpusPipelineBudgetError(
            "Sarvam OCR page count cannot be bounded. No external request was sent."
        )
    return page_count * SARVAM_OCR_PAISE_PER_PAGE


def reserve_corpus_stage_spend(
    *,
    stage: str,
    amount_minor: int,
    units: int = 1,
    now: datetime | None = None,
) -> CorpusSpendReservation:
    """Atomically reserve paise against both stage cap and combined monthly INR 10,000 cap."""
    if paid_providers_blocked_for_request():
        raise CorpusPipelineBudgetError(
            "Automated verification cannot call paid corpus pipeline providers."
        )
    if stage not in CORPUS_PIPELINE_STAGES:
        raise CorpusPipelineBudgetError(f"Unknown corpus pipeline stage: {stage!r}.")
    if (
        isinstance(amount_minor, bool)
        or not isinstance(amount_minor, int)
        or amount_minor <= 0
        or amount_minor > OPTION1_MONTHLY_CAP_MINOR
    ):
        raise CorpusPipelineBudgetError("Invalid corpus pipeline spend reservation amount.")
    if isinstance(units, bool) or not isinstance(units, int) or units < 0:
        raise CorpusPipelineBudgetError("Invalid corpus pipeline units count.")

    moment = now or datetime.now(UTC)
    month = ist_month(moment)
    total_cap = configured_total_cap_minor()
    stage_limits = configured_stage_limits_minor()
    configured_stage_cap = stage_limits[stage]

    if configured_stage_cap <= 0:
        raise CorpusPipelineBudgetError(
            f"Corpus pipeline stage '{stage}' has a zero monthly allowance under Option 1. "
            "No external request was sent."
        )

    try:
        with get_session_factory()() as session:
            dialect = session.get_bind().dialect.name
            if dialect not in {"postgresql", "sqlite"}:
                raise CorpusPipelineBudgetError(
                    "Corpus pipeline spend controls are unavailable for this database dialect."
                )
            for s_name in CORPUS_PIPELINE_STAGES:
                values = {
                    "month": month,
                    "stage": s_name,
                    "limit_minor": stage_limits[s_name],
                    "admitted_minor": 0,
                    "units_admitted": 0,
                    "created_at": moment,
                    "updated_at": moment,
                }
                stmt = (
                    postgresql_insert(CorpusPipelineSpendMonth).values(**values)
                    if dialect == "postgresql"
                    else sqlite_insert(CorpusPipelineSpendMonth).values(**values)
                )
                session.execute(stmt.on_conflict_do_nothing(index_elements=["month", "stage"]))

            rows = list(
                session.scalars(
                    select(CorpusPipelineSpendMonth)
                    .where(CorpusPipelineSpendMonth.month == month)
                    .order_by(CorpusPipelineSpendMonth.stage.asc())
                    .with_for_update()
                )
            )
            by_stage = {row.stage: row for row in rows}
            target = by_stage.get(stage)
            if target is None:
                raise CorpusPipelineBudgetError(
                    "Corpus pipeline spend row is unavailable. No external request was sent."
                )

            effective_stage_limit = min(target.limit_minor, configured_stage_cap)
            if (
                not 0 <= target.admitted_minor <= target.limit_minor
                or target.limit_minor > OPTION1_MONTHLY_CAP_MINOR
            ):
                raise CorpusPipelineBudgetError(
                    "Corpus pipeline spend ledger is inconsistent. No external request was sent."
                )
            if target.admitted_minor + amount_minor > effective_stage_limit:
                raise CorpusPipelineBudgetError(
                    f"Monthly allowance for corpus stage '{stage}' is exhausted "
                    f"({target.admitted_minor}/{effective_stage_limit} paise used in {month}). "
                    "No external request was sent."
                )

            month_total_before = sum(row.admitted_minor for row in rows)
            if month_total_before + amount_minor > total_cap:
                raise CorpusPipelineBudgetError(
                    f"Combined Option 1 monthly corpus budget ceiling reached "
                    f"({month_total_before}/{total_cap} paise used in {month}). "
                    "No external request was sent."
                )

            res = session.execute(
                update(CorpusPipelineSpendMonth)
                .where(
                    CorpusPipelineSpendMonth.month == month,
                    CorpusPipelineSpendMonth.stage == stage,
                    CorpusPipelineSpendMonth.admitted_minor == target.admitted_minor,
                    CorpusPipelineSpendMonth.admitted_minor
                    <= CorpusPipelineSpendMonth.limit_minor - amount_minor,
                )
                .values(
                    admitted_minor=CorpusPipelineSpendMonth.admitted_minor + amount_minor,
                    units_admitted=CorpusPipelineSpendMonth.units_admitted + units,
                    updated_at=moment,
                )
                .execution_options(synchronize_session=False)
            )
            if res.rowcount != 1:
                raise CorpusPipelineBudgetError(
                    f"Corpus pipeline spend for '{stage}' changed concurrently. "
                    "No external request was sent."
                )
            session.commit()
            return CorpusSpendReservation(
                month=month,
                stage=stage,
                reserved_minor=amount_minor,
                units=units,
                stage_admitted_minor=target.admitted_minor + amount_minor,
                stage_limit_minor=effective_stage_limit,
                month_total_admitted_minor=month_total_before + amount_minor,
                month_total_limit_minor=total_cap,
            )
    except CorpusPipelineBudgetError:
        raise
    except SQLAlchemyError as exc:
        raise CorpusPipelineBudgetError(
            "Corpus pipeline spend controls are temporarily unavailable. "
            "No external request was sent."
        ) from exc


def get_corpus_pipeline_budget_status(
    session: Session,
    *,
    month: str | None = None,
) -> dict[str, Any]:
    """Return read-only Option 1 monthly corpus pipeline spend breakdown."""
    target_month = month or ist_month()
    total_cap = configured_total_cap_minor()
    stage_limits = configured_stage_limits_minor()
    rows = list(
        session.scalars(
            select(CorpusPipelineSpendMonth)
            .where(CorpusPipelineSpendMonth.month == target_month)
            .order_by(CorpusPipelineSpendMonth.stage.asc())
        )
    )
    by_stage = {row.stage: row for row in rows}
    stages: list[dict[str, Any]] = []
    total_admitted = 0
    for s_name in sorted(CORPUS_PIPELINE_STAGES):
        row = by_stage.get(s_name)
        admitted = int(row.admitted_minor) if row is not None else 0
        limit = (
            min(int(row.limit_minor), stage_limits[s_name])
            if row is not None
            else stage_limits[s_name]
        )
        units = int(row.units_admitted) if row is not None else 0
        total_admitted += admitted
        stages.append(
            {
                "stage": s_name,
                "limit_minor": limit,
                "admitted_minor": admitted,
                "remaining_minor": max(0, limit - admitted),
                "units_admitted": units,
            }
        )
    return {
        "month": target_month,
        "currency": "INR",
        "monthly_ceiling_minor": total_cap,
        "total_admitted_minor": total_admitted,
        "total_remaining_minor": max(0, total_cap - total_admitted),
        "stages": stages,
    }


__all__ = [
    "CORPUS_PIPELINE_STAGES",
    "CORPUS_STAGE_B_EXTRACT",
    "CORPUS_STAGE_ECOURTSINDIA_PROACTIVE",
    "CORPUS_STAGE_SARVAM_OCR",
    "CORPUS_STAGE_VOYAGE_EMBED",
    "INR_PER_USD_ALL_IN",
    "OPTION1_MONTHLY_CAP_MINOR",
    "SARVAM_OCR_PAISE_PER_PAGE",
    "VOYAGE_USD_PER_MILLION_TOKENS",
    "CorpusPipelineBudgetError",
    "CorpusSpendReservation",
    "configured_stage_limits_minor",
    "configured_total_cap_minor",
    "estimate_sarvam_ocr_minor",
    "estimate_stage_b_minor",
    "estimate_voyage_embed_minor",
    "get_corpus_pipeline_budget_status",
    "ist_month",
    "reserve_corpus_stage_spend",
]
