"""Matter-module evidence for Ask Workspace (BUG-003, Ram, 2 Dec 2026).

A conversation scoped to a Matter only saw its parties, hearings, tasks,
documents and linked statutes, so "What is the current litigation strategy
recorded in this matter?" was answered as "no strategy recorded" while the
Strategy Plan tab held one. This module renders one bounded, deterministic
source per Matter tab: Timeline, Notices, Drafts, AI Recommendations,
Research, Strategy Plan, Predictive Intelligence, Intelligence Review,
Knowledge Graph, Communications, Billing and Matter Audit.

Rules every builder follows:

- Callers pass Matters already re-derived through the canonical visibility
  filter; every query here is additionally bound to the tenant and to those
  Matter ids, and applies the tab's own read rule (hidden notice links,
  private draft sources, research readability).
- Gated tabs the reader cannot open are omitted entirely: Communications
  without ``communications:view`` and Predictive Intelligence while the
  tenant policy disables it. Every other tab always renders, with a "none
  recorded" line when empty, so a recorded absence is a cited answer.
- Reads only. Nothing here writes, commits, audits or starts a run, and the
  text carries no clock value, so the ask's post-provider re-render is
  byte-identical unless a record really changed.
- User-entered values are JSON-quoted data. Local-only documents never
  contribute a filename or extracted text: entries that mention one are
  withheld, document events carry no title or detail, affidavit statements
  and graph descriptions/quotes are never included.
- Batched: a fixed number of statements per render, whatever the row count.
"""

from __future__ import annotations

import json
from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping, Sequence
from datetime import date, datetime
from typing import Literal

from sqlalchemy import and_, case, func, literal, not_, or_, select, union_all
from sqlalchemy.orm import Session, load_only, selectinload

from caseops_api.db.models import (
    AffidavitIntelligenceRun,
    AffidavitQuestion,
    AffidavitStatement,
    AuditEvent,
    Communication,
    CompanyMembership,
    CompanyNotice,
    CompanyNoticeMatterLink,
    Draft,
    DraftReview,
    DraftVersion,
    LegalKnowledgeGraphEdge,
    LegalKnowledgeGraphNode,
    LegalKnowledgeGraphRun,
    LitigationIntelligenceReviewAction,
    Matter,
    MatterActivity,
    MatterAttachment,
    MatterCourtOrder,
    MatterInvoice,
    MatterInvoiceLineItem,
    MatterNote,
    MatterProceedingSignal,
    MatterStrategyEntry,
    MatterTimeEntry,
    MockHearingSession,
    PredictiveSignalItem,
    PredictiveSignalRun,
    Recommendation,
    RecommendationDecision,
    RecommendationOption,
    ResearchAnswer,
    User,
)
from caseops_api.services.session_context import SessionContext

MAX_SOURCE_TEXT_CHARS = 1600


def _quoted(value: str | None, *, limit: int = 120) -> str:
    """Render user-entered record text as one quoted data value."""

    text = " ".join((value or "").split())
    if len(text) > limit:
        text = f"{text[: limit - 1]}…"
    return json.dumps(text, ensure_ascii=False)


def _bounded_items(heading: str, items: list[str], *, total: int, budget: int) -> str:
    """List as many items as fit in ``budget`` and state the bound when cut."""

    if total == 0:
        return f"{heading}: none recorded."
    shown: list[str] = []
    used = 0
    for item in items:
        if shown and used + len(item) + 2 > budget:
            break
        shown.append(item)
        used += len(item) + 2
    bound = (
        f"{total}"
        if len(shown) == total
        else f"{total}, showing the first {len(shown)}"
    )
    return f"{heading} ({bound}): " + "; ".join(shown) + "."

# (source type, label, href template). ``{base}`` is the Matter page; notes
# live on the overview, and Research opens the Research workspace launched
# from the Matter, exactly like the Matter tab.
MATTER_MODULE_SOURCES: tuple[tuple[str, str, str], ...] = (
    ("matter_notes", "Notes", "{base}"),
    ("matter_timeline", "Timeline", "{base}/timeline"),
    ("matter_notices", "Notices", "{base}/notices"),
    ("matter_drafts", "Drafts", "{base}/drafts"),
    ("matter_recommendations", "AI recommendations", "{base}/recommendations"),
    ("matter_research", "Research", "/app/research?tab=answer&matter={matter_id}"),
    ("matter_strategy", "Strategy plan", "{base}/strategy"),
    ("matter_predictive", "Predictive intelligence", "{base}/predictive-intelligence"),
    ("matter_intelligence_review", "Intelligence review", "{base}/litigation-intelligence"),
    ("matter_knowledge_graph", "Knowledge graph", "{base}/knowledge-graph"),
    ("matter_communications", "Communications", "{base}/communications"),
    ("matter_billing", "Billing", "{base}/billing"),
    ("matter_audit", "Matter audit", "{base}/audit"),
)
MATTER_MODULE_SOURCE_TYPES = tuple(
    source_type for source_type, _label, _href in MATTER_MODULE_SOURCES
)

# Every tab directory under apps/web/app/app/matters/[id]/ ("" is the Matter
# overview page), mapped to every assistant source that opens it or to the
# reviewed one-line reason it is not read. The inventory test in
# tests/test_workspace_assistant_matter_modules_20261202.py fails when a tab
# ships without an entry here, or when the rendered sources that open a tab
# differ from the ones declared for it.
MATTER_TAB_COVERAGE: dict[
    str, tuple[Literal["source"], tuple[str, ...]] | tuple[Literal["excluded"], str]
] = {
    "": ("source", ("matter_parties", "matter_notes")),
    "timeline": ("source", ("matter_timeline",)),
    "tasks": ("source", ("matter_tasks",)),
    "documents": ("source", ("matter_documents",)),
    "notices": ("source", ("matter_notices",)),
    "drafts": ("source", ("matter_drafts",)),
    "hearings": ("source", ("matter_hearings",)),
    "recommendations": ("source", ("matter_recommendations",)),
    "strategy": ("source", ("matter_strategy",)),
    "predictive-intelligence": ("source", ("matter_predictive",)),
    "litigation-intelligence": ("source", ("matter_intelligence_review",)),
    "knowledge-graph": ("source", ("matter_knowledge_graph",)),
    "statutes": ("source", ("matter_statutes",)),
    "communications": ("source", ("matter_communications",)),
    "billing": ("source", ("matter_billing",)),
    "audit": ("source", ("matter_audit",)),
    "outside-counsel": (
        "excluded",
        "Not in BUG-003's module list; external firms' budgets, rates and approved spend "
        "need a product decision before the assistant reads them (follow-up, not silent).",
    ),
}

ROW_LIMIT = 15
ACTIVITY_LIMIT = 20
AUDIT_LIMIT = 15
_BUDGET = MAX_SOURCE_TEXT_CHARS - 260

# Matter audit lists record changes only. Reads, exports, downloads,
# previews, assistant and AI-generation events are excluded: they are not
# changes to the record, the assistant itself must not move the evidence it
# re-checks, and their metadata (never included) can name files.
_AUDIT_CHANGE_VERBS = (
    "created",
    "updated",
    "deleted",
    "added",
    "removed",
    "archived",
    "unarchived",
    "restored",
    "linked",
    "unlinked",
    "assigned",
    "unassigned",
    "issued",
    "voided",
    "decided",
    "accepted",
    "rejected",
    "approved",
    "submitted",
    "finalized",
    "edited",
    "completed",
    "uploaded",
    "replaced",
    "saved_to_matter",
    "marked_paid",
    "status_changed",
    "reopened",
    "closed",
    "reviewed",
)
_AUDIT_CHANGE_SUFFIXES = (
    "created",
    "updated",
    "added",
    "removed",
    "deleted",
    "changed",
    "assigned",
    "unassigned",
    "linked",
    "uploaded",
    "issued",
    "voided",
    "transitioned",
    "reviewed",
)
# Exact partition of positive suffix patterns so normalizing "_" -> "." for the
# shared verbs never changes matching semantics for dot-only or underscore-only
# patterns (such as ".saved_to_matter" or "_transitioned").
_AUDIT_CHANGE_SHARED = tuple(
    verb
    for verb in _AUDIT_CHANGE_VERBS
    if verb in _AUDIT_CHANGE_SUFFIXES and "." not in verb and "_" not in verb
)
_AUDIT_CHANGE_DOT_ONLY = tuple(
    verb for verb in _AUDIT_CHANGE_VERBS if verb not in _AUDIT_CHANGE_SHARED
)
_AUDIT_CHANGE_UNDERSCORE_ONLY = tuple(
    suffix for suffix in _AUDIT_CHANGE_SUFFIXES if suffix not in _AUDIT_CHANGE_SHARED
)
# Whole words of an action (split on "." and "_"): "review" is not "view",
# "research" is not "search" and "reopened" is not "opened".
_AUDIT_EXCLUDED_WORDS = (
    "view",
    "viewed",
    "views",
    "export",
    "exported",
    "exports",
    "download",
    "downloaded",
    "preview",
    "previewed",
    "assistant",
    "generate",
    "generated",
    "ai",
    "llm",
    "feedback",
    "search",
    "searched",
    "open",
    "opened",
)
# Activity about a document carries its filename or processing error in the
# title/detail; only the event kind is listed.
_DOCUMENT_ACTIVITY_FRAGMENTS = (
    "attachment",
    "document",
    "rendition",
    "ocr",
    "translation",
    "drive_file",
    "inbound_email",
    "upload",
)
# Graph node kinds whose labels never derive from document text. Predictive
# labels follow the predictive policy gate.
_LABELLED_NODE_TYPES = ("predictive_signal", "review_action")

