"""Pine Labs Online wallet, GST tax invoicing, receipts, payment links, and UPI AutoPay."""

from __future__ import annotations

import base64
import html
import logging
import os
import re
import uuid
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Literal
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from caseops_api.core.problem_details import ProblemHTTPException
from caseops_api.core.settings import Settings, get_settings
from caseops_api.db.models import (
    AuditActorType,
    BillingAccount,
    BillingCheckoutSession,
    BillingCheckoutStatus,
    BillingCreditNote,
    BillingInvoiceSequence,
    BillingMandateStatus,
    BillingManualInvoice,
    BillingMode,
    BillingPaymentOrder,
    BillingPaymentOrderStatus,
    BillingPlanPrice,
    BillingPlanVersion,
    BillingProviderEvent,
    BillingSellerProfile,
    BillingSubscription,
    BillingSubscriptionStatus,
    BillingWalletEntryType,
    BillingWalletLedger,
    Company,
    CompanyMembership,
    Matter,
    PlatformAdminMembership,
    TrackedCase,
    User,
)
from caseops_api.db.session import serialize_sqlite_writer
from caseops_api.services.audit import record_audit, record_from_context
from caseops_api.services.billing_document_layout import (
    BillingDocument,
    DocumentIssuer,
    DocumentSignatory,
    RenderedBillingDocument,
    render_billing_document,
)
from caseops_api.services.billing_document_verification import (
    SOURCE_SAAS_INVOICE,
    issue_verification,
    record_pdf_fingerprint,
)
from caseops_api.services.csv_security import csv_bytes
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.matter_billing import format_money_minor
from caseops_api.services.pdf_layout import pdf_text, write_wrapped_table
from caseops_api.services.pine_labs import (
    PineLabsGatewayClient,
    PineLabsPaymentStatusResult,
    normalize_mandate_status,
    redact_provider_payload,
)
from caseops_api.services.platform_audit import record_platform_audit
from caseops_api.services.sendgrid_transport import _send_via_sendgrid_with_attachments
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tax_identifiers import (
    gst_state_code_for_place,
    normalise_gstin,
    normalise_pan,
)
from caseops_api.services.tenant_time import company_today

logger = logging.getLogger(__name__)

IST_ZONE = ZoneInfo("Asia/Kolkata")
WALLET_MIN_TOPUP_MINOR = 10_000  # INR 100.00
WALLET_MAX_TOPUP_MINOR = 50_000_000  # INR 5,00,000.00
DEFAULT_GST_RATE_BPS = 1800
_FY_COMPACT_RE = re.compile(r"^FY(\d{2})(\d{2})$")
_FY_LONG_RE = re.compile(r"^(?:FY\s*)?(20\d{2})\s*[-/]\s*(?:20)?(\d{2})$")

_STATE_NAMES_BY_CODE: dict[str, str] = {
    "01": "Jammu and Kashmir",
    "02": "Himachal Pradesh",
    "03": "Punjab",
    "04": "Chandigarh",
    "05": "Uttarakhand",
    "06": "Haryana",
    "07": "Delhi",
    "08": "Rajasthan",
    "09": "Uttar Pradesh",
    "10": "Bihar",
    "11": "Sikkim",
    "12": "Arunachal Pradesh",
    "13": "Nagaland",
    "14": "Manipur",
    "15": "Mizoram",
    "16": "Tripura",
    "17": "Meghalaya",
    "18": "Assam",
    "19": "West Bengal",
    "20": "Jharkhand",
    "21": "Odisha",
    "22": "Chhattisgarh",
    "23": "Madhya Pradesh",
    "24": "Gujarat",
    "26": "Dadra and Nagar Haveli and Daman and Diu",
    "27": "Maharashtra",
    "29": "Karnataka",
    "30": "Goa",
    "31": "Lakshadweep",
    "32": "Kerala",
    "33": "Tamil Nadu",
    "34": "Puducherry",
    "35": "Andaman and Nicobar Islands",
    "36": "Telangana",
    "37": "Andhra Pradesh",
    "38": "Ladakh",
    "97": "Other Territory",
    "99": "Centre Jurisdiction",
}

_PURPOSE_LABELS: dict[str, str] = {
    "draft": "AI Legal Draft Generation",
    "draft_generation": "AI Legal Draft Generation",
    "draft_revision": "AI Legal Draft Revision",
    "drafting_preview": "AI Legal Draft Preview",
    "matter_file_qa": "Matter File Q&A",
    "assistant": "AI Legal Assistant",
    "hearing_pack": "Hearing Pack Preparation",
    "research": "Legal Research & Citation Analysis",
    "research_query": "Legal Research & Citation Analysis",
    "legal_research": "Legal Research & Citation Analysis",
    "indian_kanoon_search": "Indian Kanoon Case Law Research",
    "document_ocr": "Document OCR & Extraction",
    "sarvam_ocr": "Sarvam Document OCR",
    "cloud_translation": "Legal Document Translation",
    "metadata_extract": "Court Order & Document Metadata Extraction",
    "compliance_extraction": "Court Order Obligation Extraction",
    "contract_review": "AI Contract Review & Risk Analysis",
    "notice_generation": "Legal Notice Generation",
    "case_tracking:update_summary": "Case Update AI Summary",
    "recommendation:litigation_strategy": "Litigation Strategy Analysis",
    "case_refresh": "eCourts Case Status Refresh",
    "ecourts_refresh": "eCourts Case Status Refresh",
    "case_tracking_manual_refresh": "Manual eCourts Case Refresh",
    "company_litigation_search": "Company Litigation Search",
    "whatsapp_alert": "WhatsApp Alert Notification",
    "sms_alert": "SMS Alert Notification",
    "email_alert": "Email Alert Notification",
}

_ONES = (
    "",
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
    "Nine",
    "Ten",
    "Eleven",
    "Twelve",
    "Thirteen",
    "Fourteen",
    "Fifteen",
    "Sixteen",
    "Seventeen",
    "Eighteen",
    "Nineteen",
)
_TENS = (
    "",
    "",
    "Twenty",
    "Thirty",
    "Forty",
    "Fifty",
    "Sixty",
    "Seventy",
    "Eighty",
    "Ninety",
)


def _now() -> datetime:
    return datetime.now(UTC)


def build_pine_labs_webhook_url(settings: Settings | None = None) -> str:
    active = settings or get_settings()
    base = str(active.public_api_url or active.public_app_url).rstrip("/")
    return f"{base}/api/payments/pine-labs/webhook"


def build_pine_labs_return_url(
    settings: Settings | None = None,
    **query_params: str | None,
) -> str:
    """Build backend GET/POST return-callback URL so Pine Labs form POST redirects never 405."""

    active = settings or get_settings()
    base = str(active.public_api_url or active.public_app_url).rstrip("/")
    clean = {k: str(v) for k, v in query_params.items() if v is not None and str(v).strip()}
    if clean:
        return f"{base}/api/payments/pine-labs/return?{urlencode(clean)}"
    return f"{base}/api/payments/pine-labs/return"


def format_ist_timestamp(value: datetime | None) -> str:
    if value is None:
        return ""
    aware = value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)
    ist = aware.astimezone(IST_ZONE)
    return ist.strftime("%d %b %Y, %I:%M:%S %p IST")


def _number_under_thousand(n: int) -> str:
    parts: list[str] = []
    if n >= 100:
        parts.append(f"{_ONES[n // 100]} Hundred")
        n %= 100
    if n >= 20:
        parts.append(_TENS[n // 10])
        if n % 10:
            parts.append(_ONES[n % 10])
    elif n > 0:
        parts.append(_ONES[n])
    return " ".join(parts)


def inr_amount_in_words(amount_minor: int) -> str:
    """Convert minor INR paise to Indian numbering words (Crore / Lakh / Thousand)."""

    if amount_minor <= 0:
        return "Rupees Zero Only"
    rupees, paise = divmod(abs(int(amount_minor)), 100)
    parts: list[str] = []
    if rupees == 0:
        parts.append("Zero")
    else:
        crore, rem = divmod(rupees, 10_000_000)
        lakh, rem = divmod(rem, 100_000)
        thousand, rem = divmod(rem, 1_000)
        if crore:
            parts.append(f"{_number_under_thousand(crore)} Crore")
        if lakh:
            parts.append(f"{_number_under_thousand(lakh)} Lakh")
        if thousand:
            parts.append(f"{_number_under_thousand(thousand)} Thousand")
        if rem:
            parts.append(_number_under_thousand(rem))
    words = f"Rupees {' '.join(parts)}"
    if paise:
        words += f" and {_number_under_thousand(paise)} Paise"
    return f"{words} Only"


def amount_in_words(amount_minor: int, currency: str = "INR") -> str:
    code = (currency or "INR").strip().upper()
    if code == "INR":
        return inr_amount_in_words(amount_minor)
    major, minor = divmod(abs(int(amount_minor)), 100)
    return f"{code} {major:,}.{minor:02d} Only"


# ----------------------------------------------------------- Platform Guard


def normalize_client_platform(raw: str | None) -> str:
    cleaned = (raw or "").strip().lower()
    if cleaned in {"ios", "iphone", "ipad", "apple"}:
        return "ios"
    if cleaned == "android":
        return "android"
    return "web"


def assert_checkout_platform_allowed(raw_platform: str | None) -> str:
    """Block all checkout, wallet-load, mandate, and payment-link creation on Apple iOS.

    Apple App Store Review Guideline 3.1.1 compliance: iOS clients must never
    initiate checkout, UPI AutoPay mandates, wallet loads, or payment links from
    the iOS app, and error messages must remain neutral without external-purchase
    steering copy. Web and Android remain fully supported.
    """

    platform = normalize_client_platform(raw_platform)
    if platform == "ios":
        raise ProblemHTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            problem_type="ios_checkout_disabled",
            detail="This billing action is not available in the iOS app.",
            extras={"code": "ios_checkout_disabled", "platform": "ios"},
        )
    return platform


# ---------------------------------------------------- Seller Tax Entity (DB)


def get_active_seller_profile(session: Session) -> BillingSellerProfile:
    """Return the active persisted seller entity, seeding Orchestrum Technologies LLP if absent."""

    profile = session.scalar(
        select(BillingSellerProfile)
        .where(BillingSellerProfile.is_active.is_(True))
        .order_by(BillingSellerProfile.updated_at.desc())
        .limit(1)
    )
    if profile is not None:
        return profile
    settings = get_settings()
    profile = BillingSellerProfile(
        legal_name=settings.billing_seller_legal_name,
        trade_name="CaseOps",
        gstin=settings.billing_company_gstin,
        pan=settings.billing_seller_pan,
        state_name=settings.billing_seller_state,
        state_code=settings.billing_seller_state_code,
        sac_code=settings.billing_seller_sac_code,
        registered_address=settings.billing_seller_address,
        billing_email=settings.billing_seller_email,
        is_active=True,
    )
    session.add(profile)
    session.flush()
    return profile


def seller_snapshot_dict(profile: BillingSellerProfile) -> dict[str, Any]:
    return {
        "id": profile.id,
        "legal_name": profile.legal_name,
        "trade_name": profile.trade_name,
        "gstin": profile.gstin,
        "pan": profile.pan,
        "state_name": profile.state_name,
        "state_code": profile.state_code,
        "sac_code": profile.sac_code,
        "registered_address": profile.registered_address,
        "billing_email": profile.billing_email,
    }


def upsert_seller_profile(
    session: Session,
    *,
    legal_name: str,
    trade_name: str,
    gstin: str,
    pan: str | None,
    state_name: str,
    state_code: str | None,
    sac_code: str,
    registered_address: str,
    billing_email: str,
    reason: str,
    platform_admin: PlatformAdminMembership,
    context: SessionContext,
) -> BillingSellerProfile:
    try:
        normalized_gstin = normalise_gstin(gstin)
        normalized_pan = (
            normalise_pan(pan, gstin=normalized_gstin) if pan else normalized_gstin[2:12]
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    resolved_code = (state_code or "").strip() or normalized_gstin[:2]
    resolved_state = state_name.strip() or _STATE_NAMES_BY_CODE.get(resolved_code, "Uttar Pradesh")

    profile = get_active_seller_profile(session)
    profile.legal_name = legal_name.strip()
    profile.trade_name = trade_name.strip() or "CaseOps"
    profile.gstin = normalized_gstin
    profile.pan = normalized_pan
    profile.state_name = resolved_state
    profile.state_code = resolved_code
    profile.sac_code = sac_code.strip() or "998314"
    profile.registered_address = registered_address.strip()
    profile.billing_email = billing_email.strip()
    profile.is_active = True
    session.add(profile)
    session.flush()

    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.seller_profile.updated",
        target_type="billing_seller_profile",
        target_id=profile.id,
        reason=reason,
        metadata={"gstin": profile.gstin, "state_code": profile.state_code},
    )
    session.commit()
    return profile


# ---------------------------------------------- Tenant Billing & GST Profile


def update_billing_account(
    session: Session,
    *,
    context: SessionContext,
    billing_name: str | None = None,
    billing_email: str | None = None,
    billing_phone: str | None = None,
    gstin: str | None = None,
    pan: str | None = None,
    billing_state: str | None = None,
    billing_state_code: str | None = None,
    billing_address: dict[str, Any] | None = None,
    billing_mode: str | None = None,
    low_balance_alert_minor: int | None = None,
) -> BillingAccount:
    from caseops_api.services.saas_billing_core import ensure_billing_account

    account = ensure_billing_account(session, context.company)
    changed_fields: list[str] = []

    if billing_name is not None:
        account.billing_name = billing_name.strip() or context.company.name
        changed_fields.append("billing_name")
    if billing_email is not None:
        account.billing_email = billing_email.strip().lower() or None
        changed_fields.append("billing_email")
    if billing_phone is not None:
        account.billing_phone = billing_phone.strip() or None
        changed_fields.append("billing_phone")

    resolved_gstin = account.gstin
    if gstin is not None:
        cleaned_gstin = gstin.strip()
        if cleaned_gstin:
            try:
                resolved_gstin = normalise_gstin(cleaned_gstin)
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
                ) from exc
        else:
            resolved_gstin = None
        account.gstin = resolved_gstin
        account.tax_treatment = "gst_registered" if resolved_gstin else "unregistered"
        changed_fields.append("gstin")

    if pan is not None:
        cleaned_pan = pan.strip()
        if cleaned_pan:
            try:
                account.pan = normalise_pan(cleaned_pan, gstin=resolved_gstin)
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
                ) from exc
        else:
            account.pan = None
        changed_fields.append("pan")
    elif resolved_gstin and not account.pan:
        account.pan = resolved_gstin[2:12]

    if (
        billing_state_code is not None
        or billing_state is not None
        or (gstin is not None and resolved_gstin)
    ):
        raw_code = (billing_state_code or "").strip() or None
        raw_state = (billing_state or "").strip() or None
        if raw_code is not None and raw_code not in _STATE_NAMES_BY_CODE:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid GST state code '{raw_code}'.",
            )
        if resolved_gstin and raw_code and raw_code != resolved_gstin[:2]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Billing state code ({raw_code}) does not match GSTIN state prefix "
                    f"({resolved_gstin[:2]})."
                ),
            )
        code = raw_code
        if not code and resolved_gstin:
            code = resolved_gstin[:2]
        if not code and raw_state:
            code = gst_state_code_for_place(raw_state)
        state_name = raw_state or (_STATE_NAMES_BY_CODE.get(code) if code else None)
        if not resolved_gstin and raw_code is None and raw_state is None:
            account.billing_state_code = None
            account.billing_state = None
        else:
            account.billing_state_code = code
            account.billing_state = state_name
        changed_fields.append("billing_state")

    if billing_address is not None:
        account.billing_address_json = {
            str(k)[:40]: str(v).strip()[:240]
            for k, v in billing_address.items()
            if v is not None and str(v).strip()
        } or None
        changed_fields.append("billing_address")

    if billing_mode is not None:
        if billing_mode not in {
            BillingMode.SUBSCRIPTION,
            BillingMode.PREPAID_WALLET,
            BillingMode.HYBRID,
        }:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="billing_mode must be subscription, prepaid_wallet, or hybrid.",
            )
        account.billing_mode = billing_mode
        changed_fields.append("billing_mode")

    if low_balance_alert_minor is not None:
        if low_balance_alert_minor < 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="low_balance_alert_minor cannot be negative.",
            )
        account.low_balance_alert_minor = low_balance_alert_minor
        changed_fields.append("low_balance_alert_minor")

    session.add(account)
    record_from_context(
        session,
        context,
        action="billing.account.updated",
        target_type="billing_account",
        target_id=account.id,
        metadata={"changed_fields": changed_fields, "billing_mode": account.billing_mode},
    )
    session.commit()
    return account


# ----------------------------------------- GST Split & FY Document Sequencing


def financial_year_for_date(value: date) -> str:
    """Return Indian Financial Year code (April 1 - March 31), e.g., FY2627."""

    start_year = value.year if value.month >= 4 else value.year - 1
    end_year = start_year + 1
    return f"FY{start_year % 100:02d}{end_year % 100:02d}"


def normalize_financial_year(raw: str | None) -> str | None:
    """Validate and normalize FY inputs (`FY2627`, `FY 2026-27`, `2026-27`, `ALL`)."""

    if raw is None:
        return None
    cleaned = raw.strip().upper()
    if not cleaned or cleaned == "ALL":
        return None
    if _FY_COMPACT_RE.match(cleaned):
        return cleaned
    long_match = _FY_LONG_RE.match(cleaned)
    if long_match:
        start_yr = int(long_match.group(1))
        end_suffix = int(long_match.group(2))
        if (start_yr + 1) % 100 == end_suffix:
            return f"FY{start_yr % 100:02d}{end_suffix:02d}"
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Invalid financial_year format. Use FY2627, 2026-27, or ALL.",
    )


def resolve_buyer_state(
    account: BillingAccount | None,
    *,
    fallback_state_code: str,
    fallback_state_name: str,
) -> tuple[str, str]:
    if account is not None:
        if account.gstin and len(account.gstin) >= 2 and account.gstin[:2].isdigit():
            code = account.gstin[:2]
            return code, account.billing_state or _STATE_NAMES_BY_CODE.get(
                code, fallback_state_name
            )
        if account.billing_state_code and account.billing_state_code in _STATE_NAMES_BY_CODE:
            code = account.billing_state_code
            return code, account.billing_state or _STATE_NAMES_BY_CODE[code]
        if account.billing_state:
            code = gst_state_code_for_place(account.billing_state)
            if code:
                return code, _STATE_NAMES_BY_CODE.get(code, account.billing_state)
    return fallback_state_code, fallback_state_name


def compute_gst_split(
    taxable_minor: int,
    *,
    tax_rate_bps: int = DEFAULT_GST_RATE_BPS,
    seller_state_code: str = "09",
    buyer_state_code: str | None = None,
    explicit_tax_minor: int | None = None,
) -> tuple[int, int, int, int]:
    """Return (total_tax_minor, cgst_minor, sgst_minor, igst_minor) using Decimal ROUND_HALF_UP.

    When computing from `taxable_minor` (i.e. `explicit_tax_minor is None`) for intra-state
    supplies, CGST and SGST are each rounded at `tax_rate_bps / 2` so CGST == SGST always.
    """

    resolved_buyer_code = (buyer_state_code or seller_state_code).strip()
    is_intra = resolved_buyer_code == seller_state_code.strip()

    if explicit_tax_minor is None:
        if int(taxable_minor) <= 0 or int(tax_rate_bps) <= 0:
            return 0, 0, 0, 0
        if is_intra:
            half_tax = int(
                (Decimal(int(taxable_minor)) * Decimal(int(tax_rate_bps)) / Decimal(20_000))
                .quantize(Decimal("1"), rounding=ROUND_HALF_UP)
            )
            return half_tax * 2, half_tax, half_tax, 0
        igst_val = int(
            (Decimal(int(taxable_minor)) * Decimal(int(tax_rate_bps)) / Decimal(10_000))
            .quantize(Decimal("1"), rounding=ROUND_HALF_UP)
        )
        return igst_val, 0, 0, igst_val

    total_tax = int(explicit_tax_minor)
    if total_tax <= 0:
        return 0, 0, 0, 0
    if is_intra:
        cgst = total_tax // 2
        sgst = total_tax - cgst
        return total_tax, cgst, sgst, 0
    return total_tax, 0, 0, total_tax


