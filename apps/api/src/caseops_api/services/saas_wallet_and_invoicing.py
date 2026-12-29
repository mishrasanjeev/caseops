"""Pine Labs Online wallet, GST tax invoicing, receipts, payment links, and UPI AutoPay."""

from __future__ import annotations

import base64
import logging
import os
from datetime import UTC, date, datetime, timedelta
from typing import Any, Literal
from zoneinfo import ZoneInfo

from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from caseops_api.core.problem_details import ProblemHTTPException
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuditActorType,
    BillingAccount,
    BillingCheckoutSession,
    BillingCheckoutStatus,
    BillingInvoiceSequence,
    BillingMandateStatus,
    BillingManualInvoice,
    BillingMode,
    BillingPaymentOrder,
    BillingPaymentOrderStatus,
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
    "draft_generation": "AI Legal Draft Generation",
    "draft_revision": "AI Legal Draft Revision",
    "matter_file_qa": "Matter File Q&A",
    "hearing_pack": "Hearing Pack Preparation",
    "research_query": "Legal Research & Citation Analysis",
    "legal_research": "Legal Research & Citation Analysis",
    "document_ocr": "Document OCR & Extraction",
    "case_refresh": "eCourts Case Status Refresh",
    "case_tracking_manual_refresh": "Manual eCourts Case Refresh",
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
    initiate Pine Labs checkout, UPI AutoPay mandates, wallet loads, or payment
    links from the iOS app. Web and Android remain fully supported.
    """

    platform = normalize_client_platform(raw_platform)
    if platform == "ios":
        raise ProblemHTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            problem_type="ios_checkout_disabled",
            detail=(
                "In-app checkout, wallet top-ups, UPI mandates, and payment links are "
                "not available on iOS. Manage billing on CaseOps Web or Android."
            ),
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
    from caseops_api.services.saas_billing import ensure_billing_account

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
        code = (billing_state_code or "").strip() or None
        if not code and resolved_gstin:
            code = resolved_gstin[:2]
        if not code and billing_state:
            code = gst_state_code_for_place(billing_state)
        state_name = (billing_state or "").strip() or (
            _STATE_NAMES_BY_CODE.get(code) if code else None
        )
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
    """Return (total_tax_minor, cgst_minor, sgst_minor, igst_minor)."""

    total_tax = (
        int(explicit_tax_minor)
        if explicit_tax_minor is not None
        else round(int(taxable_minor) * int(tax_rate_bps) / 10_000)
    )
    if total_tax <= 0:
        return 0, 0, 0, 0
    resolved_buyer_code = (buyer_state_code or seller_state_code).strip()
    if resolved_buyer_code == seller_state_code.strip():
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
    """Allocate the next gapless Indian FY invoice/receipt number."""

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
        seq = BillingInvoiceSequence(doc_kind=doc_kind, financial_year=fy, last_number=0)
        session.add(seq)
        session.flush()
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
    if description:
        desc = description
    elif checkout and checkout.checkout_type == "wallet_topup":
        desc = (
            f"CaseOps Prepaid Wallet Credit Load "
            f"({format_money_minor(order.amount_minor, order.currency)} wallet credit)"
        )
    elif checkout and checkout.plan_version_id:
        plan = session.get(BillingPlanVersion, checkout.plan_version_id)
        interval = str((checkout.metadata_json or {}).get("interval") or "month")
        qty = int((checkout.metadata_json or {}).get("quantity") or 1)
        plan_name = plan.display_name if plan else "CaseOps Subscription"
        if checkout.checkout_type == "subscription_mandate":
            desc = f"{plan_name} — Monthly Subscription (UPI AutoPay Mandate)"
        elif qty > 1:
            desc = f"{plan_name} x {qty} ({interval})"
        else:
            desc = f"{plan_name} ({interval})"
    else:
        desc = "CaseOps Legal Operations Platform Services"
    return [
        {
            "description": desc,
            "sac_code": sac_code,
            "quantity": int((checkout.metadata_json or {}).get("quantity") or 1) if checkout else 1,
            "taxable_minor": int(order.amount_minor),
            "tax_minor": int(order.tax_amount_minor),
            "total_minor": int(order.amount_minor + order.tax_amount_minor),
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

    from caseops_api.services.production_safety import resolve_finance_references
    from caseops_api.services.saas_billing import ensure_billing_account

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
            select(BillingManualInvoice).where(
                BillingManualInvoice.id == linked_invoice_id,
                BillingManualInvoice.company_id == order.company_id,
            )
        )
    if target_invoice is None:
        target_invoice = session.scalar(
            select(BillingManualInvoice).where(
                BillingManualInvoice.payment_order_id == order.id,
                BillingManualInvoice.company_id == order.company_id,
            )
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
        # Settle / enrich existing invoice idempotently without mutating firm-owned FKs.
        total_due = target_invoice.amount_minor + target_invoice.tax_amount_minor
        received = max(
            int(target_invoice.amount_received_minor or 0),
            int(order.amount_paid_minor or (order.amount_minor + order.tax_amount_minor)),
        )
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
        tax_rate_bps=DEFAULT_GST_RATE_BPS if total_tax > 0 else 0,
        amount_minor=order.amount_minor,
        tax_amount_minor=total_tax,
        cgst_amount_minor=cgst,
        sgst_amount_minor=sgst,
        igst_amount_minor=igst,
        amount_received_minor=order.amount_paid_minor or (order.amount_minor + total_tax),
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
    from caseops_api.services.saas_billing import ensure_billing_account

    seller_profile = get_active_seller_profile(session)
    seller = dict(invoice.seller_snapshot_json or seller_snapshot_dict(seller_profile))
    if invoice.buyer_snapshot_json:
        buyer = dict(invoice.buyer_snapshot_json)
    else:
        account = ensure_billing_account(session, company)
        buyer = buyer_snapshot_dict(company, account, seller=seller_profile)
    return seller, buyer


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

    verification = issue_verification(
        session,
        company_id=company.id,
        document_kind="saas_invoice",
        source_type=SOURCE_SAAS_INVOICE,
        source_id=invoice.id,
        matter_id=None,
        document_number=invoice.invoice_number,
        issued_on=invoice.issued_on,
        issuer_name=str(seller.get("trade_name") or "CaseOps"),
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

    summary_rows: list[tuple[str, str]] = [
        ("Invoice", invoice.invoice_number),
        ("Financial year", invoice.financial_year or financial_year_for_date(invoice.issued_on)),
        ("Customer", str(buyer.get("legal_name") or company.name)),
        ("Customer GSTIN", str(buyer.get("gstin") or "Unregistered / B2C")),
        ("Place of supply", f"{place_of_supply} ({place_code})"),
        ("SAC code", invoice.sac_code or str(seller.get("sac_code") or "998314")),
        ("Issued", format_display_date(invoice.issued_on, fallback="")),
        ("Due", format_display_date(invoice.due_on, fallback="")),
        ("Status", status_label),
        # Preserve ENH-001 exact label/value format assertions.
        ("Amount", format_money_minor(invoice.amount_minor, invoice.currency)),
    ]
    if cgst > 0 or sgst > 0:
        summary_rows.append(("CGST (9%)", format_money_minor(cgst, invoice.currency)))
        summary_rows.append(("SGST (9%)", format_money_minor(sgst, invoice.currency)))
    elif igst > 0:
        summary_rows.append(("IGST (18%)", format_money_minor(igst, invoice.currency)))
    summary_rows.extend(
        [
            ("GST/tax", format_money_minor(invoice.tax_amount_minor, invoice.currency)),
            ("Total", format_money_minor(total, invoice.currency)),
            ("Amount in words", inr_amount_in_words(total)),
            ("Received", format_money_minor(invoice.amount_received_minor, invoice.currency)),
            ("TDS deducted", format_money_minor(invoice.tds_deducted_minor, invoice.currency)),
        ]
    )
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

    def body(pdf: Any) -> None:
        pdf.set_font("Helvetica", "B", 9)
        pdf.multi_cell(
            0,
            5,
            pdf_text(f"Bill to: {buyer.get('legal_name') or company.name}"),
            new_x="LMARGIN",
            new_y="NEXT",
        )
        if buyer.get("billing_email"):
            pdf.set_font("Helvetica", "", 8)
            pdf.multi_cell(
                0,
                4.5,
                pdf_text(f"Billing email: {buyer['billing_email']}"),
                new_x="LMARGIN",
                new_y="NEXT",
            )
        pdf.ln(2)
        if line_items:
            write_wrapped_table(
                pdf,
                headings=("Description", "SAC", "Qty", "Taxable", "GST", "Total"),
                rows=[
                    (
                        pdf_text(item.get("description") or "CaseOps Subscription"),
                        pdf_text(item.get("sac_code") or invoice.sac_code or "998314"),
                        str(item.get("quantity") or 1),
                        format_money_minor(int(item.get("taxable_minor") or 0), invoice.currency),
                        format_money_minor(int(item.get("tax_minor") or 0), invoice.currency),
                        format_money_minor(int(item.get("total_minor") or 0), invoice.currency),
                    )
                    for item in line_items
                ],
                weights=(36, 10, 8, 15, 15, 16),
                font_size=8,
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
                f"{invoice.sac_code or '998314'}. Eligible for GST Input Tax Credit (ITC) "
                "for GST-registered recipients subject to Section 16 of the CGST Act, 2017. "
                "This is a computer-generated GST Tax Invoice."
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
    document = BillingDocument(
        title="CaseOps Billing Invoice — GST Tax Invoice",
        document_number=invoice.invoice_number,
        issuer=DocumentIssuer(
            name=str(seller.get("legal_name") or "Orchestrum Technologies LLP"),
            detail_lines=tuple(issuer_lines),
        ),
        author=str(seller.get("legal_name") or "Orchestrum Technologies LLP"),
        watermark_text="PAID" if invoice.status == "paid" else "CaseOps",
        signatory=DocumentSignatory(
            for_name=str(seller.get("legal_name") or "Orchestrum Technologies LLP"),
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

    received = int(
        invoice.amount_received_minor or (invoice.amount_minor + invoice.tax_amount_minor)
    )
    order = (
        session.get(BillingPaymentOrder, invoice.payment_order_id)
        if invoice.payment_order_id
        else None
    )
    paid_timestamp = (
        format_ist_timestamp(order.paid_at)
        if order and order.paid_at
        else format_display_date(today)
    )

    verification = issue_verification(
        session,
        company_id=company.id,
        document_kind="saas_receipt",
        source_type=SOURCE_SAAS_INVOICE,
        source_id=invoice.id,
        matter_id=None,
        document_number=invoice.receipt_number,
        issued_on=today,
        issuer_name=str(seller.get("legal_name") or "CaseOps"),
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
        ("GST included", format_money_minor(invoice.tax_amount_minor, invoice.currency)),
        ("Amount received", format_money_minor(received, invoice.currency)),
        ("Amount in words", inr_amount_in_words(received)),
        ("Status", "Settled / Paid" if invoice.status == "paid" else "Partially Paid"),
    ]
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
            name=str(seller.get("legal_name") or "Orchestrum Technologies LLP"),
            detail_lines=tuple(issuer_lines),
        ),
        author=str(seller.get("legal_name") or "Orchestrum Technologies LLP"),
        watermark_text="PAID",
        signatory=DocumentSignatory(
            for_name=str(seller.get("legal_name") or "Orchestrum Technologies LLP"),
            note="Official payment acknowledgement issued electronically.",
        ),
        verification_url=verification.url,
    )
    rendered = render_billing_document(document, body)
    record_pdf_fingerprint(verification, rendered.sha256)
    return rendered


def dispatch_billing_email_best_effort(
    session: Session,
    *,
    invoice: BillingManualInvoice,
    company: Company,
    kind: Literal["invoice_pending", "payment_receipt"],
    to_email: str | None = None,
) -> tuple[bool, str | None]:
    """Email GST Invoice PDF (+ Pay Online link) or Payment Receipt PDF via SendGrid."""

    from caseops_api.services.saas_billing import ensure_billing_account

    settings = get_settings()
    account = ensure_billing_account(session, company)
    recipient_email = (to_email or account.billing_email or "").strip()
    if not recipient_email:
        return False, "no_billing_email"
    if not settings.sendgrid_api_key or not settings.sendgrid_sender_email:
        return False, "sendgrid_not_configured"
    if os.environ.get("PYTEST_CURRENT_TEST") and not os.environ.get(
        "CASEOPS_ALLOW_TEST_BILLING_EMAIL"
    ):
        return False, "pytest_email_suppressed"

    seller = get_active_seller_profile(session)
    total = invoice.amount_minor + invoice.tax_amount_minor
    app_billing_url = f"{str(settings.public_app_url).rstrip('/')}/app/admin/billing"
    attachments: list[dict[str, str]] = []
    try:
        inv_pdf = render_saas_tax_invoice_pdf(session, invoice=invoice, company=company)
        attachments.append(
            {
                "content": base64.b64encode(inv_pdf.body).decode("ascii"),
                "type": "application/pdf",
                "filename": f"{invoice.invoice_number}.pdf",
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
            subject = (
                f"Payment Receipt {invoice.receipt_number} & "
                f"GST Invoice {invoice.invoice_number} — CaseOps"
            )
            body_text = (
                f"Dear {account.billing_name or company.name},\n\n"
                f"Thank you for your payment of {paid_fmt} "
                f"towards CaseOps Tax Invoice {invoice.invoice_number}.\n\n"
                f"Receipt Number: {invoice.receipt_number}\n"
                f"Payment Mode: {invoice.payment_mode or 'Pine Labs Online'}\n"
                f"Reference / UTR: {ref_txt}\n"
                f"Seller: {seller.legal_name} (GSTIN: {seller.gstin})\n\n"
                "Both your GST Tax Invoice PDF and official Payment Receipt PDF "
                "are attached for your records and GST ITC / tax filings.\n"
                "You can also download all past invoices, receipts, and GSTR-2B "
                "summaries anytime at:\n"
                f"{app_billing_url}\n\n"
                f"Regards,\n{seller.legal_name} ({seller.trade_name} Billing)"
            )
        else:
            total_fmt = format_money_minor(total, invoice.currency)
            subject = (
                f"Pending GST Invoice {invoice.invoice_number} ({total_fmt}) "
                "— Pay Online | CaseOps"
            )
            pay_section = (
                "\nPay Online securely (UPI / Cards / NetBanking / Wallets):\n"
                f"{invoice.payment_link_url}\n"
                if invoice.payment_link_url
                else f"\nPay Online from your billing dashboard:\n{app_billing_url}\n"
            )
            body_text = (
                f"Dear {account.billing_name or company.name},\n\n"
                f"Your CaseOps GST Tax Invoice {invoice.invoice_number} for "
                f"{total_fmt} (including GST) is due"
                f"{f' on {format_display_date(invoice.due_on)}' if invoice.due_on else ''}.\n"
                f"{pay_section}\n"
                f"Seller: {seller.legal_name} (GSTIN: {seller.gstin})\n"
                "The GST Tax Invoice PDF is attached. Once paid, your official "
                "Payment Receipt PDF will be emailed automatically and available "
                "for download in CaseOps.\n\n"
                f"Regards,\n{seller.legal_name} ({seller.trade_name} Billing)"
            )

        ok, _msg_id, err = _send_via_sendgrid_with_attachments(
            to_email=recipient_email,
            recipient_name=account.billing_name or company.name,
            subject=subject,
            body_text=body_text,
            custom_args={"invoice_id": invoice.id, "kind": kind},
            attachments=attachments,
        )
        if ok:
            now = _now()
            if kind == "payment_receipt":
                invoice.receipt_emailed_at = now
                if invoice.invoice_emailed_at is None:
                    invoice.invoice_emailed_at = now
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

    from caseops_api.services.saas_billing import (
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
    total_due = (
        int(invoice.amount_minor)
        + int(invoice.tax_amount_minor)
        - int(invoice.amount_received_minor or 0)
        - int(invoice.tds_deducted_minor or 0)
    )
    if total_due <= 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Invoice {invoice.invoice_number} has no remaining balance due.",
        )

    now = _now()
    expires_at = invoice.payment_link_expires_at
    if expires_at is not None and expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)
    if (
        not force_new
        and invoice.payment_link_url
        and (expires_at is None or expires_at > now + timedelta(minutes=15))
    ):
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
            "payment_link_id": invoice.payment_link_id,
            "payment_link_url": invoice.payment_link_url,
            "expires_at": invoice.payment_link_expires_at,
            "amount_due_minor": total_due,
            "provider_disabled": False,
            "emailed": emailed,
            "email_error": email_error,
        }

    settings = get_settings()
    account = ensure_billing_account(session, company)
    readiness = provider_readiness()
    merchant_ref = _merchant_reference(company, f"inv-{invoice.invoice_number.lower()}")
    checkout = BillingCheckoutSession(
        company_id=company.id,
        billing_account_id=account.id,
        subscription_id=invoice.subscription_id,
        checkout_type="manual_invoice",
        status=BillingCheckoutStatus.CREATED,
        amount_minor=invoice.amount_minor,
        tax_amount_minor=invoice.tax_amount_minor,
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

    order = BillingPaymentOrder(
        company_id=company.id,
        checkout_session_id=checkout.id,
        subscription_id=invoice.subscription_id,
        invoice_id=invoice.id,
        provider="pine_labs_plural",
        merchant_reference=merchant_ref,
        status=BillingPaymentOrderStatus.CREATED,
        amount_minor=invoice.amount_minor,
        tax_amount_minor=invoice.tax_amount_minor,
        currency=invoice.currency,
        client_platform=platform,
    )
    session.add(order)
    session.flush()

    if readiness["provider_disabled"]:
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
            f"{base_app}/app/admin/billing?checkout={checkout.id}"
            f"&invoice={invoice.id}&provider=mock"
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
        session.add_all([checkout, order, invoice])
        emailed, email_error = (
            dispatch_billing_email_best_effort(
                session, invoice=invoice, company=company, kind="invoice_pending"
            )
            if send_email
            else (False, None)
        )
        _audit_invoice_link(
            session,
            invoice=invoice,
            context=context,
            platform_admin=platform_admin,
            link_id=link_id,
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
    customer_name = account.billing_name or company.name
    customer_email = account.billing_email
    customer_phone = account.billing_phone
    customer_gstin = account.gstin
    return_url = (
        checkout.success_url or f"{str(settings.public_app_url).rstrip('/')}/app/admin/billing"
    )
    webhook_url = f"{str(settings.public_app_url).rstrip('/')}/api/payments/pine-labs/webhook"
    expire_days = (
        max(1, min((checkout.expires_at - _now()).days or 1, 180))
        if checkout.expires_at
        else 30
    )
    session.commit()

    result = PineLabsGatewayClient().create_payment_link(
        merchant_order_id=merchant_ref,
        amount_minor=total_due,
        currency=invoice.currency,
        customer_name=customer_name,
        customer_email=customer_email,
        customer_phone=customer_phone,
        description=f"CaseOps GST Invoice {invoice.invoice_number}",
        return_url=return_url,
        webhook_url=webhook_url,
        expire_days=expire_days,
        gstin=customer_gstin,
    )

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
    company = session.get(Company, company.id)  # type: ignore[assignment]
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
    from caseops_api.services.saas_billing import ensure_billing_account

    seller = get_active_seller_profile(session)
    account = ensure_billing_account(session, company)
    buyer = buyer_snapshot_dict(company, account, seller=seller)

    query = select(BillingManualInvoice).where(
        BillingManualInvoice.company_id == company.id,
        BillingManualInvoice.status != "void",
    )
    all_rows = list(
        session.scalars(
            query.order_by(
                BillingManualInvoice.issued_on.desc(), BillingManualInvoice.created_at.desc()
            )
        )
    )
    available_fys = sorted(
        {row.financial_year or financial_year_for_date(row.issued_on) for row in all_rows},
        reverse=True,
    )
    selected_fy = (financial_year or "").strip().upper() or None
    rows = [
        row
        for row in all_rows
        if selected_fy is None
        or (row.financial_year or financial_year_for_date(row.issued_on)).upper() == selected_fy
    ]

    taxable_total = 0
    cgst_total = 0
    sgst_total = 0
    igst_total = 0
    tax_total = 0
    grand_total = 0
    paid_total = 0
    tds_total = 0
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
        taxable_total += int(row.amount_minor)
        cgst_total += cgst
        sgst_total += sgst
        igst_total += igst
        tax_total += int(row.tax_amount_minor)
        grand_total += total
        paid_total += int(row.amount_received_minor or 0)
        tds_total += int(row.tds_deducted_minor or 0)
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
                "issued_on": row.issued_on.isoformat(),
                "paid_on": row.paid_on.isoformat() if row.paid_on else None,
                "status": row.status,
                "sac_code": row.sac_code or seller.sac_code,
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
                "amount_received_minor": int(row.amount_received_minor or 0),
                "tds_deducted_minor": int(row.tds_deducted_minor or 0),
                "payment_mode": row.payment_mode,
                "payment_reference": row.payment_utr or row.payment_reference,
                "currency": row.currency,
            }
        )

    return {
        "financial_year": selected_fy or "ALL",
        "available_financial_years": available_fys,
        "seller": seller_snapshot_dict(seller),
        "buyer": buyer,
        "totals": {
            "invoice_count": len(rows),
            "paid_count": paid_count,
            "pending_count": pending_count,
            "taxable_total_minor": taxable_total,
            "cgst_total_minor": cgst_total,
            "sgst_total_minor": sgst_total,
            "igst_total_minor": igst_total,
            "tax_total_minor": tax_total,
            "grand_total_minor": grand_total,
            "amount_paid_minor": paid_total,
            "tds_total_minor": tds_total,
            "outstanding_minor": max(0, grand_total - paid_total - tds_total),
        },
        "invoices": serialized_rows,
    }


def tax_filing_summary_csv(
    session: Session,
    *,
    company: Company,
    financial_year: str | None = None,
) -> bytes:
    summary = build_tax_filing_summary(session, company=company, financial_year=financial_year)
    return csv_bytes(
        [
            "financial_year",
            "invoice_number",
            "receipt_number",
            "issued_on",
            "paid_on",
            "invoice_type",
            "status",
            "sac_code",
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
        (
            (
                row["financial_year"],
                row["invoice_number"],
                row["receipt_number"] or "",
                row["issued_on"],
                row["paid_on"] or "",
                row["invoice_type"],
                row["status"],
                row["sac_code"],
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
        ),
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

    from caseops_api.services.saas_billing import (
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
            f"{base_app}/app/admin/billing?checkout={checkout.id}&provider=mock"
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
    customer_name = account.billing_name or context.company.name
    customer_email = account.billing_email
    customer_phone = account.billing_phone
    customer_gstin = account.gstin
    customer_id = account.provider_customer_id
    return_url = (
        checkout.success_url or f"{str(settings.public_app_url).rstrip('/')}/app/admin/billing"
    )
    failure_url = checkout.cancel_url or return_url
    webhook_url = f"{str(settings.public_app_url).rstrip('/')}/api/payments/pine-labs/webhook"
    use_hosted_order = bool(settings.pine_labs_payment_order_path)
    wallet_desc = (
        f"CaseOps Wallet Load ({format_money_minor(amount_minor, 'INR')} + 18% GST)"
    )
    session.commit()

    gateway = PineLabsGatewayClient()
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
                "company_slug": context.company.slug,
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
            webhook_url=webhook_url,
            gstin=customer_gstin,
        )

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
        from caseops_api.services.saas_billing import ensure_billing_account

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
    base = _PURPOSE_LABELS.get(key) or purpose_or_feature.replace("_", " ").strip().title()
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
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=(
                "Insufficient prepaid wallet balance for this action. "
                "Please load money into your CaseOps wallet."
            ),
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
    session.flush()
    return entry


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


def maybe_notify_low_wallet_balance(
    session: Session,
    *,
    company_id: str,
    blocked_channel: str | None = None,
) -> int:
    """Queue a daily deduplicated in-app + email admin alert when wallet is low or empty."""

    from caseops_api.db.models import NotificationDeliveryChannel
    from caseops_api.services.notification_delivery import (
        enqueue_notification_delivery_intent,
        process_notification_delivery_intent,
    )

    account = session.scalar(
        select(BillingAccount).where(BillingAccount.company_id == company_id)
    )
    balance_minor = int(account.wallet_balance_minor or 0) if account is not None else 0
    threshold_minor = (
        int(account.low_balance_alert_minor or 25_000) if account is not None else 25_000
    )
    if blocked_channel is None and balance_minor >= threshold_minor:
        return 0
    company = session.get(Company, company_id)
    if company is None or not company.is_active:
        return 0
    admins = list(
        session.scalars(
            select(CompanyMembership)
            .options(selectinload(CompanyMembership.user))
            .where(
                CompanyMembership.company_id == company_id,
                CompanyMembership.is_active.is_(True),
                CompanyMembership.role.in_(("owner", "admin")),
            )
            .order_by(CompanyMembership.created_at.asc(), CompanyMembership.id.asc())
            .limit(10)
        ).all()
    )
    active_admins = [m for m in admins if m.user is not None and m.user.is_active]
    if not active_admins:
        return 0
    today_iso = company_today(company).isoformat()
    if blocked_channel:
        severity = "insufficient"
        event_type = "wallet_insufficient_balance"
        channel_label = (
            blocked_channel.upper() if blocked_channel == "sms" else blocked_channel.title()
        )
        title = f"Prepaid wallet balance insufficient for {channel_label} alerts"
        body = (
            f"Your prepaid wallet balance is {format_money_minor(balance_minor, 'INR')}. "
            f"{channel_label} alerts are paused until funds are loaded. "
            "Critical alerts will continue in-app."
        )
    else:
        severity = "low"
        event_type = "wallet_low_balance"
        title = "Prepaid wallet balance is low"
        body = (
            f"Your prepaid wallet balance ({format_money_minor(balance_minor, 'INR')}) is below "
            f"your alert threshold ({format_money_minor(threshold_minor, 'INR')}). "
            "Top up your wallet to keep AI credits and critical alerts uninterrupted."
        )
    source_id = f"wallet_balance:{company_id}:{today_iso}:{severity}"
    trigger_context = SessionContext(
        company=company,
        membership=active_admins[0],
        user=active_admins[0].user,
    )
    enqueued = 0
    for admin in active_admins:
        for ch in (
            NotificationDeliveryChannel.IN_APP.value,
            NotificationDeliveryChannel.EMAIL.value,
        ):
            intent = enqueue_notification_delivery_intent(
                session,
                context=trigger_context,
                recipient_membership=admin,
                channel=ch,
                event_type=event_type,
                source_type="billing_wallet",
                source_id=source_id,
                title=title,
                body=body,
                action_path="/app/admin/billing",
                critical=(severity == "insufficient"),
                confidentiality_mode="minimal",
            )
            if intent is not None:
                enqueued += 1
                if ch == NotificationDeliveryChannel.IN_APP.value:
                    process_notification_delivery_intent(
                        session,
                        intent_id=intent.id,
                        company_id=company_id,
                        context=trigger_context,
                    )
    return enqueued


def notify_billing_payment_failed(
    session: Session,
    *,
    order: BillingPaymentOrder,
    checkout: BillingCheckoutSession,
) -> int:
    """Queue a free in-app + email admin alert when a SaaS/wallet payment fails."""

    from caseops_api.db.models import NotificationDeliveryChannel
    from caseops_api.services.notification_delivery import (
        enqueue_notification_delivery_intent,
        process_notification_delivery_intent,
    )

    company = session.get(Company, order.company_id)
    if company is None or not company.is_active:
        return 0
    admins = list(
        session.scalars(
            select(CompanyMembership)
            .options(selectinload(CompanyMembership.user))
            .where(
                CompanyMembership.company_id == order.company_id,
                CompanyMembership.is_active.is_(True),
                CompanyMembership.role.in_(("owner", "admin")),
            )
            .order_by(CompanyMembership.created_at.asc(), CompanyMembership.id.asc())
            .limit(10)
        ).all()
    )
    active_admins = [m for m in admins if m.user is not None and m.user.is_active]
    if not active_admins:
        return 0
    amount_label = format_money_minor(
        int(checkout.total_amount_minor or order.amount_minor or 0),
        order.currency or "INR",
    )
    purpose = (
        "prepaid wallet top-up"
        if checkout.checkout_type == "wallet_topup"
        else "subscription payment"
    )
    title = f"Payment failed for {purpose}"
    body = (
        f"Your {purpose} of {amount_label} could not be completed. "
        "Open Billing to retry or update your payment method."
    )
    source_id = f"payment_failed:{order.id}"
    trigger_context = SessionContext(
        company=company,
        membership=active_admins[0],
        user=active_admins[0].user,
    )
    enqueued = 0
    for admin in active_admins:
        for ch in (
            NotificationDeliveryChannel.IN_APP.value,
            NotificationDeliveryChannel.EMAIL.value,
        ):
            intent = enqueue_notification_delivery_intent(
                session,
                context=trigger_context,
                recipient_membership=admin,
                channel=ch,
                event_type="billing_payment_failed",
                source_type="billing_wallet",
                source_id=source_id,
                title=title,
                body=body,
                action_path="/app/admin/billing",
                critical=True,
                confidentiality_mode="minimal",
            )
            if intent is not None:
                enqueued += 1
                if ch == NotificationDeliveryChannel.IN_APP.value:
                    process_notification_delivery_intent(
                        session,
                        intent_id=intent.id,
                        company_id=order.company_id,
                        context=trigger_context,
                    )
    return enqueued


def list_wallet_ledger(
    session: Session,
    *,
    company: Company,
    direction: str | None = None,
    category: str | None = None,
    search: str | None = None,
    limit: int = 100,
    offset: int = 0,
) -> dict[str, Any]:
    from caseops_api.services.saas_billing import ensure_billing_account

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
            .limit(min(max(1, limit), 500))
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

    return {
        "wallet_balance_minor": int(account.wallet_balance_minor or 0),
        "billing_mode": account.billing_mode,
        "low_balance_alert_minor": int(account.low_balance_alert_minor or 25000),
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


def wallet_ledger_csv(session: Session, *, company: Company) -> bytes:
    data = list_wallet_ledger(session, company=company, limit=500)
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
            "amount_inr",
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
                f"{row['amount_minor'] / 100:.2f}",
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
    client_platform: str | None = "web",
    success_url: str | None = None,
    cancel_url: str | None = None,
):
    """Start a Pine Labs UPI AutoPay recurring subscription mandate for a plan."""

    from caseops_api.services.saas_billing import (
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
    amount, tax, total = _calculate_amounts(price, 1)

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
        },
        created_by_membership_id=context.membership.id,
    )
    session.add(checkout)
    session.flush()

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

    if readiness["mock"]:
        mock_sub_id = f"mock-sub-{checkout.id[:12]}"
        mock_order_id = f"mock-mandate-{order.id[:12]}"
        checkout.status = BillingCheckoutStatus.PAYMENT_PENDING
        checkout.provider_order_id = mock_order_id
        checkout.provider_subscription_id = mock_sub_id
        base_app = str(settings.public_app_url).rstrip("/")
        checkout.provider_checkout_url = (
            f"{base_app}/app/admin/billing?checkout={checkout.id}&mandate=mock"
        )
        order.status = BillingPaymentOrderStatus.PENDING
        order.provider_order_id = mock_order_id
        order.provider_subscription_id = mock_sub_id
        order.payment_url = checkout.provider_checkout_url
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
    merchant_ref = order.merchant_reference
    customer_id = account.provider_customer_id
    customer_name = account.billing_name or context.company.name
    customer_email = account.billing_email or f"billing+{context.company.slug}@caseops.ai"
    customer_phone = account.billing_phone or "9999999999"
    plan_display = plan.display_name
    plan_code_val = plan.plan_code
    return_url = (
        checkout.success_url or f"{str(settings.public_app_url).rstrip('/')}/app/admin/billing"
    )
    failure_url = checkout.cancel_url or return_url
    session.commit()

    gateway = PineLabsGatewayClient()
    if not customer_id:
        cust_res = gateway.create_customer(
            merchant_customer_reference=f"co-{context.company.slug}"[:50],
            customer_name=customer_name,
            customer_email=customer_email,
            customer_phone=customer_phone,
        )
        customer_id = cust_res.customer_id

    plan_desc = f"Recurring {interval}ly subscription for CaseOps {plan_display} (incl. 18% GST)"
    plan_res = gateway.create_subscription_plan(
        merchant_plan_reference=f"co-plan-{plan_code_val}-{interval}-{total}"[:50],
        plan_name=f"CaseOps {plan_display} ({interval})",
        plan_description=plan_desc,
        frequency="Month" if interval == "month" else "Year",
        amount_minor=total,
        max_limit_amount_minor=max(total, total * 2),
        currency=price.currency,
    )
    sub_res = gateway.create_subscription(
        merchant_subscription_reference=merchant_ref,
        plan_id=plan_res.plan_id,
        customer_id=customer_id,
        callback_url=return_url,
        failure_callback_url=failure_url,
        allowed_payment_methods=["UPI"],
    )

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
    order.provider_subscription_id = sub_res.subscription_id
    order.provider_order_id = sub_res.order_id or sub_res.subscription_id
    order.payment_url = sub_res.redirect_url
    order.provider_payload_json = redact_provider_payload(sub_res.raw_payload)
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


def manage_upi_mandate(
    session: Session,
    *,
    context: SessionContext,
    action: Literal["pause", "resume", "cancel", "sync"],
    client_platform: str | None = "web",
):
    from caseops_api.services.saas_billing import (
        _subscription_record,
        ensure_grandfathered_subscription,
        provider_readiness,
    )

    if action != "sync":
        assert_checkout_platform_allowed(client_platform)

    subscription = ensure_grandfathered_subscription(session, context.company)
    if not subscription.provider_subscription_id and (
        not subscription.mandate_status or subscription.mandate_status == BillingMandateStatus.NONE
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No active UPI AutoPay mandate found on this subscription.",
        )

    readiness = provider_readiness()
    now = _now()
    if (
        readiness["mock"]
        or not subscription.provider_subscription_id
        or readiness["provider_disabled"]
    ):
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
        provider_sub_id = subscription.provider_subscription_id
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

    record_from_context(
        session,
        context,
        action=f"billing.mandate.{action}",
        target_type="billing_subscription",
        target_id=subscription.id,
        metadata={"mandate_status": subscription.mandate_status},
    )
    session.commit()
    return _subscription_record(subscription)


def handle_subscription_webhook_event(
    session: Session,
    *,
    event: BillingProviderEvent,
    payload: dict[str, Any],
    result: PineLabsPaymentStatusResult,
) -> bool:
    """Process unsolicited Pine Labs Subscription / UPI AutoPay lifecycle & debit webhooks."""

    from caseops_api.services.billing_entitlements import resolve_entitlements
    from caseops_api.services.saas_billing import (
        _create_or_update_profit_rollup,
        _period_end,
        grant_included_monthly_credits,
    )

    provider_sub_id = result.provider_subscription_id or event.provider_subscription_id
    if not provider_sub_id:
        return False

    subscription = session.scalar(
        select(BillingSubscription)
        .options(selectinload(BillingSubscription.plan_version))
        .where(BillingSubscription.provider_subscription_id == provider_sub_id)
    )
    checkout: BillingCheckoutSession | None = None
    if subscription is None:
        checkout = session.scalar(
            select(BillingCheckoutSession).where(
                BillingCheckoutSession.provider_subscription_id == provider_sub_id
            )
        )
        if checkout and checkout.subscription_id:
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

    if (
        event_name in {"subscription_activated", "subscription_charged", "subscription_completed"}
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

        # For recurring charges (or paid activations), create renewal order & GST invoice.
        gross_minor = int(result.amount_received_minor or 0)
        if gross_minor <= 0 and subscription.mandate_max_amount_minor:
            gross_minor = int(subscription.mandate_max_amount_minor)

        if event_name == "subscription_charged" and gross_minor > 0:
            provider_order_key = (
                result.provider_order_id
                or result.provider_payment_id
                or event.provider_event_id
                or f"subchg-{provider_sub_id}-{now.strftime('%Y%m%d%H%M%S')}"
            )
            existing_order = session.scalar(
                select(BillingPaymentOrder).where(
                    or_(
                        BillingPaymentOrder.provider_order_id == provider_order_key,
                        BillingPaymentOrder.merchant_reference
                        == f"autopay-{provider_order_key}"[:160],
                    )
                )
            )
            if existing_order is None:
                taxable_minor = round(gross_minor * 10_000 / (10_000 + DEFAULT_GST_RATE_BPS))
                tax_minor = gross_minor - taxable_minor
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

                subscription.status = BillingSubscriptionStatus.ACTIVE
                subscription.current_period_start = now
                subscription.current_period_end = _period_end(now, subscription.billing_interval)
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

    from caseops_api.services.saas_billing import ensure_billing_account

    account = ensure_billing_account(session, company)
    session.commit()
    return account


def export_wallet_ledger_csv_audited(session: Session, *, context: SessionContext) -> bytes:
    """Generate prepaid wallet passbook CSV and record the export audit inside the service layer."""

    content = wallet_ledger_csv(session, company=context.company)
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
) -> dict[str, Any]:
    """Resend a tenant's GST Tax Invoice (with Pay Link) or Payment Receipt email."""

    from caseops_api.services.saas_billing import _invoice_for_tenant

    invoice = _invoice_for_tenant(session, context=context, invoice_id=invoice_id)
    kind: Literal["invoice_pending", "payment_receipt"] = (
        "payment_receipt" if invoice.status == "paid" else "invoice_pending"
    )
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

    content = tax_filing_summary_csv(
        session,
        company=context.company,
        financial_year=financial_year,
    )
    record_from_context(
        session,
        context,
        action="billing.tax_summary.exported",
        target_type="billing_tax_summary",
        metadata={"financial_year": financial_year or "ALL"},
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

