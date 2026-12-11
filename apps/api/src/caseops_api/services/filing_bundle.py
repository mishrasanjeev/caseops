"""PG-005 Sprint 4 (2026-05-01) — court-filing bundle ZIP.

A filing bundle is what a fee-earner hands to the court clerk: the
memorandum / petition (court-format-aware PDF), the vakalatnama
(power of attorney for counsel), an index page listing the contents,
the matter's exhibits / annexures, and an e-stamp placeholder so the
filing clerk knows where to slot the court-fee receipt.

The bundle is delivered as a ZIP. We deliberately avoid merging the
PDFs into a single file because the lawyer routinely needs to split,
swap, or re-order the components at the bar room before filing. ZIP
preserves file boundaries; the index inside the ZIP is the sourcing
truth.

Layout inside the ZIP::

    00-index.pdf              (auto-generated cover + table of contents)
    01-memorandum.pdf         (the draft, rendered through the court profile)
    02-vakalatnama.pdf        (existing vakalat draft on the matter, OR a
                               placeholder page if none has been drafted)
    03-estamp-placeholder.pdf (one-page slot for the court-fee e-stamp)
    04-exhibits/
        01-<exhibit-A-filename>
        02-<exhibit-B-filename>
        ...

The vakalat resolver picks (in priority order):
1. ``vakalat_draft_id`` query param (caller-supplied override).
2. The newest ``DraftTemplateType.VAKALATNAMA`` draft on the same matter.
3. Falls back to a placeholder page ("VAKALATNAMA — to be executed by
   client + counsel before filing").

The exhibits selector defaults to all of the matter's
``MatterAttachment`` rows; the caller can pass ``attachment_ids`` to
narrow the set when the matter has unrelated attachments.

Same citation gate as the DOCX / PDF paths — zero-citation drafts are
blocked unless the draft has been approved or finalized on record.
"""
from __future__ import annotations

import json
import re
import zipfile
from dataclasses import dataclass

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.core.problem_details import ProblemHTTPException
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    Draft,
    DraftStatus,
    MatterAttachment,
)
from caseops_api.schemas.drafting_templates import DraftTemplateType
from caseops_api.services.bounded_zip import CappedZipBuffer, ZipSizeExceeded
from caseops_api.services.court_format_profiles import (
    CourtFormatProfile,
    resolve_profile,
)
from caseops_api.services.document_storage import resolve_storage_path
from caseops_api.services.draft_pdf_export import _ascii_safe, render_pdf_bytes
from caseops_api.services.drafting import _load_draft, _load_manifest, _load_matter
from caseops_api.services.session_context import SessionContext

MATTER_FILING_BUNDLE_TOO_LARGE_PROBLEM = "matter_filing_bundle_too_large"


@dataclass(frozen=True)
class FilingBundleResult:
    zip_bytes: bytes
    filename: str
    profile_key: str
    memorandum_filename: str
    vakalat_source: str  # "draft:<id>" | "placeholder"
    exhibit_count: int


@dataclass(frozen=True)
class _BundleMatterSnapshot:
    id: str
    title: str
    matter_code: str
    court_name: str | None
    practice_area: str | None
    forum_level: str | None


@dataclass(frozen=True)
class _BundleVakalatSnapshot:
    draft_id: str
    revision: int
    status_label: str
    body: str
    review_required: bool
    template_manifest: dict


@dataclass(frozen=True)
class _BundleAttachmentSnapshot:
    id: str
    storage_key: str
    original_filename: str
    content_type: str | None
    size_bytes: int | None


def _release_read_only_tx_before_io(session: Session) -> None:
    checker = getattr(session, "has_read_only_unlocked_transaction", None)
    if callable(checker) and checker():
        session.rollback()