def next_billing_document_number(
    session: Session,
    *,
    doc_kind: Literal["invoice", "receipt"],
    issued_on: date,
) -> tuple[str, str]:
    """Allocate the next gapless Indian FY invoice/receipt number safely under concurrency."""

    fy = financial_year_for_date(issued_on)
    serialize_sqlite_writer(session)
    seq = session.scalar(
        select(BillingInvoiceSequence)
        .where(
            BillingInvoiceSequence.doc_kind == doc_kind,
            BillingInvoiceSequence.financial_year == fy,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if seq is None:
        try:
            with session.begin_nested():
                seq = BillingInvoiceSequence(doc_kind=doc_kind, financial_year=fy, last_number=0)
                session.add(seq)
                session.flush()
        except IntegrityError:
            seq = session.scalar(
                select(BillingInvoiceSequence)
                .where(
                    BillingInvoiceSequence.doc_kind == doc_kind,
                    BillingInvoiceSequence.financial_year == fy,
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            assert seq is not None
    seq.last_number += 1
    session.add(seq)
    session.flush()
    prefix = "CO-INV" if doc_kind == "invoice" else "CO-RCP"
    return f"{prefix}-{fy}-{seq.last_number:04d}", fy


def buyer_snapshot_dict(
    company: Company, account: BillingAccount | None, *, seller: BillingSellerProfile
) -> dict[str, Any]:
    state_code, state_name = resolve_buyer_state(
        account,
        fallback_state_code=seller.state_code,
        fallback_state_name=seller.state_name,
    )
    return {
        "company_id": company.id,
        "company_slug": company.slug,
        "legal_name": (account.billing_name if account and account.billing_name else company.name),
        "billing_email": account.billing_email if account else None,
        "billing_phone": account.billing_phone if account else None,
        "gstin": account.gstin if account else None,
        "pan": account.pan if account else None,
        "state_name": state_name,
        "state_code": state_code,
        "billing_address": account.billing_address_json if account else None,
    }


# ----------------------------------------- Automated GST Invoicing & Receipts


def _invoice_type_for_checkout(checkout_type: str | None) -> str:
    mapping = {
        "new_subscription": "subscription",
        "renewal": "subscription_renewal",
        "upgrade": "subscription_upgrade",
        "subscription_mandate": "subscription_mandate",
        "wallet_topup": "wallet_topup",
        "topup": "addon_topup",
        "addon": "addon",
        "manual_invoice": "manual",
    }
    return mapping.get((checkout_type or "").strip().lower(), "subscription")


def _default_line_items_for_order(
    session: Session,
    *,
    order: BillingPaymentOrder,
    checkout: BillingCheckoutSession | None,
    sac_code: str,
    description: str | None = None,
) -> list[dict[str, Any]]:
    qty = max(1, int((checkout.metadata_json or {}).get("quantity") or 1)) if checkout else 1
    if description:
        desc = description
    elif checkout and checkout.checkout_type == "wallet_topup":
        desc = (
            f"CaseOps Prepaid Wallet Credit Load "
            f"({format_money_minor(order.amount_minor, order.currency)} wallet credit)"
        )
    elif checkout and checkout.plan_version_id:
        plan = session.get(BillingPlanVersion, checkout.plan_version_id)
        interval = str((checkout.metadata_json or {}).get("interval") or "month").lower()
        plan_name = plan.display_name if plan else "CaseOps Subscription"
        if checkout.checkout_type == "subscription_mandate":
            cadence_label = "Annual" if interval == "year" else "Monthly"
            desc = f"{plan_name} — {cadence_label} Subscription (UPI AutoPay Mandate)"
        elif qty > 1:
            desc = f"{plan_name} x {qty} ({interval})"
        else:
            desc = f"{plan_name} ({interval})"
    else:
        desc = "CaseOps Legal Operations Platform Services"
    taxable_minor = int(order.amount_minor)
    tax_minor = int(order.tax_amount_minor)
    unit_price_minor = int(
        (Decimal(taxable_minor) / Decimal(qty)).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    )
    gst_rate_pct = (
        round(tax_minor * 100 / taxable_minor, 2) if taxable_minor > 0 and tax_minor > 0 else 0.0
    )
    return [
        {
            "description": desc,
            "sac_code": sac_code,
            "quantity": qty,
            "unit_price_minor": unit_price_minor,
            "gst_rate_percent": gst_rate_pct,
            "taxable_minor": taxable_minor,
            "tax_minor": tax_minor,
            "total_minor": taxable_minor + tax_minor,
        }
    ]


def _link_order_to_invoice(order: BillingPaymentOrder, invoice_id: str) -> None:
    order.invoice_id = invoice_id


def issue_saas_invoice_for_payment(
    session: Session,
    *,
    order: BillingPaymentOrder,
    checkout: BillingCheckoutSession | None = None,
    invoice_type: str | None = None,
    line_items: list[dict[str, Any]] | None = None,
    description: str | None = None,
) -> BillingManualInvoice:
    """Idempotently issue or settle a GST Tax Invoice + Payment Receipt for a paid order."""

    from caseops_api.services.finance_references import resolve_finance_references
    from caseops_api.services.saas_billing_core import ensure_billing_account

    company = session.get(Company, order.company_id)
    if company is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Company not found.")
    account = ensure_billing_account(session, company)
    seller = get_active_seller_profile(session)
    buyer = buyer_snapshot_dict(company, account, seller=seller)
    today = company_today(company, at=order.paid_at or _now())

    # 1. Check if paying an existing pending/manual invoice linked on order or checkout metadata.
    target_invoice: BillingManualInvoice | None = None
    linked_invoice_id = order.invoice_id or (
        str((checkout.metadata_json or {}).get("invoice_id") or "").strip() or None
        if checkout
        else None
    )
    if linked_invoice_id:
        target_invoice = session.scalar(
            select(BillingManualInvoice)
            .where(
                BillingManualInvoice.id == linked_invoice_id,
                BillingManualInvoice.company_id == order.company_id,
            )
            .with_for_update()
        )
    if target_invoice is None:
        target_invoice = session.scalar(
            select(BillingManualInvoice)
            .where(
                BillingManualInvoice.payment_order_id == order.id,
                BillingManualInvoice.company_id == order.company_id,
            )
            .with_for_update()
        )

    buyer_code = str(buyer["state_code"])
    buyer_state = str(buyer["state_name"])
    total_tax, cgst, sgst, igst = compute_gst_split(
        order.amount_minor,
        tax_rate_bps=DEFAULT_GST_RATE_BPS,
        seller_state_code=seller.state_code,
        buyer_state_code=buyer_code,
        explicit_tax_minor=order.tax_amount_minor,
    )

    if target_invoice is not None:
        # Additive idempotent settlement across one or more partial payment orders.
        total_due = int(target_invoice.amount_minor) + int(target_invoice.tax_amount_minor)
        incoming = int(order.amount_paid_minor or (order.amount_minor + order.tax_amount_minor))
        meta = dict(target_invoice.metadata_json or {})
        settled_map: dict[str, int] = dict(meta.get("settled_orders_minor") or {})
        existing_received = int(target_invoice.amount_received_minor or 0)
        if order.id in settled_map:
            prev_for_order = int(settled_map[order.id] or 0)
            delta = max(0, incoming - prev_for_order)
            settled_map[order.id] = max(prev_for_order, incoming)
            received = existing_received + delta
        elif target_invoice.payment_order_id == order.id and existing_received > 0:
            # Legacy single-order invoice already credited before settled_orders_minor existed.
            settled_map[order.id] = max(existing_received, incoming)
            received = max(existing_received, incoming)
        else:
            settled_map[order.id] = incoming
            received = existing_received + incoming
        meta["settled_orders_minor"] = settled_map
        target_invoice.metadata_json = meta
        target_invoice.amount_received_minor = received
        target_invoice.paid_on = target_invoice.paid_on or today
        target_invoice.payment_reference = (
            order.acquirer_rrn
            or order.provider_payment_id
            or order.provider_order_id
            or order.merchant_reference
            or target_invoice.payment_reference
        )
        target_invoice.payment_mode = (
            order.payment_mode or target_invoice.payment_mode or "PINE_LABS"
        )
        target_invoice.payment_utr = order.acquirer_rrn or target_invoice.payment_utr
        if received + int(target_invoice.tds_deducted_minor or 0) >= total_due:
            target_invoice.status = "paid"
        elif received > 0:
            target_invoice.status = "partially_paid"
        if not target_invoice.financial_year:
            target_invoice.financial_year = financial_year_for_date(target_invoice.issued_on)
        if not target_invoice.receipt_number and target_invoice.status in {
            "paid",
            "partially_paid",
        }:
            receipt_no, _ = next_billing_document_number(
                session, doc_kind="receipt", issued_on=today
            )
            target_invoice.receipt_number = receipt_no
        if not target_invoice.seller_snapshot_json:
            target_invoice.seller_snapshot_json = seller_snapshot_dict(seller)
        if not target_invoice.buyer_snapshot_json:
            target_invoice.buyer_snapshot_json = buyer
        if not target_invoice.place_of_supply:
            target_invoice.place_of_supply = buyer_state
            target_invoice.place_of_supply_code = buyer_code
        if (
            target_invoice.tax_amount_minor > 0
            and target_invoice.cgst_amount_minor == 0
            and target_invoice.sgst_amount_minor == 0
            and target_invoice.igst_amount_minor == 0
        ):
            _, e_cgst, e_sgst, e_igst = compute_gst_split(
                target_invoice.amount_minor,
                tax_rate_bps=target_invoice.tax_rate_bps or DEFAULT_GST_RATE_BPS,
                seller_state_code=seller.state_code,
                buyer_state_code=buyer_code,
                explicit_tax_minor=target_invoice.tax_amount_minor,
            )
            target_invoice.cgst_amount_minor = e_cgst
            target_invoice.sgst_amount_minor = e_sgst
            target_invoice.igst_amount_minor = e_igst
        _link_order_to_invoice(order, target_invoice.id)
        session.add_all([target_invoice, order])
        session.flush()
        return target_invoice

    invoice_number, fy = next_billing_document_number(session, doc_kind="invoice", issued_on=today)
    receipt_number, _ = next_billing_document_number(session, doc_kind="receipt", issued_on=today)
    items = line_items or _default_line_items_for_order(
        session,
        order=order,
        checkout=checkout,
        sac_code=seller.sac_code,
        description=description,
    )
    resolved_type = invoice_type or _invoice_type_for_checkout(
        checkout.checkout_type if checkout else None
    )
    references = resolve_finance_references(
        session,
        company_id=order.company_id,
        subscription_id=order.subscription_id,
        payment_order_id=order.id,
        checkout_session_id=checkout.id if checkout else None,
    )
    effective_rate_bps = (
        DEFAULT_GST_RATE_BPS
        if total_tax > 0 and order.amount_minor <= 0
        else (
            int(
                (Decimal(total_tax) * Decimal(10_000) / Decimal(order.amount_minor))
                .quantize(Decimal("1"), rounding=ROUND_HALF_UP)
            )
            if total_tax > 0 and order.amount_minor > 0
            else 0
        )
    )
    # Snap standard 18% GST within ±5 bps rounding tolerance to exact 1800 bps.
    if abs(effective_rate_bps - DEFAULT_GST_RATE_BPS) <= 5 and total_tax > 0:
        effective_rate_bps = DEFAULT_GST_RATE_BPS
    settled_amount = int(order.amount_paid_minor or (order.amount_minor + total_tax))
    invoice = BillingManualInvoice(
        company_id=references.company_id,
        subscription_id=references.subscription_id,
        payment_order_id=references.payment_order_id,
        checkout_session_id=references.checkout_session_id,
        invoice_type=resolved_type,
        financial_year=fy,
        invoice_number=invoice_number,
        receipt_number=receipt_number,
        sac_code=seller.sac_code,
        place_of_supply=buyer_state,
        place_of_supply_code=buyer_code,
        tax_rate_bps=effective_rate_bps,
        amount_minor=order.amount_minor,
        tax_amount_minor=total_tax,
        cgst_amount_minor=cgst,
        sgst_amount_minor=sgst,
        igst_amount_minor=igst,
        amount_received_minor=settled_amount,
        currency=order.currency,
        status="paid",
        issued_on=today,
        due_on=today,
        paid_on=today,
        payment_reference=(
            order.acquirer_rrn
            or order.provider_payment_id
            or order.provider_order_id
            or order.merchant_reference
        ),
        payment_mode=order.payment_mode or "PINE_LABS",
        payment_utr=order.acquirer_rrn,
        seller_snapshot_json=seller_snapshot_dict(seller),
        buyer_snapshot_json=buyer,
        line_items_json=items,
        metadata_json={
            "merchant_reference": order.merchant_reference,
            "payment_method_summary": order.payment_method_summary,
            "provider_order_id": order.provider_order_id,
            "settled_orders_minor": {order.id: settled_amount},
        },
    )
    session.add(invoice)
    session.flush()
    _link_order_to_invoice(order, invoice.id)
    session.add(order)
    session.flush()
    return invoice


def _seller_and_buyer_for_invoice(
    session: Session,
    *,
    invoice: BillingManualInvoice,
    company: Company,
) -> tuple[dict[str, Any], dict[str, Any]]:
    from caseops_api.services.saas_billing_core import ensure_billing_account

    seller_profile = get_active_seller_profile(session)
    seller = dict(invoice.seller_snapshot_json or seller_snapshot_dict(seller_profile))
    if invoice.buyer_snapshot_json:
        buyer = dict(invoice.buyer_snapshot_json)
    else:
        account = ensure_billing_account(session, company)
        buyer = buyer_snapshot_dict(company, account, seller=seller_profile)
    return seller, buyer


def _format_tax_rate_label(bps: int) -> str:
    pct = Decimal(bps) / Decimal(100)
    return f"{pct.normalize():f}%"


def _format_buyer_address(raw_addr: Any) -> str:
    if isinstance(raw_addr, str):
        return raw_addr.strip()
    if isinstance(raw_addr, dict):
        ordered_keys = (
            "line1",
            "line2",
            "address",
            "city",
            "state",
            "postal_code",
            "pincode",
            "country",
        )
        parts: list[str] = []
        seen: set[str] = set()
        for key in ordered_keys:
            val = raw_addr.get(key)
            if val and str(val).strip():
                parts.append(str(val).strip())
                seen.add(key)
        for key, val in raw_addr.items():
            if key not in seen and val and str(val).strip():
                parts.append(str(val).strip())
        return ", ".join(parts)
    return ""


def render_saas_tax_invoice_pdf(
    session: Session,
    *,
    invoice: BillingManualInvoice,
    company: Company,
    membership_id: str | None = None,
) -> RenderedBillingDocument:
    """Render an Indian GST-compliant CaseOps Tax Invoice PDF with QR verification."""

    seller, buyer = _seller_and_buyer_for_invoice(session, invoice=invoice, company=company)
    total = int(invoice.amount_minor) + int(invoice.tax_amount_minor)
    cgst = int(invoice.cgst_amount_minor or 0)
    sgst = int(invoice.sgst_amount_minor or 0)
    igst = int(invoice.igst_amount_minor or 0)
    if invoice.tax_amount_minor > 0 and cgst == 0 and sgst == 0 and igst == 0:
        _, cgst, sgst, igst = compute_gst_split(
            invoice.amount_minor,
            tax_rate_bps=invoice.tax_rate_bps or DEFAULT_GST_RATE_BPS,
            seller_state_code=str(seller.get("state_code") or "09"),
            buyer_state_code=str(
                invoice.place_of_supply_code
                or buyer.get("state_code")
                or seller.get("state_code")
                or "09"
            ),
            explicit_tax_minor=invoice.tax_amount_minor,
        )

    seller_legal_name = str(seller.get("legal_name") or "Orchestrum Technologies LLP")
    verification = issue_verification(
        session,
        company_id=company.id,
        document_kind="saas_invoice",
        source_type=SOURCE_SAAS_INVOICE,
        source_id=invoice.id,
        matter_id=None,
        document_number=invoice.invoice_number,
        issued_on=invoice.issued_on,
        issuer_name=seller_legal_name,
        amount_minor=total,
        currency=invoice.currency,
        document_status=invoice.status,
        generated_by_membership_id=membership_id,
    )

    place_of_supply = invoice.place_of_supply or str(
        buyer.get("state_name") or seller.get("state_name") or "Uttar Pradesh"
    )
    place_code = invoice.place_of_supply_code or str(
        buyer.get("state_code") or seller.get("state_code") or "09"
    )
    status_label = (invoice.status or "").replace("_", " ").capitalize()
    rate_bps = int(
        invoice.tax_rate_bps or (DEFAULT_GST_RATE_BPS if invoice.tax_amount_minor > 0 else 0)
    )
    half_rate_label = _format_tax_rate_label(rate_bps // 2)
    full_rate_label = _format_tax_rate_label(rate_bps)

    summary_rows: list[tuple[str, str]] = [
        ("Invoice", invoice.invoice_number),
        ("Financial year", invoice.financial_year or financial_year_for_date(invoice.issued_on)),
        ("Customer", str(buyer.get("legal_name") or company.name)),
        ("Customer GSTIN", str(buyer.get("gstin") or "Unregistered / B2C")),
        ("Place of supply", f"{place_of_supply} ({place_code})"),
        ("SAC code", invoice.sac_code or str(seller.get("sac_code") or "998314")),
        ("Reverse charge", "No"),
        ("Issued", format_display_date(invoice.issued_on, fallback="")),
        ("Due", format_display_date(invoice.due_on, fallback="")),
        ("Status", status_label),
        # Preserve ENH-001 exact label/value format assertions.
        ("Amount", format_money_minor(invoice.amount_minor, invoice.currency)),
    ]
    if buyer.get("pan"):
        summary_rows.insert(4, ("Customer PAN", str(buyer["pan"])))
    if cgst > 0 or sgst > 0:
        summary_rows.append(
            (f"CGST ({half_rate_label})", format_money_minor(cgst, invoice.currency))
        )
        summary_rows.append(
            (f"SGST ({half_rate_label})", format_money_minor(sgst, invoice.currency))
        )
    elif igst > 0:
        summary_rows.append(
            (f"IGST ({full_rate_label})", format_money_minor(igst, invoice.currency))
        )
    summary_rows.extend(
        [
            ("GST/tax", format_money_minor(invoice.tax_amount_minor, invoice.currency)),
            ("Total", format_money_minor(total, invoice.currency)),
            ("Amount in words", amount_in_words(total, invoice.currency)),
            ("Received", format_money_minor(invoice.amount_received_minor, invoice.currency)),
            ("TDS deducted", format_money_minor(invoice.tds_deducted_minor, invoice.currency)),
        ]
    )
    balance_due = max(
        0,
        total - int(invoice.amount_received_minor or 0) - int(invoice.tds_deducted_minor or 0),
    )
    if balance_due > 0:
        summary_rows.append(("Balance due", format_money_minor(balance_due, invoice.currency)))
    if invoice.receipt_number:
        summary_rows.append(("Receipt number", invoice.receipt_number))
    if invoice.payment_mode:
        summary_rows.append(("Payment mode", invoice.payment_mode))
    if invoice.po_number:
        summary_rows.append(("PO number", invoice.po_number))
    if invoice.payment_reference or invoice.payment_utr:
        summary_rows.append(
            ("Payment reference", invoice.payment_utr or invoice.payment_reference or "")
        )
    if invoice.status != "paid" and invoice.payment_link_url:
        summary_rows.append(("Pay online", invoice.payment_link_url))

    line_items = list(invoice.line_items_json or [])
    buyer_address_text = _format_buyer_address(buyer.get("billing_address"))

    def body(pdf: Any) -> None:
        pdf.set_font("Helvetica", "B", 9)
        pdf.multi_cell(
            0,
            5,
            pdf_text(f"Bill to: {buyer.get('legal_name') or company.name}"),
            new_x="LMARGIN",
            new_y="NEXT",
        )
        pdf.set_font("Helvetica", "", 8)
        if buyer_address_text:
            pdf.multi_cell(
                0,
                4.5,
                pdf_text(f"Address: {buyer_address_text}"),
                new_x="LMARGIN",
                new_y="NEXT",
            )
        meta_parts: list[str] = []
        if buyer.get("billing_email"):
            meta_parts.append(f"Email: {buyer['billing_email']}")
        if buyer.get("gstin"):
            meta_parts.append(f"GSTIN: {buyer['gstin']}")
        if buyer.get("pan"):
            meta_parts.append(f"PAN: {buyer['pan']}")
        if meta_parts:
            pdf.multi_cell(
                0,
                4.5,
                pdf_text(" | ".join(meta_parts)),
                new_x="LMARGIN",
                new_y="NEXT",
            )
        pdf.ln(2)
        if line_items:
            write_wrapped_table(
                pdf,
                headings=("Description", "SAC", "Qty", "Unit Price", "Taxable", "GST", "Total"),
                rows=[
                    (
                        pdf_text(item.get("description") or "CaseOps Subscription"),
                        pdf_text(item.get("sac_code") or invoice.sac_code or "998314"),
                        str(item.get("quantity") or 1),
                        format_money_minor(
                            int(
                                item.get("unit_price_minor")
                                if item.get("unit_price_minor") is not None
                                else (
                                    int(item.get("taxable_minor") or 0)
                                    // max(1, int(item.get("quantity") or 1))
                                )
                            ),
                            invoice.currency,
                        ),
                        format_money_minor(int(item.get("taxable_minor") or 0), invoice.currency),
                        format_money_minor(int(item.get("tax_minor") or 0), invoice.currency),
                        format_money_minor(int(item.get("total_minor") or 0), invoice.currency),
                    )
                    for item in line_items
                ],
                weights=(30, 9, 6, 13, 14, 13, 15),
                font_size=7.5,
            )
            pdf.ln(2)
        write_wrapped_table(
            pdf,
            headings=("Item", "Detail"),
            rows=[(pdf_text(label), pdf_text(val)) for label, val in summary_rows],
            weights=(32, 68),
            font_size=8.5,
        )
        pdf.ln(2)
        pdf.set_font("Helvetica", "", 7.5)
        pdf.multi_cell(
            0,
            4,
            pdf_text(
                "Tax note: Supply of SaaS legal operations services under SAC "
                f"{invoice.sac_code or '998314'}. Tax is NOT payable on Reverse Charge basis. "
                "Eligible for GST Input Tax Credit (ITC) for GST-registered recipients subject "
                "to Section 16 of the CGST Act, 2017. This is a computer-generated GST Tax Invoice."
            ),
            new_x="LMARGIN",
            new_y="NEXT",
        )

    seller_gstin = seller.get("gstin") or get_settings().billing_company_gstin
    seller_pan = seller.get("pan") or "AANCM5923C"
    seller_state = seller.get("state_name") or "Uttar Pradesh"
    seller_state_code = seller.get("state_code") or "09"
    seller_sac = seller.get("sac_code") or "998314"
    seller_addr = seller.get("registered_address") or "Noida, Uttar Pradesh, India"
    seller_email = seller.get("billing_email") or "billing@caseops.ai"
    issuer_lines = [
        f"Trade name: {seller.get('trade_name') or 'CaseOps'}",
        f"GSTIN: {seller_gstin} | PAN: {seller_pan}",
        f"State: {seller_state} ({seller_state_code}) | SAC: {seller_sac}",
        f"{seller_addr} | {seller_email}",
    ]
    watermark = (
        "PAID"
        if invoice.status == "paid"
        else ("PARTIALLY PAID" if invoice.status == "partially_paid" else "CaseOps")
    )
    document = BillingDocument(
        title="CaseOps Billing Invoice — GST Tax Invoice",
        document_number=invoice.invoice_number,
        issuer=DocumentIssuer(
            name=seller_legal_name,
            detail_lines=tuple(issuer_lines),
        ),
        author=seller_legal_name,
        watermark_text=watermark,
        signatory=DocumentSignatory(
            for_name=seller_legal_name,
            note="Computer-generated GST Tax Invoice — no physical signature required.",
        ),
        verification_url=verification.url,
    )
    rendered = render_billing_document(document, body)
    record_pdf_fingerprint(verification, rendered.sha256)
    return rendered


def render_saas_payment_receipt_pdf(
    session: Session,
    *,
    invoice: BillingManualInvoice,
    company: Company,
    membership_id: str | None = None,
) -> RenderedBillingDocument:
    """Render an official Payment Receipt PDF for a paid/partially paid SaaS invoice."""

    if invoice.status not in {"paid", "partially_paid"} and invoice.amount_received_minor <= 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "A payment receipt is only available after payment is received for this invoice."
            ),
        )
    seller, buyer = _seller_and_buyer_for_invoice(session, invoice=invoice, company=company)
    today = invoice.paid_on or company_today(company, at=_now())
    if not invoice.receipt_number:
        receipt_no, _ = next_billing_document_number(session, doc_kind="receipt", issued_on=today)
        invoice.receipt_number = receipt_no
        session.add(invoice)
        session.flush()

    total = int(invoice.amount_minor) + int(invoice.tax_amount_minor)
    received = int(invoice.amount_received_minor or total)
    balance_due = max(0, total - received - int(invoice.tds_deducted_minor or 0))
    order = (
        session.get(BillingPaymentOrder, invoice.payment_order_id)
        if invoice.payment_order_id
        else None
    )
    if order is None:
        order = session.scalar(
            select(BillingPaymentOrder)
            .where(
                BillingPaymentOrder.invoice_id == invoice.id,
                BillingPaymentOrder.company_id == company.id,
                BillingPaymentOrder.status == BillingPaymentOrderStatus.PAID,
            )
            .order_by(BillingPaymentOrder.paid_at.desc(), BillingPaymentOrder.created_at.desc())
            .limit(1)
        )
    paid_timestamp = (
        format_ist_timestamp(order.paid_at)
        if order and order.paid_at
        else format_display_date(today)
    )

    cgst = int(invoice.cgst_amount_minor or 0)
    sgst = int(invoice.sgst_amount_minor or 0)
    igst = int(invoice.igst_amount_minor or 0)
    if invoice.tax_amount_minor > 0 and cgst == 0 and sgst == 0 and igst == 0:
        _, cgst, sgst, igst = compute_gst_split(
            invoice.amount_minor,
            tax_rate_bps=invoice.tax_rate_bps or DEFAULT_GST_RATE_BPS,
            seller_state_code=str(seller.get("state_code") or "09"),
            buyer_state_code=str(
                invoice.place_of_supply_code
                or buyer.get("state_code")
                or seller.get("state_code")
                or "09"
            ),
            explicit_tax_minor=invoice.tax_amount_minor,
        )

    place_of_supply = invoice.place_of_supply or str(
        buyer.get("state_name") or seller.get("state_name") or "Uttar Pradesh"
    )
    place_code = invoice.place_of_supply_code or str(
        buyer.get("state_code") or seller.get("state_code") or "09"
    )
    seller_legal_name = str(seller.get("legal_name") or "Orchestrum Technologies LLP")
    verification = issue_verification(
        session,
        company_id=company.id,
        document_kind="saas_receipt",
        source_type=SOURCE_SAAS_INVOICE,
        source_id=invoice.id,
        matter_id=None,
        document_number=invoice.receipt_number,
        issued_on=today,
        issuer_name=seller_legal_name,
        amount_minor=received,
        currency=invoice.currency,
        document_status=invoice.status,
        generated_by_membership_id=membership_id,
    )

    rows: list[tuple[str, str]] = [
        ("Receipt number", invoice.receipt_number),
        ("Against tax invoice", invoice.invoice_number),
        ("Financial year", invoice.financial_year or financial_year_for_date(invoice.issued_on)),
        ("Received from", str(buyer.get("legal_name") or company.name)),
        ("Customer GSTIN", str(buyer.get("gstin") or "Unregistered / B2C")),
        ("Place of supply", f"{place_of_supply} ({place_code})"),
        ("SAC code", invoice.sac_code or str(seller.get("sac_code") or "998314")),
        ("Payment date & time", paid_timestamp),
        (
            "Payment mode",
            (order.payment_method_summary if order and order.payment_method_summary else None)
            or invoice.payment_mode
            or "Pine Labs Online",
        ),
        (
            "Transaction / UTR / RRN",
            invoice.payment_utr
            or invoice.payment_reference
            or (order.merchant_reference if order else ""),
        ),
        ("Taxable value", format_money_minor(invoice.amount_minor, invoice.currency)),
    ]
    if cgst > 0 or sgst > 0:
        rows.append(("CGST", format_money_minor(cgst, invoice.currency)))
        rows.append(("SGST", format_money_minor(sgst, invoice.currency)))
    elif igst > 0:
        rows.append(("IGST", format_money_minor(igst, invoice.currency)))
    rows.extend(
        [
            ("GST included", format_money_minor(invoice.tax_amount_minor, invoice.currency)),
            ("Invoice total", format_money_minor(total, invoice.currency)),
            ("Amount received", format_money_minor(received, invoice.currency)),
            ("Amount in words", amount_in_words(received, invoice.currency)),
            ("Status", "Settled / Paid" if invoice.status == "paid" else "Partially Paid"),
        ]
    )
    if balance_due > 0:
        rows.append(("Balance due", format_money_minor(balance_due, invoice.currency)))
    if invoice.tds_deducted_minor > 0:
        rows.append(
            ("TDS deducted", format_money_minor(invoice.tds_deducted_minor, invoice.currency))
        )

    def body(pdf: Any) -> None:
        write_wrapped_table(
            pdf,
            headings=("Receipt field", "Confirmed detail"),
            rows=[(pdf_text(label), pdf_text(val)) for label, val in rows],
            weights=(34, 66),
            font_size=9,
        )

    seller_gstin = seller.get("gstin") or get_settings().billing_company_gstin
    seller_pan = seller.get("pan") or "AANCM5923C"
    seller_addr = seller.get("registered_address") or "Noida, Uttar Pradesh, India"
    seller_email = seller.get("billing_email") or "billing@caseops.ai"
    issuer_lines = [
        f"Trade name: {seller.get('trade_name') or 'CaseOps'}",
        f"GSTIN: {seller_gstin} | PAN: {seller_pan}",
        f"{seller_addr} | {seller_email}",
    ]
    document = BillingDocument(
        title="Payment Receipt",
        document_number=invoice.receipt_number,
        issuer=DocumentIssuer(
            name=seller_legal_name,
            detail_lines=tuple(issuer_lines),
        ),
        author=seller_legal_name,
        watermark_text="PAID" if invoice.status == "paid" else "PARTIALLY PAID",
        signatory=DocumentSignatory(
            for_name=seller_legal_name,
            note="Official payment acknowledgement issued electronically.",
        ),
        verification_url=verification.url,
    )
    rendered = render_billing_document(document, body)
    record_pdf_fingerprint(verification, rendered.sha256)
    return rendered


def _resolve_billing_recipient_email(
    session: Session,
    *,
    company: Company,
    account: BillingAccount,
    to_email: str | None = None,
) -> str:
    """Resolve recipient email from explicit override, billing profile, or active owner/admin."""

    explicit = (to_email or "").strip()
    if explicit:
        return explicit
    configured = (account.billing_email or "").strip()
    if configured:
        return configured
    memberships = list(
        session.scalars(
            select(CompanyMembership)
            .options(selectinload(CompanyMembership.user))
            .where(
                CompanyMembership.company_id == company.id,
                CompanyMembership.is_active.is_(True),
                CompanyMembership.role.in_(("owner", "admin")),
            )
            .order_by(CompanyMembership.created_at.asc(), CompanyMembership.id.asc())
            .limit(10)
        ).all()
    )
    memberships.sort(key=lambda m: 0 if m.role == "owner" else 1)
    for member in memberships:
        if member.user is not None and member.user.is_active:
            email = (member.user.email or "").strip()
            if email:
                return email
    return ""


def _safe_http_url(url: str | None) -> str | None:
    cleaned = (url or "").strip()
    if cleaned.startswith(("https://", "http://")):
        return cleaned
    return None


def _render_billing_email_html(
    *,
    badge_text: str,
    badge_bg: str,
    badge_fg: str,
    heading: str,
    greeting_name: str,
    lead_paragraph: str,
    summary_rows: list[tuple[str, str]],
    primary_cta_label: str,
    primary_cta_url: str | None,
    secondary_cta_label: str | None = None,
    secondary_cta_url: str | None = None,
    footer_note: str,
    seller_legal_name: str,
    seller_trade_name: str,
    seller_gstin: str,
) -> str:
    """Render an escaped, mobile-friendly HTML billing email with direct CTA buttons."""

    rows_html = "".join(
        "<tr>"
        f'<td style="padding:8px 0;color:#475569;font-size:13px;border-bottom:1px solid #e2e8f0;">'
        f"{html.escape(label)}</td>"
        '<td style="padding:8px 0;color:#0f172a;font-size:13px;font-weight:600;'
        f'text-align:right;border-bottom:1px solid #e2e8f0;">{html.escape(value)}</td>'
        "</tr>"
        for label, value in summary_rows
    )
    cta_blocks: list[str] = []
    safe_primary = _safe_http_url(primary_cta_url)
    if safe_primary:
        cta_blocks.append(
            f'<a href="{html.escape(safe_primary, quote=True)}" '
            'style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;'
            "font-weight:600;font-size:14px;padding:12px 22px;border-radius:8px;"
            f'margin:4px 8px 4px 0;">{html.escape(primary_cta_label)}</a>'
        )
    safe_secondary = _safe_http_url(secondary_cta_url)
    if secondary_cta_label and safe_secondary and safe_secondary != safe_primary:
        cta_blocks.append(
            f'<a href="{html.escape(safe_secondary, quote=True)}" '
            'style="display:inline-block;background:#ffffff;color:#0f172a;text-decoration:none;'
            "font-weight:600;font-size:14px;padding:11px 18px;border-radius:8px;"
            f'border:1px solid #cbd5e1;margin:4px 0;">{html.escape(secondary_cta_label)}</a>'
        )
    buttons_html = (
        f'<div style="margin:22px 0 18px 0;">{"".join(cta_blocks)}</div>' if cta_blocks else ""
    )
    return (
        '<!doctype html><html><body style="margin:0;padding:24px;background:#f8fafc;'
        "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;"
        'color:#0f172a;">'
        '<div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;'
        'border-radius:12px;overflow:hidden;">'
        '<div style="padding:20px 24px;border-bottom:1px solid #e2e8f0;background:#ffffff;">'
        f'<span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:11px;'
        f'font-weight:700;letter-spacing:0.04em;background:{badge_bg};color:{badge_fg};">'
        f"{html.escape(badge_text)}</span>"
        f'<h1 style="margin:12px 0 0 0;font-size:20px;line-height:1.3;color:#0f172a;">'
        f"{html.escape(heading)}</h1>"
        "</div>"
        '<div style="padding:22px 24px;">'
        f'<p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#334155;">'
        f"Dear {html.escape(greeting_name)},</p>"
        f'<p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#334155;">'
        f"{html.escape(lead_paragraph)}</p>"
        '<table role="presentation" '
        'style="width:100%;border-collapse:collapse;margin:8px 0 4px 0;">'
        f"{rows_html}"
        "</table>"
        f"{buttons_html}"
        f'<p style="margin:0 0 16px 0;font-size:13px;line-height:1.6;color:#475569;">'
        f"{html.escape(footer_note)}</p>"
        '<div style="padding-top:14px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">'
        f"{html.escape(seller_legal_name)} ({html.escape(seller_trade_name)} Billing) · "
        f"GSTIN: {html.escape(seller_gstin)}"
        "</div></div></div></body></html>"
    )


def dispatch_billing_email_best_effort(
    session: Session,
    *,
    invoice: BillingManualInvoice,
    company: Company,
    kind: Literal["invoice_pending", "payment_reminder", "payment_receipt"],
    to_email: str | None = None,
) -> tuple[bool, str | None]:
    """Email GST Invoice PDF (+ Pay Online link) or Payment Receipt PDF via SendGrid."""

    from caseops_api.services.saas_billing_core import ensure_billing_account

    settings = get_settings()
    account = ensure_billing_account(session, company)
    recipient_email = _resolve_billing_recipient_email(
        session, company=company, account=account, to_email=to_email
    )
    if not recipient_email:
        return False, "no_billing_email"
    if not settings.sendgrid_api_key or not settings.sendgrid_sender_email:
        return False, "sendgrid_not_configured"
    if os.environ.get("PYTEST_CURRENT_TEST") and not os.environ.get(
        "CASEOPS_ALLOW_TEST_BILLING_EMAIL"
    ):
        return False, "pytest_email_suppressed"

    seller = get_active_seller_profile(session)
    total = int(invoice.amount_minor) + int(invoice.tax_amount_minor)
    remaining_due = max(
        0,
        total - int(invoice.amount_received_minor or 0) - int(invoice.tds_deducted_minor or 0),
    )
    payable_amount = remaining_due if remaining_due > 0 else total
    app_billing_url = f"{str(settings.public_app_url).rstrip('/')}/app/admin/billing"
    pay_page_url = f"{app_billing_url}?pay_invoice={invoice.id}"
    invoices_page_url = f"{app_billing_url}?section=invoices"
    greeting_name = account.billing_name or company.name
    attachments: list[dict[str, str]] = []
    try:
        # Allocate receipt_number BEFORE rendering the Tax Invoice PDF so both attachments
        # carry the exact matching receipt number.
        if (
            kind == "payment_receipt"
            and invoice.status in {"paid", "partially_paid"}
            and not invoice.receipt_number
        ):
            today = invoice.paid_on or company_today(company, at=_now())
            receipt_no, _ = next_billing_document_number(
                session, doc_kind="receipt", issued_on=today
            )
            invoice.receipt_number = receipt_no
            session.add(invoice)
            session.flush()

        inv_pdf = render_saas_tax_invoice_pdf(session, invoice=invoice, company=company)
        attachments.append(
            {
                "content": base64.b64encode(inv_pdf.body).decode("ascii"),
                "type": "application/pdf",
                "filename": f"caseops-invoice-{invoice.invoice_number}.pdf",
                "disposition": "attachment",
            }
        )
        if kind == "payment_receipt" and invoice.status in {"paid", "partially_paid"}:
            rcp_pdf = render_saas_payment_receipt_pdf(session, invoice=invoice, company=company)
            attachments.append(
                {
                    "content": base64.b64encode(rcp_pdf.body).decode("ascii"),
                    "type": "application/pdf",
                    "filename": f"{invoice.receipt_number or invoice.invoice_number}-receipt.pdf",
                    "disposition": "attachment",
                }
            )
            paid_fmt = format_money_minor(
                invoice.amount_received_minor or total, invoice.currency
            )
            ref_txt = invoice.payment_utr or invoice.payment_reference or "Confirmed"
            mode_txt = invoice.payment_mode or "Pine Labs Online"
            subject = (
                f"Payment Receipt {invoice.receipt_number} & "
                f"GST Invoice {invoice.invoice_number} — CaseOps"
            )
            body_text = (
                f"Dear {greeting_name},\n\n"
                f"Thank you for your payment of {paid_fmt} "
                f"towards CaseOps Tax Invoice {invoice.invoice_number}.\n\n"
                f"Receipt Number: {invoice.receipt_number}\n"
                f"Payment Mode: {mode_txt}\n"
                f"Reference / UTR: {ref_txt}\n"
                f"Seller: {seller.legal_name} (GSTIN: {seller.gstin})\n\n"
                "Both your GST Tax Invoice PDF and official Payment Receipt PDF "
                "are attached for your records and GST ITC / tax filings.\n"
                "You can also download all past invoices, receipts, and GSTR-2B "
                "summaries anytime at:\n"
                f"{invoices_page_url}\n\n"
                f"Regards,\n{seller.legal_name} ({seller.trade_name} Billing)"
            )
            body_html = _render_billing_email_html(
                badge_text="PAYMENT CONFIRMED",
                badge_bg="#dcfce7",
                badge_fg="#166534",
                heading=f"Payment Receipt {invoice.receipt_number}",
                greeting_name=greeting_name,
                lead_paragraph=(
                    f"Thank you for your payment of {paid_fmt} towards CaseOps GST Tax Invoice "
                    f"{invoice.invoice_number}."
                ),
                summary_rows=[
                    ("Invoice Number", invoice.invoice_number),
                    ("Receipt Number", invoice.receipt_number or "Issued"),
                    ("Amount Paid", paid_fmt),
                    ("Payment Mode", mode_txt),
                    ("Reference / UTR", ref_txt),
                ],
                primary_cta_label="View Invoices & Tax Reports in CaseOps",
                primary_cta_url=invoices_page_url,
                footer_note=(
                    "Both your GST Tax Invoice PDF and official Payment Receipt PDF are attached "
                    "for your accounting records and GST Input Tax Credit (GSTR-2B) filings."
                ),
                seller_legal_name=seller.legal_name,
                seller_trade_name=seller.trade_name,
                seller_gstin=seller.gstin,
            )
        else:
            due_fmt = format_money_minor(payable_amount, invoice.currency)
            today_local = company_today(company, at=_now())
            is_overdue = invoice.due_on is not None and invoice.due_on < today_local
            due_label = format_display_date(invoice.due_on) if invoice.due_on else "Upon receipt"
            if kind == "payment_reminder":
                subject = (
                    f"Overdue Payment Reminder: GST Invoice {invoice.invoice_number} "
                    f"({due_fmt}) — Pay Online | CaseOps"
                    if is_overdue
                    else f"Payment Reminder: GST Invoice {invoice.invoice_number} "
                    f"({due_fmt}) — Pay Online | CaseOps"
                )
                badge_text = "OVERDUE PAYMENT REMINDER" if is_overdue else "PAYMENT REMINDER"
                badge_bg = "#fee2e2" if is_overdue else "#fef3c7"
                badge_fg = "#991b1b" if is_overdue else "#92400e"
                heading = (
                    f"Invoice {invoice.invoice_number} is Overdue ({due_fmt})"
                    if is_overdue
                    else f"Payment Reminder for Invoice {invoice.invoice_number} ({due_fmt})"
                )
                lead = (
                    f"This is a friendly reminder that your CaseOps GST Tax Invoice "
                    f"{invoice.invoice_number} for {due_fmt} (including GST) "
                    + (
                        f"was due on {due_label}."
                        if is_overdue
                        else f"is due on {due_label}."
                    )
                )
            else:
                subject = (
                    f"Pending GST Invoice {invoice.invoice_number} ({due_fmt}) "
                    "— Pay Online | CaseOps"
                )
                badge_text = "TAX INVOICE READY"
                badge_bg = "#e0f2fe"
                badge_fg = "#075985"
                heading = f"Pending GST Invoice {invoice.invoice_number} ({due_fmt})"
                lead = (
                    f"Your CaseOps GST Tax Invoice {invoice.invoice_number} for {due_fmt} "
                    "(including GST) is ready for online payment"
                    f"{f' (due {due_label})' if invoice.due_on else ''}."
                )

            pay_lines = (
                f"\nPay Online in 1 click (UPI / Cards / NetBanking / Wallets):\n"
                f"{invoice.payment_link_url}\n\n"
                f"Or open this invoice directly in CaseOps Billing (Pine Labs or Prepaid Wallet):\n"
                f"{pay_page_url}\n"
                if invoice.payment_link_url
                else f"\nPay Online directly from CaseOps Billing:\n{pay_page_url}\n"
            )
            body_text = (
                f"Dear {greeting_name},\n\n"
                f"{lead}\n"
                f"{pay_lines}\n"
                f"Seller: {seller.legal_name} (GSTIN: {seller.gstin})\n"
                "The GST Tax Invoice PDF is attached. Once paid, your official "
                "Payment Receipt PDF will be emailed automatically and available "
                "for download in CaseOps.\n\n"
                f"Regards,\n{seller.legal_name} ({seller.trade_name} Billing)"
            )
            body_html = _render_billing_email_html(
                badge_text=badge_text,
                badge_bg=badge_bg,
                badge_fg=badge_fg,
                heading=heading,
                greeting_name=greeting_name,
                lead_paragraph=lead,
                summary_rows=[
                    ("Invoice Number", invoice.invoice_number),
                    ("Amount Due (Incl. GST)", due_fmt),
                    ("Due Date", due_label),
                    ("Payment Modes", "UPI, Cards, NetBanking, Wallets or Prepaid Wallet"),
                ],
                primary_cta_label=(
                    f"Pay Online Now ({due_fmt})"
                    if invoice.payment_link_url
                    else f"Open Payment Page ({due_fmt})"
                ),
                primary_cta_url=invoice.payment_link_url or pay_page_url,
                secondary_cta_label="Open Invoice in CaseOps Billing",
                secondary_cta_url=pay_page_url,
                footer_note=(
                    "Your GST Tax Invoice PDF is attached. Once paid, your official Payment "
                    "Receipt PDF will be emailed automatically and stored in CaseOps for GST "
                    "Input Tax Credit filings."
                ),
                seller_legal_name=seller.legal_name,
                seller_trade_name=seller.trade_name,
                seller_gstin=seller.gstin,
            )

        ok, _msg_id, err = _send_via_sendgrid_with_attachments(
            to_email=recipient_email,
            recipient_name=greeting_name,
            subject=subject,
            body_text=body_text,
            body_html=body_html,
            custom_args={"invoice_id": invoice.id, "kind": kind},
            attachments=attachments,
        )
        if ok:
            now = _now()
            if kind == "payment_receipt":
                invoice.receipt_emailed_at = now
                if invoice.invoice_emailed_at is None:
                    invoice.invoice_emailed_at = now
            elif kind == "payment_reminder":
                if invoice.invoice_emailed_at is None:
                    invoice.invoice_emailed_at = now
                meta = dict(invoice.metadata_json or {})
                meta["last_reminder_at"] = now.isoformat()
                meta["reminder_count"] = int(meta.get("reminder_count") or 0) + 1
                invoice.metadata_json = meta
            else:
                invoice.invoice_emailed_at = now
            session.add(invoice)
            return True, None
        return False, err or "sendgrid_failed"
    except Exception as exc:  # pragma: no cover - defensive around external I/O
        logger.warning(
            "Billing email dispatch failed for invoice %s: %s", invoice.id, type(exc).__name__
        )
        return False, type(exc).__name__


def ensure_invoice_payment_link(
    session: Session,
    *,
    invoice: BillingManualInvoice,
    company: Company,
    context: SessionContext | None = None,
    platform_admin: PlatformAdminMembership | None = None,
    client_platform: str | None = "web",
    send_email: bool = True,
    force_new: bool = False,
) -> dict[str, Any]:
    """Generate (or reuse) a Pine Labs Payment Link for a pending SaaS invoice and email it."""

    from caseops_api.services.saas_billing_core import (
        _merchant_reference,
        ensure_billing_account,
        provider_readiness,
    )

    platform = assert_checkout_platform_allowed(client_platform)
    if invoice.status in {"paid", "void"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Invoice {invoice.invoice_number} is already {invoice.status}.",
        )
    full_invoice_total = int(invoice.amount_minor) + int(invoice.tax_amount_minor)
    total_due = (
        full_invoice_total
        - int(invoice.amount_received_minor or 0)
        - int(invoice.tds_deducted_minor or 0)
    )
    if total_due <= 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Invoice {invoice.invoice_number} has no remaining balance due.",
        )

    settings = get_settings()
    if total_due > settings.pine_labs_provider_limit_max_amount_minor:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invoice balance due exceeds configured payment provider limit.",
        )

    now = _now()
    expires_at = invoice.payment_link_expires_at
    if expires_at is not None and expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)
    inv_meta = dict(invoice.metadata_json or {})
    cached_link_amount = inv_meta.get("payment_link_amount_minor")
    link_amount_matches = (
        cached_link_amount is None or int(cached_link_amount) == int(total_due)
    )
    if (
        not force_new
        and invoice.payment_link_url
        and link_amount_matches
        and (expires_at is None or expires_at > now + timedelta(minutes=15))
    ):
        cached_checkout_id = (
            inv_meta.get("payment_link_checkout_session_id") or invoice.checkout_session_id
        )
        emailed = False
        email_error = None
        if send_email:
            emailed, email_error = dispatch_billing_email_best_effort(
                session, invoice=invoice, company=company, kind="invoice_pending"
            )
            session.commit()
        return {
            "invoice_id": invoice.id,
            "invoice_number": invoice.invoice_number,
            "checkout_session_id": cached_checkout_id,
            "payment_link_id": invoice.payment_link_id,
            "payment_link_url": invoice.payment_link_url,
            "expires_at": invoice.payment_link_expires_at,
            "amount_due_minor": total_due,
            "provider_disabled": False,
            "emailed": emailed,
            "email_error": email_error,
        }

    # Proportionally split taxable + GST when settling a partial/TDS remaining balance.
    if total_due == full_invoice_total or full_invoice_total <= 0:
        order_amount_minor = int(invoice.amount_minor)
        order_tax_minor = int(invoice.tax_amount_minor)
    else:
        proportional_tax = (
            Decimal(total_due)
            * Decimal(int(invoice.tax_amount_minor))
            / Decimal(full_invoice_total)
        )
        order_tax_minor = int(proportional_tax.quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        order_amount_minor = max(0, total_due - order_tax_minor)

    account = ensure_billing_account(session, company)
    readiness = provider_readiness()
    merchant_ref = _merchant_reference(company, f"inv-{invoice.invoice_number.lower()}")
    checkout = BillingCheckoutSession(
        company_id=company.id,
        billing_account_id=account.id,
        subscription_id=invoice.subscription_id,
        checkout_type="manual_invoice",
        status=BillingCheckoutStatus.CREATED,
        amount_minor=order_amount_minor,
        tax_amount_minor=order_tax_minor,
        total_amount_minor=total_due,
        currency=invoice.currency,
        success_url=f"{str(settings.public_app_url).rstrip('/')}/app/admin/billing?paid_invoice={invoice.id}",
        cancel_url=f"{str(settings.public_app_url).rstrip('/')}/app/admin/billing",
        provider="pine_labs_plural",
        expires_at=now + timedelta(days=7),
        metadata_json={
            "invoice_id": invoice.id,
            "invoice_number": invoice.invoice_number,
            "client_platform": platform,
        },
        created_by_membership_id=context.membership.id if context else None,
    )
    session.add(checkout)
    session.flush()
    checkout.success_url = (
        f"{str(settings.public_app_url).rstrip('/')}/app/admin/billing"
        f"?paid_invoice={invoice.id}&checkout_session={checkout.id}"
    )

    order = BillingPaymentOrder(
        company_id=company.id,
        checkout_session_id=checkout.id,
        subscription_id=invoice.subscription_id,
        invoice_id=invoice.id,
        provider="pine_labs_plural",
        merchant_reference=merchant_ref,
        status=BillingPaymentOrderStatus.CREATED,
        amount_minor=order_amount_minor,
        tax_amount_minor=order_tax_minor,
        currency=invoice.currency,
        client_platform=platform,
    )
    session.add(order)
    session.flush()

    if readiness["provider_disabled"] or (
        not readiness["mock"] and not settings.pine_labs_payment_links_enabled
    ):
        checkout.status = BillingCheckoutStatus.PROVIDER_DISABLED
        session.commit()
        return {
            "invoice_id": invoice.id,
            "invoice_number": invoice.invoice_number,
            "checkout_session_id": checkout.id,
            "payment_link_id": None,
            "payment_link_url": None,
            "expires_at": None,
            "amount_due_minor": total_due,
            "provider_disabled": True,
            "emailed": False,
            "email_error": "provider_disabled",
        }

    if readiness["mock"]:
        link_id = f"mock-pl-{order.id[:12]}"
        base_app = str(settings.public_app_url).rstrip("/")
        link_url = (
            f"{base_app}/app/admin/billing?checkout_session={checkout.id}"
            f"&paid_invoice={invoice.id}&provider=mock"
        )
        checkout.status = BillingCheckoutStatus.PAYMENT_PENDING
        checkout.provider_order_id = link_id
        checkout.provider_checkout_url = link_url
        order.status = BillingPaymentOrderStatus.PENDING
        order.provider_order_id = link_id
        order.provider_link_id = link_id
        order.payment_url = link_url
        invoice.payment_link_id = link_id
        invoice.payment_link_url = link_url
        invoice.payment_link_expires_at = checkout.expires_at
        inv_meta["payment_link_amount_minor"] = total_due
        inv_meta["payment_link_checkout_session_id"] = checkout.id
        invoice.metadata_json = inv_meta
        session.add_all([checkout, order, invoice])
        _audit_invoice_link(
            session,
            invoice=invoice,
            context=context,
            platform_admin=platform_admin,
            link_id=link_id,
        )
        session.commit()
        emailed, email_error = (False, None)
        if send_email:
            emailed, email_error = dispatch_billing_email_best_effort(
                session, invoice=invoice, company=company, kind="invoice_pending"
            )
            session.commit()
        return {
            "invoice_id": invoice.id,
            "invoice_number": invoice.invoice_number,
            "checkout_session_id": checkout.id,
            "payment_link_id": link_id,
            "payment_link_url": link_url,
            "expires_at": invoice.payment_link_expires_at,
            "amount_due_minor": total_due,
            "provider_disabled": False,
            "emailed": emailed,
            "email_error": email_error,
        }

    # Phase 1 commit before external Pine Labs API call.
    checkout_id = checkout.id
    order_id = order.id
    invoice_id = invoice.id
    company_id = company.id
    old_link_id = (
        invoice.payment_link_id
        if force_new
        and invoice.payment_link_id
        and not str(invoice.payment_link_id).startswith("mock-")
        else None
    )
    customer_name = account.billing_name or company.name
    customer_email = account.billing_email
    customer_phone = account.billing_phone
    customer_gstin = account.gstin
    return_url = build_pine_labs_return_url(
        settings,
        checkout_session=checkout_id,
        paid_invoice=invoice_id,
    )
    failure_url = build_pine_labs_return_url(
        settings,
        checkout_session=checkout_id,
        paid_invoice=invoice_id,
        return_status="failed",
    )
    webhook_url = build_pine_labs_webhook_url(settings)
    expire_days = (
        max(1, min((checkout.expires_at - _now()).days or 1, 180))
        if checkout.expires_at
        else 30
    )
    invoice_number_val = invoice.invoice_number
    currency_val = invoice.currency
    session.commit()

    gateway = PineLabsGatewayClient()
    if old_link_id:
        try:
            gateway.cancel_payment_link(payment_link_id=old_link_id)
        except Exception as exc:  # noqa: BLE001
            logger.warning(
                "Best-effort cancel of superseded payment link %s failed: %s",
                old_link_id,
                type(exc).__name__,
            )

    try:
        result = gateway.create_payment_link(
            merchant_order_id=merchant_ref,
            amount_minor=total_due,
            currency=currency_val,
            customer_name=customer_name,
            customer_email=customer_email,
            customer_phone=customer_phone,
            description=f"CaseOps GST Invoice {invoice_number_val}",
            return_url=return_url,
            failure_url=failure_url,
            webhook_url=webhook_url,
            expire_days=expire_days,
            gstin=customer_gstin,
            merchant_metadata={"invoice_id": invoice_id, "invoice_number": invoice_number_val},
        )
    except Exception as exc:
        failed_chk = session.get(BillingCheckoutSession, checkout_id)
        failed_ord = session.get(BillingPaymentOrder, order_id)
        if failed_chk is not None:
            failed_chk.status = BillingCheckoutStatus.FAILED
        if failed_ord is not None:
            failed_ord.status = BillingPaymentOrderStatus.FAILED
        session.commit()
        if isinstance(exc, HTTPException):
            raise
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Pine Labs could not create the invoice payment link. Please try again.",
        ) from exc

    # Phase 2 reload & persist under row locks.
    checkout = session.scalar(
        select(BillingCheckoutSession)
        .where(BillingCheckoutSession.id == checkout_id)
        .with_for_update()
    )
    order = session.scalar(
        select(BillingPaymentOrder).where(BillingPaymentOrder.id == order_id).with_for_update()
    )
    invoice = session.scalar(
        select(BillingManualInvoice).where(BillingManualInvoice.id == invoice_id).with_for_update()
    )
    company = session.get(Company, company_id)  # type: ignore[assignment]
    assert (
        checkout is not None and order is not None and invoice is not None and company is not None
    )

    if checkout.status == BillingCheckoutStatus.CREATED:
        checkout.status = BillingCheckoutStatus.PAYMENT_PENDING
    checkout.provider_order_id = result.provider_order_id or checkout.provider_order_id
    checkout.provider_checkout_url = result.payment_url or checkout.provider_checkout_url
    if order.status == BillingPaymentOrderStatus.CREATED:
        order.status = BillingPaymentOrderStatus.PENDING
    order.provider_order_id = result.provider_order_id or order.provider_order_id
    order.provider_link_id = result.provider_link_id or result.provider_order_id
    order.payment_url = result.payment_url or order.payment_url
    order.provider_payload_json = redact_provider_payload(result.raw_payload)
    invoice.payment_link_id = order.provider_link_id
    invoice.payment_link_url = order.payment_url
    invoice.payment_link_expires_at = checkout.expires_at
    updated_meta = dict(invoice.metadata_json or {})
    updated_meta["payment_link_amount_minor"] = total_due
    updated_meta["payment_link_checkout_session_id"] = checkout.id
    invoice.metadata_json = updated_meta
    session.add_all([checkout, order, invoice])
    _audit_invoice_link(
        session,
        invoice=invoice,
        context=context,
        platform_admin=platform_admin,
        link_id=invoice.payment_link_id,
    )
    session.commit()

    emailed, email_error = (False, None)
    if send_email:
        emailed, email_error = dispatch_billing_email_best_effort(
            session, invoice=invoice, company=company, kind="invoice_pending"
        )
        session.commit()

    return {
        "invoice_id": invoice.id,
        "invoice_number": invoice.invoice_number,
        "checkout_session_id": checkout.id,
        "payment_link_id": invoice.payment_link_id,
        "payment_link_url": invoice.payment_link_url,
        "expires_at": invoice.payment_link_expires_at,
        "amount_due_minor": total_due,
        "provider_disabled": False,
        "emailed": emailed,
        "email_error": email_error,
    }