# Record answers when the model abstains (``workspace_assistant._record_answer``):
# the module a question asks about, the fixed absence sentences each template
# below emits, restated for the reader, and the sentences that only introduce
# a source. Patterns run after write requests are excluded; a singular
# "draft" is a write request, so only "drafts" selects the Drafts source.
MODULE_QUESTION_KINDS = (
    ("matter_notes", r"\b(?:notes?|partner direction|directions?)\b"),
    ("matter_strategy", r"\b(?:strateg\w*|game ?plan)\b"),
    ("matter_notices", r"\bnotices?\b"),
    (
        "matter_billing",
        r"\b(?:billing|bills?|billed|unbilled|invoices?|invoiced|fees?|time entr(?:y|ies)|"
        r"payments?)\b",
    ),
    ("matter_audit", r"\b(?:audit\w*|history|changed|who (?:edited|updated|modified))\b"),
    ("matter_drafts", r"\bdrafts\b"),
    ("matter_recommendations", r"\brecommendations?\b"),
    ("matter_research", r"\bresearch\w*\b"),
    ("matter_predictive", r"\b(?:predict\w*|likelihood|probabilit(?:y|ies))\b"),
    (
        "matter_intelligence_review",
        r"\b(?:intelligence review|review queue|mock hearings?|affidavits?|proceeding signals?)\b",
    ),
    ("matter_knowledge_graph", r"\b(?:knowledge graph|graph)\b"),
    (
        "matter_communications",
        r"\b(?:communications?|e-?mails?|calls?|messages?|correspondence|letters?|sms)\b",
    ),
    (
        "matter_timeline",
        r"\b(?:timeline|chronolog\w*|court orders?|orders?|activit(?:y|ies)|events?)\b",
    ),
)
MODULE_ABSENCE_PHRASES = {
    "matter_notes": {
        "Matter notes, newest first: none recorded.": "No matter notes are recorded on {code}.",
    },
    "matter_timeline": {
        "Court orders, newest first: none recorded.": "No court orders are recorded on {code}.",
        "Recorded activity, newest first: none recorded.": "No activity is recorded on {code}.",
    },
    "matter_notices": {
        "Notices, newest first: none recorded.": "No notices are recorded on {code}.",
    },
    "matter_drafts": {"Drafts, latest first: none recorded.": "No drafts are recorded on {code}."},
    "matter_recommendations": {
        "AI recommendations, latest first: none recorded.": (
            "No AI recommendations are recorded on {code}."
        ),
    },
    "matter_research": {
        "Research answers, latest first: none recorded.": (
            "No research answers are recorded on {code}."
        ),
    },
    "matter_strategy": {
        "Strategy plan entries, latest first: none recorded.": (
            "No strategy plan entries are recorded on {code}."
        ),
        "Generated litigation strategy: none recorded.": (
            "No generated litigation strategy is recorded on {code}."
        ),
    },
    "matter_predictive": {
        "Saved predictive runs: none recorded.": "No saved predictive run is recorded on {code}.",
    },
    "matter_intelligence_review": {
        "Proceeding signals, latest first: none recorded.": (
            "No proceeding signals are recorded on {code}."
        ),
        "Mock hearings, latest first: none recorded.": "No mock hearings are recorded on {code}.",
        "Review actions, latest first: none recorded.": "No review actions are recorded on {code}.",
    },
    "matter_knowledge_graph": {
        "Materialized graphs: none recorded.": "No knowledge graph is materialized for {code}.",
    },
    "matter_communications": {
        "Communications, latest first: none recorded.": (
            "No communications are recorded on {code}."
        ),
    },
    "matter_billing": {
        "Invoices, latest first: none recorded.": "No invoices are recorded on {code}.",
        "Time entries: none recorded.": "No time entries are recorded on {code}.",
    },
    "matter_audit": {
        "Recorded changes, newest first: none recorded.": (
            "No recorded changes are listed for {code}."
        ),
    },
}
MODULE_PREAMBLES = (
    "Notes for matter ",
    "Timeline for matter ",
    "Notices for matter ",
    "Drafts for matter ",
    "Draft text is not included.",
    "AI recommendations for matter ",
    "Research for matter ",
    "Litigation strategy plan for matter ",
    "Predictive intelligence for matter ",
    "Intelligence review for matter ",
    "Extracted affidavit text is not included.",
    "Knowledge graph for matter ",
    "Node descriptions and source quotes are not included.",
    "Communications for matter ",
    "Billing and invoices for matter ",
    "Audit trail for matter ",
    "Only recorded changes are listed.",
)


def permitted_module_source_types(session: Session, *, context: SessionContext) -> tuple[str, ...]:
    """The module source types this reader may receive, in display order.

    The same decision drives rendering and version resolution, so a saved
    answer citing a gated source hides as soon as the gate closes.
    """

    from caseops_api.services.capabilities import resolve_membership_capabilities
    from caseops_api.services.tenant_ai_policy import resolve_tenant_policy

    # AI-policy disablement fails closed across the assistant.
    predictive = resolve_tenant_policy(
        session, company_id=context.company.id
    ).predictive_bench_strategy_enabled
    capabilities = resolve_membership_capabilities(session, context.membership)
    # Each gate is the capability its tab's read route requires.
    gates = {
        "matter_predictive": predictive,
        "matter_communications": "communications:view" in capabilities,
        "matter_research": "authorities:search" in capabilities,
    }
    return tuple(
        source_type for source_type in MATTER_MODULE_SOURCE_TYPES if gates.get(source_type, True)
    )


def _words(value: object | None) -> str:
    text = str(getattr(value, "value", value) or "").strip()
    return text.replace("_", " ") if text else "not recorded"


def _day(value: date | datetime | None) -> str:
    if value is None:
        return "not recorded"
    if isinstance(value, datetime):
        return value.date().isoformat()
    return value.isoformat()


def _money(currency: str | None, minor: int | None) -> str:
    return f"{currency or 'INR'} {(minor or 0) / 100:.2f}"


def _plural(count: int, singular: str, plural: str | None = None) -> str:
    return f"{count} {singular if count == 1 else (plural or singular + 's')}"


def _counts(values: Mapping[str, int]) -> str:
    return ", ".join(f"{count} {_words(key)}" for key, count in sorted(values.items())) or "none"


class _LocalOnly:
    """Filenames of a Matter's local-only documents, matched case-insensitively."""

    def __init__(self, names: Iterable[str | None]) -> None:
        self._names = sorted({name.casefold() for name in names if name and name.strip()})

    def mentioned(self, *values: object | None) -> bool:
        if not self._names:
            return False
        text = " ".join(str(value) for value in values if value).casefold()
        return any(name in text for name in self._names)


def _withheld(count: int, what: str) -> str:
    return f" {count} {what} that mention local-only documents are withheld." if count else ""


def _ranked(
    session: Session,
    model,
    *,
    partition,
    order_by: tuple,
    where: Sequence,
    limit: int,
    columns: Sequence | None = None,
    options: Sequence = (),
) -> tuple[dict[str, list], dict[str, int]]:
    """The newest ``limit`` rows per Matter plus each Matter's total, in one statement.

    ``columns`` limits the loaded columns, so large text and JSON columns the
    source never renders stay in the database. ``options`` attaches eager
    loader options (such as ``selectinload``) directly to the ranked query so
    callers do not re-fetch the same parent rows.
    """

    ranked = (
        select(
            model.id.label("row_id"),
            func.row_number().over(partition_by=partition, order_by=order_by).label("position"),
            func.count().over(partition_by=partition).label("total"),
        )
        .where(*where)
        .subquery()
    )
    rows: dict[str, list] = defaultdict(list)
    totals: dict[str, int] = {}
    statement = (
        select(model, ranked.c.total)
        .join(ranked, ranked.c.row_id == model.id)
        .where(ranked.c.position <= limit)
        .order_by(ranked.c.position.asc(), ranked.c.row_id.asc())
        .execution_options(populate_existing=True)
    )
    load_options: list = []
    if columns:
        load_options.append(load_only(*columns))
    if options:
        load_options.extend(options)
    if load_options:
        statement = statement.options(*load_options)
    # Ordered by rank, so each Matter's list is newest first.
    for row, total in session.execute(statement).all():
        key = getattr(row, partition.key)
        rows[key].append(row)
        totals[key] = int(total)
    return dict(rows), totals


