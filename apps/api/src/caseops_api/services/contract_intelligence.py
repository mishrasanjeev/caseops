"""LLM-backed contract intelligence (Sprint 5 BG-011).

Three capabilities, one module, shared provider plumbing:

- ``extract_clauses``     — OpenAI extraction model reads the contract text and writes
  ``ContractClause`` rows (clause type, title, quoted text, risk level).
- ``extract_obligations`` — OpenAI extraction model walks the same text and writes
  ``ContractObligation`` rows (title, description, due date if present,
  priority).
- ``compare_playbook``    — OpenAI recommendations model compares the extracted clauses
  against the contract's playbook rules (seeded from
  ``DEFAULT_INDIAN_COMMERCIAL_PLAYBOOK`` on first use) and returns
  structured findings. Ephemeral — caller can persist as clauses /
  obligations / notes if desired.

Clause and obligation extraction replace previous generated rows with recorded
provenance. Obligations with an owner or recorded progress remain in place.
Playbook comparison returns ephemeral findings with durable model/usage evidence.

Also shipped: ``install_default_playbook_rules`` one-shot that seeds
the 15-rule default Indian commercial playbook onto a contract's
``ContractPlaybookRule`` rows. Firm admins can edit after.
"""
from __future__ import annotations

import hashlib
import json
import logging
import time
from dataclasses import dataclass
from datetime import date, datetime
from typing import Literal

from fastapi import HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import and_, delete, or_, select
from sqlalchemy.orm import Session

