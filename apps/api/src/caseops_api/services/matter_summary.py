"""Matter executive summary — AI-generated case overview (Sprint Q5).

Given a matter, produce a structured summary: overview, key facts,
timeline, legal issues, statutes cited.

Design choices:

- Uses ``generate_structured`` with OpenAI extraction model fallback (already wired in
  ``services.recommendations``) so a OpenAI recommendations model JSON malformation never
  502s this endpoint.
- Concatenates matter text from: matter title + description,
  attached-document text (first 4 k chars each, capped at 6 sources),
  hearings, and latest 3 draft versions. Skips any empty field.
- Returns a typed Pydantic model so the web can render stable tiles.
- Holds PRD §6.3 grounding rule: every statute / authority the
  summary cites must trace to a doc attached to the matter. No
  hallucinated precedents — we ask the model for only `sections_cited`
  (statutes) on the matter's own docs, not external citations.

EG-005 (2026-04-23) hardening:

- The structured summary is cached on the matter row
  (``Matter.executive_summary_json``). GET reads the cache; POST
  ``…/regenerate`` forces a refresh. DOCX / PDF exports reuse the
  cache too — no extra LLM spend on format conversion. Closes the
  4x-LLM-call cost on a single user session that opened the
  cockpit + exported both formats.
- Every LLM call writes a ``ModelRun`` audit row via
  ``generate_structured(on_model_run=...)``. Cached responses also
  link back to that ``ModelRun`` via
  ``Matter.executive_summary_model_run_id`` so spend traces from the
  summary tile back to the call that produced it.
"""
from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Any

from fastapi import HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    Draft,
    DraftVersion,
    Matter,
    MatterAttachment,
    MatterHearing,
    ModelRun,
)
from caseops_api.services.ai_money_budget import AiMoneyBudgetError
from caseops_api.services.llm import (
    LLMCallContext,
    LLMMessage,
    LLMProvider,
    LLMProviderError,
    build_provider,
    generate_structured,
)
from caseops_api.services.llm_http import (
    fallback_refusal_suffix,
    provider_failure_http_exception,
)
from caseops_api.services.matter_operational_guard import require_operational_matter
from caseops_api.services.matters import _get_matter_model
from caseops_api.services.session_context import SessionContext

logger = logging.getLogger(__name__)


# Cap per-doc input so a 500 KB attachment doesn't single-handedly
# saturate the prompt. 4 k chars is roughly 2 pages of reasoned text.
_MAX_ATTACHMENT_CHARS = 4000
_MAX_ATTACHMENTS = 6
_MAX_DRAFT_VERSIONS = 3


class MatterSummaryTimelineEvent(BaseModel):
    date: str | None = Field(
        default=None,
        description=(
            "ISO yyyy-mm-dd. None when a document references an event "
            "with no specific date."
        ),
    )
    label: str = Field(min_length=2, max_length=240)


class MatterExecutiveSummary(BaseModel):
    """Structured overview of a matter for the cockpit summary tile.

    Every field is optional in the sense that an empty matter might
    produce short / blank tiles — but the schema is fixed so the UI
    always knows the keys.
    """

    overview: str = Field(min_length=0, max_length=4000)
    key_facts: list[str] = Field(default_factory=list, max_length=20)
    timeline: list[MatterSummaryTimelineEvent] = Field(
        default_factory=list, max_length=30
    )
    legal_issues: list[str] = Field(default_factory=list, max_length=12)
    sections_cited: list[str] = Field(default_factory=list, max_length=25)
    generated_at: datetime