def _names(
    session: Session,
    *,
    company_id: str,
    membership_ids: Iterable[str | None],
    known_names: dict[str, str | None] | None = None,
) -> dict[str, str]:
    ids = {membership_id for membership_id in membership_ids if membership_id}
    if not ids:
        return {}
    if known_names is None:
        return dict(
            session.execute(
                select(CompanyMembership.id, User.full_name)
                .join(User, User.id == CompanyMembership.user_id)
                .where(CompanyMembership.company_id == company_id, CompanyMembership.id.in_(ids))
            ).all()
        )
    missing = ids - known_names.keys()
    if missing:
        fetched = dict(
            session.execute(
                select(CompanyMembership.id, User.full_name)
                .join(User, User.id == CompanyMembership.user_id)
                .where(
                    CompanyMembership.company_id == company_id,
                    CompanyMembership.id.in_(missing),
                )
            ).all()
        )
        for membership_id in missing:
            known_names[membership_id] = fetched.get(membership_id)
    return {
        membership_id: name
        for membership_id in ids
        if (name := known_names.get(membership_id)) is not None
    }


def _timeline(
    session: Session, *, matter_ids: list[str], local: Mapping[str, _LocalOnly], local_ids: set[str]
) -> dict[str, str]:
    orders, order_totals = _ranked(
        session,
        MatterCourtOrder,
        partition=MatterCourtOrder.matter_id,
        order_by=(MatterCourtOrder.order_date.desc(), MatterCourtOrder.id.desc()),
        where=(MatterCourtOrder.matter_id.in_(matter_ids),),
        limit=ROW_LIMIT,
        # The full order text is never rendered.
        columns=(
            MatterCourtOrder.id,
            MatterCourtOrder.matter_id,
            MatterCourtOrder.order_date,
            MatterCourtOrder.title,
            MatterCourtOrder.summary,
            MatterCourtOrder.order_kind,
            MatterCourtOrder.is_interim_order,
            MatterCourtOrder.stay_status,
            MatterCourtOrder.stay_effective_until,
            MatterCourtOrder.bench_name,
            MatterCourtOrder.order_attachment_id,
        ),
    )
    activity, activity_totals = _ranked(
        session,
        MatterActivity,
        partition=MatterActivity.matter_id,
        order_by=(MatterActivity.created_at.desc(), MatterActivity.id.desc()),
        where=(MatterActivity.matter_id.in_(matter_ids),),
        limit=ACTIVITY_LIMIT,
    )
    out: dict[str, str] = {}
    for matter_id in matter_ids:
        names = local[matter_id]
        withheld_orders = 0
        withheld_activity = 0
        order_items: list[str] = []
        for order in orders.get(matter_id, []):
            if order.order_attachment_id in local_ids or names.mentioned(
                order.title, order.summary, order.bench_name
            ):
                withheld_orders += 1
                continue
            kind = _words(order.order_kind or "daily_order")
            stay = order.stay_status if order.stay_status not in (None, "", "none") else None
            order_items.append(
                f"{_day(order.order_date)} court order {_quoted(order.title, limit=100)} ({kind}"
                + (", interim" if order.is_interim_order else "")
                + (
                    f", stay {_words(stay)}"
                    + (
                        f" until {_day(order.stay_effective_until)}"
                        if order.stay_effective_until
                        else ""
                    )
                    if stay
                    else ""
                )
                + (f", bench {_quoted(order.bench_name, limit=80)}" if order.bench_name else "")
                + f"): {_quoted(order.summary, limit=160)}"
            )
        activity_items: list[str] = []
        for row in activity.get(matter_id, []):
            kind = (row.event_type or "").casefold()
            if any(fragment in kind for fragment in _DOCUMENT_ACTIVITY_FRAGMENTS):
                activity_items.append(f"{_day(row.created_at)} {_words(row.event_type)}")
                continue
            if names.mentioned(row.title, row.detail):
                withheld_activity += 1
                continue
            activity_items.append(
                f"{_day(row.created_at)} {_quoted(row.title, limit=80)}"
                + (f": {_quoted(row.detail, limit=120)}" if row.detail else "")
            )
        out[matter_id] = (
            _bounded_items(
                "Court orders, newest first",
                order_items,
                total=order_totals.get(matter_id, 0) - withheld_orders,
                budget=_BUDGET // 2,
            )
            + " "
            + _bounded_items(
                "Recorded activity, newest first",
                activity_items,
                total=activity_totals.get(matter_id, 0) - withheld_activity,
                budget=_BUDGET // 2,
            )
            + _withheld(withheld_orders + withheld_activity, "timeline entries")
        )
    return out


def _notes(
    session: Session,
    *,
    company_id: str,
    matter_ids: list[str],
    local: Mapping[str, _LocalOnly],
    known_names: dict[str, str | None] | None = None,
    prefetched: tuple[dict[str, list[MatterNote]], dict[str, int]] | None = None,
) -> dict[str, str]:
    """Internal notes from the Matter overview, where partner directions are recorded."""

    if prefetched is None:
        rows, totals = _ranked(
            session,
            MatterNote,
            partition=MatterNote.matter_id,
            order_by=(MatterNote.created_at.desc(), MatterNote.id.desc()),
            where=(MatterNote.matter_id.in_(matter_ids),),
            limit=ROW_LIMIT,
        )
    else:
        rows, totals = prefetched
    names = _names(
        session,
        company_id=company_id,
        membership_ids=(row.author_membership_id for values in rows.values() for row in values),
        known_names=known_names,
    )
    out: dict[str, str] = {}
    for matter_id in matter_ids:
        items = []
        withheld = 0
        for note in rows.get(matter_id, []):
            if local[matter_id].mentioned(note.body):
                withheld += 1
                continue
            author = names.get(note.author_membership_id)
            items.append(
                f"{_day(note.created_at)} note by "
                + (_quoted(author, limit=60) if author else "a former member")
                + f": {_quoted(note.body, limit=240)}"
            )
        out[matter_id] = _bounded_items(
            "Matter notes, newest first",
            items,
            total=totals.get(matter_id, 0) - withheld,
            budget=_BUDGET,
        ) + _withheld(withheld, "note(s)")
    return out


def _notice_item(
    *,
    direction: str | None,
    subject: str | None,
    notice_type: str | None,
    state: str | None,
    received_on: date | None,
    sent_on: date | None,
    reply_due_on: date | None,
    reply_required: bool,
    reply_sent: bool,
    received_from: str | None,
    authority: str | None,
    about: str | None,
) -> str:
    details = [f"state {_quoted(state or 'Open', limit=40)}"]
    if notice_type:
        details.append(f"type {_quoted(notice_type, limit=60)}")
    if received_on:
        details.append(f"received {_day(received_on)}")
    if sent_on:
        details.append(f"sent {_day(sent_on)}")
    if reply_due_on:
        details.append(f"reply due {_day(reply_due_on)}")
    details.append(
        "reply sent" if reply_sent else "reply required" if reply_required else "no reply required"
    )
    if received_from:
        details.append(f"from {_quoted(received_from, limit=80)}")
    if authority:
        details.append(f"authority {_quoted(authority, limit=80)}")
    return (
        f"{direction if direction in ('received', 'sent') else 'received'} notice "
        f"{_quoted(subject or 'Untitled notice', limit=120)} ({', '.join(details)})"
        + (f": {_quoted(about, limit=160)}" if about else "")
    )


def _legacy_primary_notice(row: MatterAttachment) -> bool:
    """``notices._legacy_primary_filter`` for attachments already loaded."""

    return (
        row.document_type == "notice"
        and row.notice_parent_attachment_id is None
        and row.notice_document_role in (None, "notice")
    )