from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    Contract,
    ContractClause,
    ContractClauseRiskLevel,
    ContractObligation,
    ContractObligationPriority,
    ContractObligationStatus,
    ContractPlaybookRule,
    ModelRun,
)
from caseops_api.schemas.contracts import (
    ContractObligationTitle,
    PartyClauseAmbiguousItem,
    PartyClauseExtractionRequest,
    PartyClauseExtractionResponse,
    PartyClauseItem,
    PartyClauseSourceEvidence,
)
from caseops_api.services.ai_money_budget import AiMoneyBudgetError
from caseops_api.services.audit import record_from_context
from caseops_api.services.contract_ai_phase import current_contract_ai_phase
from caseops_api.services.llm import (
    PURPOSE_METADATA_EXTRACT,
    PURPOSE_RECOMMENDATIONS,
    LLMCallContext,
    LLMMessage,
    LLMProviderError,
    LLMQuotaExhaustedError,
    build_provider,
    generate_structured,
)
from caseops_api.services.llm_http import (
    fallback_refusal_suffix,
    provider_failure_http_exception,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today

logger = logging.getLogger(__name__)


def _contract_provider(session: Session, *, purpose: str):
    phase = current_contract_ai_phase(session)
    if phase is not None:
        phase.release_for_provider_factory()
    elif (
        get_settings().llm_provider not in {"mock", "noop", "off"}
        and not paid_providers_blocked_for_request()
    ):
        raise HTTPException(
            409, detail="Use the authenticated contract workflow for model generation.",
        )
    return build_provider(purpose=purpose)


def _prompt_hash(messages: list[LLMMessage]) -> str:
    return hashlib.sha256(
        json.dumps(
            [{"role": m.role, "content": m.content} for m in messages],
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode("utf-8")
    ).hexdigest()


def _write_model_run(
    session: Session,
    *,
    completion,
    context: LLMCallContext,
    messages: list[LLMMessage],
    run_status: str = "ok",
) -> ModelRun:
    run = ModelRun(
        company_id=context.tenant_id,
        matter_id=context.matter_id,
        actor_membership_id=context.actor_membership_id,
        purpose=context.purpose,
        provider=completion.provider,
        model=completion.model,
        prompt_hash=_prompt_hash(messages),
        prompt_tokens=completion.prompt_tokens,
        completion_tokens=completion.completion_tokens,
        latency_ms=completion.latency_ms,
        status=run_status,
        error="usage_estimated" if (
            isinstance(getattr(completion, "raw", None), dict)
            and completion.raw.get("usage_estimated") is True
        ) else None,
    )
    session.add(run)
    session.flush()
    return run


def _structured_with_retry(
    provider,
    *,
    schema,
    messages,
    context,
    temperature: float,
    max_tokens: int,
    session,
    feature: str,
):
    """Run generate_structured; retry once on transient provider failure
    (503, timeout, malformed JSON) before surfacing 422. 2026-04-30: the
    cross-provider OpenAI cutover was removed — gpt-5.1 is now the only
    primary, so a "fallback to OpenAI" is the same provider we're
    already calling. One same-model retry covers the transient-blip
    case without doubling tokens on the happy path.
    """
    phase = current_contract_ai_phase(session)
    if phase is None and session is not None and provider.name != "mock":
        raise HTTPException(
            409, detail="Use the authenticated contract workflow for model generation.",
        )

    def _call(p):
        if phase is not None:
            phase.before_attempt()

        def account(completion):
            run = _write_model_run(
                session, completion=completion, context=context, messages=messages,
                run_status="output_pending",
            )
            phase.pending_model_run_id = run.id
            phase.pending_model_run_ids.append(run.id)
            session.commit()

        payload, completion = generate_structured(
            p, schema=schema, messages=messages, context=context,
            temperature=temperature, max_tokens=max_tokens, session=session,
            release_session_before_provider=phase is not None,
            on_completion_accounted=account if phase is not None else None,
        )
        if phase is not None:
            # Reauthorize the model that actually produced the output.
            phase.finalize(purpose=context.purpose, model=completion.model)
            run = session.get(ModelRun, phase.pending_model_run_id)
            run.status = "ok"
        else:
            _write_model_run(
                session, completion=completion, context=context, messages=messages,
            )
        return payload, completion
    try:
        return _call(provider)
    except (AiMoneyBudgetError, LLMQuotaExhaustedError) as exc:
        raise provider_failure_http_exception(
            noun="contract intelligence result",
            exc=exc,
        ) from exc
    except LLMProviderError as exc:
        if phase is not None:
            phase.reject_pending_runs()
        from caseops_api.core.request_context import request_fallback_deadline

        deadline = request_fallback_deadline()
        if deadline is not None and (deadline - time.perf_counter()) < 15.0:
            raise provider_failure_http_exception(
                noun="contract intelligence result",
                exc=exc,
            ) from exc
        logger.warning(
            "%s: provider failed (%s: %s); retrying once",
            feature, type(exc).__name__, exc,
        )
        try:
            return _call(provider)
        except (AiMoneyBudgetError, LLMQuotaExhaustedError) as retry_exc:
            raise provider_failure_http_exception(
                noun="contract intelligence result",
                exc=retry_exc,
            ) from retry_exc
        except LLMProviderError as retry_exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=(
                    f"Could not {feature}: {type(retry_exc).__name__}: {retry_exc}. "
                    "Please retry in a minute, or contact support if this persists."
                    + fallback_refusal_suffix(retry_exc)
                ),
            ) from retry_exc


# ---------------------------------------------------------------------------
# Default Indian commercial playbook (Option B — author a reasonable default
# so tenants get meaningful playbook comparison on day one; editable via the
# existing ContractPlaybookRule mutation endpoints).
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class DefaultPlaybookRule:
    rule_name: str
    clause_type: str
    severity: str  # ContractPlaybookSeverity value
    expected_position: str
    keyword_pattern: str | None = None


DEFAULT_INDIAN_COMMERCIAL_PLAYBOOK: list[DefaultPlaybookRule] = [
    DefaultPlaybookRule(
        rule_name="Liability cap — 12 months of fees",
        clause_type="limitation_of_liability",
        severity="high",
        expected_position=(
            "Aggregate liability under the agreement must be capped at the "
            "fees paid by the client in the 12 months preceding the claim. "
            "Unlimited liability is only acceptable for: breach of "
            "confidentiality, breach of data-protection obligations, "
            "willful misconduct, gross negligence, and IP infringement."
        ),
        keyword_pattern="liability|limitation",
    ),
    DefaultPlaybookRule(
        rule_name="Indemnity — IP, confidentiality, data only",
        clause_type="indemnity",
        severity="high",
        expected_position=(
            "Indemnification obligations should be limited to third-party "
            "claims arising from IP infringement, breach of confidentiality, "
            "or data-protection violations. Broad 'any loss arising out of "
            "the agreement' indemnities are rejected."
        ),
        keyword_pattern="indemnif|hold harmless",
    ),
    DefaultPlaybookRule(
        rule_name="Governing law — Indian law, Delhi courts",
        clause_type="governing_law",
        severity="medium",
        expected_position=(
            "The agreement shall be governed by the laws of India. Courts "
            "at New Delhi shall have exclusive jurisdiction over disputes "
            "not covered by the arbitration clause."
        ),
        keyword_pattern="governing law|jurisdiction",
    ),
    DefaultPlaybookRule(
        rule_name="Arbitration — MCIA, Mumbai, 3 arbitrators",
        clause_type="arbitration",
        severity="high",
        expected_position=(
            "Disputes shall be referred to arbitration under the MCIA "
            "Arbitration Rules. Seat and venue: Mumbai. Three arbitrators; "
            "one appointed by each party and the chair by the MCIA. "
            "Language: English. Emergency-arbitrator relief available. "
            "SIAC Mumbai is acceptable; foreign seats (SIAC Singapore, "
            "LCIA) are acceptable only if the counterparty is foreign."
        ),
        keyword_pattern="arbitration|MCIA|SIAC|LCIA",
    ),
    DefaultPlaybookRule(
        rule_name="Term + renewal — 2 years, auto-renew with 60-day opt-out",
        clause_type="term_and_renewal",
        severity="medium",
        expected_position=(
            "Initial term of 24 months. Automatic renewal for successive "
            "12-month terms unless either party gives at least 60 days' "
            "written notice of non-renewal before the then-current term "
            "expires."
        ),
        keyword_pattern="term|renewal|auto.?renew",
    ),
    DefaultPlaybookRule(
        rule_name="Termination for convenience — 60 days' notice",
        clause_type="termination",
        severity="medium",
        expected_position=(
            "Either party may terminate for convenience with 60 days' prior "
            "written notice. Termination for material breach requires a "
            "30-day cure period. Termination for insolvency / winding-up is "
            "immediate."
        ),
        keyword_pattern="terminat",
    ),
    DefaultPlaybookRule(
        rule_name="Payment terms — net 30, 2% monthly late fee",
        clause_type="payment",
        severity="medium",
        expected_position=(
            "Invoices are payable within 30 days of issue. Interest on late "
            "payments: 2% per month (24% p.a.) or the maximum permitted by "
            "Indian law, whichever is lower. GST billed separately at the "
            "prevailing rate."
        ),
        keyword_pattern="payment|invoice|net.?\\d",
    ),
    DefaultPlaybookRule(
        rule_name="Confidentiality — 3 years post-term, standard carve-outs",
        clause_type="confidentiality",
        severity="high",
        expected_position=(
            "Confidentiality obligations survive termination for 3 years. "
            "Carve-outs: information already public, independently "
            "developed, received from a third party without NDA, or "
            "required by law or a regulator (with prompt notice where "
            "permitted)."
        ),
        keyword_pattern="confidential",
    ),
    DefaultPlaybookRule(
        rule_name="IP ownership — work product vests on full payment",
        clause_type="intellectual_property",
        severity="high",
        expected_position=(
            "All IP in deliverables created specifically for the client "
            "vests in the client on receipt of full payment. Pre-existing "
            "IP remains with the creating party with a perpetual, "
            "royalty-free licence to the other party for use within the "
            "deliverables. No assignment of background IP."
        ),
        keyword_pattern="intellectual property|IP|work product",
    ),
    DefaultPlaybookRule(
        rule_name="Data protection — DPDP Act 2023 compliant, 72h breach notice",
        clause_type="data_protection",
        severity="high",
        expected_position=(
            "Processing of personal data shall comply with the Digital "
            "Personal Data Protection Act, 2023 and any rules thereunder. "
            "Data-processing addendum required where the party acts as a "
            "processor. Security incident notice within 72 hours of "
            "discovery. Data-transfer restrictions per DPDP rules."
        ),
        keyword_pattern="data protection|DPDP|personal data",
    ),
    DefaultPlaybookRule(
        rule_name="Force majeure — standard Indian pattern",
        clause_type="force_majeure",
        severity="low",
        expected_position=(
            "Standard force majeure: acts of God, war, terrorism, "
            "government actions, epidemics, strikes beyond the party's "
            "control. Excused performance for the duration of the event. "
            "Termination right after 90 days of continuous force majeure."
        ),
        keyword_pattern="force majeure",
    ),
    DefaultPlaybookRule(
        rule_name="Subcontracting — prior written consent",
        clause_type="subcontracting",
        severity="medium",
        expected_position=(
            "No subcontracting of material obligations without the other "
            "party's prior written consent (not unreasonably withheld). "
            "Principal remains responsible for the subcontractor's acts "
            "and omissions."
        ),
        keyword_pattern="subcontract|assign",
    ),
    DefaultPlaybookRule(
        rule_name="Non-solicit — 12 months post-term",
        clause_type="non_solicit",
        severity="low",
        expected_position=(
            "Neither party shall solicit for employment the other party's "
            "personnel who were engaged on the matter during the term or "
            "for 12 months post-termination. General advertising and "
            "self-initiated applications are carved out."
        ),
        keyword_pattern="non.?solicit|hire away",
    ),
    DefaultPlaybookRule(
        rule_name="Warranties — minimum set, no blanket exclusion",
        clause_type="warranties",
        severity="medium",
        expected_position=(
            "Minimum warranties: (a) authority to enter the agreement, "
            "(b) services will be performed with reasonable skill and "
            "care consistent with industry standards, (c) deliverables "
            "will not knowingly infringe third-party IP. Warranty period "
            "for deliverables: 90 days. Broad 'AS IS' blanket exclusions "
            "are rejected."
        ),
        keyword_pattern="warrant|as is",
    ),
    DefaultPlaybookRule(
        rule_name="Notices — email + registered post, INR addressable",
        clause_type="notices",
        severity="low",
        expected_position=(
            "Notices effective on the earlier of: (a) delivery by "
            "registered post or courier with acknowledgment, or "
            "(b) receipt confirmation of an email sent to the "
            "designated notice address. Addresses listed in the contract; "
            "updates effective on 7 days' prior notice."
        ),
        keyword_pattern="notice",
    ),
]


def install_default_playbook_rules(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    replace_existing_default: bool = True,
) -> list[ContractPlaybookRule]:
    """Seed the default Indian-commercial playbook onto ``contract_id``.

    Playbook rules in the schema are per-contract (not firm-wide), so a
    one-shot install is how a firm bootstraps their expected positions.
    Rerunning is safe: rules previously installed by this function are
    marked in ``rule_name`` with a trailing ``(default)`` marker and
    removed on re-install when ``replace_existing_default`` is True.
    User-authored rules are untouched.
    """
    contract = _load_contract(session, context=context, contract_id=contract_id)
    if replace_existing_default:
        session.execute(
            delete(ContractPlaybookRule)
            .where(ContractPlaybookRule.contract_id == contract.id)
            .where(ContractPlaybookRule.rule_name.endswith(" (default)"))
        )
    created: list[ContractPlaybookRule] = []
    membership_id = context.membership.id if context.membership else None
    for rule in DEFAULT_INDIAN_COMMERCIAL_PLAYBOOK:
        row = ContractPlaybookRule(
            contract_id=contract.id,
            created_by_membership_id=membership_id,
            rule_name=f"{rule.rule_name} (default)",
            clause_type=rule.clause_type,
            expected_position=rule.expected_position,
            severity=rule.severity,
            keyword_pattern=rule.keyword_pattern,
        )
        session.add(row)
        created.append(row)
    session.flush()
    return created


# ---------------------------------------------------------------------------
# Clause extraction (OpenAI extraction model, structured output)
# ---------------------------------------------------------------------------


_CLAUSE_TYPE_VOCABULARY = [
    "limitation_of_liability",
    "indemnity",
    "governing_law",
    "arbitration",
    "term_and_renewal",
    "termination",
    "payment",
    "confidentiality",
    "intellectual_property",
    "data_protection",
    "force_majeure",
    "subcontracting",
    "non_solicit",
    "warranties",
    "notices",
    "other",
]


class _ExtractedClause(BaseModel):
    model_config = ConfigDict(extra="forbid")

    clause_type: Literal[
        "limitation_of_liability",
        "indemnity",
        "governing_law",
        "arbitration",
        "term_and_renewal",
        "termination",
        "payment",
        "confidentiality",
        "intellectual_property",
        "data_protection",
        "force_majeure",
        "subcontracting",
        "non_solicit",
        "warranties",
        "notices",
        "other",
    ]
    title: str = Field(min_length=2, max_length=512)
    clause_text: str = Field(min_length=10, max_length=8000)
    risk_level: Literal["low", "medium", "high"] = "medium"
    rationale: str = Field(default="", max_length=1500)


class _ClauseExtractionPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    clauses: list[_ExtractedClause] = Field(default_factory=list, max_length=60)


@dataclass
class ClauseExtractionSummary:
    contract_id: str
    inserted: int
    removed: int
    provider: str
    model: str


def extract_clauses(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
) -> ClauseExtractionSummary:
    """Run clause extraction on the contract's attached text + write rows.

    Replace only rows created by the provenance-aware extractor.
    """
    contract = _load_contract(session, context=context, contract_id=contract_id)
    text = _collect_contract_text(contract)
    if not text.strip():
        raise ValueError(
            "Contract has no extracted attachment text — upload a readable "
            "PDF or DOCX first.",
        )

    messages = _clause_extraction_messages(text)
    call_context = LLMCallContext(
        purpose=PURPOSE_METADATA_EXTRACT,
        tenant_id=context.company.id,
        matter_id=None,
        actor_membership_id=context.membership.id if context.membership else None,
    )
    provider = _contract_provider(session, purpose=PURPOSE_METADATA_EXTRACT)
    payload, completion = _structured_with_retry(
        provider,
        schema=_ClauseExtractionPayload,
        messages=messages,
        context=call_context,
        temperature=0.0,
        # A full MSA can carry 20-30 clauses × ~200 output tokens each;
        # the default 2K ceiling truncates the JSON mid-array and
        # generate_structured rejects the malformed payload. 8K is
        # comfortable headroom for the hard 30-clause cap we set in
        # the prompt.
        max_tokens=8192,
        session=session,
        feature="extract clauses",
    )

    removed = session.execute(
        delete(ContractClause)
        .where(ContractClause.contract_id == contract.id)
        .where(ContractClause.extracted_by_ai.is_(True))
    ).rowcount or 0

    risk_enum = {
        "low": ContractClauseRiskLevel.LOW,
        "medium": ContractClauseRiskLevel.MEDIUM,
        "high": ContractClauseRiskLevel.HIGH,
    }
    membership_id = context.membership.id if context.membership else None
    inserted = 0
    for clause in payload.clauses:
        row = ContractClause(
            contract_id=contract.id,
            created_by_membership_id=membership_id,
            title=clause.title.strip()[:255],
            clause_type=clause.clause_type,
            clause_text=clause.clause_text.strip()[:4000],
            risk_level=risk_enum.get(clause.risk_level, ContractClauseRiskLevel.MEDIUM),
            notes=f"AI extraction: {clause.rationale}"[:4000]
            if clause.rationale else "AI extraction",
            extracted_by_ai=True,
        )
        session.add(row)
        inserted += 1
    session.flush()

    return ClauseExtractionSummary(
        contract_id=contract.id,
        inserted=inserted,
        removed=int(removed),
        provider=completion.provider,
        model=completion.model,
    )


def _clause_extraction_messages(text: str) -> list[LLMMessage]:
    system = (
        "You extract legal clauses from commercial contracts drafted under "
        "Indian law. Output strictly valid JSON matching the schema. "
        "For each identifiable clause, emit: clause_type (one of the "
        f"enum values: {', '.join(_CLAUSE_TYPE_VOCABULARY)}), a short "
        "title (<= 80 chars), the clause_text (verbatim or lightly "
        "normalised — no paraphrase, no fabrication), a risk_level "
        "(low/medium/high) from the *client-side* view, and a short "
        "rationale (<= 120 chars) that explains the risk assessment. "
        "Do not invent clauses. If no matching clause exists, omit it."
    )
    user = (
        "Extract clauses from the following contract text. Return at most "
        "30 clauses. Prefer grouping repeated language into a single "
        "clause row with a rationale that notes the repetition.\n\n"
        "=== CONTRACT TEXT ===\n"
        f"{_truncate(text, 30000)}\n"
        "=== END ===\n\n"
        "Return JSON: { \"clauses\": [ { clause_type, title, clause_text, "
        "risk_level, rationale } ] }"
    )
    return [
        LLMMessage(role="system", content=system),
        LLMMessage(role="user", content=user),
    ]


# ---------------------------------------------------------------------------
# Obligation extraction (OpenAI extraction model, structured output)
# ---------------------------------------------------------------------------


class _ExtractedObligation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: ContractObligationTitle
    description: str = Field(default="", max_length=2000)
    due_on_iso: str | None = Field(
        default=None,
        description="YYYY-MM-DD if an explicit date applies; else null.",
    )
    priority: Literal["low", "medium", "high"] = "medium"


class _ObligationExtractionPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    obligations: list[_ExtractedObligation] = Field(default_factory=list, max_length=40)


@dataclass
class ObligationExtractionSummary:
    contract_id: str
    inserted: int
    removed: int
    provider: str
    model: str


def extract_obligations(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
) -> ObligationExtractionSummary:
    """Auto-extract payment milestones, notice periods, renewal dates."""
    contract = _load_contract(session, context=context, contract_id=contract_id)
    text = _collect_contract_text(contract)
    if not text.strip():
        raise ValueError(
            "Contract has no extracted attachment text — upload a readable "
            "PDF or DOCX first.",
        )

    messages = _obligation_extraction_messages(
        text, contract, today=company_today(context.company)
    )
    call_context = LLMCallContext(
        purpose=PURPOSE_METADATA_EXTRACT,
        tenant_id=context.company.id,
        matter_id=None,
        actor_membership_id=context.membership.id if context.membership else None,
    )
    provider = _contract_provider(session, purpose=PURPOSE_METADATA_EXTRACT)
    payload, completion = _structured_with_retry(
        provider,
        schema=_ObligationExtractionPayload,
        messages=messages,
        context=call_context,
        temperature=0.0,
        max_tokens=8192,
        session=session,
        feature="extract obligations",
    )

    generated_scope = and_(
        ContractObligation.contract_id == contract.id,
        ContractObligation.extracted_by_ai.is_(True),
    )
    owner_replaceable = (
        or_(
            ContractObligation.owner_membership_id.is_(None),
            ContractObligation.owner_membership_id == contract.owner_membership_id,
        )
        if contract.owner_membership_id is not None
        else ContractObligation.owner_membership_id.is_(None)
    )
    replaceable = and_(
        owner_replaceable,
        ContractObligation.status == ContractObligationStatus.PENDING,
        ContractObligation.completed_at.is_(None),
    )
    removed = session.execute(
        delete(ContractObligation).where(generated_scope, replaceable)
    ).rowcount or 0
    # Do not duplicate acted-on duties or repeated suggestions in this batch.
    seen = set(session.execute(
        select(
            ContractObligation.title, ContractObligation.description, ContractObligation.due_on,
        ).where(generated_scope)
    ).tuples())

    priority_enum = {
        "low": ContractObligationPriority.LOW,
        "medium": ContractObligationPriority.MEDIUM,
        "high": ContractObligationPriority.HIGH,
    }
    inserted = 0
    for obligation in payload.obligations:
        due: date | None = None
        if obligation.due_on_iso:
            try:
                due = datetime.strptime(obligation.due_on_iso, "%Y-%m-%d").date()
            except ValueError:
                due = None
        title = obligation.title.strip()[:255]
        description = (
            f"AI extraction: {obligation.description.strip()}"[:2000]
            if obligation.description else "AI extraction"
        )
        identity = (title, description, due)
        if identity in seen:
            continue
        seen.add(identity)
        row = ContractObligation(
            contract_id=contract.id,
            owner_membership_id=contract.owner_membership_id,
            title=title,
            description=description,
            extracted_by_ai=True,
            due_on=due,
            status=ContractObligationStatus.PENDING,
            priority=priority_enum.get(
                obligation.priority, ContractObligationPriority.MEDIUM
            ),
        )
        session.add(row)
        inserted += 1
    session.flush()

    return ObligationExtractionSummary(
        contract_id=contract.id,
        inserted=inserted,
        removed=int(removed),
        provider=completion.provider,
        model=completion.model,
    )


def _obligation_extraction_messages(
    text: str, contract: Contract, *, today: date
) -> list[LLMMessage]:
    effective = contract.effective_on.isoformat() if contract.effective_on else "unknown"
    system = (
        "You extract operational obligations from commercial contracts. An "
        "obligation is any commitment that requires action by a specific "
        "date or within a bounded window — payment milestones, notice "
        "periods, renewal deadlines, SLA commitments, delivery dates, "
        "reporting cadences. Ignore boilerplate language. Output strictly "
        "valid JSON matching the schema. For each obligation: a short "
        "title, a description quoting the relevant contract language "
        "(verbatim or lightly normalised), a due_on_iso date when an "
        "explicit YYYY-MM-DD can be computed from the contract "
        "(effective date + N days, etc. — never invent a date), and a "
        "priority (low/medium/high)."
    )
    user = (
        f"Today is {today}. Contract effective date: {effective}. Extract "
        "at most 20 operational obligations from the text below. Only "
        "include an obligation if it imposes a time-bound duty.\n\n"
        "=== CONTRACT TEXT ===\n"
        f"{_truncate(text, 30000)}\n"
        "=== END ===\n\n"
        "Return JSON: { \"obligations\": [ { title, description, "
        "due_on_iso, priority } ] }"
    )
    return [
        LLMMessage(role="system", content=system),
        LLMMessage(role="user", content=user),
    ]


# ---------------------------------------------------------------------------
# Playbook comparison (OpenAI recommendations model, ephemeral)
# ---------------------------------------------------------------------------


class PlaybookFinding(BaseModel):
    rule_id: str
    rule_name: str
    clause_type: str
    severity: Literal["low", "medium", "high"]
    status: Literal["matched", "missing", "deviation"]
    found_clause_id: str | None = None
    summary: str = Field(max_length=500)


class PlaybookComparisonResult(BaseModel):
    contract_id: str
    findings: list[PlaybookFinding]
    provider: str
    model: str


def compare_playbook(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
) -> PlaybookComparisonResult:
    """Match each ContractPlaybookRule against the contract's clauses.

    Does not write clauses or rules; model/usage evidence is retained. The
    caller persists a finding as a clause flag or obligation if needed. Matching is done by the
    LLM, not regex, so a clause that *covers* the rule's topic via
    different language is still identified as ``matched`` or ``deviation``.
    """
    contract = _load_contract(session, context=context, contract_id=contract_id)
    severity_order = {"high": 0, "medium": 1, "low": 2}
    rules = sorted(
        session.scalars(
            select(ContractPlaybookRule).where(
                ContractPlaybookRule.contract_id == contract.id
            )
        ),
        key=lambda r: (severity_order.get(r.severity, 1), r.created_at, r.id),
    )
    clauses = list(
        session.scalars(
            select(ContractClause)
            .where(ContractClause.contract_id == contract.id)
            .order_by(ContractClause.created_at.asc())
        )
    )
    if not rules:
        return PlaybookComparisonResult(
            contract_id=contract.id,
            findings=[],
            provider="caseops-no-rules",
            model="none",
        )

    messages = _playbook_messages(rules, clauses)
    call_context = LLMCallContext(
        purpose=PURPOSE_RECOMMENDATIONS,
        tenant_id=context.company.id,
        matter_id=None,
        actor_membership_id=context.membership.id if context.membership else None,
    )
    provider = _contract_provider(session, purpose=PURPOSE_RECOMMENDATIONS)
    payload, completion = _structured_with_retry(
        provider,
        schema=_PlaybookComparisonPayload,
        messages=messages,
        context=call_context,
        temperature=0.1,
        # Each rule → ~80 output tokens; 15-rule default playbook plus
        # firm overrides can push past the default ceiling.
        max_tokens=8192,
        session=session,
        feature="compare playbook",
    )

    # Project the LLM's structured output back through the canonical
    # rule table — we trust the LLM for status + summary, but rule
    # metadata (id, severity, name) comes from the DB so stale model
    # outputs can't fabricate rules.
    rules_by_key = {r.rule_name.removesuffix(" (default)").lower(): r for r in rules}
    clauses_by_id = {c.id: c for c in clauses}
    findings: list[PlaybookFinding] = []
    for llm_finding in payload.findings:
        rule = rules_by_key.get(llm_finding.rule_name.strip().lower().removesuffix(" (default)"))
        if rule is None:
            continue
        found = clauses_by_id.get(llm_finding.found_clause_id or "")
        findings.append(
            PlaybookFinding(
                rule_id=rule.id,
                rule_name=rule.rule_name,
                clause_type=rule.clause_type,
                severity=_coerce_severity(rule.severity),
                status=llm_finding.status,
                found_clause_id=found.id if found else None,
                summary=llm_finding.summary[:500],
            )
        )

    # Any rule the LLM didn't address is reported as `missing` — we
    # don't let the model silently drop a finding.
    covered_rule_ids = {f.rule_id for f in findings}
    for rule in rules:
        if rule.id in covered_rule_ids:
            continue
        findings.append(
            PlaybookFinding(
                rule_id=rule.id,
                rule_name=rule.rule_name,
                clause_type=rule.clause_type,
                severity=_coerce_severity(rule.severity),
                status="missing",
                found_clause_id=None,
                summary=(
                    "No corresponding clause was identified in the "
                    "contract; the playbook position is not addressed."
                ),
            )
        )

    return PlaybookComparisonResult(
        contract_id=contract.id,
        findings=findings,
        provider=completion.provider,
        model=completion.model,
    )


def _coerce_severity(value: str) -> Literal["low", "medium", "high"]:
    if value in ("low", "medium", "high"):
        return value  # type: ignore[return-value]
    return "medium"


class _PlaybookLlmFinding(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rule_name: str
    status: Literal["matched", "missing", "deviation"]
    found_clause_id: str | None = None
    summary: str = Field(max_length=1500)


class _PlaybookComparisonPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    findings: list[_PlaybookLlmFinding] = Field(default_factory=list, max_length=60)


def _playbook_messages(
    rules: list[ContractPlaybookRule], clauses: list[ContractClause]
) -> list[LLMMessage]:
    rule_lines = [
        f"- id={r.id} | name={r.rule_name} | type={r.clause_type} | "
        f"severity={r.severity} | expected: {r.expected_position}"
        for r in rules
    ]
    clause_lines = [
        f"- id={c.id} | type={c.clause_type} | title={c.title} | "
        f"text: {_truncate(c.clause_text, 800)}"
        for c in clauses
    ]
    rules_block = "\n".join(rule_lines) if rule_lines else "(no rules)"
    clauses_block = (
        "\n".join(clause_lines)
        if clause_lines
        else "(no extracted clauses — treat every rule as missing)"
    )

    system = (
        "You compare a firm's playbook rules against clauses already "
        "extracted from an Indian commercial contract. For each rule, "
        "decide: matched (the contract clause meets the playbook "
        "expectation), deviation (contract addresses the topic but "
        "diverges from the expected position in a material way), or "
        "missing (no clause addresses this topic). Always cite "
        "found_clause_id when a clause is responsive. Keep summaries "
        "short (<= 60 words) and specific — name the actual deviation, "
        "not generic 'does not match'."
    )
    user = (
        "PLAYBOOK RULES (expected positions):\n"
        f"{rules_block}\n\n"
        "EXTRACTED CONTRACT CLAUSES:\n"
        f"{clauses_block}\n\n"
        "Return JSON: { \"findings\": [ { rule_name, status, "
        "found_clause_id, summary } ] }. One entry per rule."
    )
    return [
        LLMMessage(role="system", content=system),
        LLMMessage(role="user", content=user),
    ]


# ---------------------------------------------------------------------------
# ADP-13: party-perspective contract clause extraction (stateless)
# ---------------------------------------------------------------------------


_PARTY_CATEGORY_VOCABULARY: tuple[str, ...] = (
    "obligation",
    "indemnity",
    "payment",
    "notice",
    "termination",
    "liability_cap",
    "confidentiality",
    "dispute_resolution",
)
_PARTY_CLAUSE_MAX_ITEMS = 40
_PARTY_SNIPPET_MAX_CHARS = 280
_PARTY_CONTRACT_TEXT_MAX_CHARS = 30_000


class _PartyClauseLlmItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    category: Literal[
        "obligation",
        "indemnity",
        "payment",
        "notice",
        "termination",
        "liability_cap",
        "confidentiality",
        "dispute_resolution",
    ]
    summary: str = Field(min_length=1, max_length=280)
    assigned_party: Literal["first", "second", "both", "ambiguous"]
    ambiguity_reason: str = Field(default="", max_length=280)
    snippet: str = Field(min_length=1, max_length=600)
    locator: str | None = Field(default=None, max_length=120)


class _PartyClauseExtractionLlmPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[_PartyClauseLlmItem] = Field(
        default_factory=list, max_length=_PARTY_CLAUSE_MAX_ITEMS
    )


@dataclass
class _PartyContractCorpus:
    text: str
    normalised: str
    attachment_lookup: list[tuple[str, str]]


def _normalise_for_match(value: str) -> str:
    # Whitespace-collapse + case-fold so the LLM's lightly-paraphrased
    # snippet still matches without us false-rejecting on punctuation/case
    # drift. Anchored substring containment is the safety check, not a
    # similarity score.
    return " ".join(value.lower().split())


def _build_party_corpus(contract: Contract) -> _PartyContractCorpus:
    pieces: list[str] = []
    attachment_lookup: list[tuple[str, str]] = []
    for attachment in contract.attachments:
        text = getattr(attachment, "extracted_text", None)
        if text:
            pieces.append(text)
            attachment_lookup.append(
                (attachment.id, _normalise_for_match(text)),
            )
            continue
        chunk_parts: list[str] = []
        for chunk in getattr(attachment, "chunks", []) or []:
            if chunk.content:
                chunk_parts.append(chunk.content)
        if chunk_parts:
            joined = "\n\n".join(chunk_parts)
            pieces.append(joined)
            attachment_lookup.append((attachment.id, _normalise_for_match(joined)))
    joined_text = "\n\n".join(pieces)
    return _PartyContractCorpus(
        text=joined_text,
        normalised=_normalise_for_match(joined_text),
        attachment_lookup=attachment_lookup,
    )


def _verify_snippet(
    snippet: str,
    corpus: _PartyContractCorpus,
) -> tuple[str | None, str]:
    bounded_snippet = snippet.strip()[:_PARTY_SNIPPET_MAX_CHARS]
    if not bounded_snippet:
        return None, ""
    haystack_snippet = _normalise_for_match(bounded_snippet)
    if not haystack_snippet:
        return None, ""
    if haystack_snippet not in corpus.normalised:
        return None, bounded_snippet
    matched_attachment_id: str | None = None
    for attachment_id, attachment_norm in corpus.attachment_lookup:
        if haystack_snippet in attachment_norm:
            matched_attachment_id = attachment_id
            break
    return matched_attachment_id, bounded_snippet


def _party_metadata_hash(payload: PartyClauseExtractionRequest) -> str:
    canonical = json.dumps(
        {
            "first_party_name": payload.first_party_name.strip().lower(),
            "second_party_name": payload.second_party_name.strip().lower(),
            "first_party_aliases": sorted(
                alias.strip().lower() for alias in payload.first_party_aliases
            ),
            "second_party_aliases": sorted(
                alias.strip().lower() for alias in payload.second_party_aliases
            ),
            "represented_party": payload.represented_party,
        },
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _party_extraction_messages(
    *,
    contract: Contract,
    text: str,
    payload: PartyClauseExtractionRequest,
) -> list[LLMMessage]:
    first_aliases = ", ".join(payload.first_party_aliases) or "(none provided)"
    second_aliases = ", ".join(payload.second_party_aliases) or "(none provided)"
    system = (
        "You extract source-backed, party-specific contract items from "
        "commercial contracts drafted under Indian law. You categorize each "
        "item into one of the eight allowed categories: "
        f"{', '.join(_PARTY_CATEGORY_VOCABULARY)}. "
        "For every item you MUST quote a short verbatim or lightly normalised "
        "snippet (<= 280 chars) that you found in the contract text — never "
        "invent a snippet. Assign each item to the party that owes / holds "
        "the duty: first, second, both, or ambiguous. Mark ambiguous when "
        "the contract uses 'either party', 'the parties', or pronouns that "
        "cannot be resolved from context. Do not invent items. Do not give "
        "legal advice, outcome predictions, or success-probability scoring."
    )
    user = (
        "Identify items for the eight categories above, from the perspective "
        "of both parties (you will mark each item's assigned_party). Use the "
        "party names and aliases provided to disambiguate.\n\n"
        f"FIRST PARTY: {payload.first_party_name}\n"
        f"FIRST PARTY ALIASES: {first_aliases}\n"
        f"SECOND PARTY: {payload.second_party_name}\n"
        f"SECOND PARTY ALIASES: {second_aliases}\n"
        f"CONTRACT TITLE: {contract.title}\n\n"
        "=== CONTRACT TEXT ===\n"
        f"{_truncate(text, _PARTY_CONTRACT_TEXT_MAX_CHARS)}\n"
        "=== END ===\n\n"
        f"Return at most {_PARTY_CLAUSE_MAX_ITEMS} items. JSON: "
        "{ \"items\": [ { category, summary, assigned_party, "
        "ambiguity_reason, snippet, locator } ] }. "
        "ambiguity_reason is only required when assigned_party=ambiguous."
    )
    return [
        LLMMessage(role="system", content=system),
        LLMMessage(role="user", content=user),
    ]


def extract_party_clauses(
    session: Session,
    *,
    context: SessionContext,
    contract_id: str,
    payload: PartyClauseExtractionRequest,
) -> PartyClauseExtractionResponse:
    """Run party-perspective clause extraction.

    Stateless: writes only a ``ModelRun`` row (ADP-02 token governance)
    and returns a per-perspective response. Every item is validated against
    the contract's extracted text — items whose snippet cannot be located
    are dropped and counted (``dropped_source_unverified_count``). Items
    the LLM marks ``ambiguous`` are surfaced separately and are NEVER
    silently assigned to the represented party.
    """
    contract = _load_contract(
        session, context=context, contract_id=contract_id,
    )
    corpus = _build_party_corpus(contract)
    if not corpus.text.strip():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Contract has no extracted attachment text — upload a "
                "readable PDF or DOCX before requesting party extraction."
            ),
        )

    messages = _party_extraction_messages(
        contract=contract, text=corpus.text, payload=payload,
    )
    call_context = LLMCallContext(
        purpose=PURPOSE_METADATA_EXTRACT,
        tenant_id=context.company.id,
        matter_id=None,
        actor_membership_id=context.membership.id if context.membership else None,
    )
    provider = _contract_provider(session, purpose=PURPOSE_METADATA_EXTRACT)
    llm_payload, completion = _structured_with_retry(
        provider,
        schema=_PartyClauseExtractionLlmPayload,
        messages=messages,
        context=call_context,
        temperature=0.0,
        max_tokens=8192,
        session=session,
        feature="extract party-perspective clauses",
    )

    represented_items: list[PartyClauseItem] = []
    counterparty_items: list[PartyClauseItem] = []
    ambiguous_items: list[PartyClauseAmbiguousItem] = []
    dropped = 0
    represented_party = payload.represented_party

    for item in llm_payload.items:
        attachment_id, bounded_snippet = _verify_snippet(item.snippet, corpus)
        if attachment_id is None:
            dropped += 1
            continue
        source = PartyClauseSourceEvidence(
            attachment_id=attachment_id,
            locator=item.locator,
            snippet=bounded_snippet,
        )
        bounded_summary = item.summary.strip()[:280]
        if item.assigned_party == "ambiguous":
            ambiguous_items.append(
                PartyClauseAmbiguousItem(
                    category=item.category,
                    summary=bounded_summary,
                    ambiguity_reason=(
                        item.ambiguity_reason.strip()[:280]
                        or "Party reference could not be resolved from context."
                    ),
                    source=source,
                )
            )
            continue
        clause = PartyClauseItem(
            category=item.category,
            summary=bounded_summary,
            assigned_party=item.assigned_party,
            source=source,
        )
        is_represented = (
            item.assigned_party == "both"
            or item.assigned_party == represented_party
        )
        if is_represented:
            represented_items.append(clause)
        else:
            counterparty_items.append(clause)

    record_from_context(
        session,
        context,
        action="contract.party_clauses.extract",
        target_type="contract",
        target_id=contract.id,
        metadata={
            "represented_party": represented_party,
            "first_party_alias_count": len(payload.first_party_aliases),
            "second_party_alias_count": len(payload.second_party_aliases),
            "represented_item_count": len(represented_items),
            "counterparty_item_count": len(counterparty_items),
            "ambiguous_item_count": len(ambiguous_items),
            "dropped_source_unverified_count": dropped,
            "party_metadata_hash": _party_metadata_hash(payload),
            "provider": completion.provider,
            "model": completion.model,
        },
    )

    return PartyClauseExtractionResponse(
        contract_id=contract.id,
        represented_party=represented_party,
        first_party_name=payload.first_party_name,
        second_party_name=payload.second_party_name,
        represented_items=represented_items,
        counterparty_items=counterparty_items,
        ambiguous_items=ambiguous_items,
        dropped_source_unverified_count=dropped,
        provider=completion.provider,
        model=completion.model,
    )


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _load_contract(
    session: Session, *, context: SessionContext, contract_id: str
) -> Contract:
    phase = current_contract_ai_phase(session)
    if phase is not None:
        contract, _ = phase.load_source()
        return contract
    contract = session.scalar(
        select(Contract)
        .where(Contract.id == contract_id)
        .where(Contract.company_id == context.company.id)
    )
    if contract is None:
        raise ValueError(f"Contract {contract_id!r} not found in this company.")
    return contract


def _collect_contract_text(contract: Contract) -> str:
    pieces: list[str] = []
    for attachment in contract.attachments:
        text = getattr(attachment, "extracted_text", None)
        if text:
            pieces.append(text)
            continue
        for chunk in getattr(attachment, "chunks", []) or []:
            if chunk.content:
                pieces.append(chunk.content)
    return "\n\n".join(pieces)


def _truncate(text: str, max_chars: int) -> str:
    if len(text) <= max_chars:
        return text
    head = text[: max_chars // 2]
    tail = text[-max_chars // 2 :]
    return f"{head}\n\n[...{len(text) - max_chars} chars truncated...]\n\n{tail}"


__all__ = [
    "ClauseExtractionSummary",
    "DEFAULT_INDIAN_COMMERCIAL_PLAYBOOK",
    "DefaultPlaybookRule",
    "ObligationExtractionSummary",
    "PlaybookComparisonResult",
    "PlaybookFinding",
    "compare_playbook",
    "extract_clauses",
    "extract_obligations",
    "extract_party_clauses",
    "install_default_playbook_rules",
]

# json is imported for re-export safety in case a downstream caller needs it
# when mocking the module; silence ruff if it complains.
_ = json
