"""Matter Portfolio Report with user-customisable ON/OFF columns (P2-003).

Supports:
- Per-user persisted column preferences in ``matter_portfolio_report_preferences``.
- Actor-visible matter filtering (``visible_matters_filter``) across statuses, courts, and areas.
- Live JSON preview returning ONLY selected columns.
- Export to PDF (landscape A4 ``write_wrapped_table``), XLSX (``openpyxl``), and CSV (formula-safe),
  strictly including ONLY the user's selected columns, with audit trail logging.
"""

from __future__ import annotations

import csv
import hashlib
import io
import json
from dataclasses import dataclass
from datetime import UTC, datetime

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, joinedload

from caseops_api.db.models import (
    CompanyMembership,
    Matter,
    MatterPortfolioReportPreference,
)
from caseops_api.schemas.matters import (
    PortfolioReportColumnSpec,
    PortfolioReportColumnsResponse,
    PortfolioReportPreviewResponse,
    PortfolioReportQueryRequest,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.matter_access import visible_matters_filter
from caseops_api.services.pdf_layout import pdf_text, write_wrapped_table
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today


@dataclass(frozen=True, slots=True)
class _ColumnDef:
    key: str
    label: str
    default_enabled: bool
    pdf_weight: int


PORTFOLIO_REPORT_COLUMNS: tuple[_ColumnDef, ...] = (
    _ColumnDef("matter_code", "Matter Code", True, 20),
    _ColumnDef("title", "Matter Title", True, 44),
    _ColumnDef("client_name", "Client", True, 28),
    _ColumnDef("opposing_party", "Opposing Party", True, 28),
    _ColumnDef("status", "Status", True, 16),
    _ColumnDef("court_name", "Court / Forum", True, 32),
    _ColumnDef("forum_level", "Forum Level", False, 18),
    _ColumnDef("case_number", "Case Number", True, 26),
    _ColumnDef("cnr_number", "CNR Number", False, 24),
    _ColumnDef("practice_area", "Practice Area", True, 24),
    _ColumnDef("judge_name", "Judge / Bench", False, 26),
    _ColumnDef("court_forum_number", "Court No", False, 14),
    _ColumnDef("item_number", "Item No", False, 14),
    _ColumnDef("next_hearing_on", "Next Hearing", True, 18),
    _ColumnDef("assigned_lawyer", "Assigned Lawyer", True, 24),
    _ColumnDef("filing_date", "Filing Date", False, 18),
)

_COL_BY_KEY: dict[str, _ColumnDef] = {c.key: c for c in PORTFOLIO_REPORT_COLUMNS}
_DEFAULT_SELECTED_KEYS: tuple[str, ...] = tuple(
    c.key for c in PORTFOLIO_REPORT_COLUMNS if c.default_enabled
)


def _now() -> datetime:
    return datetime.now(UTC)


def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _csv_safe_cell(value: str) -> str:
    if value and value[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{value}"
    return value


def _validate_selected_columns(raw_keys: list[str] | None) -> list[str]:
    if not raw_keys:
        return list(_DEFAULT_SELECTED_KEYS)
    deduped: list[str] = []
    seen: set[str] = set()
    invalid: list[str] = []
    for raw in raw_keys:
        key = (raw or "").strip()
        if key not in _COL_BY_KEY:
            invalid.append(key)
            continue
        if key not in seen:
            seen.add(key)
            deduped.append(key)
    if invalid:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Unsupported portfolio report column(s): {', '.join(invalid)}.",
        )
    if not deduped:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Select at least one column for the Matter Portfolio report.",
        )
    return deduped


def _load_saved_columns(session: Session, *, context: SessionContext) -> list[str]:
    pref = session.scalar(
        select(MatterPortfolioReportPreference).where(
            MatterPortfolioReportPreference.company_id == context.company.id,
            MatterPortfolioReportPreference.membership_id == context.membership.id,
        )
    )
    if pref is None or not pref.selected_columns_json:
        return list(_DEFAULT_SELECTED_KEYS)
    try:
        parsed = json.loads(pref.selected_columns_json)
        if isinstance(parsed, list):
            valid = [str(k) for k in parsed if isinstance(k, str) and k in _COL_BY_KEY]
            if valid:
                return valid
    except (ValueError, TypeError):
        return list(_DEFAULT_SELECTED_KEYS)
    return list(_DEFAULT_SELECTED_KEYS)


def _column_specs(selected_keys: list[str]) -> list[PortfolioReportColumnSpec]:
    selected_set = set(selected_keys)
    return [
        PortfolioReportColumnSpec(
            key=c.key,
            label=c.label,
            default_enabled=c.default_enabled,
            enabled=c.key in selected_set,
        )
        for c in PORTFOLIO_REPORT_COLUMNS
    ]