def _audit_invoice_link(
    session: Session,
    *,
    invoice: BillingManualInvoice,
    context: SessionContext | None,
    platform_admin: PlatformAdminMembership | None,
    link_id: str | None,
) -> None:
    if platform_admin is not None and context is not None:
        record_platform_audit(
            session,
            context=context,
            platform_admin=platform_admin,
            action="platform.manual_invoice.payment_link_sent",
            target_type="billing_manual_invoice",
            target_id=invoice.id,
            company_id=invoice.company_id,
            metadata={"payment_link_id": link_id},
        )
    elif context is not None:
        record_from_context(
            session,
            context,
            action="billing.invoice.payment_link_created",
            target_type="billing_manual_invoice",
            target_id=invoice.id,
            metadata={"payment_link_id": link_id},
        )


# ----------------------------------------- Tax Filing Summary (GSTR-2B / CA)


def build_tax_filing_summary(
    session: Session,
    *,
    company: Company,
    financial_year: str | None = None,
) -> dict[str, Any]:
    from caseops_api.services.saas_billing_core import ensure_billing_account

    selected_fy = normalize_financial_year(financial_year)
    seller = get_active_seller_profile(session)
    account = ensure_billing_account(session, company)
    buyer = buyer_snapshot_dict(company, account, seller=seller)

    query = select(BillingManualInvoice).where(
        BillingManualInvoice.company_id == company.id,
        BillingManualInvoice.status.notin_(("void", "draft")),
    )
    all_rows = list(
        session.scalars(
            query.order_by(
                BillingManualInvoice.issued_on.desc(), BillingManualInvoice.created_at.desc()
            )
        )
    )
    all_credit_notes = list(
        session.scalars(
            select(BillingCreditNote)
            .where(
                BillingCreditNote.company_id == company.id,
                BillingCreditNote.status != "void",
            )
            .order_by(BillingCreditNote.issued_on.desc(), BillingCreditNote.created_at.desc())
        )
    )
    available_fys = sorted(
        {row.financial_year or financial_year_for_date(row.issued_on) for row in all_rows}
        | {financial_year_for_date(cn.issued_on) for cn in all_credit_notes},
        reverse=True,
    )
    rows = [
        row
        for row in all_rows
        if selected_fy is None
        or (row.financial_year or financial_year_for_date(row.issued_on)).upper() == selected_fy
    ]
    credit_notes = [
        cn
        for cn in all_credit_notes
        if selected_fy is None or financial_year_for_date(cn.issued_on).upper() == selected_fy
    ]

    taxable_total = 0
    cgst_total = 0
    sgst_total = 0
    igst_total = 0
    tax_total = 0
    grand_total = 0
    paid_total = 0
    tds_total = 0
    outstanding_total = 0
    paid_count = 0
    pending_count = 0
    serialized_rows: list[dict[str, Any]] = []

    for row in rows:
        fy = row.financial_year or financial_year_for_date(row.issued_on)
        cgst = int(row.cgst_amount_minor or 0)
        sgst = int(row.sgst_amount_minor or 0)
        igst = int(row.igst_amount_minor or 0)
        if row.tax_amount_minor > 0 and cgst == 0 and sgst == 0 and igst == 0:
            _, cgst, sgst, igst = compute_gst_split(
                row.amount_minor,
                tax_rate_bps=row.tax_rate_bps or DEFAULT_GST_RATE_BPS,
                seller_state_code=seller.state_code,
                buyer_state_code=row.place_of_supply_code or str(buyer["state_code"]),
                explicit_tax_minor=row.tax_amount_minor,
            )
        total = int(row.amount_minor) + int(row.tax_amount_minor)
        row_received = int(row.amount_received_minor or 0)
        row_tds = int(row.tds_deducted_minor or 0)
        row_outstanding = max(0, total - row_received - row_tds)
        taxable_total += int(row.amount_minor)
        cgst_total += cgst
        sgst_total += sgst
        igst_total += igst
        tax_total += int(row.tax_amount_minor)
        grand_total += total
        paid_total += row_received
        tds_total += row_tds
        outstanding_total += row_outstanding
        if row.status == "paid":
            paid_count += 1
        else:
            pending_count += 1
        row_seller = row.seller_snapshot_json or seller_snapshot_dict(seller)
        row_buyer = row.buyer_snapshot_json or buyer
        serialized_rows.append(
            {
                "id": row.id,
                "invoice_number": row.invoice_number,
                "receipt_number": row.receipt_number,
                "financial_year": fy,
                "invoice_type": row.invoice_type or "manual",
                "status": row.status,
                "issued_on": row.issued_on.isoformat(),
                "paid_on": row.paid_on.isoformat() if row.paid_on else None,
                "sac_code": row.sac_code or seller.sac_code,
                "reverse_charge": "No",
                "seller_legal_name": row_seller.get("legal_name") or seller.legal_name,
                "seller_gstin": row_seller.get("gstin") or seller.gstin,
                "buyer_legal_name": row_buyer.get("legal_name") or buyer["legal_name"],
                "buyer_gstin": row_buyer.get("gstin"),
                "place_of_supply": row.place_of_supply or row_buyer.get("state_name"),
                "place_of_supply_code": row.place_of_supply_code or row_buyer.get("state_code"),
                "taxable_amount_minor": int(row.amount_minor),
                "cgst_amount_minor": cgst,
                "sgst_amount_minor": sgst,
                "igst_amount_minor": igst,
                "tax_amount_minor": int(row.tax_amount_minor),
                "total_amount_minor": total,
                "amount_received_minor": row_received,
                "tds_deducted_minor": row_tds,
                "payment_mode": row.payment_mode,
                "payment_reference": row.payment_utr or row.payment_reference,
                "currency": row.currency,
            }
        )

    credit_note_taxable_total = 0
    credit_note_tax_total = 0
    credit_note_cgst_total = 0
    credit_note_sgst_total = 0
    credit_note_igst_total = 0
    serialized_credit_notes: list[dict[str, Any]] = []
    for cn in credit_notes:
        cn_fy = financial_year_for_date(cn.issued_on)
        _, cn_cgst, cn_sgst, cn_igst = compute_gst_split(
            cn.amount_minor,
            tax_rate_bps=DEFAULT_GST_RATE_BPS,
            seller_state_code=seller.state_code,
            buyer_state_code=str(buyer["state_code"]),
            explicit_tax_minor=cn.tax_amount_minor,
        )
        cn_total = int(cn.amount_minor) + int(cn.tax_amount_minor)
        credit_note_taxable_total += int(cn.amount_minor)
        credit_note_tax_total += int(cn.tax_amount_minor)
        credit_note_cgst_total += cn_cgst
        credit_note_sgst_total += cn_sgst
        credit_note_igst_total += cn_igst
        serialized_credit_notes.append(
            {
                "id": cn.id,
                "credit_note_number": cn.credit_note_number,
                "financial_year": cn_fy,
                "issued_on": cn.issued_on.isoformat(),
                "status": cn.status,
                "reason": cn.reason,
                "sac_code": seller.sac_code,
                "taxable_amount_minor": int(cn.amount_minor),
                "cgst_amount_minor": cn_cgst,
                "sgst_amount_minor": cn_sgst,
                "igst_amount_minor": cn_igst,
                "tax_amount_minor": int(cn.tax_amount_minor),
                "total_amount_minor": cn_total,
                "currency": cn.currency,
            }
        )

    return {
        "financial_year": selected_fy or "ALL",
        "available_financial_years": available_fys,
        "seller": seller_snapshot_dict(seller),
        "buyer": buyer,
        "totals": {
            "invoice_count": len(rows),
            "credit_note_count": len(credit_notes),
            "paid_count": paid_count,
            "pending_count": pending_count,
            "taxable_total_minor": taxable_total,
            "cgst_total_minor": cgst_total,
            "sgst_total_minor": sgst_total,
            "igst_total_minor": igst_total,
            "tax_total_minor": tax_total,
            "grand_total_minor": grand_total,
            "credit_note_taxable_minor": credit_note_taxable_total,
            "credit_note_tax_minor": credit_note_tax_total,
            "credit_note_total_minor": credit_note_taxable_total + credit_note_tax_total,
            "net_taxable_total_minor": max(0, taxable_total - credit_note_taxable_total),
            "net_cgst_total_minor": max(0, cgst_total - credit_note_cgst_total),
            "net_sgst_total_minor": max(0, sgst_total - credit_note_sgst_total),
            "net_igst_total_minor": max(0, igst_total - credit_note_igst_total),
            "net_tax_total_minor": max(0, tax_total - credit_note_tax_total),
            "amount_paid_minor": paid_total,
            "tds_total_minor": tds_total,
            "outstanding_minor": outstanding_total,
        },
        "invoices": serialized_rows,
        "credit_notes": serialized_credit_notes,
    }