def _notices(
    session: Session,
    *,
    context: SessionContext,
    matter_ids: list[str],
    local: Mapping[str, _LocalOnly],
    attachments: Mapping[str, Sequence[MatterAttachment]],
) -> dict[str, str]:
    from caseops_api.services.notices import _hidden_notice_link_exists

    company_id = context.company.id
    # Standalone notices: the newest ROW_LIMIT per Matter, ordered like the
    # notice register, with each Matter's total from the same statement.
    business = func.coalesce(
        CompanyNotice.received_on, CompanyNotice.sent_on, CompanyNotice.reply_due_on
    )
    ranked = (
        select(
            CompanyNoticeMatterLink.id.label("link_id"),
            func.row_number()
            .over(
                partition_by=CompanyNoticeMatterLink.matter_id,
                order_by=(
                    business.desc().nulls_last(),
                    CompanyNotice.created_at.desc(),
                    CompanyNotice.id.desc(),
                ),
            )
            .label("position"),
            func.count().over(partition_by=CompanyNoticeMatterLink.matter_id).label("total"),
        )
        .join(CompanyNotice, CompanyNotice.id == CompanyNoticeMatterLink.notice_id)
        .where(
            CompanyNoticeMatterLink.matter_id.in_(matter_ids),
            CompanyNoticeMatterLink.company_id == company_id,
            CompanyNotice.company_id == company_id,
            # A notice linked to any Matter the reader cannot see stays hidden.
            ~_hidden_notice_link_exists(session, context=context),
        )
        .subquery()
    )
    # (business date, created, id, item text or None when withheld)
    rows: dict[str, list[tuple[date | None, datetime | None, str, str | None]]] = defaultdict(list)
    totals: dict[str, int] = defaultdict(int)
    withheld_local: dict[str, int] = defaultdict(int)
    for matter_id, notice, total in session.execute(
        select(CompanyNoticeMatterLink.matter_id, CompanyNotice, ranked.c.total)
        .join(ranked, ranked.c.link_id == CompanyNoticeMatterLink.id)
        .join(CompanyNotice, CompanyNotice.id == CompanyNoticeMatterLink.notice_id)
        .where(ranked.c.position <= ROW_LIMIT)
        .options(
            load_only(
                CompanyNotice.id,
                CompanyNotice.company_id,
                CompanyNotice.direction,
                CompanyNotice.subject,
                CompanyNotice.notice_type,
                CompanyNotice.status,
                CompanyNotice.received_on,
                CompanyNotice.sent_on,
                CompanyNotice.reply_due_on,
                CompanyNotice.reply_required,
                CompanyNotice.reply_sent,
                CompanyNotice.received_from,
                CompanyNotice.authority,
                CompanyNotice.summary,
                CompanyNotice.created_at,
            )
        )
        .execution_options(populate_existing=True)
    ).all():
        totals[matter_id] = int(total)
        values = (
            notice.subject,
            notice.notice_type,
            notice.status,
            notice.received_from,
            notice.authority,
            notice.summary,
        )
        text = (
            None
            if local[matter_id].mentioned(*values)
            else _notice_item(
                direction=notice.direction,
                subject=notice.subject,
                notice_type=notice.notice_type,
                state=notice.status,
                received_on=notice.received_on,
                sent_on=notice.sent_on,
                reply_due_on=notice.reply_due_on,
                reply_required=bool(notice.reply_required),
                reply_sent=bool(notice.reply_sent),
                received_from=notice.received_from,
                authority=notice.authority,
                about=notice.summary,
            )
        )
        rows[matter_id].append(
            (
                notice.received_on or notice.sent_on or notice.reply_due_on,
                notice.created_at,
                notice.id,
                text,
            )
        )
    # Legacy notice attachments are already loaded with the Matter's
    # documents; no second read.
    for matter_id in matter_ids:
        for attachment in attachments.get(matter_id, ()):
            if not _legacy_primary_notice(attachment):
                continue
            if attachment.native_local_processing_only:
                withheld_local[matter_id] += 1
                continue
            totals[matter_id] += 1
            values = (
                attachment.notice_subject,
                attachment.notice_type,
                attachment.notice_status,
                attachment.notice_received_from,
                attachment.notice_authority,
                attachment.notice_summary,
            )
            direction = attachment.notice_direction
            received_on = attachment.notice_received_on or (
                attachment.document_date if direction != "sent" else None
            )
            sent_on = attachment.notice_sent_on or (
                attachment.document_date if direction == "sent" else None
            )
            text = (
                None
                if local[matter_id].mentioned(*values)
                else _notice_item(
                    direction=direction,
                    # The register falls back to the filename; the assistant never does.
                    subject=attachment.notice_subject,
                    notice_type=attachment.notice_type,
                    state=attachment.notice_status,
                    received_on=received_on,
                    sent_on=sent_on,
                    reply_due_on=attachment.notice_reply_due_on,
                    reply_required=bool(attachment.notice_reply_required),
                    reply_sent=bool(attachment.notice_reply_sent),
                    received_from=attachment.notice_received_from,
                    authority=attachment.notice_authority,
                    about=attachment.notice_summary,
                )
            )
            rows[matter_id].append(
                (
                    received_on or sent_on or attachment.notice_reply_due_on,
                    attachment.created_at,
                    attachment.id,
                    text,
                )
            )
    out: dict[str, str] = {}
    for matter_id in matter_ids:
        listed = sorted(
            rows.get(matter_id, []),
            key=lambda row: (
                row[0] is not None,
                row[0] or date.min,
                row[1].replace(tzinfo=None) if row[1] else datetime.min,
                row[2],
            ),
            reverse=True,
        )[:ROW_LIMIT]
        items = [text for *_rest, text in listed if text is not None]
        mentions = len(listed) - len(items)
        out[matter_id] = _bounded_items(
            "Notices, newest first",
            items,
            total=totals.get(matter_id, 0) - mentions,
            budget=_BUDGET,
        ) + _withheld(mentions + withheld_local.get(matter_id, 0), "notice(s)")
    return out


_DRAFT_COLUMNS = (
    Draft.id,
    Draft.company_id,
    Draft.matter_id,
    Draft.title,
    Draft.draft_type,
    Draft.status,
    Draft.updated_at,
)


def _drafts(session: Session, *, context: SessionContext, matter_ids: list[str]) -> dict[str, str]:
    from caseops_api.services.drafting import _private_draft_sources_current

    windows, totals = _ranked(
        session,
        Draft,
        partition=Draft.matter_id,
        order_by=(Draft.updated_at.desc(), Draft.id.desc()),
        where=(Draft.company_id == context.company.id, Draft.matter_id.in_(matter_ids)),
        limit=ROW_LIMIT,
        columns=_DRAFT_COLUMNS,
        # Versions' manifests and reviews for the listed drafts only.
        options=(
            selectinload(Draft.versions).load_only(
                DraftVersion.id,
                DraftVersion.draft_id,
                DraftVersion.revision,
                DraftVersion.source_manifest_json,
            ),
            selectinload(Draft.reviews).load_only(
                DraftReview.id,
                DraftReview.draft_id,
                DraftReview.action,
                DraftReview.created_at,
            ),
        ),
    )
    drafts = [draft for matter_id in matter_ids for draft in windows.get(matter_id, [])]
    # The Drafts tab never lists a draft whose private sources are no longer
    # current for this reader; neither does the assistant. Its count is not
    # stated, so a hidden draft is not revealed by arithmetic either.
    current = _private_draft_sources_current(session, context=context, drafts=drafts)
    items: dict[str, list[str]] = defaultdict(list)
    for draft, is_current in zip(drafts, current, strict=True):
        if not is_current:
            continue
        revision = max((version.revision for version in draft.versions), default=None)
        review = max(draft.reviews, key=lambda row: (row.created_at, row.id), default=None)
        items[draft.matter_id].append(
            f"draft {_quoted(draft.title, limit=120)} ({_words(draft.draft_type)}, "
            f"{_words(draft.status)}, "
            + (f"version {revision}" if revision is not None else "no generated version")
            + (
                f", last review {_words(review.action)} on {_day(review.created_at)}"
                if review is not None
                else ", not reviewed"
            )
            + f", updated {_day(draft.updated_at)})"
        )
    return {
        matter_id: _bounded_items(
            "Drafts, latest first",
            items.get(matter_id, []),
            total=len(items.get(matter_id, [])),
            budget=_BUDGET,
        )
        + (
            " Older drafts are not listed."
            if totals.get(matter_id, 0) > len(windows.get(matter_id, []))
            else ""
        )
        for matter_id in matter_ids
    }


_RECOMMENDATION_COLUMNS = (
    Recommendation.id,
    Recommendation.company_id,
    Recommendation.matter_id,
    Recommendation.type,
    Recommendation.title,
    Recommendation.status,
    Recommendation.confidence,
    Recommendation.review_state,
    Recommendation.primary_option_index,
    Recommendation.created_at,
)


_RECOMMENDATION_OPTIONS = (
    selectinload(Recommendation.options).load_only(
        RecommendationOption.id,
        RecommendationOption.recommendation_id,
        RecommendationOption.rank,
        RecommendationOption.label,
    ),
    selectinload(Recommendation.decisions).load_only(
        RecommendationDecision.id,
        RecommendationDecision.recommendation_id,
        RecommendationDecision.decision,
        RecommendationDecision.created_at,
    ),
)

_STRATEGY_RECOMMENDATION_COLUMNS = (
    Recommendation.id,
    Recommendation.company_id,
    Recommendation.matter_id,
    Recommendation.title,
    Recommendation.status,
    Recommendation.review_state,
    Recommendation.created_at,
    Recommendation.strategy_payload_json,
)