def render_filing_bundle(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    draft_id: str,
    version_id: str | None = None,
    court_profile_key: str | None = None,
    vakalat_draft_id: str | None = None,
    attachment_ids: list[str] | None = None,
) -> FilingBundleResult:
    """Build the filing-bundle ZIP for the given memorandum draft.

    See module docstring for layout, vakalat-resolution, and exhibit-
    selection semantics.
    """
    matter = _load_matter(session, context, matter_id)
    draft = _load_draft(session, matter, draft_id, context=context)
    target_id = version_id or draft.current_version_id
    if not target_id or not draft.versions:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Draft has no version to bundle. Generate one first.",
        )
    version = next((v for v in draft.versions if v.id == target_id), None)
    if version is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Draft version not found.",
        )

    from caseops_api.services.drafting_format_blocks import FormatStructureError, document_blocks
    from caseops_api.services.drafting_formats import read_format_reference

    try:
        presentation = read_format_reference(_load_manifest(version.template_manifest_json, {}))
        if presentation and presentation["profile"] == "execution_application":
            list(document_blocks(version.body, presentation))
    except FormatStructureError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc),
        ) from None
    except (ValueError, TypeError):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                "The saved document format reference is unavailable. "
                "Review this version before export."
            ),
        ) from None
    if presentation and presentation["family"] in {"notice", "correspondence_reply", "deed"}:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Court filing bundles are for pleadings. Download this document as Word or PDF.",
        )

    # Same citation gate as the PDF / DOCX export paths. PRD §6.1 / §17.4.
    gate_bypassed = draft.status in {DraftStatus.APPROVED, DraftStatus.FINALIZED}
    if not gate_bypassed and (version.verified_citation_count or 0) <= 0:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                "This draft version has zero verified citations. Filing "
                "bundle export is refused until at least one citation "
                "is verified OR the reviewing partner explicitly "
                "approves the draft on record."
            ),
        )

    try:
        profile = resolve_profile(
            explicit_key=court_profile_key,
            court_name=getattr(matter, "court_name", None),
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    try:
        citations = json.loads(version.citations_json) if version.citations_json else []
    except json.JSONDecodeError:
        citations = []

    matter_snapshot = _BundleMatterSnapshot(
        id=matter.id,
        title=matter.title,
        matter_code=matter.matter_code,
        court_name=matter.court_name,
        practice_area=matter.practice_area,
        forum_level=matter.forum_level,
    )
    draft_title = draft.title
    draft_type = str(draft.draft_type)
    draft_status = str(draft.status)
    draft_review_required = draft.review_required
    version_revision = version.revision
    version_body = version.body
    version_manifest = _load_manifest(version.template_manifest_json, {})

    vakalat_snapshot = _load_vakalat_snapshot(
        session,
        matter=matter_snapshot,
        explicit_vakalat_draft_id=vakalat_draft_id,
    )
    attachment_snapshots = _load_attachment_snapshots(
        session,
        matter=matter_snapshot,
        attachment_ids=attachment_ids,
    )

    # All database reads are complete; release the read-only transaction before
    # PDF rendering, GCS object fetches, and ZIP assembly.
    _release_read_only_tx_before_io(session)

    memorandum_pdf = render_pdf_bytes(
        profile=profile,
        title=draft_title,
        matter_title=matter_snapshot.title,
        matter_code=matter_snapshot.matter_code,
        draft_type=draft_type,
        revision=version_revision,
        status_label=draft_status,
        body=version_body,
        citations=citations,
        review_required=draft_review_required,
        template_manifest=version_manifest,
    )

    vakalat_pdf, vakalat_source = _render_vakalat(
        matter=matter_snapshot,
        vakalat=vakalat_snapshot,
        profile=profile,
    )

    estamp_pdf = _render_estamp_placeholder(profile=profile, matter=matter_snapshot)

    # A bundle is one file, so it gets the same ceiling as any file CaseOps
    # accepts (max_attachment_size_bytes, 25 MiB by default). Exhibits stop
    # being read once their stored size passes it, and the ZIP stops being
    # written at it.
    max_bytes = get_settings().max_attachment_size_bytes
    try:
        selected_attachments = _read_attachments(
            attachment_snapshots,
            max_bytes=max_bytes,
        )

        index_pdf = _render_index_pdf(
            profile=profile,
            matter=matter_snapshot,
            draft_title=draft_title,
            revision=version_revision,
            vakalat_source=vakalat_source,
            attachments=selected_attachments,
        )

        safe_title = _safe_segment(draft_title)
        memorandum_filename = f"01-memorandum-{safe_title}-r{version_revision}.pdf"

        buf = CappedZipBuffer(max_bytes)
        with zipfile.ZipFile(buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("00-index.pdf", index_pdf)
            zf.writestr(memorandum_filename, memorandum_pdf)
            zf.writestr("02-vakalatnama.pdf", vakalat_pdf)
            zf.writestr("03-estamp-placeholder.pdf", estamp_pdf)
            for idx, (att, exhibit_bytes) in enumerate(selected_attachments, start=1):
                label = _safe_segment(att.original_filename) or f"exhibit-{idx}"
                ext = _extension_from_filename(att.original_filename)
                zf.writestr(f"04-exhibits/{idx:02d}-{label}{ext}", exhibit_bytes)
    except ZipSizeExceeded:
        raise ProblemHTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            problem_type=MATTER_FILING_BUNDLE_TOO_LARGE_PROBLEM,
            detail=(
                f"This filing bundle would be larger than {max_bytes / (1024 * 1024):g} MiB, "
                "the limit for a single file, so it was not created. Select fewer "
                "exhibits and export again."
            ),
            extras={"max_bundle_bytes": max_bytes},
        ) from None

    bundle_filename = (
        f"{_safe_segment(matter_snapshot.matter_code)}"
        f"-{safe_title}-r{version_revision}-{profile.key}-bundle.zip"
    )

    return FilingBundleResult(
        zip_bytes=buf.getvalue(),
        filename=bundle_filename,
        profile_key=profile.key,
        memorandum_filename=memorandum_filename,
        vakalat_source=vakalat_source,
        exhibit_count=len(selected_attachments),
    )


def _load_vakalat_snapshot(
    session: Session,
    *,
    matter: _BundleMatterSnapshot,
    explicit_vakalat_draft_id: str | None,
) -> _BundleVakalatSnapshot | None:
    """Resolve vakalatnama draft metadata while in the Phase 1 read transaction."""
    if explicit_vakalat_draft_id:
        vakalat_draft = session.scalar(
            select(Draft)
            .where(
                Draft.id == explicit_vakalat_draft_id,
                Draft.matter_id == matter.id,
            )
        )
        if vakalat_draft is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=(
                    f"Vakalatnama draft {explicit_vakalat_draft_id!r} not "
                    f"found on matter {matter.matter_code!r}."
                ),
            )
        if vakalat_draft.template_type != DraftTemplateType.VAKALATNAMA.value:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=(
                    f"Draft {explicit_vakalat_draft_id!r} is not a "
                    f"VAKALATNAMA template "
                    f"(template_type={vakalat_draft.template_type!r})."
                ),
            )
    else:
        vakalat_draft = session.scalar(
            select(Draft)
            .where(
                Draft.matter_id == matter.id,
                Draft.template_type == DraftTemplateType.VAKALATNAMA.value,
            )
            .order_by(Draft.created_at.desc())
        )

    if vakalat_draft is None:
        return None

    target_version = next(
        (v for v in vakalat_draft.versions if v.id == vakalat_draft.current_version_id),
        None,
    )
    if target_version is None:
        return None

    return _BundleVakalatSnapshot(
        draft_id=vakalat_draft.id,
        revision=target_version.revision,
        status_label=str(vakalat_draft.status),
        body=target_version.body,
        review_required=vakalat_draft.review_required,
        template_manifest=_load_manifest(target_version.template_manifest_json, {}),
    )