def tax_filing_summary_csv(
    session: Session,
    *,
    company: Company,
    financial_year: str | None = None,
) -> bytes:
    summary = build_tax_filing_summary(session, company=company, financial_year=financial_year)
    seller = summary["seller"]
    buyer = summary["buyer"]
    export_rows: list[tuple[Any, ...]] = [
        (
            row["financial_year"],
            "tax_invoice",
            row["invoice_number"],
            row["receipt_number"] or "",
            row["issued_on"],
            row["paid_on"] or "",
            row["invoice_type"],
            row["status"],
            row["sac_code"],
            row.get("reverse_charge") or "No",
            row["seller_legal_name"],
            row["seller_gstin"],
            row["buyer_legal_name"],
            row["buyer_gstin"] or "",
            f"{row['place_of_supply'] or ''} ({row['place_of_supply_code'] or ''})",
            f"{row['taxable_amount_minor'] / 100:.2f}",
            f"{row['cgst_amount_minor'] / 100:.2f}",
            f"{row['sgst_amount_minor'] / 100:.2f}",
            f"{row['igst_amount_minor'] / 100:.2f}",
            f"{row['tax_amount_minor'] / 100:.2f}",
            f"{row['total_amount_minor'] / 100:.2f}",
            f"{row['amount_received_minor'] / 100:.2f}",
            f"{row['tds_deducted_minor'] / 100:.2f}",
            row["payment_mode"] or "",
            row["payment_reference"] or "",
        )
        for row in summary["invoices"]
    ]
    for cn in summary.get("credit_notes", []):
        export_rows.append(
            (
                cn["financial_year"],
                "credit_note",
                cn["credit_note_number"],
                "",
                cn["issued_on"],
                "",
                "credit_note",
                cn["status"],
                cn["sac_code"],
                "No",
                seller.get("legal_name") or "",
                seller.get("gstin") or "",
                buyer.get("legal_name") or "",
                buyer.get("gstin") or "",
                f"{buyer.get('state_name') or ''} ({buyer.get('state_code') or ''})",
                f"{cn['taxable_amount_minor'] / 100:.2f}",
                f"{cn['cgst_amount_minor'] / 100:.2f}",
                f"{cn['sgst_amount_minor'] / 100:.2f}",
                f"{cn['igst_amount_minor'] / 100:.2f}",
                f"{cn['tax_amount_minor'] / 100:.2f}",
                f"{cn['total_amount_minor'] / 100:.2f}",
                "0.00",
                "0.00",
                "CREDIT_NOTE",
                cn.get("reason") or "",
            )
        )
    return csv_bytes(
        [
            "financial_year",
            "document_type",
            "invoice_number",
            "receipt_number",
            "issued_on",
            "paid_on",
            "invoice_type",
            "status",
            "sac_code",
            "reverse_charge",
            "seller_legal_name",
            "seller_gstin",
            "buyer_legal_name",
            "buyer_gstin",
            "place_of_supply",
            "taxable_inr",
            "cgst_inr",
            "sgst_inr",
            "igst_inr",
            "total_gst_inr",
            "invoice_total_inr",
            "amount_paid_inr",
            "tds_deducted_inr",
            "payment_mode",
            "payment_reference_utr",
        ],
        export_rows,
    )