def _ranked_recommendations_and_strategy(
    session: Session,
    *,
    company_id: str,
    matter_ids: list[str],
) -> tuple[dict[str, list[Recommendation]], dict[str, int], dict[str, list[Recommendation]]]:
    """Fetch top AI recommendations and the latest generated strategy in one window query."""

    is_strategy = case((Recommendation.type == "litigation_strategy", 1), else_=0)
    ranked = (
        select(
            Recommendation.id.label("row_id"),
            is_strategy.label("is_strategy"),
            func.row_number()
            .over(
                partition_by=(Recommendation.matter_id, is_strategy),
                order_by=(Recommendation.created_at.desc(), Recommendation.id.desc()),
            )
            .label("position"),
            func.count()
            .over(partition_by=(Recommendation.matter_id, is_strategy))
            .label("total"),
        )
        .where(
            Recommendation.company_id == company_id,
            Recommendation.matter_id.in_(matter_ids),
            Recommendation.type != "intelligent_review",
        )
        .subquery()
    )
    statement = (
        select(Recommendation, ranked.c.is_strategy, ranked.c.total)
        .join(ranked, ranked.c.row_id == Recommendation.id)
        .where(
            or_(
                and_(ranked.c.is_strategy == 0, ranked.c.position <= ROW_LIMIT),
                and_(ranked.c.is_strategy == 1, ranked.c.position <= 1),
            )
        )
        .order_by(ranked.c.position.asc(), ranked.c.row_id.asc())
        .options(
            load_only(*_RECOMMENDATION_COLUMNS, Recommendation.strategy_payload_json),
            *_RECOMMENDATION_OPTIONS,
        )
        .execution_options(populate_existing=True)
    )
    recommendations: dict[str, list[Recommendation]] = defaultdict(list)
    recommendation_totals: dict[str, int] = {}
    strategies: dict[str, list[Recommendation]] = defaultdict(list)
    for row, row_is_strategy, total in session.execute(statement).all():
        if row_is_strategy:
            strategies[row.matter_id].append(row)
        else:
            recommendations[row.matter_id].append(row)
            recommendation_totals[row.matter_id] = int(total)
    return dict(recommendations), recommendation_totals, dict(strategies)


def _recommendations(
    session: Session,
    *,
    company_id: str,
    matter_ids: list[str],
    prefetched: tuple[dict[str, list[Recommendation]], dict[str, int]] | None = None,
) -> dict[str, str]:
    if prefetched is None:
        rows, totals = _ranked(
            session,
            Recommendation,
            partition=Recommendation.matter_id,
            order_by=(Recommendation.created_at.desc(), Recommendation.id.desc()),
            where=(
                Recommendation.company_id == company_id,
                Recommendation.matter_id.in_(matter_ids),
                # The AI Recommendations tab never lists intelligent reviews, and
                # generated litigation strategies belong to the strategy source.
                Recommendation.type.not_in(("intelligent_review", "litigation_strategy")),
            ),
            limit=ROW_LIMIT,
            columns=_RECOMMENDATION_COLUMNS,
            # Options and decisions for the listed rows only (two statements).
            options=_RECOMMENDATION_OPTIONS,
        )
    else:
        rows, totals = prefetched
    out: dict[str, str] = {}
    for matter_id in matter_ids:
        items = []
        for recommendation in rows.get(matter_id, []):
            primary = next(
                (
                    option
                    for option in recommendation.options
                    if option.rank == recommendation.primary_option_index
                ),
                None,
            )
            decision = max(
                recommendation.decisions, key=lambda row: (row.created_at, row.id), default=None
            )
            items.append(
                f"{_words(recommendation.type)} recommendation "
                f"{_quoted(recommendation.title, limit=120)} ({_words(recommendation.status)}, "
                f"confidence {_words(recommendation.confidence)}, review "
                f"{_words(recommendation.review_state)}, created {_day(recommendation.created_at)})"
                + (f": primary option {_quoted(primary.label, limit=140)}" if primary else "")
                + (
                    f"; decision {_words(decision.decision)} on {_day(decision.created_at)}"
                    if decision is not None
                    else "; no decision recorded"
                )
            )
        out[matter_id] = _bounded_items(
            "AI recommendations, latest first",
            items,
            total=totals.get(matter_id, 0),
            budget=_BUDGET,
        )
    return out


_RESEARCH_COLUMNS = (
    ResearchAnswer.id,
    ResearchAnswer.company_id,
    ResearchAnswer.matter_id,
    ResearchAnswer.context_matter_id,
    ResearchAnswer.created_by_membership_id,
    ResearchAnswer.query,
    ResearchAnswer.status,
    ResearchAnswer.answer_json,
    ResearchAnswer.created_at,
)


def _research(
    session: Session, *, context: SessionContext, matter_ids: list[str]
) -> dict[str, str]:
    # The Research reader rule, as two windows: answers saved to a visible
    # Matter, and answers this reader launched from it and saved elsewhere or
    # nowhere. Each window holds the newest ROW_LIMIT per Matter.
    order_by = (ResearchAnswer.created_at.desc(), ResearchAnswer.id.desc())
    saved, saved_totals = _ranked(
        session,
        ResearchAnswer,
        partition=ResearchAnswer.matter_id,
        order_by=order_by,
        where=(
            ResearchAnswer.company_id == context.company.id,
            ResearchAnswer.matter_id.in_(matter_ids),
        ),
        limit=ROW_LIMIT,
        columns=_RESEARCH_COLUMNS,
    )
    launched, launched_totals = _ranked(
        session,
        ResearchAnswer,
        partition=ResearchAnswer.context_matter_id,
        order_by=order_by,
        where=(
            ResearchAnswer.company_id == context.company.id,
            ResearchAnswer.context_matter_id.in_(matter_ids),
            ResearchAnswer.created_by_membership_id == context.membership.id,
            or_(
                ResearchAnswer.matter_id.is_(None),
                ResearchAnswer.matter_id != ResearchAnswer.context_matter_id,
            ),
        ),
        limit=ROW_LIMIT,
        columns=_RESEARCH_COLUMNS,
    )
    out: dict[str, str] = {}
    for matter_id in matter_ids:
        answers = sorted(
            [*saved.get(matter_id, []), *launched.get(matter_id, [])],
            key=lambda row: (row.created_at.replace(tzinfo=None), row.id),
            reverse=True,
        )[:ROW_LIMIT]
        items = []
        for answer in answers:
            short = None
            if answer.status == "answered" and answer.answer_json:
                try:
                    payload = json.loads(answer.answer_json)
                except (TypeError, ValueError):
                    payload = None
                if isinstance(payload, dict) and isinstance(payload.get("short_answer"), str):
                    short = payload["short_answer"]
            items.append(
                f"{_day(answer.created_at)} research question {_quoted(answer.query, limit=160)} "
                f"({_words(answer.status)}"
                + (
                    ", saved to this matter"
                    if answer.matter_id == matter_id
                    else ", launched from this matter"
                )
                + ")"
                + (f": {_quoted(short, limit=240)}" if short else "")
            )
        out[matter_id] = _bounded_items(
            "Research answers, latest first",
            items,
            total=saved_totals.get(matter_id, 0) + launched_totals.get(matter_id, 0),
            budget=_BUDGET,
        )
    return out


def _strategy(
    session: Session,
    *,
    company_id: str,
    matter_ids: list[str],
    codes: Mapping[str, str],
    known_names: dict[str, str | None] | None = None,
    prefetched_entries: tuple[dict[str, list[MatterStrategyEntry]], dict[str, int]] | None = None,
    prefetched_generated: dict[str, list[Recommendation]] | None = None,
) -> dict[str, str]:
    """Strategy entries and the latest generated strategy, budgeted to fit whole.

    The generated strategy is bounded field by field (its next best actions
    always survive) and the entries take the remaining room, cut only at an
    entry boundary with the cut stated, so ``MAX_SOURCE_TEXT_CHARS`` never
    truncates this source mid-sentence.
    """

    from caseops_api.schemas.litigation_strategy import LitigationStrategyPayload

    if prefetched_entries is None:
        entries, totals = _ranked(
            session,
            MatterStrategyEntry,
            partition=MatterStrategyEntry.matter_id,
            order_by=(
                MatterStrategyEntry.updated_at.desc(),
                MatterStrategyEntry.created_at.desc(),
                MatterStrategyEntry.id.desc(),
            ),
            where=(
                MatterStrategyEntry.company_id == company_id,
                MatterStrategyEntry.matter_id.in_(matter_ids),
            ),
            limit=ROW_LIMIT,
        )
    else:
        entries, totals = prefetched_entries
    if prefetched_generated is None:
        generated, _generated_totals = _ranked(
            session,
            Recommendation,
            partition=Recommendation.matter_id,
            order_by=(Recommendation.created_at.desc(), Recommendation.id.desc()),
            where=(
                Recommendation.company_id == company_id,
                Recommendation.matter_id.in_(matter_ids),
                Recommendation.type == "litigation_strategy",
            ),
            limit=1,
            columns=_STRATEGY_RECOMMENDATION_COLUMNS,
        )
    else:
        generated = prefetched_generated
    names = _names(
        session,
        company_id=company_id,
        membership_ids=(row.owner_membership_id for rows in entries.values() for row in rows),
        known_names=known_names,
    )
    out: dict[str, str] = {}
    for matter_id in matter_ids:
        latest = (generated.get(matter_id) or [None])[0]
        if latest is None:
            tail = " Generated litigation strategy: none recorded."
        else:
            try:
                payload = LitigationStrategyPayload.model_validate_json(
                    latest.strategy_payload_json or ""
                )
            except ValueError:
                payload = None
            tail = (
                f" Latest generated litigation strategy {_quoted(latest.title, limit=70)} "
                f"({_words(latest.status)}, review {_words(latest.review_state)}, created "
                f"{_day(latest.created_at)})"
            )
            if payload is None:
                tail += ": its structured plan is not available."
            else:
                actions = "; ".join(
                    _quoted(action.action, limit=80) for action in payload.next_best_actions[:3]
                )
                tail += (
                    f": current posture {_quoted(payload.current_posture, limit=150)}; "
                    f"recommended route {_quoted(payload.recommended_route.label, limit=100)}"
                    + (f"; next best actions {actions}" if actions else "")
                    + "."
                )
        items = [
            f"strategy {_words(entry.entry_type)} {_quoted(entry.title, limit=100)} "
            f"({_words(entry.status)}, owner "
            + (
                _quoted(names[entry.owner_membership_id], limit=60)
                if entry.owner_membership_id in names
                else "unassigned"
            )
            + f", updated {_day(entry.updated_at)}): {_quoted(entry.body, limit=360)}"
            for entry in entries.get(matter_id, [])
        ]
        preamble = _PREAMBLES["matter_strategy"].format(code=codes[matter_id])
        # Room left for the entries' items; the heading and its bound note
        # ("(15, showing the first 2): ") take up to 70 characters.
        budget = MAX_SOURCE_TEXT_CHARS - len(preamble) - 1 - len(tail) - 70
        out[matter_id] = (
            _bounded_items(
                "Strategy plan entries, latest first",
                items,
                total=totals.get(matter_id, 0),
                budget=budget,
            )
            + tail
        )
    return out