def _load_matter_context(session: Session, matter: Matter) -> str:
    """Concatenate everything the model needs to see for a given matter.

    Capped at each input type to keep the prompt bounded; we'd rather
    generate a tight summary on 25 k chars of the most signal than a
    lossy one on 200 k chars of the whole attachment library.
    """
    parts: list[str] = []
    parts.append("# Matter")
    parts.append(f"Title: {matter.title or ''}")
    if matter.matter_code:
        parts.append(f"Matter code: {matter.matter_code}")
    if matter.practice_area:
        parts.append(f"Practice area: {matter.practice_area}")
    if matter.forum_level:
        parts.append(f"Forum: {matter.forum_level}")
    if matter.court_name:
        parts.append(f"Court: {matter.court_name}")
    if matter.client_name:
        parts.append(f"Client: {matter.client_name}")
    if matter.opposing_party:
        parts.append(f"Opposing: {matter.opposing_party}")
    if matter.description:
        parts.append(f"\n## Description\n{matter.description}")

    # Attachments — most recent first, per-doc capped
    attachments = list(
        session.scalars(
            select(MatterAttachment)
            .where(MatterAttachment.matter_id == matter.id)
            .where(MatterAttachment.extracted_text.is_not(None))
            .order_by(MatterAttachment.created_at.desc())
            .limit(_MAX_ATTACHMENTS)
        )
    )
    if attachments:
        parts.append("\n## Attached documents")
        for a in attachments:
            text = (a.extracted_text or "").strip()[:_MAX_ATTACHMENT_CHARS]
            if not text:
                continue
            # MatterAttachment has neither display_name nor filename: any matter
            # with an indexed document raised AttributeError (500) here.
            parts.append(f"\n### {a.original_filename}")
            parts.append(text)

    # Hearings — chronological
    hearings = list(
        session.scalars(
            select(MatterHearing)
            .where(MatterHearing.matter_id == matter.id)
            .order_by(MatterHearing.hearing_on.asc().nulls_last())
        )
    )
    if hearings:
        parts.append("\n## Hearings")
        for h in hearings:
            dt = h.hearing_on.isoformat() if h.hearing_on else "(undated)"
            purpose = h.purpose or "(no purpose set)"
            # h.status is a plain string (SQLAlchemy column), not an enum
            # instance — historical bug was reaching for ``.value``.
            status_str = h.status or "scheduled"
            parts.append(f"- {dt} | {status_str} | {purpose}")

    # Latest draft versions across all drafts on the matter
    draft_versions = list(
        session.execute(
            select(DraftVersion, Draft)
            .join(Draft, Draft.id == DraftVersion.draft_id)
            .where(Draft.matter_id == matter.id)
            .order_by(DraftVersion.created_at.desc())
            .limit(_MAX_DRAFT_VERSIONS)
        ).all()
    )
    if draft_versions:
        parts.append("\n## Latest drafts")
        for ver, drft in draft_versions:
            parts.append(f"\n### {drft.title or drft.draft_type or 'Draft'}")
            body = (ver.body or "").strip()[:_MAX_ATTACHMENT_CHARS]
            parts.append(body)

    return "\n".join(parts)


_SYSTEM_PROMPT = (
    "You are an Indian litigation assistant. Given the matter dossier "
    "below, return ONLY valid JSON matching this shape:\n"
    "{\n"
    '  "overview": str,              # 2-4 sentences, plain prose\n'
    '  "key_facts": [str, ...],       # 3-10 short bullets, each <= 200 chars\n'
    '  "timeline": [{"date": "yyyy-mm-dd" | null, "label": str}, ...],  # <= 20 entries\n'
    '  "legal_issues": [str, ...],    # 2-6 short bullets, each <= 160 chars\n'
    '  "sections_cited": [str, ...]  # exact statute tokens as they'
    " appear in the dossier, <= 15 entries\n"
    "}\n\n"
    "Hard rules:\n"
    "- Facts, dates, names come ONLY from the dossier. If the dossier "
    "is silent, use `[____]` placeholders or leave the field empty.\n"
    "- Do NOT invent authorities, parties, or citations.\n"
    "- `sections_cited` MUST quote the statute string as it appears in "
    "the dossier — do not rephrase. BNSS vs BNS matters: section 483 "
    "of BNSS (bail) is distinct from section 483 of BNS (kidnap).\n"
    "- Output a single JSON object. No preamble, no code fences."
)


class _LLMSummary(BaseModel):
    """LLM output schema. Mirrors MatterExecutiveSummary minus
    generated_at which we stamp server-side."""

    overview: str = Field(default="", max_length=4000)
    key_facts: list[str] = Field(default_factory=list, max_length=20)
    timeline: list[MatterSummaryTimelineEvent] = Field(
        default_factory=list, max_length=30
    )
    legal_issues: list[str] = Field(default_factory=list, max_length=12)
    sections_cited: list[str] = Field(default_factory=list, max_length=25)