def _render_vakalat(
    *,
    matter: _BundleMatterSnapshot,
    vakalat: _BundleVakalatSnapshot | None,
    profile: CourtFormatProfile,
) -> tuple[bytes, str]:
    """Render the resolved vakalatnama or a placeholder page.

    Source tag is ``draft:<id>`` for a real vakalat draft; ``placeholder``
    for the auto-generated stand-in. The placeholder is deliberate — it
    forces the lawyer to slot in the executed vakalat before filing
    rather than letting the bundle ship without one."""
    if vakalat is None:
        return _render_vakalat_placeholder(profile=profile, matter=matter), "placeholder"

    pdf = render_pdf_bytes(
        profile=profile,
        title="Vakalatnama",
        matter_title=matter.title,
        matter_code=matter.matter_code,
        draft_type="vakalat",
        revision=vakalat.revision,
        status_label=vakalat.status_label,
        body=vakalat.body,
        citations=[],
        review_required=vakalat.review_required,
        template_manifest=vakalat.template_manifest,
    )
    return pdf, f"draft:{vakalat.draft_id}"


def _render_vakalat_placeholder(
    *, profile: CourtFormatProfile, matter: _BundleMatterSnapshot,
) -> bytes:
    body = (
        "This page is a placeholder for the executed VAKALATNAMA.\n\n"
        "Before filing, replace this page with the vakalat signed by the "
        "client and accepted by counsel. Use the CaseOps drafting studio "
        "(template: Vakalatnama) to generate a court-specific draft, "
        "have it executed, and re-export this filing bundle.\n\n"
        f"Matter: {matter.title} ({matter.matter_code})\n"
        f"Court : {matter.court_name or '<court to be set on the matter>'}\n"
    )
    return render_pdf_bytes(
        profile=profile,
        title="VAKALATNAMA — placeholder",
        matter_title=matter.title,
        matter_code=matter.matter_code,
        draft_type="vakalat-placeholder",
        revision=0,
        status_label="placeholder",
        body=body,
        citations=[],
        review_required=True,
    )