def _predictive(session: Session, *, company_id: str, matter_ids: list[str]) -> dict[str, str]:
    runs, _totals = _ranked(
        session,
        PredictiveSignalRun,
        partition=PredictiveSignalRun.matter_id,
        order_by=(PredictiveSignalRun.created_at.desc(), PredictiveSignalRun.id.desc()),
        where=(
            PredictiveSignalRun.company_id == company_id,
            PredictiveSignalRun.matter_id.in_(matter_ids),
        ),
        limit=1,
    )
    latest = {matter_id: rows[0] for matter_id, rows in runs.items()}
    items: dict[str, list[PredictiveSignalItem]] = defaultdict(list)
    if latest:
        for item in session.scalars(
            select(PredictiveSignalItem)
            .where(
                PredictiveSignalItem.company_id == company_id,
                PredictiveSignalItem.run_id.in_([run.id for run in latest.values()]),
            )
            .order_by(PredictiveSignalItem.created_at.asc(), PredictiveSignalItem.id.asc())
            .execution_options(populate_existing=True)
        ).all():
            items[item.matter_id].append(item)
    out: dict[str, str] = {}
    for matter_id in matter_ids:
        run = latest.get(matter_id)
        if run is None:
            out[matter_id] = "Saved predictive runs: none recorded."
            continue
        signals = [
            f"{_quoted(item.label, limit=100)} ({_words(item.status)}, estimate "
            + (_quoted(item.estimate_label, limit=60) if item.estimate_label else "none")
            + f", confidence {_words(item.confidence_label)}, sample size {item.sample_size})"
            for item in items.get(matter_id, [])
        ]
        out[matter_id] = (
            f"Latest saved predictive run: {_words(run.mode)} mode, evidence quality "
            f"{_words(run.evidence_quality)}, sample size {run.sample_size}. "
            + _bounded_items(
                "Signals in that run", signals, total=len(signals), budget=_BUDGET - 200
            )
            + " Predictive signals are statistical decision support from indexed sources and "
            "need lawyer review."
        )
    return out


def _intelligence_review(
    session: Session,
    *,
    company_id: str,
    matter_ids: list[str],
    local: Mapping[str, _LocalOnly],
    local_ids: set[str],
) -> dict[str, str]:
    signals, signal_totals = _ranked(
        session,
        MatterProceedingSignal,
        partition=MatterProceedingSignal.matter_id,
        order_by=(MatterProceedingSignal.created_at.desc(), MatterProceedingSignal.id.desc()),
        where=(
            MatterProceedingSignal.company_id == company_id,
            MatterProceedingSignal.matter_id.in_(matter_ids),
        ),
        limit=ROW_LIMIT,
    )
    order_ids = {row.court_order_id for rows in signals.values() for row in rows}
    local_orders = (
        set(
            session.scalars(
                select(MatterCourtOrder.id).where(
                    MatterCourtOrder.id.in_(order_ids),
                    MatterCourtOrder.order_attachment_id.in_(local_ids),
                )
            ).all()
        )
        if order_ids and local_ids
        else set()
    )
    sessions, session_totals = _ranked(
        session,
        MockHearingSession,
        partition=MockHearingSession.matter_id,
        order_by=(MockHearingSession.started_at.desc(), MockHearingSession.id.desc()),
        where=(
            MockHearingSession.company_id == company_id,
            MockHearingSession.matter_id.in_(matter_ids),
        ),
        limit=ROW_LIMIT,
    )
    actions, action_totals = _ranked(
        session,
        LitigationIntelligenceReviewAction,
        partition=LitigationIntelligenceReviewAction.matter_id,
        order_by=(
            LitigationIntelligenceReviewAction.created_at.desc(),
            LitigationIntelligenceReviewAction.id.desc(),
        ),
        where=(
            LitigationIntelligenceReviewAction.company_id == company_id,
            LitigationIntelligenceReviewAction.matter_id.in_(matter_ids),
        ),
        limit=ROW_LIMIT,
    )
    # Affidavit statements and questions are extracted document text: only
    # their counts and review states are listed.
    affidavit_runs: dict[str, int] = {}
    affidavit_counts: dict[str, dict[str, dict[str, int]]] = defaultdict(
        lambda: {"statements": {}, "questions": {}}
    )
    for kind, matter_id, review_status, count in session.execute(
        union_all(
            select(
                literal("runs").label("kind"),
                AffidavitIntelligenceRun.matter_id.label("matter_id"),
                literal("").label("review_status"),
                func.count(AffidavitIntelligenceRun.id).label("cnt"),
            )
            .where(
                AffidavitIntelligenceRun.company_id == company_id,
                AffidavitIntelligenceRun.matter_id.in_(matter_ids),
            )
            .group_by(AffidavitIntelligenceRun.matter_id),
            select(
                literal("statements").label("kind"),
                AffidavitStatement.matter_id.label("matter_id"),
                AffidavitStatement.review_status.label("review_status"),
                func.count(AffidavitStatement.id).label("cnt"),
            )
            .where(
                AffidavitStatement.company_id == company_id,
                AffidavitStatement.matter_id.in_(matter_ids),
            )
            .group_by(AffidavitStatement.matter_id, AffidavitStatement.review_status),
            select(
                literal("questions").label("kind"),
                AffidavitQuestion.matter_id.label("matter_id"),
                AffidavitQuestion.review_status.label("review_status"),
                func.count(AffidavitQuestion.id).label("cnt"),
            )
            .where(
                AffidavitQuestion.company_id == company_id,
                AffidavitQuestion.matter_id.in_(matter_ids),
            )
            .group_by(AffidavitQuestion.matter_id, AffidavitQuestion.review_status),
        )
    ).all():
        if kind == "runs":
            affidavit_runs[matter_id] = int(count)
        else:
            affidavit_counts[matter_id][kind][str(review_status)] = int(count)
    out: dict[str, str] = {}
    for matter_id in matter_ids:
        names = local[matter_id]
        signal_items = []
        for signal in signals.get(matter_id, []):
            text = signal.action_required or signal.signal_text
            keep_text = signal.court_order_id not in local_orders and not names.mentioned(
                signal.action_required, signal.signal_text
            )
            signal_items.append(
                f"{_words(signal.signal_type)} signal ({_words(signal.review_status)}, confidence "
                f"{_words(signal.confidence_label)}"
                + (f", due {_day(signal.due_on)}" if signal.due_on else "")
                + (f", hearing {_day(signal.hearing_on)}" if signal.hearing_on else "")
                + ")"
                + (f": {_quoted(text, limit=140)}" if text and keep_text else "")
            )
        session_items = [
            f"{_day(row.started_at)} {_words(row.mode)} mock hearing ({_words(row.status)}, "
            f"{_words(row.review_status)}, {row.answered_questions} of {row.total_questions} "
            f"questions answered, {_plural(row.contradiction_count, 'contradiction flag')}, "
            f"{row.review_required_count} needing review)"
            for row in sessions.get(matter_id, [])
        ]
        action_items = [
            f"{_day(row.created_at)} {_words(row.action)} on {_words(row.item_type)} "
            f"({_words(row.status_before)} to {_words(row.status_after)})"
            + (
                f": {_quoted(row.note, limit=120)}"
                if row.note and not names.mentioned(row.note)
                else ""
            )
            for row in actions.get(matter_id, [])
        ]
        counts = affidavit_counts.get(matter_id, {"statements": {}, "questions": {}})
        out[matter_id] = (
            _bounded_items(
                "Proceeding signals, latest first",
                signal_items,
                total=signal_totals.get(matter_id, 0),
                budget=_BUDGET // 3,
            )
            + " "
            + _bounded_items(
                "Mock hearings, latest first",
                session_items,
                total=session_totals.get(matter_id, 0),
                budget=_BUDGET // 4,
            )
            + " "
            + _bounded_items(
                "Review actions, latest first",
                action_items,
                total=action_totals.get(matter_id, 0),
                budget=_BUDGET // 4,
            )
            + f" Affidavit intelligence: {_plural(int(affidavit_runs.get(matter_id, 0)), 'run')}; "
            f"statements by review state: {_counts(counts['statements'])}; questions by review "
            f"state: {_counts(counts['questions'])}. Extracted affidavit text is not included."
        )
    return out