def get_portfolio_report_columns(
    session: Session,
    *,
    context: SessionContext,
) -> PortfolioReportColumnsResponse:
    selected = _load_saved_columns(session, context=context)
    return PortfolioReportColumnsResponse(
        columns=_column_specs(selected),
        selected_columns=selected,
    )


def save_portfolio_report_columns(
    session: Session,
    *,
    context: SessionContext,
    selected_columns: list[str],
) -> PortfolioReportColumnsResponse:
    validated = _validate_selected_columns(selected_columns)
    pref = session.scalar(
        select(MatterPortfolioReportPreference).where(
            MatterPortfolioReportPreference.company_id == context.company.id,
            MatterPortfolioReportPreference.membership_id == context.membership.id,
        )
    )
    serialized = json.dumps(validated)
    if pref is None:
        pref = MatterPortfolioReportPreference(
            company_id=context.company.id,
            membership_id=context.membership.id,
            selected_columns_json=serialized,
        )
    else:
        pref.selected_columns_json = serialized
        pref.updated_at = _now()
    session.add(pref)
    record_from_context(
        session,
        context,
        action="matter_portfolio_report.columns_updated",
        target_type="matter_portfolio_report_preference",
        target_id=pref.id,
        metadata={"selected_columns": validated, "column_count": len(validated)},
    )
    session.commit()
    return PortfolioReportColumnsResponse(
        columns=_column_specs(validated),
        selected_columns=validated,
    )


def _extract_cell(matter: Matter, key: str) -> str:
    if key == "matter_code":
        return matter.matter_code or ""
    if key == "title":
        return matter.title or ""
    if key == "client_name":
        return matter.client_name or ""
    if key == "opposing_party":
        return matter.opposing_party or ""
    if key == "status":
        return str(matter.status or "").replace("_", " ").title()
    if key == "court_name":
        return matter.court_name or ""
    if key == "forum_level":
        return str(matter.forum_level or "").replace("_", " ").title()
    if key == "case_number":
        return matter.case_number or ""
    if key == "cnr_number":
        return matter.cnr_number or ""
    if key == "practice_area":
        return matter.practice_area or ""
    if key == "judge_name":
        return matter.judge_name or ""
    if key == "court_forum_number":
        return matter.court_forum_number or ""
    if key == "item_number":
        return matter.item_number or ""
    if key == "next_hearing_on":
        return format_display_date(matter.next_hearing_on) if matter.next_hearing_on else ""
    if key == "assigned_lawyer":
        if matter.assignee_membership and matter.assignee_membership.user:
            return matter.assignee_membership.user.full_name or ""
        return ""
    if key == "filing_date":
        return format_display_date(matter.filing_date) if matter.filing_date else ""
    return ""


def _query_visible_portfolio_matters(
    session: Session,
    *,
    context: SessionContext,
    payload: PortfolioReportQueryRequest,
    limit: int = 500,
) -> list[Matter]:
    stmt = (
        select(Matter)
        .options(joinedload(Matter.assignee_membership).joinedload(CompanyMembership.user))
        .where(
            Matter.company_id == context.company.id,
            visible_matters_filter(session, context=context),
        )
    )
    if payload.status and payload.status.strip().lower() not in {"all", ""}:
        stmt = stmt.where(Matter.status == payload.status.strip().lower())
    elif not payload.include_disposed:
        stmt = stmt.where(Matter.is_active.is_(True))
    if payload.court_name and payload.court_name.strip():
        pat = f"%{_escape_like(payload.court_name.strip())}%"
        stmt = stmt.where(Matter.court_name.ilike(pat, escape="\\"))
    if payload.practice_area and payload.practice_area.strip():
        pat = f"%{_escape_like(payload.practice_area.strip())}%"
        stmt = stmt.where(Matter.practice_area.ilike(pat, escape="\\"))
    if payload.q and payload.q.strip():
        pat = f"%{_escape_like(payload.q.strip())}%"
        stmt = stmt.where(
            or_(
                Matter.matter_code.ilike(pat, escape="\\"),
                Matter.title.ilike(pat, escape="\\"),
                Matter.client_name.ilike(pat, escape="\\"),
                Matter.opposing_party.ilike(pat, escape="\\"),
                Matter.case_number.ilike(pat, escape="\\"),
                Matter.cnr_number.ilike(pat, escape="\\"),
                Matter.court_name.ilike(pat, escape="\\"),
            )
        )
    return list(
        session.scalars(
            stmt.order_by(Matter.updated_at.desc(), Matter.matter_code.asc()).limit(limit)
        ).all()
    )