# -------------------------------------------- Prepaid INR Wallet & Passbook


def create_wallet_topup_checkout(
    session: Session,
    *,
    context: SessionContext,
    amount_minor: int,
    client_platform: str | None = "web",
    success_url: str | None = None,
    cancel_url: str | None = None,
):
    """Create a Pine Labs Hosted Checkout for loading the Prepaid INR Wallet.

    User-confirmed GST rule: `amount_minor` is credited 100% into the wallet;
    18% GST (`tax_amount_minor`) is added on top
    (`total_amount_minor = amount_minor + tax_amount_minor`)
    so the customer receives a GST Tax Invoice immediately for ITC and ongoing
    usage deductions carry zero double-taxation.
    """

    from caseops_api.services.saas_billing_core import (
        _merchant_reference,
        checkout_response,
        ensure_billing_account,
        ensure_grandfathered_subscription,
        provider_readiness,
    )

    platform = assert_checkout_platform_allowed(client_platform)
    if amount_minor < WALLET_MIN_TOPUP_MINOR or amount_minor > WALLET_MAX_TOPUP_MINOR:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Wallet top-up must be between INR 100.00 and INR 5,00,000.00.",
        )

    settings = get_settings()
    account = ensure_billing_account(session, context.company)
    subscription = ensure_grandfathered_subscription(session, context.company)
    seller = get_active_seller_profile(session)
    buyer_code, _ = resolve_buyer_state(
        account,
        fallback_state_code=seller.state_code,
        fallback_state_name=seller.state_name,
    )
    tax_minor, cgst, sgst, igst = compute_gst_split(
        amount_minor,
        tax_rate_bps=DEFAULT_GST_RATE_BPS,
        seller_state_code=seller.state_code,
        buyer_state_code=buyer_code,
    )
    total_minor = amount_minor + tax_minor
    if total_minor > settings.pine_labs_provider_limit_max_amount_minor:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Wallet load amount exceeds configured payment provider limit.",
        )

    checkout = BillingCheckoutSession(
        company_id=context.company.id,
        billing_account_id=account.id,
        subscription_id=subscription.id,
        checkout_type="wallet_topup",
        status=BillingCheckoutStatus.CREATED,
        amount_minor=amount_minor,
        tax_amount_minor=tax_minor,
        total_amount_minor=total_minor,
        currency="INR",
        success_url=success_url
        or f"{str(settings.public_app_url).rstrip('/')}/app/admin/billing?wallet_topup=success",
        cancel_url=cancel_url
        or f"{str(settings.public_app_url).rstrip('/')}/app/admin/billing?wallet_topup=cancelled",
        provider="pine_labs_plural",
        expires_at=_now() + timedelta(hours=2),
        metadata_json={
            "wallet_credit_minor": amount_minor,
            "cgst_minor": cgst,
            "sgst_minor": sgst,
            "igst_minor": igst,
            "client_platform": platform,
        },
        created_by_membership_id=context.membership.id,
    )
    session.add(checkout)
    session.flush()
    if not success_url:
        checkout.success_url = (
            f"{str(settings.public_app_url).rstrip('/')}/app/admin/billing"
            f"?wallet_topup=success&checkout_session={checkout.id}"
        )

    order = BillingPaymentOrder(
        company_id=context.company.id,
        checkout_session_id=checkout.id,
        subscription_id=subscription.id,
        provider="pine_labs_plural",
        merchant_reference=_merchant_reference(context.company, "wallet"),
        status=BillingPaymentOrderStatus.CREATED,
        amount_minor=amount_minor,
        tax_amount_minor=tax_minor,
        currency="INR",
        client_platform=platform,
    )
    session.add(order)
    session.flush()

    readiness = provider_readiness()
    if readiness["provider_disabled"]:
        checkout.status = BillingCheckoutStatus.PROVIDER_DISABLED
        record_from_context(
            session,
            context,
            action="billing.wallet_topup.provider_disabled",
            target_type="billing_checkout_session",
            target_id=checkout.id,
            metadata={"wallet_credit_minor": amount_minor, "total_minor": total_minor},
        )
        session.commit()
        return checkout_response(checkout)

    if readiness["mock"]:
        provider_order_id = f"mock-wallet-{order.id[:12]}"
        checkout.status = BillingCheckoutStatus.PAYMENT_PENDING
        checkout.provider_order_id = provider_order_id
        base_app = str(settings.public_app_url).rstrip("/")
        checkout.provider_checkout_url = (
            f"{base_app}/app/admin/billing?checkout_session={checkout.id}"
            "&wallet_topup=success&provider=mock"
        )
        order.status = BillingPaymentOrderStatus.PENDING
        order.provider_order_id = provider_order_id
        order.payment_url = checkout.provider_checkout_url
        record_from_context(
            session,
            context,
            action="billing.wallet_topup.checkout_created",
            target_type="billing_checkout_session",
            target_id=checkout.id,
            metadata={
                "wallet_credit_minor": amount_minor,
                "total_minor": total_minor,
                "mock": True,
            },
        )
        session.commit()
        return checkout_response(checkout)

    # Phase 1 commit before external Pine Labs API call.
    checkout_id = checkout.id
    order_id = order.id
    merchant_ref = order.merchant_reference
    company_slug = context.company.slug
    customer_name = account.billing_name or context.company.name
    customer_email = account.billing_email
    customer_phone = account.billing_phone
    customer_gstin = account.gstin
    customer_id = account.provider_customer_id
    return_url = build_pine_labs_return_url(
        settings,
        checkout_session=checkout_id,
        wallet_topup="success",
    )
    failure_url = build_pine_labs_return_url(
        settings,
        checkout_session=checkout_id,
        wallet_topup="cancelled",
        return_status="failed",
    )
    webhook_url = build_pine_labs_webhook_url(settings)
    use_hosted_order = bool(settings.pine_labs_payment_order_path)
    wallet_desc = (
        f"CaseOps Wallet Load ({format_money_minor(amount_minor, 'INR')} + 18% GST)"
    )
    session.commit()

    gateway = PineLabsGatewayClient()
    try:
        if use_hosted_order and hasattr(gateway, "create_checkout_order"):
            result = gateway.create_checkout_order(
                merchant_order_id=merchant_ref,
                amount_minor=total_minor,
                currency="INR",
                customer_name=customer_name,
                customer_email=customer_email,
                customer_phone=customer_phone,
                description=wallet_desc,
                return_url=return_url,
                failure_url=failure_url,
                customer_id=customer_id,
                gstin=customer_gstin,
                merchant_metadata={
                    "checkout_type": "wallet_topup",
                    "company_slug": company_slug,
                },
            )
        else:
            result = gateway.create_payment_link(
                merchant_order_id=merchant_ref,
                amount_minor=total_minor,
                currency="INR",
                customer_name=customer_name,
                customer_email=customer_email,
                customer_phone=customer_phone,
                description=wallet_desc,
                return_url=return_url,
                failure_url=failure_url,
                webhook_url=webhook_url,
                gstin=customer_gstin,
            )
    except Exception as exc:
        failed_chk = session.get(BillingCheckoutSession, checkout_id)
        failed_ord = session.get(BillingPaymentOrder, order_id)
        if failed_chk is not None:
            failed_chk.status = BillingCheckoutStatus.FAILED
        if failed_ord is not None:
            failed_ord.status = BillingPaymentOrderStatus.FAILED
        session.commit()
        if isinstance(exc, HTTPException):
            raise
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Pine Labs could not initiate wallet top-up checkout. Please try again.",
        ) from exc

    checkout = session.scalar(
        select(BillingCheckoutSession)
        .where(BillingCheckoutSession.id == checkout_id)
        .with_for_update()
    )
    order = session.scalar(
        select(BillingPaymentOrder).where(BillingPaymentOrder.id == order_id).with_for_update()
    )
    assert checkout is not None and order is not None
    if checkout.status == BillingCheckoutStatus.CREATED:
        checkout.status = BillingCheckoutStatus.PAYMENT_PENDING
    checkout.provider_order_id = result.provider_order_id or checkout.provider_order_id
    checkout.provider_checkout_url = result.payment_url or checkout.provider_checkout_url
    if order.status == BillingPaymentOrderStatus.CREATED:
        order.status = BillingPaymentOrderStatus.PENDING
    order.provider_order_id = result.provider_order_id or order.provider_order_id
    order.provider_link_id = result.provider_link_id or order.provider_link_id
    order.payment_url = result.payment_url or order.payment_url
    order.provider_payload_json = redact_provider_payload(result.raw_payload)
    record_from_context(
        session,
        context,
        action="billing.wallet_topup.checkout_created",
        target_type="billing_checkout_session",
        target_id=checkout.id,
        metadata={"wallet_credit_minor": amount_minor, "total_minor": total_minor},
    )
    session.commit()
    return checkout_response(checkout)