def generate_matter_summary(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    provider: LLMProvider | None = None,
    force_refresh: bool = False,
) -> MatterExecutiveSummary:
    """Produce an executive summary for a matter.

    EG-005 (2026-04-23): unless ``force_refresh=True``, this returns
    the cached summary from ``Matter.executive_summary_json`` when one
    is present. The POST ``…/regenerate`` route passes
    ``force_refresh=True`` to invalidate; GET / DOCX / PDF routes use
    the cache. Uses OpenAI extraction model by default for cost + JSON reliability. The
    caller's matter must be tenant-scoped — ``_get_matter_model``
    raises 404 when the matter does not belong to the caller's
    company.
    """
    matter = _get_matter_model(session, context=context, matter_id=matter_id)

    # Cache hit short-circuit. We trust any cached payload regardless
    # of age — invalidation is explicit (POST regenerate). A future
    # revision can add a TTL or matter-mutation hook; for now an
    # explicit refresh button is the user contract.
    if not force_refresh and matter.executive_summary_json is not None:
        cached = _summary_from_cache_payload(matter.executive_summary_json)
        if cached is not None:
            return cached

    # A cached summary is a read-only historical view and remains available
    # after disposal. A cache miss or explicit regeneration creates new AI,
    # billing, audit, and cache state, so it must fail before provider spend
    # when the matter is already terminal. Do not hold a row lock across the
    # provider call; the second guard below closes the concurrent-disposal
    # window immediately before generate_structured can persist usage state.
    matter = require_operational_matter(
        session,
        matter=matter,
        operation="generate a matter summary",
        lock_for_write=False,
    )

    dossier = _load_matter_context(session, matter)
    messages = [
        LLMMessage(role="system", content=_SYSTEM_PROMPT),
        LLMMessage(role="user", content=dossier),
    ]
    llm = provider or build_provider(purpose="metadata_extract")

    call_ctx = LLMCallContext(
        tenant_id=context.company.id,
        matter_id=matter.id,
        actor_membership_id=context.membership.id,
        purpose="matter_summary",
    )

    # ``generate_structured`` invokes this after the provider returns and
    # before its billing write. Refresh-and-lock the Matter at that boundary:
    # disposal either wins and this whole unit of work rolls back, or summary
    # persistence wins while holding the parent lock. The callback itself must
    # not write; the response still needs schema validation first.
    final_guard_succeeded = False
    final_guard_errors: list[Exception] = []

    def _on_model_run(completion, _ctx, _msgs) -> None:
        nonlocal final_guard_succeeded, matter
        try:
            matter = require_operational_matter(
                session,
                matter=matter,
                operation="generate a matter summary",
            )
        except Exception as exc:  # re-raised after generate_structured unwinds
            final_guard_errors.append(exc)
            return
        final_guard_succeeded = True

    def _call(p: LLMProvider) -> Any:
        try:
            result = generate_structured(
                p,
                session=session,
                schema=_LLMSummary,
                messages=messages,
                context=call_ctx,
                temperature=0.0,
                max_tokens=4096,
                on_model_run=_on_model_run,
            )
        finally:
            if final_guard_errors:
                # generate_structured deliberately isolates callback failures;
                # undo any later usage debit before surfacing the guard error.
                session.rollback()
                raise final_guard_errors[0]
        if not final_guard_succeeded:
            session.rollback()
            raise RuntimeError("Matter summary persistence guard did not run.")
        return result

    # 2026-04-30: gpt-5.1-only path. Single primary call → 502 on
    # failure. LLMProviderError is the parent of quota / format /
    # transient blips.
    try:
        parsed, completion = _call(llm)
    except LLMProviderError as exc:
        logger.warning(
            "matter summary: primary %s failed (%s): %s",
            getattr(llm, "model", "<unknown>"),
            type(exc).__name__,
            exc,
        )
        if isinstance(exc, AiMoneyBudgetError):
            raise provider_failure_http_exception(noun="matter summary", exc=exc) from exc
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=(
                f"Could not generate matter summary: {type(exc).__name__}: {exc}. "
                "Please retry in a minute." + fallback_refusal_suffix(exc)
            ),
        ) from exc

    summary = MatterExecutiveSummary(
        overview=parsed.overview,
        key_facts=parsed.key_facts,
        timeline=parsed.timeline,
        legal_issues=parsed.legal_issues,
        sections_cited=parsed.sections_cited,
        generated_at=datetime.now(UTC),
    )

    model_run = ModelRun(
        company_id=context.company.id,
        matter_id=matter.id,
        actor_membership_id=context.membership.id,
        purpose="matter_summary",
        provider=completion.provider,
        model=completion.model,
        prompt_tokens=completion.prompt_tokens,
        completion_tokens=completion.completion_tokens,
        latency_ms=completion.latency_ms,
        status="ok",
    )
    session.add(model_run)
    session.flush()

    # EG-005: persist to cache so subsequent GET / DOCX / PDF calls
    # skip the LLM. The cache columns + FK to model_runs are added by
    # alembic 20260423_0001_matter_summary_cache. Explicit commit
    # because the FastAPI ``DbSession`` dependency does not auto-commit
    # on success — the same pattern services.drafting +
    # services.recommendations use after writing their ModelRun rows.
    matter.executive_summary_json = _summary_to_cache_payload(summary)
    matter.executive_summary_generated_at = summary.generated_at
    matter.executive_summary_model_run_id = model_run.id
    session.flush()
    session.commit()

    return summary


def _summary_to_cache_payload(summary: MatterExecutiveSummary) -> dict:
    """Serialise the typed summary to a JSON-safe dict for storage in
    ``Matter.executive_summary_json``. ``model_dump(mode='json')``
    handles datetime + nested timeline events without us hand-rolling
    the conversion."""
    return summary.model_dump(mode="json")


def _summary_from_cache_payload(payload: Any) -> MatterExecutiveSummary | None:
    """Inverse of ``_summary_to_cache_payload``. Returns ``None`` if
    the payload is missing the schema-required ``generated_at`` field
    so a half-written cache entry can't blow up the GET endpoint."""
    if not isinstance(payload, dict):
        return None
    try:
        return MatterExecutiveSummary.model_validate(payload)
    except Exception:  # noqa: BLE001
        # A schema mismatch (older cached version, e.g.) means the
        # cache is unusable — fall back to recomputing rather than
        # raising at the user. The recompute path will overwrite the
        # bad payload.
        logger.warning(
            "matter summary: cached payload failed schema validation; recomputing"
        )
        return None


__all__ = [
    "MatterExecutiveSummary",
    "MatterSummaryTimelineEvent",
    "generate_matter_summary",
]