def _knowledge_graph(
    session: Session, *, company_id: str, matter_ids: list[str], predictive: bool
) -> dict[str, str]:
    runs, _totals = _ranked(
        session,
        LegalKnowledgeGraphRun,
        partition=LegalKnowledgeGraphRun.matter_id,
        order_by=(LegalKnowledgeGraphRun.updated_at.desc(), LegalKnowledgeGraphRun.id.desc()),
        where=(
            LegalKnowledgeGraphRun.company_id == company_id,
            LegalKnowledgeGraphRun.matter_id.in_(matter_ids),
        ),
        limit=1,
    )
    latest = {matter_id: rows[0] for matter_id, rows in runs.items()}
    run_ids = [run.id for run in latest.values()]
    node_counts: dict[str, dict[str, int]] = defaultdict(dict)
    edge_counts: dict[str, dict[str, int]] = defaultdict(dict)
    labels: dict[str, list[str]] = defaultdict(list)
    if run_ids:
        for entity, run_id, kind, count in session.execute(
            union_all(
                select(
                    literal("node").label("entity"),
                    LegalKnowledgeGraphNode.run_id.label("run_id"),
                    LegalKnowledgeGraphNode.node_type.label("kind"),
                    func.count(LegalKnowledgeGraphNode.id).label("cnt"),
                )
                .where(
                    LegalKnowledgeGraphNode.company_id == company_id,
                    LegalKnowledgeGraphNode.run_id.in_(run_ids),
                )
                .group_by(LegalKnowledgeGraphNode.run_id, LegalKnowledgeGraphNode.node_type),
                select(
                    literal("edge").label("entity"),
                    LegalKnowledgeGraphEdge.run_id.label("run_id"),
                    LegalKnowledgeGraphEdge.edge_type.label("kind"),
                    func.count(LegalKnowledgeGraphEdge.id).label("cnt"),
                )
                .where(
                    LegalKnowledgeGraphEdge.company_id == company_id,
                    LegalKnowledgeGraphEdge.run_id.in_(run_ids),
                )
                .group_by(LegalKnowledgeGraphEdge.run_id, LegalKnowledgeGraphEdge.edge_type),
            )
        ).all():
            target = node_counts if entity == "node" else edge_counts
            target[run_id][str(kind)] = int(count)
        # Labels only for node kinds that never derive from document text.
        for run_id, _node_type, label in session.execute(
            # DISTINCT with ORDER BY needs the ordered columns selected (PostgreSQL).
            select(
                LegalKnowledgeGraphNode.run_id,
                LegalKnowledgeGraphNode.node_type,
                LegalKnowledgeGraphNode.label,
            )
            .where(
                LegalKnowledgeGraphNode.company_id == company_id,
                LegalKnowledgeGraphNode.run_id.in_(run_ids),
                LegalKnowledgeGraphNode.node_type.in_(
                    _LABELLED_NODE_TYPES if predictive else ("review_action",)
                ),
            )
            .order_by(LegalKnowledgeGraphNode.node_type.asc(), LegalKnowledgeGraphNode.label.asc())
            .distinct()
        ).all():
            labels[run_id].append(_quoted(label, limit=80))
    out: dict[str, str] = {}
    for matter_id in matter_ids:
        run = latest.get(matter_id)
        if run is None:
            out[matter_id] = "Materialized graphs: none recorded."
            continue
        out[matter_id] = (
            f"Latest materialized graph ({_words(run.status)}): "
            f"{_plural(run.node_count, 'node')} and {_plural(run.edge_count, 'edge')} from "
            f"{_plural(run.source_record_count, 'source record')}. "
            f"Nodes by kind: {_counts(node_counts.get(run.id, {}))}. "
            f"Edges by kind: {_counts(edge_counts.get(run.id, {}))}. "
            + _bounded_items(
                "Predictive and review node labels" if predictive else "Review node labels",
                labels.get(run.id, []),
                total=len(labels.get(run.id, [])),
                budget=_BUDGET // 2,
            )
            + " Node descriptions and source quotes are not included."
        )
    return out


def _communications(
    session: Session, *, company_id: str, matter_ids: list[str], local: Mapping[str, _LocalOnly]
) -> dict[str, str]:
    from caseops_api.services.communications import _communication_title, _plain_body

    rows, totals = _ranked(
        session,
        Communication,
        partition=Communication.matter_id,
        order_by=(Communication.occurred_at.desc(), Communication.id.desc()),
        where=(Communication.company_id == company_id, Communication.matter_id.in_(matter_ids)),
        limit=ROW_LIMIT,
    )
    out: dict[str, str] = {}
    for matter_id in matter_ids:
        items = []
        withheld = 0
        for row in rows.get(matter_id, []):
            title = _communication_title(row)
            body = _plain_body(row)
            # Attachment references are never listed; a subject or body that
            # names a local-only document is withheld.
            if local[matter_id].mentioned(title, body):
                withheld += 1
                continue
            items.append(
                f"{_day(row.occurred_at)} {_words(row.channel)} {_words(row.direction)} "
                f"communication {_quoted(title, limit=120)} ({_words(row.status)})"
                + (f": {_quoted(body, limit=160)}" if body and body.strip() else "")
            )
        out[matter_id] = _bounded_items(
            "Communications, latest first",
            items,
            total=totals.get(matter_id, 0) - withheld,
            budget=_BUDGET,
        ) + _withheld(withheld, "communication(s)")
    return out


def _billing(session: Session, *, company_id: str, matter_ids: list[str]) -> dict[str, str]:
    invoices, totals = _ranked(
        session,
        MatterInvoice,
        partition=MatterInvoice.matter_id,
        order_by=(
            MatterInvoice.issued_on.desc(),
            MatterInvoice.created_at.desc(),
            MatterInvoice.id.desc(),
        ),
        where=(MatterInvoice.company_id == company_id, MatterInvoice.matter_id.in_(matter_ids)),
        limit=ROW_LIMIT,
    )
    billable = MatterTimeEntry.billable.is_(True)
    unbilled = and_(billable, MatterInvoiceLineItem.id.is_(None))
    time = {
        matter_id: (int(count), int(billable_minutes), int(unbilled_count), int(unbilled_minutes))
        for matter_id, count, billable_minutes, unbilled_count, unbilled_minutes in session.execute(
            select(
                MatterTimeEntry.matter_id,
                func.count(MatterTimeEntry.id),
                func.coalesce(
                    func.sum(case((billable, MatterTimeEntry.duration_minutes), else_=0)), 0
                ),
                func.coalesce(func.sum(case((unbilled, 1), else_=0)), 0),
                func.coalesce(
                    func.sum(case((unbilled, MatterTimeEntry.duration_minutes), else_=0)), 0
                ),
            )
            .outerjoin(
                MatterInvoiceLineItem, MatterInvoiceLineItem.time_entry_id == MatterTimeEntry.id
            )
            .where(MatterTimeEntry.matter_id.in_(matter_ids))
            .group_by(MatterTimeEntry.matter_id)
        ).all()
    }
    out: dict[str, str] = {}
    for matter_id in matter_ids:
        items = [
            f"invoice {_quoted(row.invoice_number, limit=60)} ({_words(row.status)}, total "
            f"{_money(row.currency, row.total_amount_minor)}, balance due "
            f"{_money(row.currency, row.balance_due_minor)}, issued {_day(row.issued_on)}, due "
            f"{_day(row.due_on)})"
            for row in invoices.get(matter_id, [])
        ]
        text = _bounded_items(
            "Invoices, latest first", items, total=totals.get(matter_id, 0), budget=_BUDGET - 220
        )
        count, billable_minutes, unbilled_count, unbilled_minutes = time.get(
            matter_id, (0, 0, 0, 0)
        )
        text += (
            f" Time entries: {count} recorded, {billable_minutes / 60:.2f} billable hours, "
            f"{_plural(unbilled_count, 'billable entry', 'billable entries')} not yet invoiced "
            f"({unbilled_minutes / 60:.2f} hours)."
            if count
            else " Time entries: none recorded."
        )
        out[matter_id] = text
    return out