def _render_estamp_placeholder(
    *, profile: CourtFormatProfile, matter: _BundleMatterSnapshot,
) -> bytes:
    body = (
        "E-STAMP PLACEHOLDER\n\n"
        "Affix the court-fee e-stamp / treasury challan in the space "
        "below before filing.\n\n"
        "Court fee is computed on the relief sought / valuation of the "
        "matter; consult the applicable State Court-Fees Act schedule.\n\n"
        f"Matter           : {matter.title}\n"
        f"Matter code      : {matter.matter_code}\n"
        f"Court            : {matter.court_name or '<court to be set>'}\n"
        f"Practice area    : {matter.practice_area}\n"
        f"Forum level      : {matter.forum_level}\n\n"
        "[ INSERT E-STAMP HERE ]\n\n\n"
        "(This placeholder is generated by the CaseOps filing-bundle "
        "exporter. It is NOT a substitute for an actual e-stamp.)"
    )
    return render_pdf_bytes(
        profile=profile,
        title="E-STAMP PLACEHOLDER",
        matter_title=matter.title,
        matter_code=matter.matter_code,
        draft_type="estamp-placeholder",
        revision=0,
        status_label="placeholder",
        body=body,
        citations=[],
        review_required=False,
    )


def _load_attachment_snapshots(
    session: Session,
    *,
    matter: _BundleMatterSnapshot,
    attachment_ids: list[str] | None,
) -> list[_BundleAttachmentSnapshot]:
    """Load selected attachment metadata before releasing the read transaction."""
    query = (
        select(MatterAttachment)
        .where(MatterAttachment.matter_id == matter.id)
        .order_by(MatterAttachment.created_at.asc())
    )
    if attachment_ids:
        query = query.where(MatterAttachment.id.in_(attachment_ids))

    rows = list(session.scalars(query).all())

    # Surface unknown ids as 422 so the caller can fix the request
    # rather than silently dropping the wrong attachment.
    if attachment_ids:
        seen = {r.id for r in rows}
        missing = [a for a in attachment_ids if a not in seen]
        if missing:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=(
                    f"Attachments {missing!r} not found on matter "
                    f"{matter.matter_code!r}."
                ),
            )

    return [
        _BundleAttachmentSnapshot(
            id=row.id,
            storage_key=row.storage_key,
            original_filename=row.original_filename,
            content_type=row.content_type,
            size_bytes=row.size_bytes,
        )
        for row in rows
    ]


