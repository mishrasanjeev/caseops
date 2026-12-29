"""Pre-engagement conflict-of-interest scanner & automatic hold (PG-001 / BUG-019).

Automatically scans new and updated matters (single creation, bulk upload, and
bulk update) for potential overlap between opposing/related parties or new
clients and existing clients/matters in the same tenant (Policy A2, 2026-12-10).

When potential conflict hits are detected, the matter is placed on conflict
hold (`status = on_hold`) with a persisted `MatterConflictCheck` record for
review. Only a Partner, Admin, or Owner may clear or waive the conflict hold
to transition the matter out of hold, recording an immutable audit event.

The matcher uses case-insensitive normalised substring match + Jaccard token
overlap on length-≥2 tokens. False positives are preferred over false negatives
— partners can clear a spurious match; missing a real conflict is unacceptable.
"""
from __future__ import annotations

import json
import re
import unicodedata
from datetime import UTC, datetime
from typing import Literal

from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    Client,
    Matter,
    MatterActivity,
    MatterConflictCheck,
    MatterConflictCheckStatus,
    MatterStatus,
    MembershipRole,
)
from caseops_api.schemas.conflicts import (
    ConflictCandidate,
    ConflictCheckRecord,
    ConflictCheckResolveRequest,
    ConflictCheckRunRequest,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.matter_access import assert_access
from caseops_api.services.matter_operational_guard import require_operational_matter
from caseops_api.services.record_access_policy import (
    visible_clients_filter,
    visible_matters_filter,
)
from caseops_api.services.session_context import SessionContext

CONFLICT_HOLD_APPROVER_ROLES: frozenset[str] = frozenset(
    {
        MembershipRole.OWNER.value,
        MembershipRole.ADMIN.value,
        MembershipRole.PARTNER.value,
    }
)

_TOKEN_RE = re.compile(r"[a-z0-9]+")
_PREFILTER_STOPWORDS = {
    "and",
    "client",
    "co",
    "company",
    "conflict",
    "corp",
    "corporation",
    "existing",
    "inc",
    "legal",
    "limited",
    "llc",
    "llp",
    "ltd",
    "matter",
    "neutral",
    "probe",
    "private",
    "pvt",
    "target",
    "the",
}


def _normalise(text: str) -> str:
    text = unicodedata.normalize("NFKD", text)
    text = text.encode("ascii", "ignore").decode("ascii")
    return text.lower().strip()


def _tokens(text: str) -> set[str]:
    return {t for t in _TOKEN_RE.findall(_normalise(text)) if len(t) >= 2}


def _prefilter_terms(query_names: list[str]) -> list[str]:
    """Return distinctive SQL prefilter terms before Python scoring.

    The scorer still decides whether a row is a real candidate. This
    prefilter only prevents large tenants from hydrating every client
    and matter row for each scan.
    """
    out: list[str] = []
    for name in query_names:
        tokens = sorted(_tokens(name))
        distinctive = [
            token
            for token in tokens
            if len(token) >= 3 and token not in _PREFILTER_STOPWORDS
        ]
        source = distinctive or [token for token in tokens if len(token) >= 3]
        for token in source:
            if token not in out:
                out.append(token)
    return out[:20]


def _ilike_any(column, terms: list[str]):
    return [func.lower(column).like(f"%{term}%") for term in terms]


def _jaccard(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    inter = len(a & b)
    union = len(a | b)
    return inter / union if union else 0.0


def _score(query_name: str, candidate_name: str | None) -> tuple[float, str | None]:
    """Return (similarity, overlap_reason) for a name pair.

    Substring + Jaccard with a 0.5 floor keeps "Tata Sons" matching
    "Tata Sons Pvt Ltd" while rejecting "Tata Steel" against "Bata
    Sons". Partners can still dismiss low-quality matches manually.
    """
    if not candidate_name:
        return 0.0, None
    q = _normalise(query_name)
    c = _normalise(candidate_name)
    if not q or not c:
        return 0.0, None
    if q == c:
        return 1.0, "exact name match"
    if q in c or c in q:
        return 0.85, "substring match"
    qt = _tokens(query_name)
    ct = _tokens(candidate_name)
    overlap = _jaccard(qt, ct)
    if overlap >= 0.5:
        shared = sorted(qt & ct)
        return overlap, f"shared tokens: {', '.join(shared)}"
    return 0.0, None


def _scan_clients(
    session: Session,
    *,
    company_id: str,
    query_names: list[str],
) -> list[ConflictCandidate]:
    """Find Client rows whose name overlaps any query name."""
    terms = _prefilter_terms(query_names)
    stmt = select(Client.id, Client.name).where(Client.company_id == company_id)
    if terms:
        stmt = stmt.where(or_(*_ilike_any(Client.name, terms)))
    rows = list(session.execute(stmt))
    out: list[ConflictCandidate] = []
    for client_id, client_name in rows:
        for q in query_names:
            sim, reason = _score(q, client_name)
            if sim >= 0.5 and reason is not None:
                out.append(
                    ConflictCandidate(
                        kind="client",
                        id=str(client_id),
                        name=client_name or "(no name)",
                        overlap_reason=f'"{q}" ↔ {reason}',
                        similarity=round(sim, 3),
                    )
                )
                break
    return out


def _scan_matters(
    session: Session,
    *,
    company_id: str,
    exclude_matter_id: str | None,
    query_names: list[str],
    match_column: Literal["both", "client_only", "opposing_only"] = "both",
) -> list[ConflictCandidate]:
    """Find existing Matter rows where client_name and/or opposing_party
    overlaps any query name. Skip the matter being checked itself."""
    terms = _prefilter_terms(query_names)
    stmt = select(
        Matter.id,
        Matter.matter_code,
        Matter.client_name,
        Matter.opposing_party,
    ).where(
        Matter.company_id == company_id,
    )
    if exclude_matter_id is not None:
        stmt = stmt.where(Matter.id != exclude_matter_id)
    if match_column == "opposing_only":
        stmt = stmt.where(Matter.opposing_party.is_not(None))
        if terms:
            stmt = stmt.where(or_(*_ilike_any(Matter.opposing_party, terms)))
    elif match_column == "client_only":
        stmt = stmt.where(Matter.client_name.is_not(None))
        if terms:
            stmt = stmt.where(or_(*_ilike_any(Matter.client_name, terms)))
    else:
        stmt = stmt.where(
            or_(
                Matter.client_name.is_not(None),
                Matter.opposing_party.is_not(None),
            )
        )
        if terms:
            stmt = stmt.where(
                or_(
                    *_ilike_any(Matter.client_name, terms),
                    *_ilike_any(Matter.opposing_party, terms),
                )
            )
    rows = list(session.execute(stmt))
    out: list[ConflictCandidate] = []
    for matter_id, matter_code, matter_client_name, matter_opposing_party in rows:
        if match_column == "opposing_only":
            columns: tuple[tuple[str, str | None], ...] = (
                ("opposing_party", matter_opposing_party),
            )
        elif match_column == "client_only":
            columns = (("client", matter_client_name),)
        else:
            columns = (
                ("client", matter_client_name),
                ("opposing_party", matter_opposing_party),
            )
        for q in query_names:
            for col_name, value in columns:
                sim, reason = _score(q, value)
                if sim >= 0.5 and reason is not None:
                    out.append(
                        ConflictCandidate(
                            kind="matter",
                            id=str(matter_id),
                            name=f"{matter_code}: {value}",
                            overlap_reason=f'"{q}" ↔ {col_name} ({reason})',
                            similarity=round(sim, 3),
                        )
                    )
                    break
            else:
                continue
            break
    return out


def _dedupe_candidates(candidates: list[ConflictCandidate]) -> list[ConflictCandidate]:
    best_by_key: dict[tuple[str, str], ConflictCandidate] = {}
    for candidate in candidates:
        key = (candidate.kind, candidate.id)
        existing = best_by_key.get(key)
        if existing is None or candidate.similarity > existing.similarity:
            best_by_key[key] = candidate
    deduped = list(best_by_key.values())
    deduped.sort(key=lambda c: c.similarity, reverse=True)
    return deduped


def scan_matter_party_conflicts(
    session: Session,
    *,
    company_id: str,
    exclude_matter_id: str | None = None,
    client_name: str | None = None,
    opposing_party: str | None = None,
    related_party_names: list[str] | None = None,
) -> list[ConflictCandidate]:
    """Read-only tenant-scoped adverse conflict scan for matter create / import / bulk update.

    - Opposing & related parties are checked against all existing company clients
      and existing matters' ``client_name`` (opposing the same respondent in two
      matters is same-side representation, not a conflict of interest).
    - Client name is checked against existing matters' ``opposing_party`` (taking on
      a known opposing party as a client is an adverse conflict, whereas opening
      another matter for an existing firm client is not a self-conflict).
    """
    adverse_queries = list(
        dict.fromkeys(
            name.strip()
            for name in [opposing_party or "", *(related_party_names or [])]
            if name and name.strip()
        )
    )
    cleaned_client = (client_name or "").strip()
    candidates: list[ConflictCandidate] = []
    if adverse_queries:
        candidates.extend(
            _scan_clients(
                session,
                company_id=company_id,
                query_names=adverse_queries,
            )
        )
        candidates.extend(
            _scan_matters(
                session,
                company_id=company_id,
                exclude_matter_id=exclude_matter_id,
                query_names=adverse_queries,
                match_column="client_only",
            )
        )
    if cleaned_client:
        candidates.extend(
            _scan_matters(
                session,
                company_id=company_id,
                exclude_matter_id=exclude_matter_id,
                query_names=[cleaned_client],
                match_column="opposing_only",
            )
        )
    return _dedupe_candidates(candidates)


def conflict_check_record_for_context(
    session: Session,
    *,
    context: SessionContext,
    check: MatterConflictCheck,
) -> ConflictCheckRecord:
    hidden = _hidden_from_reader(session, context=context, checks=[check])
    return _record(check, hidden=hidden)


def latest_conflict_check_for_matter(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
) -> ConflictCheckRecord | None:
    check = session.scalar(
        select(MatterConflictCheck)
        .where(
            MatterConflictCheck.company_id == context.company.id,
            MatterConflictCheck.matter_id == matter.id,
        )
        .order_by(MatterConflictCheck.ran_at.desc(), MatterConflictCheck.id.desc())
        .limit(1)
    )
    if check is None:
        return None
    return conflict_check_record_for_context(session, context=context, check=check)


def matter_has_active_conflict_hold(
    session: Session,
    *,
    company_id: str,
    matter: Matter,
) -> bool:
    """True when the matter is on conflict hold awaiting Partner/Admin/Owner resolution."""
    latest = session.scalar(
        select(MatterConflictCheck)
        .where(
            MatterConflictCheck.company_id == company_id,
            MatterConflictCheck.matter_id == matter.id,
            MatterConflictCheck.matter_lifecycle_version == matter.lifecycle_version,
        )
        .order_by(MatterConflictCheck.ran_at.desc(), MatterConflictCheck.id.desc())
        .limit(1)
    )
    if latest is None:
        return False
    return str(latest.status) in {
        MatterConflictCheckStatus.PENDING.value,
        MatterConflictCheckStatus.CONFLICTED.value,
    }


def auto_run_matter_conflict_check(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
    trigger: str,
    previous_status: str | None = None,
    related_party_names: list[str] | None = None,
) -> tuple[MatterConflictCheck | None, list[ConflictCandidate]]:
    """Run an automatic conflict scan inside the caller's transaction (Policy A2).

    If any overlap is detected, transitions the matter to `on_hold`, persists a
    `MatterConflictCheck` with all matched candidates, appends matter activity,
    and records an immutable audit event. Returns `(check, candidates)`.
    """
    candidates = scan_matter_party_conflicts(
        session,
        company_id=context.company.id,
        exclude_matter_id=matter.id,
        client_name=matter.client_name,
        opposing_party=matter.opposing_party,
        related_party_names=related_party_names,
    )
    if not candidates:
        return None, []

    prior_status = str(previous_status or matter.status)
    matter.status = MatterStatus.ON_HOLD.value
    matter.is_active = True

    scanned_opposing = (
        (matter.opposing_party or "").strip()
        or (matter.client_name or "").strip()
        or "Automated party scan"
    )[:255]
    extra_related = [
        name.strip()
        for name in (related_party_names or [])
        if name and name.strip() and name.strip().casefold() != scanned_opposing.casefold()
    ]
    if (
        matter.client_name
        and matter.client_name.strip()
        and matter.client_name.strip().casefold() != scanned_opposing.casefold()
    ):
        extra_related.append(matter.client_name.strip())

    now = datetime.now(UTC)
    check = MatterConflictCheck(
        company_id=context.company.id,
        matter_id=matter.id,
        ran_by_membership_id=context.membership.id,
        matter_lifecycle_version=matter.lifecycle_version,
        opposing_party_name=scanned_opposing,
        related_party_names_json=json.dumps(list(dict.fromkeys(extra_related))),
        candidates_json=json.dumps([c.model_dump() for c in candidates]),
        status=MatterConflictCheckStatus.PENDING,
        ran_at=now,
        resolved_by_membership_id=None,
        resolved_at=None,
    )
    session.add(check)
    session.flush()

    session.add(
        MatterActivity(
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type="conflict_hold",
            title="Placed on conflict hold",
            detail=(
                f"Automatic conflict check matched {len(candidates)} existing "
                "record(s). Partner, Admin, or Owner approval is required to clear hold."
            ),
        )
    )
    record_from_context(
        session,
        context,
        action="conflict_check.auto_hold",
        target_type="matter_conflict_check",
        target_id=check.id,
        matter_id=matter.id,
        metadata={
            "trigger": trigger,
            "candidate_count": len(candidates),
            "previous_status": prior_status,
            "matter_status": MatterStatus.ON_HOLD.value,
        },
    )
    return check, candidates


def _load_matter(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
) -> Matter:
    matter = session.scalar(
        select(Matter).where(
            Matter.id == matter_id, Matter.company_id == context.company.id
        )
    )
    if matter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found."
        )
    assert_access(session, context=context, matter=matter)
    return matter


# A match the reader may not see. The scan compares against every client and
# matter of the firm, because missing a real conflict is the failure this
# screen exists to prevent; what a reader is SHOWN is cut to what they may
# open. All hidden matches on a check become this one line, last in the list:
# it says a match exists and who can look at it, and nothing about what
# matched, how many matched, or how closely.
HIDDEN_CANDIDATE_ID = "hidden"
HIDDEN_CANDIDATE_NAME = "A record you cannot open"
HIDDEN_CANDIDATE_REASON = (
    "One of these names matched a client or matter you cannot open. "
    "Ask the workspace owner to review this check."
)
HIDDEN_CANDIDATE_RESOLVE_REFUSAL = (
    "This check matched a client or matter you cannot open. Only someone who "
    "can open every match, such as the workspace owner, can resolve it."
)


def _hidden_from_reader(
    session: Session,
    *,
    context: SessionContext,
    checks: list[MatterConflictCheck],
) -> set[tuple[str, str]]:
    """The (kind, id) of every stored match on these checks the reader may not see.

    A client hidden by an ethical wall, a matter the reader cannot open, and a
    record that no longer exists are all hidden: the stored match carries the
    name as it was when the scan ran.
    """
    wanted: dict[str, set[str]] = {"client": set(), "matter": set()}
    for check in checks:
        for raw in json.loads(check.candidates_json or "[]"):
            kind = raw.get("kind")
            if kind in wanted:
                wanted[kind].add(str(raw.get("id")))
    hidden: set[tuple[str, str]] = set()
    if wanted["client"]:
        seen = set(
            session.scalars(
                select(Client.id).where(
                    Client.company_id == context.company.id,
                    Client.id.in_(wanted["client"]),
                    visible_clients_filter(session, context=context),
                )
            )
        )
        hidden |= {("client", client_id) for client_id in wanted["client"] - seen}
    if wanted["matter"]:
        seen = set(
            session.scalars(
                select(Matter.id).where(
                    Matter.company_id == context.company.id,
                    Matter.id.in_(wanted["matter"]),
                    visible_matters_filter(session, context=context),
                )
            )
        )
        hidden |= {("matter", matter_id) for matter_id in wanted["matter"] - seen}
    return hidden


def _record(
    check: MatterConflictCheck,
    *,
    hidden: set[tuple[str, str]],
) -> ConflictCheckRecord:
    candidates_raw = json.loads(check.candidates_json or "[]")
    shown = [
        ConflictCandidate(**c)
        for c in candidates_raw
        if (c.get("kind"), str(c.get("id"))) not in hidden
    ]
    if len(shown) < len(candidates_raw):
        shown.append(
            ConflictCandidate(
                kind="matter",
                id=HIDDEN_CANDIDATE_ID,
                name=HIDDEN_CANDIDATE_NAME,
                overlap_reason=HIDDEN_CANDIDATE_REASON,
                similarity=0.0,
            )
        )
    return ConflictCheckRecord(
        id=check.id,
        matter_id=check.matter_id,
        opposing_party_name=check.opposing_party_name,
        related_party_names=json.loads(check.related_party_names_json or "[]"),
        candidates=shown,
        status=check.status,  # type: ignore[arg-type]
        resolution_note=check.resolution_note,
        resolved_by_membership_id=check.resolved_by_membership_id,
        resolved_at=check.resolved_at,
        ran_by_membership_id=check.ran_by_membership_id,
        matter_lifecycle_version=check.matter_lifecycle_version,
        ran_at=check.ran_at,
        created_at=check.created_at,
    )


def run_conflict_check(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: ConflictCheckRunRequest,
) -> ConflictCheckRecord:
    matter = require_operational_matter(
        session,
        matter=_load_matter(session, context=context, matter_id=matter_id),
        operation="run a conflict check",
    )
    captured_lifecycle_version = matter.lifecycle_version

    query_names: list[str] = [payload.opposing_party_name.strip()]
    for related in payload.related_party_names:
        cleaned = related.strip()
        if cleaned:
            query_names.append(cleaned)
    query_names = list(dict.fromkeys(query_names))  # dedup, keep order

    candidates: list[ConflictCandidate] = []
    candidates.extend(
        _scan_clients(
            session, company_id=context.company.id, query_names=query_names,
        )
    )
    candidates.extend(
        _scan_matters(
            session,
            company_id=context.company.id,
            exclude_matter_id=matter.id,
            query_names=query_names,
        )
    )
    # Dedup by (kind, id) — a single source can match multiple query names.
    seen: set[tuple[str, str]] = set()
    deduped: list[ConflictCandidate] = []
    for c in candidates:
        key = (c.kind, c.id)
        if key in seen:
            continue
        seen.add(key)
        deduped.append(c)
    deduped.sort(key=lambda c: c.similarity, reverse=True)

    initial_status = (
        MatterConflictCheckStatus.PENDING
        if deduped
        else MatterConflictCheckStatus.CLEARED
    )

    now = datetime.now(UTC)
    check = MatterConflictCheck(
        company_id=context.company.id,
        matter_id=matter.id,
        ran_by_membership_id=context.membership.id,
        matter_lifecycle_version=captured_lifecycle_version,
        opposing_party_name=payload.opposing_party_name.strip()[:255],
        related_party_names_json=json.dumps([n for n in query_names[1:]]),
        candidates_json=json.dumps([c.model_dump() for c in deduped]),
        status=initial_status,
        ran_at=now,
        # No-conflict scans auto-resolve with the same actor + timestamp;
        # partner review is reserved for the cases that actually need it.
        resolved_by_membership_id=(
            context.membership.id if initial_status == MatterConflictCheckStatus.CLEARED else None
        ),
        resolved_at=now if initial_status == MatterConflictCheckStatus.CLEARED else None,
    )
    session.add(check)
    session.flush()

    record_from_context(
        session,
        context,
        action="conflict_check.ran",
        target_type="matter_conflict_check",
        target_id=check.id,
        matter_id=matter.id,
        metadata={
            "candidate_count": len(deduped),
            "initial_status": initial_status,
        },
    )
    if initial_status == MatterConflictCheckStatus.PENDING:
        from caseops_api.services.alert_dispatcher import (
            emit_workspace_alert,
            resolve_workspace_admin_recipients,
        )

        reviewers = resolve_workspace_admin_recipients(
            session,
            company_id=context.company.id,
            roles=("owner", "admin", "partner"),
            exclude_membership_id=context.membership.id,
        )
        if reviewers:
            emit_workspace_alert(
                session,
                context=context,
                recipient_memberships=reviewers,
                tier="high_priority",
                event_type="conflict_review_required",
                source_type="client_conflict_check",
                source_id=check.id,
                matter=matter,
                title=f"Conflict review required: {matter.matter_code}"[:200],
                body=(
                    f"{matter.matter_code} ({matter.title}) flagged {len(deduped)} potential "
                    "conflict match(es) requiring partner clearance."
                )[:480],
                action_path=f"/app/matters/{matter.id}",
                category="compliance",
            )

    session.commit()
    session.refresh(check)
    return _record(check, hidden=_hidden_from_reader(session, context=context, checks=[check]))


def list_conflict_checks(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
) -> list[ConflictCheckRecord]:
    _load_matter(session, context=context, matter_id=matter_id)
    rows = list(
        session.scalars(
            select(MatterConflictCheck)
            .where(
                MatterConflictCheck.company_id == context.company.id,
                MatterConflictCheck.matter_id == matter_id,
            )
            .order_by(MatterConflictCheck.ran_at.desc(), MatterConflictCheck.id.desc())
        )
    )
    hidden = _hidden_from_reader(session, context=context, checks=rows)
    return [_record(r, hidden=hidden) for r in rows]


def resolve_conflict_check(
    session: Session,
    *,
    context: SessionContext,
    check_id: str,
    payload: ConflictCheckResolveRequest,
) -> ConflictCheckRecord:
    if str(context.membership.role) not in CONFLICT_HOLD_APPROVER_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only a partner, admin, or owner can clear or resolve a conflict hold.",
        )
    check = session.scalar(
        select(MatterConflictCheck).where(
            MatterConflictCheck.id == check_id,
            MatterConflictCheck.company_id == context.company.id,
        )
    )
    if check is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Conflict check not found.",
        )
    # Ensure the actor can access the matter — tenant scope alone isn't
    # enough; matter-level ACL also gates resolution.
    matter = _load_matter(
        session, context=context, matter_id=check.matter_id
    )
    # Clearing or waiving a match one cannot see is not a review of it.
    if _hidden_from_reader(session, context=context, checks=[check]):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=HIDDEN_CANDIDATE_RESOLVE_REFUSAL,
        )

    if check.status not in {
        MatterConflictCheckStatus.PENDING,
        MatterConflictCheckStatus.CLEARED,
    }:
        # Allow re-decision only when not already terminally conflicted/waived.
        # If a partner needs to revisit a "conflicted" call, run a fresh check.
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Conflict check is already {check.status}. Run a fresh check "
                "instead of re-resolving this one."
            ),
        )

    if payload.status == "waived" and not (payload.resolution_note or "").strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A waiver requires a resolution_note explaining the basis.",
        )

    matter_status_before = str(matter.status)
    hold_cleared = False
    check.status = payload.status  # type: ignore[assignment]
    check.resolution_note = (payload.resolution_note or None)
    check.resolved_by_membership_id = context.membership.id
    check.resolved_at = datetime.now(UTC)

    if (
        payload.status
        in {
            MatterConflictCheckStatus.CLEARED.value,
            MatterConflictCheckStatus.WAIVED.value,
        }
        and matter_status_before == MatterStatus.ON_HOLD.value
    ):
        matter.status = MatterStatus.ACTIVE.value
        matter.is_active = True
        hold_cleared = True
        session.add(
            MatterActivity(
                matter_id=matter.id,
                actor_membership_id=context.membership.id,
                event_type="conflict_hold_cleared",
                title="Conflict hold cleared",
                detail=(
                    f"Conflict check marked {payload.status}; matter transitioned "
                    f"from {matter_status_before} to {matter.status}."
                ),
            )
        )
    elif (
        payload.status == MatterConflictCheckStatus.CONFLICTED.value
        and matter_status_before != MatterStatus.DISPOSED.value
    ):
        matter.status = MatterStatus.ON_HOLD.value
        matter.is_active = True

    session.flush()

    record_from_context(
        session,
        context,
        action="conflict_check.resolved",
        target_type="matter_conflict_check",
        target_id=check.id,
        matter_id=matter.id,
        metadata={
            "status": payload.status,
            "hold_cleared": hold_cleared,
            "matter_status_before": matter_status_before,
            "matter_status_after": str(matter.status),
        },
    )
    if hold_cleared:
        record_from_context(
            session,
            context,
            action="conflict_hold.cleared",
            target_type="matter",
            target_id=matter.id,
            matter_id=matter.id,
            metadata={
                "conflict_check_id": check.id,
                "resolution_status": payload.status,
                "from_status": matter_status_before,
                "to_status": str(matter.status),
            },
        )
    session.commit()
    session.refresh(check)
    # No match is hidden from this reader: the guard above refused otherwise.
    return _record(check, hidden=set())


__all__ = [
    "CONFLICT_HOLD_APPROVER_ROLES",
    "auto_run_matter_conflict_check",
    "conflict_check_record_for_context",
    "latest_conflict_check_for_matter",
    "list_conflict_checks",
    "matter_has_active_conflict_hold",
    "resolve_conflict_check",
    "run_conflict_check",
    "scan_matter_party_conflicts",
]