def _audit_change_filter():
    # Whole words only: a word counts when "." or "_" (or the start or end of
    # the action) sits on both sides of it, so "review" never matches the
    # excluded "view", "research" never matches "search" and "reopened" never
    # matches "opened". Normalizing "_" -> "." with read-proven func.replace()
    # collapses the 12 shared dot/underscore suffixes (24 -> 12 LIKEs) and all
    # 20 four-delimiter exclusions (80 -> 20 LIKEs) from 124 -> 52 predicates
    # with identical whole-word semantics on both SQLite and PostgreSQL.
    # autoescape keeps "_" literal in dot-only/underscore-only LIKE patterns.
    normalized_action = func.replace(AuditEvent.action, "_", ".")
    words = literal(".") + func.lower(normalized_action) + literal(".")
    return and_(
        or_(
            *(
                normalized_action.endswith(f".{verb}", autoescape=True)
                for verb in _AUDIT_CHANGE_SHARED
            ),
            *(
                AuditEvent.action.endswith(f".{verb}", autoescape=True)
                for verb in _AUDIT_CHANGE_DOT_ONLY
            ),
            *(
                AuditEvent.action.endswith(f"_{suffix}", autoescape=True)
                for suffix in _AUDIT_CHANGE_UNDERSCORE_ONLY
            ),
        ),
        *(
            not_(words.contains(f".{word}.", autoescape=True))
            for word in _AUDIT_EXCLUDED_WORDS
        ),
    )


def _audit(session: Session, *, context: SessionContext, matter_ids: list[str]) -> dict[str, str]:
    from caseops_api.services.audit_exports import visible_ip_audit_events_filter

    rows, totals = _ranked(
        session,
        AuditEvent,
        partition=AuditEvent.matter_id,
        order_by=(AuditEvent.created_at.desc(), AuditEvent.id.desc()),
        where=(
            AuditEvent.company_id == context.company.id,
            AuditEvent.matter_id.in_(matter_ids),
            # The Matter Audit tab's own IP ethical-wall filter.
            visible_ip_audit_events_filter(session, context=context),
            AuditEvent.result == "success",
            _audit_change_filter(),
        ),
        limit=AUDIT_LIMIT,
        # Metadata, targets, IPs and user agents are never read.
        columns=(
            AuditEvent.id,
            AuditEvent.company_id,
            AuditEvent.matter_id,
            AuditEvent.action,
            AuditEvent.actor_type,
            AuditEvent.actor_label,
            AuditEvent.created_at,
        ),
    )
    out: dict[str, str] = {}
    for matter_id in matter_ids:
        # Action, actor and date only: metadata and targets can name files.
        items = [
            f"{_day(row.created_at)} {row.action} by "
            + (_quoted(row.actor_label, limit=80) if row.actor_label else _words(row.actor_type))
            for row in rows.get(matter_id, [])
        ]
        out[matter_id] = _bounded_items(
            "Recorded changes, newest first", items, total=totals.get(matter_id, 0), budget=_BUDGET
        )
    return out


_PREAMBLES = {
    "matter_notes": "Notes for matter {code}.",
    "matter_timeline": "Timeline for matter {code}.",
    "matter_notices": "Notices for matter {code}.",
    "matter_drafts": "Drafts for matter {code}. Draft text is not included.",
    "matter_recommendations": "AI recommendations for matter {code}.",
    "matter_research": "Research for matter {code}.",
    "matter_strategy": "Litigation strategy plan for matter {code}.",
    "matter_predictive": "Predictive intelligence for matter {code}.",
    "matter_intelligence_review": "Intelligence review for matter {code}.",
    "matter_knowledge_graph": "Knowledge graph for matter {code}.",
    "matter_communications": "Communications for matter {code}.",
    "matter_billing": "Billing and invoices for matter {code}.",
    "matter_audit": "Audit trail for matter {code}. Only recorded changes are listed.",
}


def matter_module_sources(
    session: Session,
    *,
    context: SessionContext,
    matters: Sequence[Matter],
    attachments: Mapping[str, Sequence[MatterAttachment]],
    source_types: frozenset[str] | None = None,
    known_names: Mapping[str, str | None] | None = None,
) -> dict[str, list[tuple[str, str, str, str]]]:
    """``(source type, label, href, text)`` per visible Matter, in tab order.

    ``matters`` must already be visible to the reader; ``attachments`` holds
    each Matter's attachments (local-only filenames, legacy notices).
    ``source_types`` limits the work to those types, for the post-answer
    re-check of the cited sources; gates still apply.
    """

    if not matters:
        return {}
    permitted = set(permitted_module_source_types(session, context=context))
    wanted = permitted if source_types is None else permitted & set(source_types)
    matter_ids = [matter.id for matter in matters]
    codes = {matter.id: matter.matter_code for matter in matters}
    company_id = context.company.id
    local = {
        matter_id: _LocalOnly(
            row.original_filename
            for row in attachments.get(matter_id, ())
            if row.native_local_processing_only
        )
        for matter_id in matter_ids
    }
    local_ids = {
        row.id
        for matter_id in matter_ids
        for row in attachments.get(matter_id, ())
        if row.native_local_processing_only
    }
    name_cache: dict[str, str | None] = dict(known_names) if known_names else {}
    prefetched_recommendations: (
        tuple[dict[str, list[Recommendation]], dict[str, int]] | None
    ) = None
    prefetched_generated_strategy: dict[str, list[Recommendation]] | None = None
    if "matter_recommendations" in wanted and "matter_strategy" in wanted:
        rec_rows, rec_totals, prefetched_generated_strategy = (
            _ranked_recommendations_and_strategy(
                session,
                company_id=company_id,
                matter_ids=matter_ids,
            )
        )
        prefetched_recommendations = (rec_rows, rec_totals)
    prefetched_notes: tuple[dict[str, list[MatterNote]], dict[str, int]] | None = None
    prefetched_strategy_entries: (
        tuple[dict[str, list[MatterStrategyEntry]], dict[str, int]] | None
    ) = None
    if "matter_notes" in wanted and "matter_strategy" in wanted:
        prefetched_notes = _ranked(
            session,
            MatterNote,
            partition=MatterNote.matter_id,
            order_by=(MatterNote.created_at.desc(), MatterNote.id.desc()),
            where=(MatterNote.matter_id.in_(matter_ids),),
            limit=ROW_LIMIT,
        )
        prefetched_strategy_entries = _ranked(
            session,
            MatterStrategyEntry,
            partition=MatterStrategyEntry.matter_id,
            order_by=(
                MatterStrategyEntry.updated_at.desc(),
                MatterStrategyEntry.created_at.desc(),
                MatterStrategyEntry.id.desc(),
            ),
            where=(
                MatterStrategyEntry.company_id == company_id,
                MatterStrategyEntry.matter_id.in_(matter_ids),
            ),
            limit=ROW_LIMIT,
        )
        _names(
            session,
            company_id=company_id,
            membership_ids=(
                *(
                    row.author_membership_id
                    for values in prefetched_notes[0].values()
                    for row in values
                ),
                *(
                    row.owner_membership_id
                    for values in prefetched_strategy_entries[0].values()
                    for row in values
                ),
            ),
            known_names=name_cache,
        )
    builders: dict[str, Callable[[], dict[str, str]]] = {
        "matter_notes": lambda: _notes(
            session,
            company_id=company_id,
            matter_ids=matter_ids,
            local=local,
            known_names=name_cache,
            prefetched=prefetched_notes,
        ),
        "matter_timeline": lambda: _timeline(
            session, matter_ids=matter_ids, local=local, local_ids=local_ids
        ),
        "matter_notices": lambda: _notices(
            session,
            context=context,
            matter_ids=matter_ids,
            local=local,
            attachments=attachments,
        ),
        "matter_drafts": lambda: _drafts(session, context=context, matter_ids=matter_ids),
        "matter_recommendations": lambda: _recommendations(
            session,
            company_id=company_id,
            matter_ids=matter_ids,
            prefetched=prefetched_recommendations,
        ),
        "matter_research": lambda: _research(session, context=context, matter_ids=matter_ids),
        "matter_strategy": lambda: _strategy(
            session,
            company_id=company_id,
            matter_ids=matter_ids,
            codes=codes,
            known_names=name_cache,
            prefetched_entries=prefetched_strategy_entries,
            prefetched_generated=prefetched_generated_strategy,
        ),
        "matter_predictive": lambda: _predictive(
            session, company_id=company_id, matter_ids=matter_ids
        ),
        "matter_intelligence_review": lambda: _intelligence_review(
            session, company_id=company_id, matter_ids=matter_ids, local=local, local_ids=local_ids
        ),
        "matter_knowledge_graph": lambda: _knowledge_graph(
            session,
            company_id=company_id,
            matter_ids=matter_ids,
            predictive="matter_predictive" in permitted,
        ),
        "matter_communications": lambda: _communications(
            session, company_id=company_id, matter_ids=matter_ids, local=local
        ),
        "matter_billing": lambda: _billing(session, company_id=company_id, matter_ids=matter_ids),
        "matter_audit": lambda: _audit(session, context=context, matter_ids=matter_ids),
    }
    rendered = {
        source_type: builders[source_type]()
        for source_type, _label, _href in MATTER_MODULE_SOURCES
        if source_type in wanted
    }
    out: dict[str, list[tuple[str, str, str, str]]] = {}
    for matter in matters:
        base = f"/app/matters/{matter.id}"
        out[matter.id] = [
            (
                source_type,
                label,
                href.format(base=base, matter_id=matter.id),
                _PREAMBLES[source_type].format(code=matter.matter_code)
                + " "
                + rendered[source_type][matter.id],
            )
            for source_type, label, href in MATTER_MODULE_SOURCES
            if source_type in rendered
        ]
    return out