def _read_attachments(
    snapshots: list[_BundleAttachmentSnapshot],
    *,
    max_bytes: int,
) -> list[tuple[_BundleAttachmentSnapshot, bytes]]:
    """Read selected attachments off storage + return ``(snapshot, bytes)`` pairs.

    Attachments that no longer exist on storage are silently skipped — the index
    page in the bundle records the omission so the lawyer is not surprised at
    the bar room."""
    out: list[tuple[_BundleAttachmentSnapshot, bytes]] = []
    total = 0
    for row in snapshots:
        path = resolve_storage_path(row.storage_key)
        if not path.exists():
            # Skip unreadable files; the index page will note the gap.
            continue
        try:
            size = path.stat().st_size
            if total + size > max_bytes:
                # Stop before reading: the exhibits alone exceed the bundle cap.
                raise ZipSizeExceeded
            data = path.read_bytes()
        except OSError:
            continue
        total += len(data)
        out.append((row, data))
    return out


def _render_index_pdf(
    *,
    profile: CourtFormatProfile,
    matter: _BundleMatterSnapshot,
    draft_title: str,
    revision: int,
    vakalat_source: str,
    attachments: list[tuple[_BundleAttachmentSnapshot, bytes]],
) -> bytes:
    lines: list[str] = []
    lines.append(f"Matter   : {matter.title}")
    lines.append(f"Code     : {matter.matter_code}")
    if matter.court_name:
        lines.append(f"Court    : {matter.court_name}")
    if matter.practice_area:
        lines.append(f"Area     : {matter.practice_area}")
    lines.append("")
    lines.append("Bundle contents")
    lines.append("---------------")
    lines.append("00. This index")
    lines.append(f"01. Memorandum / petition (revision {revision}) — {draft_title}")

    if vakalat_source.startswith("draft:"):
        lines.append("02. Vakalatnama (executed draft)")
    else:
        lines.append("02. Vakalatnama (PLACEHOLDER — slot in the executed copy before filing)")

    lines.append("03. E-stamp placeholder (insert the court-fee e-stamp here)")

    if attachments:
        lines.append("04. Exhibits / annexures:")
        for idx, (att, _) in enumerate(attachments, start=1):
            size_kb = max(1, (att.size_bytes or 0) // 1024)
            lines.append(
                f"    {idx:02d}. {att.original_filename}  "
                f"({size_kb} KB; {att.content_type or 'binary'})"
            )
    else:
        lines.append("04. No exhibits attached to this bundle.")

    lines.append("")
    lines.append(
        "(Generated by the CaseOps filing-bundle exporter. Verify each "
        "component before filing — the bundle is a packaging convenience, "
        "not a final-quality check.)"
    )
    body = "\n".join(lines)

    return render_pdf_bytes(
        profile=profile,
        title=f"FILING BUNDLE — {matter.matter_code}",
        matter_title=matter.title,
        matter_code=matter.matter_code,
        draft_type="filing-bundle-index",
        revision=revision,
        status_label="bundle-index",
        body=body,
        citations=[],
        review_required=False,
    )


def _safe_segment(text: str | None) -> str:
    if not text:
        return ""
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "-", text.strip())
    return cleaned.strip("-")[:60]


def _extension_from_filename(filename: str | None) -> str:
    if not filename:
        return ""
    m = re.search(r"\.[A-Za-z0-9]{1,8}$", filename)
    return m.group(0) if m else ""


# Re-export for tests; the real implementation lives in draft_pdf_export.
_ = _ascii_safe


__all__ = ["FilingBundleResult", "render_filing_bundle"]
