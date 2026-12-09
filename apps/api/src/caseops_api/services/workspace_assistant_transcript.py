"""Readable transcripts of an Ask Workspace conversation (Bug-006, 2026-12-02).

The tester's Download produced the raw JSON API object (schema version, ids,
hashes, token counts), which opened in a code editor. A user download is now a
readable document: plain text or PDF. Both are rendered from the same
``AssistantSessionExportResponse`` the JSON export returns, so hidden answers
stay redacted exactly as the API redacts them, and every source is named with
its link. The JSON format remains for integrations.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from datetime import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from caseops_api.schemas.workspace_assistant import (
    AssistantSessionExportResponse,
    AssistantTurnRecord,
)
from caseops_api.services.record_access_policy import visible_clients_filter

TRANSCRIPT_FORMATS = ("txt", "pdf")
_HIDDEN_NOTE = "This answer is hidden because its sources or your access changed."
_FOOTER = (
    "Answers are drawn only from the workspace records in scope at the time of each "
    "question and cite those records. They are not legal advice; review the cited "
    "records before relying on them."
)


def _zone(name: str | None) -> ZoneInfo:
    try:
        return ZoneInfo(name or "Asia/Kolkata")
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("Asia/Kolkata")


def _when(value: datetime, zone: ZoneInfo) -> str:
    local = value.astimezone(zone)
    return local.strftime("%d %b %Y, %H:%M ") + (local.tzname() or "")


def transcript_file_name(export: AssistantSessionExportResponse, extension: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", export.session.title.casefold()).strip("-")[:60]
    stamp = export.exported_at.strftime("%Y%m%d")
    return f"caseops-conversation-{slug or 'workspace'}-{stamp}.{extension}"


def _absolute(href: str | None, app_origin: str) -> str | None:
    if not href:
        return None
    if href.startswith(("https://", "http://")):
        return href
    return f"{app_origin.rstrip('/')}{href if href.startswith('/') else '/' + href}"


def _turn_heading(turn: AssistantTurnRecord, zone: ZoneInfo) -> str:
    who = "You" if turn.role == "user" else "CaseOps assistant"
    model = (
        f" · {turn.model.provider} {turn.model.model}"
        if turn.role == "assistant" and turn.model is not None
        else ""
    )
    return f"{who} · {_when(turn.created_at, zone)}{model}"


def _turn_body(turn: AssistantTurnRecord) -> str:
    if turn.render_status != "visible":
        return _HIDDEN_NOTE
    if turn.status == "failed":
        return turn.content or "The assistant could not answer this question."
    return turn.content


def _turn_sources(turn: AssistantTurnRecord, app_origin: str) -> list[str]:
    lines = []
    for citation in sorted(turn.citations, key=lambda item: item.ordinal):
        link = _absolute(citation.source_url, app_origin)
        lines.append(f"[{citation.ordinal}] {citation.label}" + (f" - {link}" if link else ""))
    return lines


def _header_lines(
    export: AssistantSessionExportResponse,
    *,
    workspace_name: str,
    scope_labels: Iterable[str],
    zone: ZoneInfo,
) -> list[tuple[str, str]]:
    scopes = "; ".join(scope_labels) or "No current scope"
    return [
        ("Conversation", export.session.title),
        ("Workspace", workspace_name),
        ("Scope", scopes),
        ("Status", export.session.status.capitalize()),
        ("Started", _when(export.session.created_at, zone)),
        ("Exported", _when(export.exported_at, zone)),
        ("Retained until", _when(export.session.retention_expires_at, zone)),
    ]


def assistant_transcript_text(
    export: AssistantSessionExportResponse,
    *,
    workspace_name: str,
    scope_labels: Iterable[str],
    timezone: str | None,
    app_origin: str,
) -> str:
    zone = _zone(timezone)
    lines = ["CaseOps - Ask this Workspace conversation", ""]
    for label, value in _header_lines(
        export, workspace_name=workspace_name, scope_labels=scope_labels, zone=zone
    ):
        lines.append(f"{label}: {value}")
    lines.append("")
    if not export.turns:
        lines.append("No questions were asked in this conversation.")
    for turn in export.turns:
        lines.append("-" * 72)
        lines.append(_turn_heading(turn, zone))
        lines.append("")
        lines.append(_turn_body(turn))
        if turn.render_status == "visible":
            sources = _turn_sources(turn, app_origin)
            if sources:
                lines.append("")
                lines.append("Sources:")
                lines.extend(f"  {source}" for source in sources)
            if turn.suggested_searches:
                lines.append("")
                lines.append("Suggested searches: " + "; ".join(turn.suggested_searches))
        lines.append("")
    lines.append("-" * 72)
    lines.append(_FOOTER)
    return "\n".join(lines).rstrip() + "\n"


def assistant_transcript_pdf(
    export: AssistantSessionExportResponse,
    *,
    workspace_name: str,
    scope_labels: Iterable[str],
    timezone: str | None,
    app_origin: str,
) -> bytes:
    from caseops_api.services.pdf_layout import TEXT_COLOR, pdf_text, safe_pdf_class

    zone = _zone(timezone)
    pdf_class = safe_pdf_class()

    class _TranscriptPdf(pdf_class):  # type: ignore[misc]
        def footer(self) -> None:
            self.set_y(-12)
            self.set_font("Helvetica", "", 8)
            self.set_text_color(*TEXT_COLOR)
            self.cell(0, 5, f"Page {self.page_no()} of {{nb}}", align="C")

    pdf = _TranscriptPdf(format="A4", unit="mm")
    pdf.set_auto_page_break(auto=True, margin=16)
    pdf.alias_nb_pages()
    pdf.add_page()
    pdf.set_text_color(*TEXT_COLOR)
    pdf.set_font("Helvetica", "B", 15)
    pdf.multi_cell(0, 8, "Ask this Workspace conversation", new_x="LMARGIN", new_y="NEXT")
    pdf.ln(1)
    for label, value in _header_lines(
        export, workspace_name=workspace_name, scope_labels=scope_labels, zone=zone
    ):
        pdf.set_font("Helvetica", "B", 9)
        pdf.cell(30, 5, label)
        pdf.set_font("Helvetica", "", 9)
        pdf.multi_cell(0, 5, pdf_text(value), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(3)
    if not export.turns:
        pdf.set_font("Helvetica", "", 10)
        pdf.multi_cell(
            0, 5, "No questions were asked in this conversation.", new_x="LMARGIN", new_y="NEXT"
        )
    for turn in export.turns:
        pdf.set_draw_color(205, 210, 218)
        pdf.line(pdf.l_margin, pdf.get_y(), pdf.w - pdf.r_margin, pdf.get_y())
        pdf.ln(2)
        pdf.set_font("Helvetica", "B", 10)
        pdf.multi_cell(0, 5, pdf_text(_turn_heading(turn, zone)), new_x="LMARGIN", new_y="NEXT")
        pdf.ln(1)
        pdf.set_font("Helvetica", "", 10)
        pdf.multi_cell(0, 5, pdf_text(_turn_body(turn)), new_x="LMARGIN", new_y="NEXT")
        if turn.render_status == "visible":
            sources = _turn_sources(turn, app_origin)
            if sources:
                pdf.ln(1)
                pdf.set_font("Helvetica", "B", 9)
                pdf.multi_cell(0, 4.5, "Sources", new_x="LMARGIN", new_y="NEXT")
                pdf.set_font("Helvetica", "", 9)
                for source in sources:
                    pdf.multi_cell(0, 4.5, pdf_text(source), new_x="LMARGIN", new_y="NEXT")
            if turn.suggested_searches:
                pdf.ln(1)
                pdf.set_font("Helvetica", "", 9)
                pdf.multi_cell(
                    0,
                    4.5,
                    pdf_text("Suggested searches: " + "; ".join(turn.suggested_searches)),
                    new_x="LMARGIN",
                    new_y="NEXT",
                )
        pdf.ln(3)
    pdf.ln(2)
    pdf.set_font("Helvetica", "I", 8)
    pdf.multi_cell(0, 4, _FOOTER, new_x="LMARGIN", new_y="NEXT")
    return bytes(pdf.output())


def transcript_scope_labels(
    session,
    *,
    context,
    export: AssistantSessionExportResponse,
) -> list[str]:
    """Readable names for the conversation's current scopes.

    Only scopes the export already re-authorized are named, and Matter names
    are read through the canonical visibility filter again; anything else is
    named by its kind so no label is disclosed beyond the export itself.
    """

    from sqlalchemy import select

    from caseops_api.db.models import Client, Matter
    from caseops_api.services.matter_access import visible_matters_filter

    kinds = {
        "tenant": "Workspace",
        "client": "Client",
        "matter": "Matter",
        "ip_docket": "IP docket",
        "ip_asset": "IP asset",
        "trademark_application": "Trademark application",
        "ip_proceeding": "IP proceeding",
        "matter_document": "Matter document",
        "ip_document": "IP document",
    }
    scopes = export.session.scopes
    matter_ids = [scope.scope_id for scope in scopes if scope.scope_type == "matter"]
    client_ids = [scope.scope_id for scope in scopes if scope.scope_type == "client"]
    matters = (
        {
            row.id: f"Matter {row.matter_code} - {row.title}"
            for row in session.scalars(
                select(Matter).where(
                    Matter.company_id == context.company.id,
                    Matter.id.in_(matter_ids),
                    visible_matters_filter(session, context=context),
                )
            )
        }
        if matter_ids
        else {}
    )
    clients = (
        {
            row.id: f"Client {row.name}"
            for row in session.scalars(
                select(Client).where(
                    Client.company_id == context.company.id,
                    Client.id.in_(client_ids),
                    visible_clients_filter(session, context=context),
                )
            )
        }
        if client_ids
        else {}
    )
    labels = []
    for scope in scopes:
        if scope.scope_type == "tenant":
            labels.append(f"Workspace {context.company.name}")
        elif scope.scope_type == "matter" and scope.scope_id in matters:
            labels.append(matters[scope.scope_id])
        elif scope.scope_type == "client" and scope.scope_id in clients:
            labels.append(clients[scope.scope_id])
        else:
            labels.append(kinds.get(scope.scope_type, "Record"))
    return labels