def preview_portfolio_report(
    session: Session,
    *,
    context: SessionContext,
    payload: PortfolioReportQueryRequest,
) -> PortfolioReportPreviewResponse:
    selected = (
        _validate_selected_columns(payload.selected_columns)
        if payload.selected_columns is not None
        else _load_saved_columns(session, context=context)
    )
    matters = _query_visible_portfolio_matters(session, context=context, payload=payload)
    rows = [{key: _extract_cell(matter, key) for key in selected} for matter in matters]
    return PortfolioReportPreviewResponse(
        generated_at=_now(),
        columns=[
            PortfolioReportColumnSpec(
                key=key,
                label=_COL_BY_KEY[key].label,
                default_enabled=_COL_BY_KEY[key].default_enabled,
                enabled=True,
            )
            for key in selected
        ],
        selected_columns=selected,
        total_rows=len(rows),
        rows=rows,
    )


def export_portfolio_report(
    session: Session,
    *,
    context: SessionContext,
    payload: PortfolioReportQueryRequest,
) -> tuple[bytes, str, str, str, int]:
    """Generate a PDF, XLSX, or CSV Matter Portfolio report containing ONLY selected columns."""
    preview = preview_portfolio_report(session, context=context, payload=payload)
    selected = preview.selected_columns
    headings = tuple(_COL_BY_KEY[k].label for k in selected)
    weights = tuple(_COL_BY_KEY[k].pdf_weight for k in selected)
    tenant_today = company_today(context.company)
    today_str = tenant_today.isoformat()
    fmt = payload.format
    checker = getattr(session, "has_read_only_unlocked_transaction", None)
    if callable(checker) and checker():
        session.rollback()

    if fmt == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow([_csv_safe_cell(h) for h in headings])
        for row in preview.rows:
            writer.writerow([_csv_safe_cell(row.get(k, "")) for k in selected])
        body = buf.getvalue().encode("utf-8-sig")
        media_type = "text/csv; charset=utf-8"
        filename = f"matter-portfolio-report-{today_str}.csv"
    elif fmt == "xlsx":
        from openpyxl import Workbook
        from openpyxl.styles import Alignment, Font, PatternFill
        from openpyxl.utils import get_column_letter

        wb = Workbook()
        ws = wb.active
        ws.title = "Matter Portfolio"
        header_fill = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
        header_font = Font(bold=True, color="FFFFFF")
        ws.append(list(headings))
        for col_idx in range(1, len(headings) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(vertical="center", wrap_text=True)
        for row in preview.rows:
            ws.append([_csv_safe_cell(row.get(k, "")) for k in selected])
        for col_idx, key in enumerate(selected, start=1):
            max_len = max(
                [len(_COL_BY_KEY[key].label)]
                + [len(row.get(key, "")) for row in preview.rows[:200]]
            )
            ws.column_dimensions[get_column_letter(col_idx)].width = min(max(max_len + 4, 14), 48)
        out = io.BytesIO()
        wb.save(out)
        body = out.getvalue()
        media_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        filename = f"matter-portfolio-report-{today_str}.xlsx"
    else:
        from caseops_api.services.pdf_layout import safe_pdf_class

        pdf_class = safe_pdf_class()

        class _PortfolioPdf(pdf_class):  # type: ignore[misc]
            def footer(self) -> None:
                self.set_y(-10)
                self.set_font("Helvetica", "", 8)
                self.cell(0, 5, f"Page {self.page_no()} of {{nb}}", align="C")

        pdf = _PortfolioPdf(orientation="L", format="A4", unit="mm")
        pdf.set_auto_page_break(auto=True, margin=14)
        pdf.alias_nb_pages()
        pdf.add_page()
        pdf.set_font("Helvetica", "B", 12)
        pdf.cell(0, 8, "Matter Portfolio Report", new_x="LMARGIN", new_y="NEXT")
        pdf.set_font("Helvetica", "", 8)
        pdf.multi_cell(
            0,
            5,
            pdf_text(
                f"Generated: {format_display_date(tenant_today)} | "
                f"Matters: {preview.total_rows}"
            ),
            new_x="LMARGIN",
            new_y="NEXT",
        )
        pdf.ln(2)
        if preview.rows:
            write_wrapped_table(
                pdf,
                headings=headings,
                weights=weights,
                rows=[tuple(row.get(k, "") for k in selected) for row in preview.rows],
            )
        else:
            pdf.cell(
                0, 8, "No matters matched the selected filters.", new_x="LMARGIN", new_y="NEXT"
            )
        body = bytes(pdf.output())
        media_type = "application/pdf"
        filename = f"matter-portfolio-report-{today_str}.pdf"

    checksum = hashlib.sha256(body).hexdigest()
    record_from_context(
        session,
        context,
        action="matter_portfolio_report.exported",
        target_type="matter_portfolio_report",
        target_id=checksum[:36],
        metadata={
            "format": fmt,
            "selected_columns": selected,
            "row_count": preview.total_rows,
            "checksum": checksum,
        },
    )
    session.commit()
    return body, media_type, filename, checksum, preview.total_rows