def credit_wallet_from_payment(
    session: Session,
    *,
    order: BillingPaymentOrder,
    checkout: BillingCheckoutSession,
    invoice: BillingManualInvoice | None = None,
) -> BillingWalletLedger | None:
    """Idempotently credit 100% of checkout.amount_minor to the tenant's INR wallet."""

    existing = session.scalar(
        select(BillingWalletLedger).where(
            BillingWalletLedger.company_id == order.company_id,
            BillingWalletLedger.payment_order_id == order.id,
            BillingWalletLedger.entry_type == BillingWalletEntryType.WALLET_TOPUP,
        )
    )
    if existing is not None:
        return existing

    credit_minor = int(checkout.amount_minor or 0)
    if credit_minor <= 0:
        return None

    serialize_sqlite_writer(session)
    account = session.scalar(
        select(BillingAccount)
        .where(BillingAccount.company_id == order.company_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if account is None:
        company = session.get(Company, order.company_id)
        if company is None:
            return None
        from caseops_api.services.saas_billing_core import ensure_billing_account

        account = ensure_billing_account(session, company)

    account.wallet_balance_minor = int(account.wallet_balance_minor or 0) + credit_minor
    if account.billing_mode == BillingMode.SUBSCRIPTION:
        account.billing_mode = BillingMode.HYBRID
    session.add(account)
    session.flush()

    mode_desc = order.payment_method_summary or order.payment_mode or "Pine Labs Online"
    parts = [f"Wallet loaded {format_money_minor(credit_minor, order.currency)} via {mode_desc}"]
    if invoice is not None:
        parts.append(f"Invoice {invoice.invoice_number}")
        if invoice.receipt_number:
            parts.append(f"Receipt {invoice.receipt_number}")
    if order.acquirer_rrn:
        parts.append(f"Ref {order.acquirer_rrn}")

    entry = BillingWalletLedger(
        company_id=order.company_id,
        billing_account_id=account.id,
        subscription_id=order.subscription_id,
        entry_type=BillingWalletEntryType.WALLET_TOPUP,
        direction="credit",
        amount_minor=credit_minor,
        balance_after_minor=account.wallet_balance_minor,
        currency=order.currency,
        narration=" · ".join(parts)[:500],
        category="wallet_topup",
        feature_key="wallet_topup",
        provider_key="pine_labs_plural",
        quantity=1,
        unit="topup",
        actor_membership_id=checkout.created_by_membership_id,
        payment_order_id=order.id,
        invoice_id=invoice.id if invoice else order.invoice_id,
        reference_code=invoice.receipt_number
        if invoice and invoice.receipt_number
        else order.merchant_reference,
        metadata_json={
            "gst_paid_minor": int(checkout.tax_amount_minor or 0),
            "gross_paid_minor": int(order.amount_paid_minor or checkout.total_amount_minor),
            "payment_mode": order.payment_mode,
        },
    )
    session.add(entry)
    session.flush()
    return entry


def reverse_wallet_credit_for_refund(
    session: Session,
    *,
    order: BillingPaymentOrder,
    refund_gross_minor: int,
    refund_reference: str,
) -> BillingWalletLedger | None:
    """Idempotently reverse wallet credit proportional to a refunded wallet_topup payment."""

    ref_code = f"refund-rev-{refund_reference}"[:120]
    existing = session.scalar(
        select(BillingWalletLedger).where(
            BillingWalletLedger.company_id == order.company_id,
            BillingWalletLedger.payment_order_id == order.id,
            BillingWalletLedger.reference_code == ref_code,
        )
    )
    if existing is not None:
        return existing

    topup_entry = session.scalar(
        select(BillingWalletLedger).where(
            BillingWalletLedger.company_id == order.company_id,
            BillingWalletLedger.payment_order_id == order.id,
            BillingWalletLedger.entry_type == BillingWalletEntryType.WALLET_TOPUP,
        )
    )
    if topup_entry is None:
        return None

    gross_total = int(order.amount_paid_minor or (order.amount_minor + order.tax_amount_minor))
    if gross_total <= 0 or refund_gross_minor <= 0:
        return None
    if refund_gross_minor >= gross_total:
        wallet_reversal = int(topup_entry.amount_minor)
    else:
        proportional_reversal = (
            Decimal(int(topup_entry.amount_minor))
            * Decimal(refund_gross_minor)
            / Decimal(gross_total)
        )
        wallet_reversal = int(proportional_reversal.quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    if wallet_reversal <= 0:
        return None

    serialize_sqlite_writer(session)
    account = session.scalar(
        select(BillingAccount)
        .where(BillingAccount.company_id == order.company_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if account is None:
        return None

    current_balance = int(account.wallet_balance_minor or 0)
    deducted = min(current_balance, wallet_reversal)
    shortfall = max(0, wallet_reversal - deducted)
    account.wallet_balance_minor = current_balance - deducted
    session.add(account)
    session.flush()

    narration = (
        f"Wallet credit reversed due to refund ({refund_reference})"
        + (f" · shortfall {format_money_minor(shortfall, order.currency)}" if shortfall else "")
    )
    entry = BillingWalletLedger(
        company_id=order.company_id,
        billing_account_id=account.id,
        subscription_id=order.subscription_id,
        entry_type=BillingWalletEntryType.ADJUSTMENT,
        direction="debit",
        amount_minor=-deducted,
        balance_after_minor=account.wallet_balance_minor,
        currency=order.currency,
        narration=narration[:500],
        category="wallet_refund_reversal",
        feature_key="wallet_refund_reversal",
        provider_key="pine_labs_plural",
        quantity=1,
        unit="refund",
        payment_order_id=order.id,
        invoice_id=order.invoice_id,
        reference_code=ref_code,
        metadata_json={
            "requested_reversal_minor": wallet_reversal,
            "deducted_minor": deducted,
            "shortfall_minor": shortfall,
            "refund_reference": refund_reference,
        },
    )
    session.add(entry)
    session.flush()
    return entry


def build_usage_narration(
    session: Session,
    *,
    purpose_or_feature: str,
    credits: int = 0,
    quantity: int = 1,
    unit: str = "unit",
    matter_id: str | None = None,
    tracked_case_id: str | None = None,
    actor_membership_id: str | None = None,
    extra: str | None = None,
) -> str:
    """Build a crystal-clear, human-readable usage deduction narration."""

    key = (purpose_or_feature or "platform_usage").strip().lower()
    fallback_label = purpose_or_feature.replace("_", " ").replace(":", " — ").strip().title()
    base = _PURPOSE_LABELS.get(key) or fallback_label
    unit_desc = (
        f"{credits} credit{'s' if credits != 1 else ''}" if credits > 0 else f"{quantity} {unit}"
    )
    segments = [f"{base} ({unit_desc})"]

    if matter_id:
        matter = session.get(Matter, matter_id)
        if matter is not None:
            ref = f"{matter.matter_code} — {matter.title}" if matter.matter_code else matter.title
            segments.append(f"Matter: {ref[:90]}")
    if tracked_case_id:
        case = session.get(TrackedCase, tracked_case_id)
        if case is not None:
            ref = case.cnr_number or case.case_title or tracked_case_id[:8]
            segments.append(f"Case: {ref[:80]}")
    if actor_membership_id:
        actor_name = session.scalar(
            select(User.full_name)
            .join(CompanyMembership, CompanyMembership.user_id == User.id)
            .where(CompanyMembership.id == actor_membership_id)
        )
        if actor_name:
            segments.append(f"by {actor_name[:60]}")
    if extra:
        segments.append(extra[:120])
    return " · ".join(segments)[:500]


_low_wallet_notifier: Callable[[Session, str], int] | None = None


def register_low_wallet_notifier(notifier: Callable[[Session, str], int]) -> None:
    """Register an acyclic callback invoked best-effort when wallet dips below threshold."""

    global _low_wallet_notifier
    _low_wallet_notifier = notifier


def _maybe_record_low_balance_alert(
    session: Session,
    *,
    account: BillingAccount,
) -> None:
    """Emit a debounced (24h) low-balance alert audit when wallet dips at or below threshold."""

    from caseops_api.db.models import AuditEvent

    threshold = (
        int(account.low_balance_alert_minor)
        if account.low_balance_alert_minor is not None
        else 25000
    )
    if threshold <= 0:
        return
    balance = int(account.wallet_balance_minor or 0)
    if balance > threshold:
        return
    cutoff = _now() - timedelta(hours=24)
    recent_alert_id = session.scalar(
        select(AuditEvent.id)
        .where(
            AuditEvent.company_id == account.company_id,
            AuditEvent.action == "billing.wallet.low_balance_alert",
            AuditEvent.created_at >= cutoff,
        )
        .limit(1)
    )
    if recent_alert_id is not None:
        return
    record_audit(
        session,
        company_id=account.company_id,
        action="billing.wallet.low_balance_alert",
        target_type="billing_account",
        target_id=account.id,
        actor_type=AuditActorType.SYSTEM,
        actor_label="billing_wallet_monitor",
        metadata={
            "wallet_balance_minor": balance,
            "low_balance_alert_minor": threshold,
        },
    )
    notifier = _low_wallet_notifier
    if notifier is not None:
        try:
            notifier(session, account.company_id)
        except Exception as exc:  # pragma: no cover - best-effort admin alert
            logger.warning(
                "Low wallet notification dispatch skipped for company %s: %s",
                account.company_id,
                type(exc).__name__,
            )


def debit_wallet_for_usage(
    session: Session,
    *,
    company_id: str,
    amount_minor: int,
    narration: str,
    category: str,
    feature_key: str | None = None,
    provider_key: str | None = None,
    quantity: int = 1,
    unit: str = "unit",
    actor_membership_id: str | None = None,
    matter_id: str | None = None,
    tracked_case_id: str | None = None,
    subscription_id: str | None = None,
    reference_code: str | None = None,
    metadata: dict[str, Any] | None = None,
    client_platform: str | None = "web",
) -> BillingWalletLedger:
    """Atomically deduct INR minor units from Prepaid Wallet with non-negative balance fence."""

    if amount_minor <= 0:
        raise ValueError("Wallet debit amount must be positive.")

    serialize_sqlite_writer(session)
    account = session.scalar(
        select(BillingAccount)
        .where(BillingAccount.company_id == company_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if account is None or int(account.wallet_balance_minor or 0) < amount_minor:
        detail = (
            "Insufficient workspace usage balance for this action. "
            "Contact your workspace administrator."
            if normalize_client_platform(client_platform) == "ios"
            else (
                "Insufficient prepaid wallet balance for this action. "
                "Please load money into your CaseOps wallet."
            )
        )
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=detail,
        )

    account.wallet_balance_minor = int(account.wallet_balance_minor) - int(amount_minor)
    session.add(account)
    session.flush()

    entry = BillingWalletLedger(
        company_id=company_id,
        billing_account_id=account.id,
        subscription_id=subscription_id,
        entry_type=BillingWalletEntryType.USAGE_DEBIT,
        direction="debit",
        amount_minor=-int(amount_minor),
        balance_after_minor=account.wallet_balance_minor,
        currency="INR",
        narration=narration[:500],
        category=category[:64],
        feature_key=feature_key,
        provider_key=provider_key,
        quantity=max(1, int(quantity)),
        unit=unit[:40],
        actor_membership_id=actor_membership_id,
        matter_id=matter_id,
        tracked_case_id=tracked_case_id,
        reference_code=reference_code,
        metadata_json=metadata,
    )
    session.add(entry)
    _maybe_record_low_balance_alert(session, account=account)
    session.flush()
    return entry


def debit_wallet_for_metered_provider_usage(
    session: Session,
    *,
    company_id: str,
    amount_minor: int,
    purpose_or_feature: str,
    category: str,
    provider_key: str,
    quantity: int = 1,
    unit: str = "request",
    actor_membership_id: str | None = None,
    matter_id: str | None = None,
    tracked_case_id: str | None = None,
    reference_code: str | None = None,
    extra: str | None = None,
    metadata: dict[str, Any] | None = None,
    enforce_if_prepaid: bool = True,
    client_platform: str | None = "web",
) -> BillingWalletLedger | None:
    """Debit Prepaid Wallet for metered non-LLM usage (eCourts, IK, OCR, Translation, SMS, WA).

    - `subscription` mode: never silently raids wallet balance (returns None).
    - `prepaid_wallet` mode: enforces balance (402 if insufficient when `enforce_if_prepaid=True`)
      and atomically debits wallet with human-readable narration + timestamp.
    - `hybrid` mode: debits wallet when positive balance is available; does not fail background
      notifications when wallet is empty unless mode is `prepaid_wallet` and enforced.
    """

    if amount_minor <= 0:
        return None
    account = session.scalar(
        select(BillingAccount).where(BillingAccount.company_id == company_id)
    )
    if account is None or account.billing_mode == BillingMode.SUBSCRIPTION:
        return None
    if (
        account.billing_mode == BillingMode.HYBRID
        and int(account.wallet_balance_minor or 0) < amount_minor
    ):
        return None
    if (
        account.billing_mode == BillingMode.PREPAID_WALLET
        and not enforce_if_prepaid
        and int(account.wallet_balance_minor or 0) < amount_minor
    ):
        return None

    narration = build_usage_narration(
        session,
        purpose_or_feature=purpose_or_feature,
        quantity=quantity,
        unit=unit,
        matter_id=matter_id,
        tracked_case_id=tracked_case_id,
        actor_membership_id=actor_membership_id,
        extra=extra,
    )
    return debit_wallet_for_usage(
        session,
        company_id=company_id,
        amount_minor=amount_minor,
        narration=narration,
        category=category,
        feature_key=purpose_or_feature,
        provider_key=provider_key,
        quantity=quantity,
        unit=unit,
        actor_membership_id=actor_membership_id,
        matter_id=matter_id,
        tracked_case_id=tracked_case_id,
        reference_code=reference_code,
        metadata=metadata,
        client_platform=client_platform,
    )


def pay_invoice_with_wallet(
    session: Session,
    *,
    context: SessionContext,
    invoice_id: str,
    client_platform: str | None = "web",
) -> dict[str, Any]:
    """Settle a pending SaaS GST invoice directly from the tenant's Prepaid INR Wallet."""

    from caseops_api.services.saas_billing_core import ensure_billing_account

    platform = assert_checkout_platform_allowed(client_platform)
    serialize_sqlite_writer(session)
    invoice = session.scalar(
        select(BillingManualInvoice)
        .where(
            BillingManualInvoice.id == invoice_id,
            BillingManualInvoice.company_id == context.company.id,
        )
        .with_for_update()
    )
    if invoice is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not found.")
    if invoice.status in {"paid", "void"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Invoice {invoice.invoice_number} is already {invoice.status}.",
        )
    full_total = int(invoice.amount_minor) + int(invoice.tax_amount_minor)
    due_minor = (
        full_total
        - int(invoice.amount_received_minor or 0)
        - int(invoice.tds_deducted_minor or 0)
    )
    if due_minor <= 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Invoice {invoice.invoice_number} has no remaining balance due.",
        )

    account = session.scalar(
        select(BillingAccount)
        .where(BillingAccount.company_id == context.company.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if account is None:
        account = ensure_billing_account(session, context.company)
    if int(account.wallet_balance_minor or 0) < due_minor:
        bal_str = format_money_minor(int(account.wallet_balance_minor or 0), "INR")
        due_str = format_money_minor(due_minor, invoice.currency)
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=(
                f"Insufficient prepaid wallet balance ({bal_str}) "
                f"to settle invoice ({due_str})."
            ),
        )

    now = _now()
    today = company_today(context.company, at=now)
    account.wallet_balance_minor = int(account.wallet_balance_minor) - due_minor
    session.add(account)
    session.flush()

    ref_code = f"WALLET-{uuid.uuid4().hex[:10].upper()}"
    entry = BillingWalletLedger(
        company_id=context.company.id,
        billing_account_id=account.id,
        subscription_id=invoice.subscription_id,
        entry_type=BillingWalletEntryType.INVOICE_SETTLEMENT,
        direction="debit",
        amount_minor=-due_minor,
        balance_after_minor=account.wallet_balance_minor,
        currency=invoice.currency,
        narration=f"Paid GST Tax Invoice {invoice.invoice_number} from Prepaid Wallet"[:500],
        category="invoice_settlement",
        feature_key="invoice_settlement",
        provider_key="caseops_wallet",
        quantity=1,
        unit="invoice",
        actor_membership_id=context.membership.id,
        invoice_id=invoice.id,
        reference_code=ref_code,
        metadata_json={"client_platform": platform, "invoice_number": invoice.invoice_number},
    )
    session.add(entry)
    session.flush()

    invoice.amount_received_minor = int(invoice.amount_received_minor or 0) + due_minor
    invoice.status = "paid"
    invoice.paid_on = invoice.paid_on or today
    invoice.payment_mode = "PREPAID_WALLET"
    invoice.payment_reference = ref_code
    if not invoice.financial_year:
        invoice.financial_year = financial_year_for_date(invoice.issued_on)
    if not invoice.receipt_number:
        receipt_no, _ = next_billing_document_number(session, doc_kind="receipt", issued_on=today)
        invoice.receipt_number = receipt_no
    seller = get_active_seller_profile(session)
    if not invoice.seller_snapshot_json:
        invoice.seller_snapshot_json = seller_snapshot_dict(seller)
    if not invoice.buyer_snapshot_json:
        invoice.buyer_snapshot_json = buyer_snapshot_dict(context.company, account, seller=seller)
    session.add(invoice)
    _maybe_record_low_balance_alert(session, account=account)
    record_from_context(
        session,
        context,
        action="billing.invoice.paid_with_wallet",
        target_type="billing_manual_invoice",
        target_id=invoice.id,
        metadata={
            "invoice_number": invoice.invoice_number,
            "receipt_number": invoice.receipt_number,
            "amount_minor": due_minor,
            "wallet_balance_after_minor": account.wallet_balance_minor,
        },
    )
    session.commit()

    emailed, email_error = dispatch_billing_email_best_effort(
        session, invoice=invoice, company=context.company, kind="payment_receipt"
    )
    if emailed:
        session.commit()

    return {
        "invoice_id": invoice.id,
        "invoice_number": invoice.invoice_number,
        "receipt_number": invoice.receipt_number,
        "status": invoice.status,
        "amount_paid_minor": due_minor,
        "wallet_balance_minor": account.wallet_balance_minor,
        "ledger_entry_id": entry.id,
        "emailed": emailed,
        "email_error": email_error,
    }


def admin_adjust_wallet_balance(
    session: Session,
    *,
    company_id: str,
    amount_minor: int,
    narration: str,
    reason: str,
    context: SessionContext,
    platform_admin: PlatformAdminMembership,
) -> dict[str, Any]:
    """Platform-admin manual credit or debit adjustment on a tenant's Prepaid Wallet."""

    from caseops_api.services.saas_billing_core import ensure_billing_account

    if amount_minor == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="amount_minor must be non-zero.",
        )
    company = session.get(Company, company_id)
    if company is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Company not found.")

    serialize_sqlite_writer(session)
    account = session.scalar(
        select(BillingAccount)
        .where(BillingAccount.company_id == company_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if account is None:
        account = ensure_billing_account(session, company)

    new_balance = int(account.wallet_balance_minor or 0) + int(amount_minor)
    if new_balance < 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Adjustment would make wallet balance negative.",
        )
    account.wallet_balance_minor = new_balance
    if amount_minor > 0 and account.billing_mode == BillingMode.SUBSCRIPTION:
        account.billing_mode = BillingMode.HYBRID
    session.add(account)
    session.flush()

    direction = "credit" if amount_minor > 0 else "debit"
    entry_type = (
        BillingWalletEntryType.MANUAL_CREDIT
        if amount_minor > 0
        else BillingWalletEntryType.ADJUSTMENT
    )
    ref_code = f"ADMIN-{uuid.uuid4().hex[:10].upper()}"
    entry = BillingWalletLedger(
        company_id=company_id,
        billing_account_id=account.id,
        entry_type=entry_type,
        direction=direction,
        amount_minor=int(amount_minor),
        balance_after_minor=account.wallet_balance_minor,
        currency="INR",
        narration=narration.strip()[:500],
        category="admin_adjustment",
        feature_key="admin_adjustment",
        provider_key="platform_admin",
        quantity=1,
        unit="adjustment",
        reference_code=ref_code,
        metadata_json={"reason": reason.strip()[:300]},
    )
    session.add(entry)
    session.flush()
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.wallet.adjusted",
        target_type="billing_wallet_ledger",
        target_id=entry.id,
        company_id=company_id,
        reason=reason,
        metadata={
            "amount_minor": amount_minor,
            "balance_after_minor": account.wallet_balance_minor,
        },
    )
    session.commit()
    return {
        "company_id": company_id,
        "ledger_entry_id": entry.id,
        "direction": direction,
        "amount_minor": amount_minor,
        "wallet_balance_minor": account.wallet_balance_minor,
        "reference_code": ref_code,
    }


def resolve_alert_channel_rate_minor(
    session: Session,
    *,
    channel: str,
    provider_key: str,
) -> int:
    """Return the tenant wallet unit rate in INR paise for one outbound alert."""

    from caseops_api.db.models import ProviderCostCategory
    from caseops_api.services.provider_costs import effective_cost_minor

    settings = get_settings()
    normalized = (channel or "").strip().lower()
    category_map = {
        "whatsapp": ProviderCostCategory.WHATSAPP,
        "sms": ProviderCostCategory.SMS,
        "email": ProviderCostCategory.EMAIL,
    }
    fallback_map = {
        "whatsapp": int(settings.billing_whatsapp_alert_rate_minor),
        "sms": int(settings.billing_sms_alert_rate_minor),
        "email": int(settings.billing_email_alert_rate_minor),
    }
    category = category_map.get(normalized)
    if category is not None:
        unit_minor, source = effective_cost_minor(
            session,
            category=category,
            provider=provider_key,
        )
        if source == "configured" and unit_minor > 0:
            return (int(unit_minor) * 3 + 1) // 2
    return max(0, fallback_map.get(normalized, 0))


def refund_wallet_for_failed_usage(
    session: Session,
    *,
    company_id: str,
    amount_minor: int,
    narration: str,
    category: str,
    feature_key: str | None = None,
    provider_key: str | None = None,
    quantity: int = 1,
    unit: str = "message",
    actor_membership_id: str | None = None,
    matter_id: str | None = None,
    reference_code: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> BillingWalletLedger | None:
    """Atomically restore wallet balance when a provider confirms non-acceptance."""

    if amount_minor <= 0:
        return None
    serialize_sqlite_writer(session)
    account = session.scalar(
        select(BillingAccount)
        .where(BillingAccount.company_id == company_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if account is None:
        return None
    account.wallet_balance_minor = int(account.wallet_balance_minor or 0) + int(amount_minor)
    session.add(account)
    session.flush()
    entry = BillingWalletLedger(
        company_id=company_id,
        billing_account_id=account.id,
        entry_type=BillingWalletEntryType.REFUND_CREDIT,
        direction="credit",
        amount_minor=int(amount_minor),
        balance_after_minor=account.wallet_balance_minor,
        currency="INR",
        narration=narration[:500],
        category=category[:64],
        feature_key=feature_key,
        provider_key=provider_key,
        quantity=max(1, int(quantity)),
        unit=unit[:40],
        actor_membership_id=actor_membership_id,
        matter_id=matter_id,
        reference_code=reference_code,
        metadata_json=metadata,
    )
    session.add(entry)
    session.flush()
    return entry


def charge_wallet_for_alert(
    session: Session,
    *,
    company_id: str,
    channel: str,
    provider_key: str,
    event_type: str,
    actor_membership_id: str | None = None,
    matter_id: str | None = None,
    reference_code: str | None = None,
) -> tuple[BillingWalletLedger | None, bool, int]:
    """Debit prepaid wallet for one outbound alert message.

    Returns ``(ledger_entry, allowed, charged_minor)``. When the wallet balance
    is insufficient, returns ``(None, False, required_minor)`` without writing.
    """

    settings = get_settings()
    if not settings.billing_alert_wallet_enabled:
        return None, True, 0
    normalized = (channel or "").strip().lower()
    rate_minor = resolve_alert_channel_rate_minor(
        session,
        channel=normalized,
        provider_key=provider_key,
    )
    if rate_minor <= 0:
        return None, True, 0
    narration = build_usage_narration(
        session,
        purpose_or_feature=f"{normalized}_alert",
        quantity=1,
        unit="message",
        matter_id=matter_id,
        actor_membership_id=actor_membership_id,
    )
    try:
        entry = debit_wallet_for_usage(
            session,
            company_id=company_id,
            amount_minor=rate_minor,
            narration=narration,
            category=f"{normalized}_alert",
            feature_key="alert_notifications",
            provider_key=provider_key,
            quantity=1,
            unit="message",
            actor_membership_id=actor_membership_id,
            matter_id=matter_id,
            reference_code=reference_code,
            metadata={"channel": normalized, "event_type": event_type},
        )
    except HTTPException as exc:
        if exc.status_code == status.HTTP_402_PAYMENT_REQUIRED:
            return None, False, rate_minor
        raise
    return entry, True, rate_minor


def list_wallet_ledger(
    session: Session,
    *,
    company: Company,
    direction: str | None = None,
    category: str | None = None,
    search: str | None = None,
    limit: int = 100,
    offset: int = 0,
    max_limit: int = 500,
) -> dict[str, Any]:
    from caseops_api.services.saas_billing_core import ensure_billing_account

    account = ensure_billing_account(session, company)
    filters = [BillingWalletLedger.company_id == company.id]
    if direction in {"credit", "debit"}:
        filters.append(BillingWalletLedger.direction == direction)
    if category:
        filters.append(BillingWalletLedger.category == category.strip())
    if search and search.strip():
        needle = f"%{search.strip()}%"
        filters.append(
            or_(
                BillingWalletLedger.narration.ilike(needle),
                BillingWalletLedger.reference_code.ilike(needle),
                BillingWalletLedger.category.ilike(needle),
            )
        )

    rows = list(
        session.scalars(
            select(BillingWalletLedger)
            .where(*filters)
            .order_by(BillingWalletLedger.created_at.desc(), BillingWalletLedger.id.desc())
            .offset(max(0, offset))
            .limit(min(max(1, limit), max_limit))
        )
    )
    total_credited = int(
        session.scalar(
            select(func.coalesce(func.sum(BillingWalletLedger.amount_minor), 0)).where(
                BillingWalletLedger.company_id == company.id,
                BillingWalletLedger.direction == "credit",
            )
        )
        or 0
    )
    total_debited = int(
        session.scalar(
            select(func.coalesce(func.sum(-BillingWalletLedger.amount_minor), 0)).where(
                BillingWalletLedger.company_id == company.id,
                BillingWalletLedger.direction == "debit",
            )
        )
        or 0
    )

    actor_ids = {r.actor_membership_id for r in rows if r.actor_membership_id}
    actor_names: dict[str, str] = {}
    if actor_ids:
        for mid, full_name in session.execute(
            select(CompanyMembership.id, User.full_name)
            .join(User, User.id == CompanyMembership.user_id)
            .where(CompanyMembership.id.in_(actor_ids))
        ):
            actor_names[str(mid)] = str(full_name)

    matter_ids = {r.matter_id for r in rows if r.matter_id}
    matter_refs: dict[str, str] = {}
    if matter_ids:
        for mid, code, title in session.execute(
            select(Matter.id, Matter.matter_code, Matter.title).where(Matter.id.in_(matter_ids))
        ):
            matter_refs[str(mid)] = f"{code} — {title}" if code else str(title)

    low_alert = (
        int(account.low_balance_alert_minor)
        if account.low_balance_alert_minor is not None
        else 25000
    )
    return {
        "wallet_balance_minor": int(account.wallet_balance_minor or 0),
        "billing_mode": account.billing_mode,
        "low_balance_alert_minor": low_alert,
        "currency": "INR",
        "credit_rate_minor": get_settings().billing_wallet_credit_rate_minor,
        "total_credited_minor": total_credited,
        "total_debited_minor": total_debited,
        "entries": [
            {
                "id": row.id,
                "entry_type": row.entry_type,
                "direction": row.direction,
                "amount_minor": row.amount_minor,
                "balance_after_minor": row.balance_after_minor,
                "currency": row.currency,
                "narration": row.narration,
                "category": row.category,
                "feature_key": row.feature_key,
                "provider_key": row.provider_key,
                "quantity": row.quantity,
                "unit": row.unit,
                "actor_name": actor_names.get(row.actor_membership_id or ""),
                "matter_reference": matter_refs.get(row.matter_id or ""),
                "payment_order_id": row.payment_order_id,
                "invoice_id": row.invoice_id,
                "reference_code": row.reference_code,
                "created_at": row.created_at,
                "timestamp_ist": format_ist_timestamp(row.created_at),
            }
            for row in rows
        ],
    }


def wallet_ledger_csv(
    session: Session,
    *,
    company: Company,
    direction: str | None = None,
    category: str | None = None,
    search: str | None = None,
) -> bytes:
    """Export wallet passbook with unsigned Credit/Debit INR columns (Excel/Tally safe)."""

    data = list_wallet_ledger(
        session,
        company=company,
        direction=direction,
        category=category,
        search=search,
        limit=50_000,
        max_limit=50_000,
    )
    return csv_bytes(
        [
            "timestamp_utc",
            "timestamp_ist",
            "direction",
            "entry_type",
            "category",
            "narration",
            "quantity",
            "unit",
            "credit_inr",
            "debit_inr",
            "balance_after_inr",
            "actor",
            "matter",
            "reference_code",
        ],
        (
            (
                row["created_at"].isoformat()
                if isinstance(row["created_at"], datetime)
                else row["created_at"],
                row["timestamp_ist"],
                row["direction"],
                row["entry_type"],
                row["category"],
                row["narration"],
                row["quantity"],
                row["unit"],
                f"{abs(row['amount_minor']) / 100:.2f}" if row["direction"] == "credit" else "0.00",
                f"{abs(row['amount_minor']) / 100:.2f}" if row["direction"] == "debit" else "0.00",
                f"{row['balance_after_minor'] / 100:.2f}",
                row["actor_name"] or "",
                row["matter_reference"] or "",
                row["reference_code"] or "",
            )
            for row in data["entries"]
        ),
    )


# --------------------------------- Monthly Subscription via UPI AutoPay Mandate


def create_upi_mandate_subscription_checkout(
    session: Session,
    *,
    context: SessionContext,
    plan_code: str,
    interval: Literal["month", "year"] = "month",
    coupon_code: str | None = None,
    client_platform: str | None = "web",
    success_url: str | None = None,
    cancel_url: str | None = None,
):
    """Start a Pine Labs UPI AutoPay recurring subscription mandate for a plan."""

    from caseops_api.services.saas_billing_core import (
        _apply_coupon_if_present,
        _calculate_amounts,
        _get_plan,
        _merchant_reference,
        _select_price,
        checkout_response,
        ensure_billing_account,
        ensure_grandfathered_subscription,
        provider_readiness,
    )

    platform = assert_checkout_platform_allowed(client_platform)
    settings = get_settings()
    subscription = ensure_grandfathered_subscription(session, context.company)
    account = ensure_billing_account(session, context.company)
    plan = _get_plan(session, plan_code)
    if plan.segment == "add_on":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="UPI AutoPay mandates apply to base subscription plans.",
        )
    price = _select_price(plan, interval)
    base_amount, base_tax, base_total = _calculate_amounts(price, 1)
    coupon = None
    discount_minor = 0
    if coupon_code and coupon_code.strip():
        coupon, discount_minor, amount, tax, total = _apply_coupon_if_present(
            session,
            coupon_code=coupon_code,
            amount_minor=int(price.amount_minor or 0),
            tax_rate_bps=price.tax_rate_bps,
            tax_behavior=price.tax_behavior,
            company_id=context.company.id,
            plan_code=plan.plan_code,
            segment=plan.segment,
            currency=price.currency,
        )
    else:
        amount, tax, total = base_amount, base_tax, base_total

    if total <= 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="UPI AutoPay mandates require a positive recurring charge amount.",
        )
    if total > settings.pine_labs_provider_limit_max_amount_minor:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Subscription amount exceeds configured payment provider limit.",
        )

    checkout = BillingCheckoutSession(
        company_id=context.company.id,
        billing_account_id=account.id,
        subscription_id=subscription.id,
        plan_version_id=plan.id,
        checkout_type="subscription_mandate",
        status=BillingCheckoutStatus.CREATED,
        amount_minor=amount,
        tax_amount_minor=tax,
        total_amount_minor=total,
        currency=price.currency,
        success_url=success_url
        or f"{str(settings.public_app_url).rstrip('/')}/app/admin/billing?mandate=success",
        cancel_url=cancel_url
        or f"{str(settings.public_app_url).rstrip('/')}/app/admin/billing?mandate=cancelled",
        provider="pine_labs_plural",
        expires_at=_now() + timedelta(hours=2),
        metadata_json={
            "plan_code": plan.plan_code,
            "price_id": price.id,
            "interval": interval,
            "payment_mode": "UPI_MANDATE",
            "client_platform": platform,
            "coupon_code": coupon.code if coupon else None,
            "discount_minor": discount_minor,
        },
        created_by_membership_id=context.membership.id,
    )
    session.add(checkout)
    session.flush()
    if not success_url:
        checkout.success_url = (
            f"{str(settings.public_app_url).rstrip('/')}/app/admin/billing"
            f"?mandate=success&checkout_session={checkout.id}"
        )

    order = BillingPaymentOrder(
        company_id=context.company.id,
        checkout_session_id=checkout.id,
        subscription_id=subscription.id,
        provider="pine_labs_plural",
        merchant_reference=_merchant_reference(context.company, f"upi-{plan.plan_code}"),
        status=BillingPaymentOrderStatus.CREATED,
        amount_minor=amount,
        tax_amount_minor=tax,
        currency=price.currency,
        payment_mode="UPI_MANDATE",
        payment_method_summary="UPI AutoPay Mandate",
        client_platform=platform,
    )
    session.add(order)
    session.flush()

    readiness = provider_readiness()
    if readiness["provider_disabled"] or (
        not readiness["mock"] and not settings.pine_labs_subscriptions_enabled
    ):
        checkout.status = BillingCheckoutStatus.PROVIDER_DISABLED
        session.commit()
        return checkout_response(checkout)

    has_live_mandate = (
        subscription.mandate_status in {BillingMandateStatus.ACTIVE, BillingMandateStatus.PAUSED}
        and bool(subscription.provider_subscription_id)
    )

    if readiness["mock"]:
        mock_sub_id = f"mock-sub-{checkout.id[:12]}"
        mock_order_id = f"mock-mandate-{order.id[:12]}"
        checkout.status = BillingCheckoutStatus.PAYMENT_PENDING
        checkout.provider_order_id = mock_order_id
        checkout.provider_subscription_id = mock_sub_id
        base_app = str(settings.public_app_url).rstrip("/")
        checkout.provider_checkout_url = (
            f"{base_app}/app/admin/billing?checkout_session={checkout.id}&mandate=mock"
        )
        order.status = BillingPaymentOrderStatus.PENDING
        order.provider_order_id = mock_order_id
        order.provider_subscription_id = mock_sub_id
        order.payment_url = checkout.provider_checkout_url
        if not has_live_mandate:
            subscription.provider = "pine_labs_plural"
            subscription.provider_subscription_id = mock_sub_id
            subscription.mandate_status = BillingMandateStatus.PENDING
            subscription.mandate_payment_mode = "UPI"
            subscription.mandate_max_amount_minor = total
        record_from_context(
            session,
            context,
            action="billing.mandate.checkout_created",
            target_type="billing_checkout_session",
            target_id=checkout.id,
            metadata={"plan_code": plan.plan_code, "interval": interval, "mock": True},
        )
        session.commit()
        return checkout_response(checkout)

    # Phase 1 commit before Pine Labs Subscriptions REST calls.
    checkout_id = checkout.id
    order_id = order.id
    subscription_id = subscription.id
    account_id = account.id
    price_id = price.id
    existing_provider_plan_id = price.provider_plan_id if discount_minor == 0 else None
    merchant_ref = order.merchant_reference
    customer_id = account.provider_customer_id
    customer_name = account.billing_name or context.company.name
    customer_email = account.billing_email or f"billing+{context.company.slug}@caseops.ai"
    customer_phone = account.billing_phone
    customer_gstin = account.gstin
    company_slug = context.company.slug
    plan_display = plan.display_name
    plan_code_val = plan.plan_code
    currency_val = price.currency
    return_url = build_pine_labs_return_url(
        settings,
        checkout_session=checkout_id,
        mandate="success",
    )
    failure_url = build_pine_labs_return_url(
        settings,
        checkout_session=checkout_id,
        mandate="cancelled",
        return_status="failed",
    )
    session.commit()

    env_tag = "prod" if (settings.pine_labs_env or "").strip().lower() == "production" else "uat"
    reused_cached_customer = bool(customer_id)
    reused_cached_plan = bool(existing_provider_plan_id)

    gateway = PineLabsGatewayClient()

    def _provision_mandate_customer(*, force_new: bool) -> str:
        cust_ref = (
            f"co-{env_tag}-{company_slug[:24]}-{uuid.uuid4().hex[:6]}"[:50]
            if force_new
            else f"co-{company_slug}"[:50]
        )
        cust_res = gateway.create_customer(
            merchant_customer_reference=cust_ref,
            customer_name=customer_name,
            customer_email=customer_email,
            customer_phone=customer_phone,
            gstin=customer_gstin,
        )
        new_customer_id = cust_res.customer_id
        # Persist provider_customer_id immediately so subsequent retries reuse it.
        acct_row = session.get(BillingAccount, account_id)
        if acct_row is not None:
            acct_row.provider_customer_id = new_customer_id
            session.add(acct_row)
            session.commit()
        return new_customer_id

    def _provision_mandate_plan(*, force_new: bool) -> str:
        safe_plan_slug = plan_code_val.replace("_", "-")[:14]
        created_plan_ref = (
            f"co-{env_tag}-{safe_plan_slug}-{interval[:1]}-{total}-{uuid.uuid4().hex[:6]}"[:50]
        )
        interval_label = "Monthly" if interval == "month" else "Annual"
        plan_desc = (
            f"Recurring {interval_label.lower()} subscription for CaseOps {plan_display} "
            "including 18 percent GST"
        )
        plan_res = gateway.create_subscription_plan(
            merchant_plan_reference=created_plan_ref,
            plan_name=f"CaseOps {plan_display} {interval_label}",
            plan_description=plan_desc,
            frequency="Month" if interval == "month" else "Year",
            amount_minor=total,
            max_limit_amount_minor=max(total, total * 2),
            currency=currency_val,
        )
        new_plan_id = plan_res.plan_id
        if discount_minor == 0:
            price_row = session.get(BillingPlanPrice, price_id)
            if price_row is not None and (force_new or not price_row.provider_plan_id):
                price_row.provider_plan_id = new_plan_id
                price_row.provider_plan_reference = created_plan_ref
                session.add(price_row)
                session.commit()
        return new_plan_id

    try:
        if not customer_id:
            customer_id = _provision_mandate_customer(force_new=False)

        resolved_plan_id = existing_provider_plan_id
        if not resolved_plan_id:
            resolved_plan_id = _provision_mandate_plan(force_new=False)

        sub_res = None
        for attempt_idx in range(3):
            try:
                sub_res = gateway.create_subscription(
                    merchant_subscription_reference=merchant_ref,
                    plan_id=resolved_plan_id,
                    customer_id=customer_id,
                    callback_url=return_url,
                    failure_callback_url=failure_url,
                    allowed_payment_methods=["UPI"],
                    merchant_metadata={
                        "checkoutSessionId": checkout_id,
                        "planCode": plan_code_val.replace("_", "-"),
                        "interval": interval,
                    },
                )
                break
            except HTTPException as sub_exc:
                detail_l = str(sub_exc.detail or "").lower()
                is_stale_ref = any(
                    token in detail_l
                    for token in ("not available", "not found", "does not exist", "invalid")
                )
                healed = False
                if is_stale_ref and "plan" in detail_l and reused_cached_plan:
                    resolved_plan_id = _provision_mandate_plan(force_new=True)
                    reused_cached_plan = False
                    healed = True
                elif is_stale_ref and "customer" in detail_l and reused_cached_customer:
                    customer_id = _provision_mandate_customer(force_new=True)
                    reused_cached_customer = False
                    healed = True
                if not healed:
                    raise
                merchant_ref = f"{merchant_ref[:43]}-r{attempt_idx + 1}"[:50]
        assert sub_res is not None
    except Exception as exc:
        failed_chk = session.get(BillingCheckoutSession, checkout_id)
        failed_ord = session.get(BillingPaymentOrder, order_id)
        if failed_chk is not None:
            failed_chk.status = BillingCheckoutStatus.FAILED
        if failed_ord is not None:
            failed_ord.status = BillingPaymentOrderStatus.FAILED
        session.commit()
        if isinstance(exc, HTTPException):
            raise
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=(
                "Pine Labs could not initiate UPI AutoPay mandate registration. "
                "Please try again."
            ),
        ) from exc

    # Phase 2 reload & persist under row locks.
    checkout = session.scalar(
        select(BillingCheckoutSession)
        .where(BillingCheckoutSession.id == checkout_id)
        .with_for_update()
    )
    order = session.scalar(
        select(BillingPaymentOrder).where(BillingPaymentOrder.id == order_id).with_for_update()
    )
    subscription = session.scalar(
        select(BillingSubscription)
        .where(BillingSubscription.id == subscription_id)
        .with_for_update()
    )
    account = session.scalar(
        select(BillingAccount).where(BillingAccount.id == account_id).with_for_update()
    )
    assert (
        checkout is not None
        and order is not None
        and subscription is not None
        and account is not None
    )

    account.provider_customer_id = customer_id
    if checkout.status == BillingCheckoutStatus.CREATED:
        checkout.status = BillingCheckoutStatus.PAYMENT_PENDING
    checkout.provider_subscription_id = sub_res.subscription_id
    checkout.provider_order_id = sub_res.order_id or sub_res.subscription_id
    checkout.provider_checkout_url = sub_res.redirect_url
    if order.status == BillingPaymentOrderStatus.CREATED:
        order.status = BillingPaymentOrderStatus.PENDING
    order.merchant_reference = merchant_ref
    order.provider_subscription_id = sub_res.subscription_id
    order.provider_order_id = sub_res.order_id or sub_res.subscription_id
    order.payment_url = sub_res.redirect_url
    order.provider_payload_json = redact_provider_payload(sub_res.raw_payload)
    # Only promote mandate pointers onto subscription if it has no active/paused live mandate yet;
    # otherwise wait for SUBSCRIPTION_ACTIVATED confirmation so abandoning checkout cannot break
    # the tenant's existing active mandate.
    if subscription.mandate_status not in {
        BillingMandateStatus.ACTIVE,
        BillingMandateStatus.PAUSED,
    }:
        subscription.provider = "pine_labs_plural"
        subscription.provider_customer_id = customer_id
        subscription.provider_subscription_id = sub_res.subscription_id
        subscription.mandate_status = sub_res.mandate_status
        subscription.mandate_payment_mode = "UPI"
        subscription.mandate_max_amount_minor = total
    record_from_context(
        session,
        context,
        action="billing.mandate.checkout_created",
        target_type="billing_checkout_session",
        target_id=checkout.id,
        metadata={"plan_code": plan_code_val, "provider_subscription_id": sub_res.subscription_id},
    )
    session.commit()
    return checkout_response(checkout)


def _finalize_mandate_activation(
    session: Session,
    *,
    subscription: BillingSubscription,
    provider_sub_id: str,
    checkout: BillingCheckoutSession | None,
    payment_mode: str | None = None,
    payment_method_summary: str | None = None,
    acquirer_rrn: str | None = None,
    provider_payment_id: str | None = None,
    amount_received_minor: int = 0,
) -> BillingManualInvoice | None:
    """Activate plan, grant monthly credits, and issue GST Invoice+Receipt on activation."""

    from caseops_api.services.billing_entitlements import resolve_entitlements
    from caseops_api.services.saas_billing_core import (
        _create_or_update_profit_rollup,
        _period_end,
        grant_included_monthly_credits,
    )

    now = _now()
    if checkout is None:
        checkout = session.scalar(
            select(BillingCheckoutSession)
            .where(
                BillingCheckoutSession.company_id == subscription.company_id,
                BillingCheckoutSession.provider_subscription_id == provider_sub_id,
                BillingCheckoutSession.checkout_type == "subscription_mandate",
            )
            .order_by(BillingCheckoutSession.created_at.desc())
            .limit(1)
        )

    subscription.provider = "pine_labs_plural"
    subscription.provider_subscription_id = provider_sub_id
    subscription.mandate_status = BillingMandateStatus.ACTIVE
    subscription.mandate_payment_mode = payment_mode or subscription.mandate_payment_mode or "UPI"
    subscription.status = BillingSubscriptionStatus.ACTIVE
    subscription.cancel_at_period_end = False

    if checkout is None:
        if subscription.current_period_end is None:
            subscription.current_period_start = now
            subscription.current_period_end = _period_end(now, subscription.billing_interval)
        subscription.mandate_next_debit_at = subscription.current_period_end
        return None

    meta = dict(checkout.metadata_json or {})
    interval = str(meta.get("interval") or subscription.billing_interval or "month")
    if checkout.plan_version_id:
        plan = session.get(BillingPlanVersion, checkout.plan_version_id)
        if plan is not None:
            subscription.plan_version_id = plan.id
            subscription.segment = plan.segment
    subscription.billing_interval = interval
    subscription.mandate_max_amount_minor = (
        int(checkout.total_amount_minor or 0) or subscription.mandate_max_amount_minor
    )

    order = session.scalar(
        select(BillingPaymentOrder)
        .where(BillingPaymentOrder.checkout_session_id == checkout.id)
        .order_by(BillingPaymentOrder.created_at.desc())
        .limit(1)
    )
    already_paid = checkout.status == BillingCheckoutStatus.PAID and (
        order is not None and order.status == BillingPaymentOrderStatus.PAID
    )
    if already_paid:
        if subscription.current_period_end is None:
            subscription.current_period_start = now
            subscription.current_period_end = _period_end(now, subscription.billing_interval)
        subscription.mandate_next_debit_at = subscription.current_period_end
        return None

    checkout.status = BillingCheckoutStatus.PAID
    subscription.current_period_start = now
    subscription.current_period_end = _period_end(now, subscription.billing_interval)
    subscription.mandate_next_debit_at = subscription.current_period_end
    session.add_all([subscription, checkout])
    session.flush()

    entitlements = resolve_entitlements(session, subscription)
    grant_included_monthly_credits(session, subscription=subscription, entitlements=entitlements)

    if order is not None:
        order_total = order.amount_minor + order.tax_amount_minor
        settled = int(amount_received_minor or checkout.total_amount_minor or order_total)
        order.status = BillingPaymentOrderStatus.PAID
        order.amount_paid_minor = max(int(order.amount_paid_minor or 0), settled)
        order.paid_at = order.paid_at or now
        order.payment_mode = payment_mode or order.payment_mode or "UPI_MANDATE"
        order.payment_method_summary = (
            payment_method_summary or order.payment_method_summary or "UPI AutoPay Mandate"
        )
        if acquirer_rrn:
            order.acquirer_rrn = acquirer_rrn
        if provider_payment_id:
            order.provider_payment_id = provider_payment_id
        session.add(order)
        session.flush()
        _create_or_update_profit_rollup(session, order=order, checkout=checkout)
        return issue_saas_invoice_for_payment(
            session,
            order=order,
            checkout=checkout,
            invoice_type="subscription_mandate",
        )
    return None


def manage_upi_mandate(
    session: Session,
    *,
    context: SessionContext,
    action: Literal["pause", "resume", "cancel", "sync"],
    client_platform: str | None = "web",
):
    from caseops_api.services.saas_billing_core import (
        _subscription_record,
        ensure_grandfathered_subscription,
        provider_readiness,
    )

    assert_checkout_platform_allowed(client_platform)

    subscription = ensure_grandfathered_subscription(session, context.company)
    pending_checkout = session.scalar(
        select(BillingCheckoutSession)
        .where(
            BillingCheckoutSession.company_id == context.company.id,
            BillingCheckoutSession.checkout_type == "subscription_mandate",
            BillingCheckoutSession.provider_subscription_id.is_not(None),
        )
        .order_by(BillingCheckoutSession.created_at.desc())
        .limit(1)
    )
    resolved_provider_sub_id = subscription.provider_subscription_id or (
        pending_checkout.provider_subscription_id if pending_checkout else None
    )
    if not resolved_provider_sub_id and (
        not subscription.mandate_status or subscription.mandate_status == BillingMandateStatus.NONE
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No active UPI AutoPay mandate found on this subscription.",
        )

    readiness = provider_readiness()
    now = _now()
    activated_invoice_id: str | None = None
    if readiness["provider_disabled"] and not readiness["mock"]:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Pine Labs UPI AutoPay mandate management is currently disabled.",
        )

    if readiness["mock"] or not resolved_provider_sub_id:
        if action == "pause":
            subscription.mandate_status = BillingMandateStatus.PAUSED
        elif action == "resume":
            subscription.mandate_status = BillingMandateStatus.ACTIVE
            subscription.cancel_at_period_end = False
        elif action == "cancel":
            subscription.mandate_status = BillingMandateStatus.CANCELLED
            subscription.cancel_at_period_end = True
            subscription.cancelled_at = now
        elif action == "sync" and subscription.mandate_status == BillingMandateStatus.PENDING:
            subscription.mandate_status = BillingMandateStatus.ACTIVE
    else:
        sub_id = subscription.id
        provider_sub_id = resolved_provider_sub_id
        session.commit()
        gateway = PineLabsGatewayClient()
        if action == "pause":
            res = gateway.pause_subscription(subscription_id=provider_sub_id)
        elif action == "resume":
            res = gateway.resume_subscription(subscription_id=provider_sub_id)
        elif action == "cancel":
            res = gateway.cancel_subscription(subscription_id=provider_sub_id)
        else:
            res = gateway.fetch_subscription(subscription_id=provider_sub_id)

        subscription = session.scalar(
            select(BillingSubscription)
            .options(selectinload(BillingSubscription.plan_version))
            .where(BillingSubscription.id == sub_id)
            .with_for_update()
        )
        assert subscription is not None
        subscription.mandate_status = res.mandate_status
        if action == "cancel":
            subscription.cancel_at_period_end = True
            subscription.cancelled_at = now
        elif action == "resume":
            subscription.cancel_at_period_end = False
        elif action == "sync" and res.mandate_status == BillingMandateStatus.ACTIVE:
            inv = _finalize_mandate_activation(
                session,
                subscription=subscription,
                provider_sub_id=provider_sub_id,
                checkout=None,
            )
            if inv is not None:
                activated_invoice_id = inv.id

    record_from_context(
        session,
        context,
        action=f"billing.mandate.{action}",
        target_type="billing_subscription",
        target_id=subscription.id,
        metadata={"mandate_status": subscription.mandate_status},
    )
    session.commit()
    if activated_invoice_id:
        inv_row = session.get(BillingManualInvoice, activated_invoice_id)
        if inv_row is not None:
            emailed, _ = dispatch_billing_email_best_effort(
                session, invoice=inv_row, company=context.company, kind="payment_receipt"
            )
            if emailed:
                session.commit()
    return _subscription_record(subscription)


def handle_subscription_webhook_event(
    session: Session,
    *,
    event: BillingProviderEvent,
    payload: dict[str, Any],
    result: PineLabsPaymentStatusResult,
    post_commit_emails: list[tuple[str, str]] | None = None,
) -> bool:
    """Process unsolicited Pine Labs Subscription / UPI AutoPay lifecycle & debit webhooks."""

    from caseops_api.services.billing_entitlements import _to_aware, resolve_entitlements
    from caseops_api.services.saas_billing_core import (
        _create_or_update_profit_rollup,
        _period_end,
        grant_included_monthly_credits,
    )

    provider_sub_id = result.provider_subscription_id or event.provider_subscription_id
    if not provider_sub_id:
        return False

    checkout = session.scalar(
        select(BillingCheckoutSession)
        .where(BillingCheckoutSession.provider_subscription_id == provider_sub_id)
        .order_by(BillingCheckoutSession.created_at.desc())
        .limit(1)
    )
    subscription = session.scalar(
        select(BillingSubscription)
        .options(selectinload(BillingSubscription.plan_version))
        .where(BillingSubscription.provider_subscription_id == provider_sub_id)
    )
    if subscription is None and checkout is not None and checkout.subscription_id:
        subscription = session.scalar(
            select(BillingSubscription)
            .options(selectinload(BillingSubscription.plan_version))
            .where(BillingSubscription.id == checkout.subscription_id)
        )
    if subscription is None:
        return False

    event_name = (result.event_type or event.event_type or "").strip().lower().replace(".", "_")
    now = _now()

    if event_name in {"subscription_paused"}:
        subscription.mandate_status = BillingMandateStatus.PAUSED
        event.processing_status = "processed"
        session.add_all([subscription, event])
        return True

    if event_name in {"subscription_resumed"}:
        subscription.mandate_status = BillingMandateStatus.ACTIVE
        subscription.cancel_at_period_end = False
        event.processing_status = "processed"
        session.add_all([subscription, event])
        return True

    if event_name in {"subscription_cancelled", "subscription_canceled"}:
        subscription.mandate_status = BillingMandateStatus.CANCELLED
        subscription.cancel_at_period_end = True
        subscription.cancelled_at = subscription.cancelled_at or now
        event.processing_status = "processed"
        session.add_all([subscription, event])
        return True

    if event_name in {"subscription_halted", "presentation_failed"}:
        subscription.mandate_status = BillingMandateStatus.HALTED
        subscription.status = BillingSubscriptionStatus.PAST_DUE
        subscription.grace_until = now + timedelta(days=5)
        event.processing_status = "processed"
        session.add_all([subscription, event])
        return True

    if event_name == "subscription_activated":
        inv = _finalize_mandate_activation(
            session,
            subscription=subscription,
            provider_sub_id=provider_sub_id,
            checkout=checkout,
            payment_mode=result.payment_mode,
            payment_method_summary=result.payment_method_summary,
            acquirer_rrn=result.acquirer_rrn,
            provider_payment_id=result.provider_payment_id,
            amount_received_minor=int(result.amount_received_minor or 0),
        )
        if inv is not None and post_commit_emails is not None:
            post_commit_emails.append((inv.id, subscription.company_id))
        event.processing_status = "processed"
        session.add_all([subscription, event])
        return True

    if (
        event_name in {"subscription_charged", "subscription_completed"}
        or result.status == "paid"
    ):
        subscription.provider_subscription_id = provider_sub_id
        subscription.mandate_status = (
            BillingMandateStatus.EXPIRED
            if event_name == "subscription_completed"
            else BillingMandateStatus.ACTIVE
        )
        subscription.mandate_payment_mode = (
            result.payment_mode or subscription.mandate_payment_mode or "UPI"
        )

        # Require confirmed positive charge amount; never fabricate from mandate_max_amount_minor.
        gross_minor = int(result.amount_received_minor or 0)
        if gross_minor <= 0 and checkout is not None and int(checkout.total_amount_minor or 0) > 0:
            gross_minor = int(checkout.total_amount_minor)

        if event_name == "subscription_charged" and gross_minor > 0:
            provider_order_key = (
                result.provider_order_id
                or result.provider_payment_id
                or event.provider_event_id
                or f"subchg-{provider_sub_id}-{now.strftime('%Y%m%d%H%M%S')}"
            )
            existing_order = session.scalar(
                select(BillingPaymentOrder).where(
                    BillingPaymentOrder.company_id == subscription.company_id,
                    or_(
                        BillingPaymentOrder.provider_order_id == provider_order_key,
                        BillingPaymentOrder.merchant_reference
                        == f"autopay-{provider_order_key}"[:160],
                    ),
                )
            )
            if existing_order is None:
                # Guarantee CGST == SGST by rounding half-tax cleanly via Decimal ROUND_HALF_UP.
                half_tax = int(
                    (
                        Decimal(gross_minor)
                        * Decimal(DEFAULT_GST_RATE_BPS)
                        / Decimal(2 * (10_000 + DEFAULT_GST_RATE_BPS))
                    ).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
                )
                tax_minor = half_tax * 2
                taxable_minor = max(0, gross_minor - tax_minor)
                renewal_checkout = BillingCheckoutSession(
                    company_id=subscription.company_id,
                    billing_account_id=subscription.billing_account_id,
                    subscription_id=subscription.id,
                    plan_version_id=subscription.plan_version_id,
                    checkout_type="renewal",
                    status=BillingCheckoutStatus.PAID,
                    amount_minor=taxable_minor,
                    tax_amount_minor=tax_minor,
                    total_amount_minor=gross_minor,
                    currency="INR",
                    provider="pine_labs_plural",
                    provider_order_id=provider_order_key,
                    provider_payment_id=result.provider_payment_id or result.provider_reference,
                    provider_subscription_id=provider_sub_id,
                    metadata_json={
                        "interval": subscription.billing_interval,
                        "source": "upi_autopay_renewal",
                    },
                )
                session.add(renewal_checkout)
                session.flush()
                renewal_order = BillingPaymentOrder(
                    company_id=subscription.company_id,
                    checkout_session_id=renewal_checkout.id,
                    subscription_id=subscription.id,
                    provider="pine_labs_plural",
                    merchant_reference=f"autopay-{provider_order_key}"[:160],
                    provider_order_id=provider_order_key,
                    provider_payment_id=result.provider_payment_id or result.provider_reference,
                    provider_subscription_id=provider_sub_id,
                    status=BillingPaymentOrderStatus.PAID,
                    amount_minor=taxable_minor,
                    amount_paid_minor=gross_minor,
                    tax_amount_minor=tax_minor,
                    currency="INR",
                    payment_mode=result.payment_mode or "UPI_MANDATE",
                    payment_method_summary=result.payment_method_summary or "UPI AutoPay",
                    acquirer_rrn=result.acquirer_rrn,
                    client_platform="web",
                    provider_payload_json=redact_provider_payload(payload),
                    paid_at=now,
                )
                session.add(renewal_order)
                session.flush()

                prior_end = _to_aware(subscription.current_period_end)
                period_anchor = prior_end if prior_end is not None and prior_end > now else now
                subscription.status = BillingSubscriptionStatus.ACTIVE
                subscription.current_period_start = period_anchor
                subscription.current_period_end = _period_end(
                    period_anchor, subscription.billing_interval
                )
                subscription.mandate_last_debited_at = now
                subscription.mandate_next_debit_at = subscription.current_period_end
                entitlements = resolve_entitlements(session, subscription)
                grant_included_monthly_credits(
                    session, subscription=subscription, entitlements=entitlements
                )
                _create_or_update_profit_rollup(
                    session, order=renewal_order, checkout=renewal_checkout
                )
                invoice = issue_saas_invoice_for_payment(
                    session,
                    order=renewal_order,
                    checkout=renewal_checkout,
                    invoice_type="subscription_renewal",
                )
                if post_commit_emails is not None:
                    post_commit_emails.append((invoice.id, subscription.company_id))
                else:
                    company = session.get(Company, subscription.company_id)
                    if company is not None:
                        dispatch_billing_email_best_effort(
                            session, invoice=invoice, company=company, kind="payment_receipt"
                        )
                record_audit(
                    session,
                    company_id=subscription.company_id,
                    action="billing.mandate.auto_charged",
                    target_type="billing_payment_order",
                    target_id=renewal_order.id,
                    actor_type=AuditActorType.SYSTEM,
                    actor_label="pine_labs_autopay",
                    metadata={
                        "invoice_number": invoice.invoice_number,
                        "receipt_number": invoice.receipt_number,
                        "amount_paid_minor": gross_minor,
                    },
                )
        elif event_name == "subscription_charged" and gross_minor <= 0:
            event.processing_status = "failed"
            event.error_message = "subscription_charged webhook missing positive payment amount"
            session.add_all([subscription, event])
            return True
        else:
            subscription.status = BillingSubscriptionStatus.ACTIVE
            if subscription.current_period_end is None:
                subscription.current_period_start = now
                subscription.current_period_end = _period_end(now, subscription.billing_interval)
            subscription.mandate_next_debit_at = subscription.current_period_end

        event.processing_status = "processed"
        session.add_all([subscription, event])
        return True

    # Unknown subscription status update -> normalize status gracefully.
    mapped = normalize_mandate_status(event_name)
    subscription.mandate_status = mapped
    event.processing_status = "processed"
    session.add_all([subscription, event])
    return True


def list_tenant_payments(
    session: Session, *, company_id: str, limit: int = 100
) -> list[dict[str, Any]]:
    rows = list(
        session.scalars(
            select(BillingPaymentOrder)
            .options(selectinload(BillingPaymentOrder.checkout_session))
            .where(BillingPaymentOrder.company_id == company_id)
            .order_by(BillingPaymentOrder.created_at.desc())
            .limit(min(max(1, limit), 500))
        )
    )
    invoice_ids = {r.invoice_id for r in rows if r.invoice_id}
    invoices_by_id: dict[str, BillingManualInvoice] = {}
    if invoice_ids:
        for inv in session.scalars(
            select(BillingManualInvoice).where(BillingManualInvoice.id.in_(invoice_ids))
        ):
            invoices_by_id[inv.id] = inv

    items: list[dict[str, Any]] = []
    for row in rows:
        inv = invoices_by_id.get(row.invoice_id or "")
        checkout = row.checkout_session
        items.append(
            {
                "id": row.id,
                "checkout_session_id": row.checkout_session_id,
                "checkout_type": checkout.checkout_type if checkout else "subscription",
                "merchant_reference": row.merchant_reference,
                "provider_order_id": row.provider_order_id,
                "provider_payment_id": row.provider_payment_id,
                "status": row.status,
                "amount_minor": row.amount_minor,
                "tax_amount_minor": row.tax_amount_minor,
                "total_amount_minor": row.amount_minor + row.tax_amount_minor,
                "amount_paid_minor": row.amount_paid_minor,
                "currency": row.currency,
                "payment_mode": row.payment_mode,
                "payment_method_summary": row.payment_method_summary,
                "acquirer_rrn": row.acquirer_rrn,
                "client_platform": row.client_platform or "web",
                "invoice_id": row.invoice_id,
                "invoice_number": inv.invoice_number if inv else None,
                "receipt_number": inv.receipt_number if inv else None,
                "paid_at": row.paid_at,
                "paid_at_ist": format_ist_timestamp(row.paid_at) if row.paid_at else None,
                "created_at": row.created_at,
                "created_at_ist": format_ist_timestamp(row.created_at),
            }
        )
    return items


def get_or_create_billing_account(session: Session, company: Company) -> BillingAccount:
    """Ensure the tenant BillingAccount exists and commit idempotently inside the service layer."""

    from caseops_api.services.saas_billing_core import ensure_billing_account

    account = ensure_billing_account(session, company)
    session.commit()
    return account


def export_wallet_ledger_csv_audited(
    session: Session,
    *,
    context: SessionContext,
    direction: str | None = None,
    category: str | None = None,
    search: str | None = None,
) -> bytes:
    """Generate prepaid wallet passbook CSV and record the export audit inside the service layer."""

    content = wallet_ledger_csv(
        session,
        company=context.company,
        direction=direction,
        category=category,
        search=search,
    )
    record_from_context(
        session,
        context,
        action="billing.wallet_ledger.exported",
        target_type="billing_wallet_ledger",
    )
    session.commit()
    return content


def resend_billing_invoice_audited(
    session: Session,
    *,
    context: SessionContext,
    invoice_id: str,
    client_platform: str | None = "web",
) -> dict[str, Any]:
    """Resend a tenant's GST Tax Invoice (with Pay Link) or Payment Receipt email."""

    from caseops_api.services.saas_billing_core import _invoice_for_tenant, provider_readiness

    assert_checkout_platform_allowed(client_platform)
    invoice = _invoice_for_tenant(session, context=context, invoice_id=invoice_id)
    kind: Literal["invoice_pending", "payment_receipt"] = (
        "payment_receipt" if invoice.status == "paid" else "invoice_pending"
    )
    if (
        kind == "invoice_pending"
        and invoice.status != "void"
        and not invoice.payment_link_url
        and not provider_readiness().get("provider_disabled")
    ):
        link_result = ensure_invoice_payment_link(
            session,
            invoice=invoice,
            company=context.company,
            context=context,
            client_platform=client_platform,
            send_email=True,
            force_new=False,
        )
        return {
            "invoice_id": invoice.id,
            "invoice_number": invoice.invoice_number,
            "emailed": bool(link_result.get("emailed")),
            "email_error": link_result.get("email_error"),
            "kind": kind,
        }

    emailed, email_error = dispatch_billing_email_best_effort(
        session,
        invoice=invoice,
        company=context.company,
        kind=kind,
    )
    record_from_context(
        session,
        context,
        action="billing.invoice.email_resent",
        target_type="billing_manual_invoice",
        target_id=invoice.id,
        metadata={"kind": kind, "emailed": emailed},
    )
    session.commit()
    return {
        "invoice_id": invoice.id,
        "invoice_number": invoice.invoice_number,
        "emailed": emailed,
        "email_error": email_error,
        "kind": kind,
    }


def export_tax_summary_csv_audited(
    session: Session,
    *,
    context: SessionContext,
    financial_year: str | None = None,
) -> bytes:
    """Generate GSTR-2B tax filing summary CSV and record the export audit."""

    normalized_fy = normalize_financial_year(financial_year)
    content = tax_filing_summary_csv(
        session,
        company=context.company,
        financial_year=normalized_fy,
    )
    record_from_context(
        session,
        context,
        action="billing.tax_summary.exported",
        target_type="billing_tax_summary",
        metadata={"financial_year": normalized_fy or "ALL"},
    )
    session.commit()
    return content


def send_platform_manual_invoice_payment_link(
    session: Session,
    *,
    invoice_id: str,
    send_email: bool,
    force_new: bool,
    context: SessionContext,
    platform_admin: PlatformAdminMembership,
) -> dict[str, Any]:
    """Load manual invoice + tenant company in the service layer and issue/email its Pay Link."""

    invoice = session.get(BillingManualInvoice, invoice_id)
    if invoice is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not found.")
    company = session.get(Company, invoice.company_id)
    if company is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Company not found.")
    return ensure_invoice_payment_link(
        session,
        invoice=invoice,
        company=company,
        context=context,
        platform_admin=platform_admin,
        client_platform="web",
        send_email=send_email,
        force_new=force_new,
    )

