"""CaseOps Vault & Bulk Diligence Review Matrix Engine (Phase 3 — GAP-06, GAP-07, GAP-08, GAP-09).

Implements:
- Tenant-scoped Vault CRUD with strict Matter Ethical Wall & access inheritance.
- Bulk multi-file & .zip archive ingestion with zip-bomb/path-traversal guards,
  SHA-256 deduplication per Vault, page-anchored extraction, and automatic classification.
- 15 built-in attorney-grade Diligence Review Table templates + custom column support.
- Full-Document Hierarchical Section Map-Reduce Extraction indexing 100% of every
  document (zero 30,000-character truncation ceiling) with verified verbatim quotes
  and exact page numbers.
- Grounded "Ask this Vault" Q&A with [Filename, Page N] citations.
- Styled openpyxl .xlsx Review Matrix workbook export with frozen panes, risk color
  fills, and a second "Citations & Verbatim Quotes" audit sheet.
"""

from __future__ import annotations

import hashlib
import io
import posixpath
import re
import zipfile
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from docx import Document as DocxDocument
from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from caseops_api.core.redaction import redact_provider_error
from caseops_api.db.models import (
    AuditResult,
    Company,
    Matter,
    MembershipRole,
    SharedClientSpace,
    Vault,
    VaultDocument,
    VaultExtractionCell,
    VaultReviewTable,
)
from caseops_api.schemas.vaults_and_knowledge import (
    ReviewColumnDefinition,
    ReviewTableTemplateListResponse,
    ReviewTableTemplateRecord,
    VaultAskRequest,
    VaultAskResponse,
    VaultCellUpdateRequest,
    VaultCitationItem,
    VaultCreateRequest,
    VaultDeleteResponse,
    VaultDetailResponse,
    VaultDocumentDetailResponse,
    VaultDocumentRecord,
    VaultExtractionCellRecord,
    VaultListResponse,
    VaultMatrixSummaryStats,
    VaultPageEntry,
    VaultRecord,
    VaultReviewTableCreateRequest,
    VaultReviewTableMatrixResponse,
    VaultReviewTableRecord,
    VaultUploadResponse,
    VaultUploadSkippedItem,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.matter_access import effective_matter_access_level
from caseops_api.services.ooxml_redline import (
    scan_bytes_for_viruses,
    validate_docx_archive_bytes,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today

# Zip & upload safety bounds
MAX_ZIP_ENTRIES = 250
MAX_SINGLE_FILE_BYTES = 25 * 1024 * 1024  # 25 MiB per file
MAX_TOTAL_ARCHIVE_UNPACKED_BYTES = 100 * 1024 * 1024  # 100 MiB per archive
MAX_ZIP_COMPRESSION_RATIO = 120.0
SUPPORTED_EXTENSIONS = frozenset({".pdf", ".docx", ".txt", ".md", ".csv"})
LOGICAL_CHARS_PER_PAGE = 3000
MAP_WINDOW_MAX_CHARS = 1800
MAP_WINDOW_OVERLAP_CHARS = 280

# Linear-time, ReDoS-safe regexes (anchored or bounded single-token patterns; zero leading \s*)
_PAGE_MARKER_RE = re.compile(r"^\[Page (\d{1,5})\]$", re.IGNORECASE)
_NUMBERED_HEADING_RE = re.compile(
    r"^(?:ARTICLE|CLAUSE|SECTION|SCHEDULE|ANNEXURE|EXHIBIT)?\s*\d{1,3}(?:\.\d{1,3}){0,3}\b"
)
_ROMAN_HEADING_RE = re.compile(r"^(?:ARTICLE|SECTION|CLAUSE|SCHEDULE)\s+[IVXLCDM]{1,8}\b")
_WORD_TOKEN_RE = re.compile(r"[A-Za-z0-9₹%]+")
_CURRENCY_SNIPPET_RE = re.compile(
    r"(?:INR|Rs\.?|₹|USD|EUR|GBP)\s*[0-9][0-9,.]{0,20}(?:\s*(?:Crore|Crores|Cr\.?|Lakh|Lakhs|Million|Billion))?",
    re.IGNORECASE,
)
_PERCENT_SNIPPET_RE = re.compile(
    r"\b\d{1,3}(?:\.\d{1,2})?\s*(?:%|(?:percent|per cent)\b)", re.IGNORECASE
)
_DURATION_SNIPPET_RE = re.compile(
    r"\b\d{1,4}\s*(?:days|day|months|month|years|year|hours|hour|business days)\b",
    re.IGNORECASE,
)
_ISO_OR_DMY_DATE_RE = re.compile(r"\b(?:\d{2}[-/]\d{2}[-/]\d{4}|\d{4}-\d{2}-\d{2})\b")

_STOPWORDS = frozenset(
    {
        "the",
        "and",
        "for",
        "with",
        "from",
        "that",
        "this",
        "into",
        "whether",
        "what",
        "when",
        "where",
        "which",
        "extract",
        "identify",
        "state",
        "specify",
        "under",
        "any",
        "all",
        "are",
        "was",
        "were",
        "has",
        "have",
        "had",
        "does",
        "shall",
        "will",
        "may",
        "can",
        "not",
        "its",
        "their",
        "agreement",
        "contract",
        "clause",
        "document",
        "party",
        "parties",
    }
)

# Domain synonym expansions for high-recall legal Map-Reduce retrieval across 150k+ char agreements
_CONCEPT_EXPANSIONS: dict[str, tuple[str, ...]] = {
    "change_of_control": (
        "change of control",
        "change in control",
        "controlling interest",
        "50% of the voting",
        "transfer of control",
        "deemed assignment",
        "merger or acquisition",
    ),
    "indemnity": (
        "indemnify",
        "indemnification",
        "indemnity cap",
        "aggregate liability",
        "maximum indemnity",
        "hold harmless",
        "indemnifying party",
    ),
    "basket": (
        "de minimis",
        "basket",
        "tipping basket",
        "deductible",
        "threshold amount",
        "aggregate claims exceed",
    ),
    "survival": (
        "survival",
        "survive closing",
        "survive termination",
        "fundamental warranties",
        "limitation period for claims",
        "months from the closing date",
    ),
    "governing_law": (
        "governing law",
        "governed by",
        "seat of arbitration",
        "arbitration",
        "jurisdiction",
        "venue",
        "siac",
        "mcia",
        "arbitration and conciliation act",
    ),
    "liability": (
        "limitation of liability",
        "aggregate liability",
        "liability cap",
        "consequential damages",
        "preceding twelve",
        "12 months",
        "uncapped",
        "unlimited liability",
    ),
    "termination": (
        "termination",
        "terminate for convenience",
        "cure period",
        "material breach",
        "notice of termination",
        "lock-in period",
    ),
    "dpdp": (
        "data fiduciary",
        "data processor",
        "personal data breach",
        "cert-in",
        "digital personal data protection",
        "cross-border",
        "sub-processor",
    ),
    "non_compete": (
        "non-compete",
        "non-competition",
        "non-solicitation",
        "restraint of trade",
        "section 27",
        "competing business",
    ),
    "rent": (
        "monthly rent",
        "license fee",
        "escalation",
        "security deposit",
        "interest-free refundable",
        "carpet area",
    ),
    "facility": (
        "facility amount",
        "principal amount",
        "interest rate",
        "mclr",
        "dscr",
        "financial covenants",
        "event of default",
        "cross-default",
        "hypothecation",
    ),
}


def _col(
    key: str,
    label: str,
    data_type: str,
    instructions: str,
    *,
    section_hints: list[str] | None = None,
    risk_keywords: list[str] | None = None,
    enum_options: list[str] | None = None,
) -> ReviewColumnDefinition:
    return ReviewColumnDefinition(
        key=key,
        label=label,
        data_type=data_type,  # type: ignore[arg-type]
        extraction_instructions=instructions,
        section_hints=section_hints,
        risk_trigger_keywords=risk_keywords,
        enum_options=enum_options,
    )


# ---------------------------------------------------------------------------
# 15 Expert Built-in Diligence Review Table Templates
# ---------------------------------------------------------------------------

BUILTIN_REVIEW_TEMPLATES: tuple[ReviewTableTemplateRecord, ...] = (
    ReviewTableTemplateRecord(
        template_key="ma_spa_sha_diligence",
        name="M&A Share Purchase / SHA Diligence",
        practice_type="ma_diligence",
        description=(
            "End-to-end M&A Share Purchase and Shareholders' Agreement risk matrix "
            "covering CoC, indemnity caps, baskets, survival, and arbitration."
        ),
        default_doc_classifications=["spa", "sha"],
        columns=[
            _col(
                "change_of_control",
                "Change of Control Consent",
                "boolean",
                (
                    "Extract whether Change of Control triggers prior written consent or "
                    "termination rights."
                ),
                section_hints=["change of control", "assignment", "transfer"],
                risk_keywords=[
                    "prior written consent",
                    "immediate termination",
                    "automatic termination",
                ],
            ),
            _col(
                "indemnity_cap",
                "Indemnity Cap",
                "currency",
                (
                    "Identify the aggregate monetary or percentage indemnity cap for general "
                    "warranty claims."
                ),
                section_hints=["indemnification", "indemnity", "limitation on indemnity"],
                risk_keywords=["uncapped", "unlimited", "100% of purchase price"],
            ),
            _col(
                "basket_de_minimis",
                "Basket & De Minimis",
                "text",
                (
                    "Extract De Minimis per-claim threshold and aggregate Basket (tipping vs "
                    "deductible)."
                ),
                section_hints=["de minimis", "basket", "threshold", "indemnification"],
                risk_keywords=["first rupee", "tipping basket", "no basket"],
            ),
            _col(
                "survival_period",
                "Warranty Survival Period",
                "text",
                (
                    "Extract general warranty, tax warranty, and fundamental title warranty "
                    "survival durations."
                ),
                section_hints=["survival", "limitation period", "time limits"],
                risk_keywords=["perpetual", "indefinite", "7 years", "84 months"],
            ),
            _col(
                "governing_law_seat",
                "Governing Law & Arbitration Seat",
                "text",
                (
                    "Extract governing law, arbitral institution (SIAC/MCIA/Ad-hoc), and "
                    "seat of arbitration."
                ),
                section_hints=["governing law", "dispute resolution", "arbitration"],
                risk_keywords=["foreign court", "sole arbitrator appointed by seller"],
            ),
            _col(
                "material_adverse_effect",
                "MAC / MAE Walk-Away Trigger",
                "text",
                (
                    "Extract Material Adverse Effect / Change definition, quantitative "
                    "thresholds, and carve-outs."
                ),
                section_hints=["material adverse", "conditions precedent", "termination"],
                risk_keywords=["sole discretion", "without carve-out"],
            ),
            _col(
                "non_compete_exclusivity",
                "Promoter Non-Compete & Non-Solicit",
                "text",
                (
                    "Extract promoter non-compete and non-solicit duration, territory, and "
                    "Section 27 goodwill exception."
                ),
                section_hints=["non-compete", "non-solicitation", "restrictive covenants"],
                risk_keywords=["5 years", "worldwide", "without goodwill"],
            ),
        ],
    ),
    ReviewTableTemplateRecord(
        template_key="commercial_lease_abstraction",
        name="Commercial Lease Abstraction",
        practice_type="real_estate",
        description=(
            "Indian commercial office lease & leave-and-license abstraction covering "
            "rent escalation, lock-in, deposit, and stamp duty."
        ),
        default_doc_classifications=["lease"],
        columns=[
            _col(
                "premises_carpet_area",
                "Premises & RERA Carpet Area",
                "text",
                (
                    "Extract demised premises address, floor/unit, and chargeable vs RERA "
                    "carpet area in sq. ft."
                ),
                section_hints=["demised premises", "schedule", "carpet area"],
            ),
            _col(
                "monthly_rent_escalation",
                "Monthly Rent & Escalation %",
                "currency",
                "Extract base monthly rent / license fee and periodic escalation percentage.",
                section_hints=["rent", "license fee", "escalation", "consideration"],
                risk_keywords=["20%", "compounded annually"],
            ),
            _col(
                "lock_in_period",
                "Lock-In Period",
                "text",
                (
                    "Extract tenant and landlord lock-in duration and unexpired lock-in rent "
                    "acceleration risk."
                ),
                section_hints=["lock-in", "term", "early termination"],
                risk_keywords=["entire unexpired lock-in", "forfeit security deposit"],
            ),
            _col(
                "security_deposit",
                "Interest-Free Security Deposit",
                "currency",
                (
                    "Extract refundable security deposit amount (months equivalent) and "
                    "refund grace period / penal interest."
                ),
                section_hints=["security deposit", "refundable deposit"],
            ),
            _col(
                "termination_notice",
                "Termination & Notice Window",
                "text",
                (
                    "Extract termination notice period after lock-in and force majeure rent "
                    "abatement rights."
                ),
                section_hints=["termination", "force majeure", "notice"],
                risk_keywords=["no abatement", "unilateral termination"],
            ),
            _col(
                "stamp_duty_registration",
                "Stamp Duty & Registration Bearer",
                "text",
                (
                    "Identify which party bears State Stamp Act duty and Section 17 "
                    "Registration Act charges."
                ),
                section_hints=["stamp duty", "registration", "costs"],
                risk_keywords=["100% borne by lessee", "unregistered"],
            ),
        ],
    ),
    ReviewTableTemplateRecord(
        template_key="credit_loan_facility",
        name="Credit / Loan Facility Review",
        practice_type="banking_finance",
        description=(
            "Rupee term loan, working capital, and facility agreement covenant, "
            "security, cross-default, and prepayment matrix."
        ),
        default_doc_classifications=["credit_facility"],
        columns=[
            _col(
                "facility_amount_tenor",
                "Facility Limit & Tenor",
                "currency",
                (
                    "Extract sanctioned facility principal amount, drawdown availability, "
                    "and repayment tenor."
                ),
                section_hints=["facility", "amount", "repayment", "tenor"],
            ),
            _col(
                "interest_rate_spread",
                "Interest Rate, Benchmark & Default Penal Charge",
                "text",
                (
                    "Extract benchmark rate (MCLR/Repo), spread bps, reset frequency, and "
                    "RBI-compliant penal charges."
                ),
                section_hints=["interest", "penal", "default interest"],
                risk_keywords=["compounded penal interest", "unilateral spread reset"],
            ),
            _col(
                "financial_covenants",
                "Financial Covenants (DSCR / Leverage)",
                "text",
                "Extract minimum DSCR, Debt-to-EBITDA, Net Worth, and testing dates.",
                section_hints=["financial covenants", "dscr", "ratios"],
            ),
            _col(
                "security_package",
                "Security & ROC Charge Filing",
                "text",
                (
                    "Extract pari-passu / exclusive hypothecation, mortgage, "
                    "personal/corporate guarantee, and CHG-1 timeline."
                ),
                section_hints=["security", "hypothecation", "guarantee", "charge"],
                risk_keywords=["personal guarantee of promoters", "pledge of 100% shares"],
            ),
            _col(
                "cross_default_threshold",
                "Cross-Default Threshold",
                "currency",
                (
                    "Extract cross-default monetary de minimis threshold across borrower and "
                    "group affiliates."
                ),
                section_hints=["events of default", "cross default", "cross-default"],
                risk_keywords=["zero threshold", "any indebtedness", "without cure"],
            ),
            _col(
                "prepayment_penalty",
                "Voluntary Prepayment Premium",
                "text",
                (
                    "Extract prepayment notice days and prepayment penalty / foreclosure fee "
                    "percentage."
                ),
                section_hints=["prepayment", "foreclosure", "early repayment"],
                risk_keywords=["4%", "prepayment prohibited"],
            ),
        ],
    ),
    ReviewTableTemplateRecord(
        template_key="saas_enterprise_msa",
        name="SaaS & Enterprise MSA",
        practice_type="technology_commercial",
        description=(
            "Enterprise software, cloud SaaS, and IT services MSA review covering "
            "liability caps, SLA credits, auto-renewal, and IP."
        ),
        default_doc_classifications=["msa"],
        columns=[
            _col(
                "liability_cap_multiple",
                "General & Super-Cap Liability",
                "text",
                (
                    "Extract general liability cap (e.g., 12m fees) and super-caps / "
                    "uncapped carve-outs."
                ),
                section_hints=["limitation of liability", "liability cap"],
                risk_keywords=["uncapped", "unlimited", "1 month fees"],
            ),
            _col(
                "auto_renewal_notice",
                "Auto-Renewal & Opt-Out Notice",
                "boolean",
                (
                    "Extract whether agreement auto-renews and required advance non-renewal "
                    "notice days."
                ),
                section_hints=["term", "renewal", "auto-renewal"],
                risk_keywords=["automatic renewal", "90 days prior", "price uplift"],
            ),
            _col(
                "sla_uptime_credits",
                "SLA Uptime % & Chronic Breach Exit",
                "text",
                (
                    "Extract monthly uptime commitment %, service credit cap, and chronic "
                    "SLA failure termination right."
                ),
                section_hints=["service level", "sla", "uptime", "availability"],
                risk_keywords=["sole and exclusive remedy", "no termination right"],
            ),
            _col(
                "ip_ownership",
                "Deliverables & Foreground IP Ownership",
                "text",
                (
                    "Extract ownership of custom deliverables, work-for-hire assignment, and "
                    "background IP license."
                ),
                section_hints=["intellectual property", "ownership", "proprietary rights"],
                risk_keywords=["vendor retains all deliverables", "revocable license"],
            ),
            _col(
                "termination_convenience",
                "Termination for Convenience & Refund",
                "text",
                (
                    "Extract customer termination for convenience notice and pro-rata "
                    "prepaid fee refund."
                ),
                section_hints=["termination", "effect of termination", "refund"],
                risk_keywords=["non-refundable", "no termination for convenience"],
            ),
        ],
    ),
    ReviewTableTemplateRecord(
        template_key="vendor_risk_dpdp_dpa",
        name="Vendor Risk & DPDP DPA",
        practice_type="privacy_cyber",
        description=(
            "Digital Personal Data Protection Act (DPDP) 2023 & CERT-In 6-hour "
            "incident readiness matrix for vendor DPAs."
        ),
        default_doc_classifications=["msa", "other"],
        columns=[
            _col(
                "dpdp_role_allocation",
                "Data Fiduciary vs Processor Role",
                "enum",
                "Classify party roles under the Digital Personal Data Protection Act, 2023.",
                enum_options=["Data Fiduciary", "Data Processor", "Joint Fiduciary", "Unspecified"],
                section_hints=["data protection", "dpdp", "definitions", "processor"],
            ),
            _col(
                "breach_notice_hours",
                "CERT-In / DPDP Breach Notice Window",
                "text",
                (
                    "Extract incident / personal data breach reporting SLA in hours (check "
                    "6-hour CERT-In compliance)."
                ),
                section_hints=["data breach", "security incident", "notification", "cert-in"],
                risk_keywords=["72 hours", "reasonable time", "without specific timeline"],
            ),
            _col(
                "cross_border_transfer",
                "Cross-Border Data Residency",
                "text",
                (
                    "Extract data localization commitments and restrictions under Section 16 "
                    "DPDP Act negative list."
                ),
                section_hints=["cross-border", "data transfer", "data residency", "hosting"],
                risk_keywords=["any jurisdiction worldwide", "unrestricted transfer"],
            ),
            _col(
                "sub_processor_consent",
                "Sub-Processor Approval Mechanism",
                "text",
                (
                    "Extract whether prior specific written consent or general authorization "
                    "applies to sub-processors."
                ),
                section_hints=["sub-processor", "subcontracting", "third-party processor"],
                risk_keywords=["general authorization without notice"],
            ),
            _col(
                "deletion_on_termination",
                "Erasure & Destruction Certificate",
                "boolean",
                (
                    "Extract obligation to purge personal data on termination/withdrawal of "
                    "consent under Section 8(7) DPDP."
                ),
                section_hints=["deletion", "return of data", "erasure", "retention"],
            ),
        ],
    ),
    ReviewTableTemplateRecord(
        template_key="executive_employment_non_compete",
        name="Executive Employment & Non-Compete",
        practice_type="employment",
        description=(
            "CXO and senior executive employment contracts audited against Indian "
            "Contract Act Section 27, Gratuity, and IP assignment."
        ),
        default_doc_classifications=["employment"],
        columns=[
            _col(
                "ctc_compensation",
                "Fixed CTC, Bonus & ESOP Grant",
                "currency",
                (
                    "Extract annual fixed CTC, performance variable bonus, clawback, and "
                    "ESOP vesting references."
                ),
                section_hints=["compensation", "remuneration", "salary", "esop"],
            ),
            _col(
                "notice_garden_leave",
                "Notice Period & Garden Leave",
                "text",
                (
                    "Extract resignation/termination notice period, pay-in-lieu option, and "
                    "paid garden leave."
                ),
                section_hints=["notice period", "termination", "garden leave"],
            ),
            _col(
                "section_27_non_compete",
                "Post-Termination Non-Compete (Sec. 27 Risk)",
                "risk_rating",
                (
                    "Assess post-employment non-compete enforceability risk under Section 27 "
                    "of the Indian Contract Act, 1872."
                ),
                section_hints=["non-compete", "restraint", "exclusivity"],
                risk_keywords=[
                    "post-termination non-compete",
                    "24 months after termination",
                    "shall not join competitor",
                ],
            ),
            _col(
                "non_solicitation_scope",
                "Employee & Client Non-Solicitation",
                "text",
                "Extract post-exit non-solicitation duration for employees and active clients.",
                section_hints=["non-solicitation", "non-poaching"],
            ),
            _col(
                "ip_moral_rights",
                "Invention Assignment & Sec. 19 Copyright",
                "boolean",
                (
                    "Verify perpetual worldwide IP assignment waiving Section 19(4) non-use "
                    "reversion and moral rights."
                ),
                section_hints=["intellectual property", "inventions", "copyright"],
            ),
        ],
    ),
    ReviewTableTemplateRecord(
        template_key="nda_triage",
        name="Mutual/One-Way NDA Triage",
        practice_type="corporate_commercial",
        description="High-velocity NDA screening for M&A data rooms and commercial partnerships.",
        default_doc_classifications=["nda"],
        columns=[
            _col(
                "mutuality",
                "Mutuality (Mutual vs One-Way)",
                "enum",
                (
                    "Determine whether confidentiality obligations bind both parties equally "
                    "or only one receiving party."
                ),
                enum_options=["Mutual", "One-Way (Discloser-Favorable)", "Asymmetric"],
                section_hints=["confidential information", "receiving party", "preamble"],
                risk_keywords=["one-way", "solely receiving party"],
            ),
            _col(
                "confidentiality_term",
                "Confidentiality Survival Years",
                "text",
                (
                    "Extract term of agreement and post-expiry confidentiality survival "
                    "duration (including trade secrets)."
                ),
                section_hints=["term", "duration", "survival"],
                risk_keywords=["1 year", "perpetual for all information"],
            ),
            _col(
                "residuals_clause",
                "Residuals Memory Carve-Out",
                "boolean",
                (
                    "Detect any 'residuals' clause allowing unaided memory use of "
                    "confidential information."
                ),
                section_hints=["residuals", "unaided memory", "exceptions"],
                risk_keywords=["unaided memory", "residual knowledge"],
            ),
            _col(
                "hidden_standstill_non_solicit",
                "Standstill / Non-Solicit Rider",
                "boolean",
                (
                    "Detect embedded employee non-solicit, customer non-circumvention, or "
                    "M&A standstill restrictions."
                ),
                section_hints=["non-solicitation", "standstill", "non-circumvention"],
                risk_keywords=["standstill", "shall not acquire shares", "non-circumvention"],
            ),
        ],
    ),
    ReviewTableTemplateRecord(
        template_key="ip_license_assignment",
        name="IP License & Assignment",
        practice_type="ip_technology",
        description=(
            "Patent, trademark, software, and copyright licensing & assignment audit "
            "including Indian Copyright Act Section 19(5)/(6) traps."
        ),
        default_doc_classifications=["ip_license"],
        columns=[
            _col(
                "grant_exclusivity",
                "License / Assignment Scope",
                "text",
                (
                    "Extract whether grant is outright assignment, exclusive license, sole "
                    "license, or non-exclusive license."
                ),
                section_hints=["grant", "assignment", "license"],
            ),
            _col(
                "sec19_term_territory",
                "Sec. 19(5)/(6) Term & Territory Compliance",
                "risk_rating",
                (
                    "Verify explicit duration and territory (absence defaults to 5 years and "
                    "India-only under Copyright Act Sec. 19(5)/(6))."
                ),
                section_hints=["territory", "term", "perpetual", "worldwide"],
                risk_keywords=["silent on territory", "silent on duration"],
            ),
            _col(
                "royalty_consideration",
                "Royalty / Lump-Sum & Withholding Tax",
                "currency",
                (
                    "Extract upfront fee, running royalty %, minimum guarantee, and TDS / "
                    "GST gross-up allocation."
                ),
                section_hints=["royalty", "consideration", "fees", "taxes"],
            ),
            _col(
                "ip_indemnity",
                "Third-Party IP Infringement Indemnity",
                "text",
                (
                    "Extract licensor IP infringement indemnity, cure remedies "
                    "(procure/modify/refund), and cap."
                ),
                section_hints=["indemnity", "infringement", "ip indemnity"],
                risk_keywords=["no ip indemnity", "as-is without warranty"],
            ),
        ],
    ),
    ReviewTableTemplateRecord(
        template_key="real_estate_title_encumbrance",
        name="Real Estate Title & Encumbrance",
        practice_type="real_estate",
        description=(
            "Title diligence matrix for land, industrial estates, and commercial "
            "acquisitions across survey chains, mortgages, and RERA."
        ),
        default_doc_classifications=["lease", "other"],
        columns=[
            _col(
                "survey_parcel_chain",
                "Survey / CTS No. & 30-Year Root of Title",
                "text",
                "Extract Survey/CTS/Khasra numbers, land area, and root title conveyance chain.",
                section_hints=["schedule of property", "title", "survey", "recitals"],
            ),
            _col(
                "encumbrances_charges",
                "Existing Mortgages, Liens & NOCs",
                "text",
                (
                    "Identify subsisting bank mortgages, equitable charges, SARFAESI "
                    "notices, or required lender NOCs."
                ),
                section_hints=["encumbrance", "mortgage", "charge", "lien"],
                risk_keywords=["subsisting mortgage", "pending release", "attachment order"],
            ),
            _col(
                "rera_zoning_status",
                "RERA Registration & Non-Agricultural Conversion",
                "text",
                (
                    "Extract RERA project registration number, NA conversion order, and "
                    "Occupancy Certificate status."
                ),
                section_hints=["rera", "occupancy certificate", "land use", "approvals"],
            ),
            _col(
                "litigation_lis_pendens",
                "Pending Title Litigation / Lis Pendens",
                "risk_rating",
                (
                    "Identify civil suits, revenue appeals, land acquisition notifications, "
                    "or tribal/forest restrictions."
                ),
                section_hints=["litigation", "disputes", "acquisition", "proceedings"],
                risk_keywords=["pending suit", "injunction", "land acquisition"],
            ),
        ],
    ),
    ReviewTableTemplateRecord(
        template_key="regulatory_inspection_audit",
        name="Regulatory Inspection Audit",
        practice_type="regulatory_compliance",
        description=(
            "RBI, SEBI, MCA, GST, and CCI inspection order, show-cause notice, and "
            "compliance remediation matrix."
        ),
        default_doc_classifications=["pleading", "other"],
        columns=[
            _col(
                "regulator_reference",
                "Regulator & Show-Cause / Circular Ref",
                "text",
                (
                    "Extract issuing regulator (RBI/SEBI/MCA/CCI/DPB), notice number, and "
                    "statutory sections invoked."
                ),
                section_hints=["show cause", "notice", "inspection", "circular"],
            ),
            _col(
                "alleged_violation",
                "Key Alleged Contravention",
                "text",
                (
                    "Summarize alleged statutory/circular non-compliance findings and "
                    "inspection period."
                ),
                section_hints=["findings", "observations", "contravention", "violation"],
            ),
            _col(
                "penalty_exposure",
                "Quantified Penalty / Disgorgement Exposure",
                "currency",
                (
                    "Extract proposed monetary penalty, compounding range, or license "
                    "suspension threat."
                ),
                section_hints=["penalty", "fine", "disgorgement", "direction"],
                risk_keywords=["suspension of registration", "debarment", "criminal prosecution"],
            ),
            _col(
                "reply_remediation_due",
                "Reply & Remediation Deadline",
                "date",
                "Extract response filing deadline or mandatory compliance remediation target date.",
                section_hints=["within", "deadline", "reply", "compliance date"],
            ),
        ],
    ),
    ReviewTableTemplateRecord(
        template_key="franchise_agreement",
        name="Franchise Agreement",
        practice_type="corporate_commercial",
        description=(
            "Retail, hospitality, and QSR franchise matrix auditing territorial "
            "exclusivity, royalties, supply tying, and Competition Act risks."
        ),
        default_doc_classifications=["msa", "other"],
        columns=[
            _col(
                "territory_exclusivity",
                "Territory & Exclusivity Radius",
                "text",
                (
                    "Extract designated territory, exclusivity radius, and "
                    "e-commerce/dark-store carve-outs."
                ),
                section_hints=["territory", "exclusivity", "appointment"],
            ),
            _col(
                "franchise_fee_royalty",
                "Upfront Franchise Fee, Royalty & Ad Fund",
                "currency",
                (
                    "Extract initial franchise fee, ongoing gross-sales royalty %, and "
                    "marketing fund contribution."
                ),
                section_hints=["franchise fee", "royalty", "marketing fund"],
            ),
            _col(
                "competition_tying_risk",
                "Mandatory Supply Tying & RPM (Competition Act)",
                "risk_rating",
                (
                    "Evaluate Section 3(4) Competition Act 2002 resale price maintenance and "
                    "exclusive procurement risk."
                ),
                section_hints=["approved suppliers", "pricing", "procurement"],
                risk_keywords=[
                    "minimum resale price",
                    "fixed resale price",
                    "solely from franchisor",
                ],
            ),
            _col(
                "post_term_debranding",
                "Post-Termination De-Branding & Step-In",
                "text",
                (
                    "Extract de-branding days, lease assignment / step-in option, and "
                    "liquidated damages."
                ),
                section_hints=["consequences of termination", "de-branding", "step-in"],
            ),
        ],
    ),
    ReviewTableTemplateRecord(
        template_key="distribution_supply",
        name="Distribution & Supply",
        practice_type="corporate_commercial",
        description="Manufacturing, FMCG, and pharma distribution & long-term supply matrix.",
        default_doc_classifications=["msa", "other"],
        columns=[
            _col(
                "appointment_model",
                "Appointment Basis (Exclusive vs Non-Exclusive)",
                "enum",
                (
                    "Identify whether distributor/supplier appointment is exclusive, sole, "
                    "or non-exclusive."
                ),
                enum_options=["Exclusive", "Sole", "Non-Exclusive"],
                section_hints=["appointment", "scope"],
            ),
            _col(
                "minimum_offtake",
                "Minimum Purchase / Take-or-Pay Commitment",
                "currency",
                (
                    "Extract annual/quarterly minimum purchase target and take-or-pay "
                    "shortfall consequences."
                ),
                section_hints=["minimum purchase", "take or pay", "targets", "forecast"],
                risk_keywords=["take-or-pay", "shortfall penalty", "automatic loss of exclusivity"],
            ),
            _col(
                "price_revision",
                "Price Revision & Raw Material Pass-Through",
                "text",
                (
                    "Extract pricing schedule, raw material indexation formula, and price "
                    "change notice window."
                ),
                section_hints=["price", "pricing", "revision", "payment"],
            ),
            _col(
                "product_recall_warranty",
                "Product Defect Warranty & Recall Indemnity",
                "text",
                (
                    "Extract shelf-life/defect warranty, statutory recall cost bearer, and "
                    "product liability cap."
                ),
                section_hints=["warranty", "recall", "product liability", "defects"],
            ),
        ],
    ),
    ReviewTableTemplateRecord(
        template_key="joint_venture_governance",
        name="Joint Venture Governance",
        practice_type="ma_diligence",
        description=(
            "JV governance matrix covering equity ratios, board seats, reserved veto "
            "matters, deadlock, and exit waterfalls."
        ),
        default_doc_classifications=["sha"],
        columns=[
            _col(
                "equity_split_funding",
                "Shareholding Split & Capital Call Dilution",
                "text",
                (
                    "Extract JV equity shareholding percentages, future funding obligations, "
                    "and default dilution formula."
                ),
                section_hints=["share capital", "shareholding", "funding", "capital call"],
                risk_keywords=["punitive dilution", "50% discount to fair market value"],
            ),
            _col(
                "board_quorum_casting",
                "Board Seats, Quorum & Chairman Casting Vote",
                "text",
                (
                    "Extract director nomination ratio, adjourned quorum waiver, and whether "
                    "Chairman holds a casting vote."
                ),
                section_hints=["board of directors", "quorum", "chairman", "meetings"],
                risk_keywords=["casting vote", "quorum without minority nominee"],
            ),
            _col(
                "reserved_affirmative_matters",
                "Affirmative Vote / Reserved Matters",
                "text",
                (
                    "Summarize key reserved matters requiring mutual shareholder/nominee "
                    "director affirmative consent."
                ),
                section_hints=["reserved matters", "affirmative vote", "veto"],
            ),
            _col(
                "deadlock_exit_mechanics",
                "Deadlock Resolution & Put/Call / Tag/Drag",
                "text",
                (
                    "Extract CEO escalation, Russian Roulette / Texas Shoot-Out, Put/Call "
                    "FEMA pricing floor/cap, and Tag/Drag."
                ),
                section_hints=[
                    "deadlock",
                    "transfer of shares",
                    "tag-along",
                    "drag-along",
                    "put option",
                ],
                risk_keywords=["assured return", "russian roulette", "drag without floor price"],
            ),
        ],
    ),
    ReviewTableTemplateRecord(
        template_key="construction_epc_contract",
        name="Construction / EPC Contract",
        practice_type="infrastructure_epc",
        description=(
            "FIDIC-aligned Indian EPC and turnkey construction matrix covering LDs, "
            "DLP, PBGs, and change-in-law."
        ),
        default_doc_classifications=["msa", "other"],
        columns=[
            _col(
                "contract_price_basis",
                "Contract Price & Lump-Sum vs BOQ Basis",
                "currency",
                (
                    "Extract total contract value and whether fixed lump-sum turnkey or "
                    "unit-rate re-measurable."
                ),
                section_hints=["contract price", "consideration", "scope of works"],
            ),
            _col(
                "delay_liquidated_damages",
                "Completion Date & Delay LDs Cap",
                "text",
                (
                    "Extract scheduled mechanical completion date, weekly delay LD %, and "
                    "aggregate LD cap %."
                ),
                section_hints=["liquidated damages", "delay damages", "time for completion"],
                risk_keywords=["uncapped liquidated damages", "exceeding 10%"],
            ),
            _col(
                "defect_liability_pbg",
                "Defect Liability Period & Unconditional PBG",
                "text",
                "Extract DLP months from Taking-Over Certificate and Performance Bank Guarantee %.",
                section_hints=["defect liability", "performance security", "bank guarantee"],
                risk_keywords=["unconditional on-demand invocation without notice"],
            ),
            _col(
                "change_in_law_fm",
                "Force Majeure & Change in Law Relief",
                "text",
                (
                    "Extract extension of time (EOT) and cost compensation for GST/statutory "
                    "Change in Law and Force Majeure."
                ),
                section_hints=["change in law", "force majeure", "variation"],
            ),
        ],
    ),
    ReviewTableTemplateRecord(
        template_key="litigation_discovery_exhibit_matrix",
        name="Litigation Discovery Exhibit Matrix",
        practice_type="litigation",
        description=(
            "Chronological exhibit intelligence matrix for commercial arbitration "
            "and High Court trial bundles."
        ),
        default_doc_classifications=["pleading", "other"],
        columns=[
            _col(
                "exhibit_date_parties",
                "Document Date & Author / Counterparties",
                "text",
                "Extract execution/correspondence date and authoring/recipient parties.",
                section_hints=["date", "between", "from", "subject"],
            ),
            _col(
                "key_factual_admission",
                "Core Factual Admission / Proposition",
                "text",
                (
                    "Extract decisive admission of debt, breach notice, performance "
                    "acknowledgment, or reservation of rights."
                ),
                section_hints=["acknowledge", "admit", "breach", "default", "demand"],
            ),
            _col(
                "privilege_admissibility",
                "Privilege & Sec. 63 BSA Admissibility Flag",
                "risk_rating",
                (
                    "Assess attorney-client privilege (Sec. 132 BSA), without-prejudice "
                    "shield, or electronic record certificate need."
                ),
                section_hints=["without prejudice", "privileged", "confidential", "electronic"],
                risk_keywords=["without prejudice", "privileged and confidential", "unstamped"],
            ),
            _col(
                "relief_limitation_impact",
                "Limitation Act Sec. 18 Acknowledgment Impact",
                "boolean",
                (
                    "Determine whether document constitutes written acknowledgment extending "
                    "limitation under Section 18."
                ),
                section_hints=[
                    "balance confirmation",
                    "outstanding",
                    "acknowledgment",
                    "limitation",
                ],
            ),
        ],
    ),
)

_TEMPLATE_BY_KEY: dict[str, ReviewTableTemplateRecord] = {
    tpl.template_key: tpl for tpl in BUILTIN_REVIEW_TEMPLATES
}


def list_review_table_templates() -> ReviewTableTemplateListResponse:
    return ReviewTableTemplateListResponse(templates=list(BUILTIN_REVIEW_TEMPLATES))


# ---------------------------------------------------------------------------
# Tenant & Matter Ethical Wall Access Guards
# ---------------------------------------------------------------------------


def _assert_vault_matter_access(
    session: Session,
    context: SessionContext,
    vault: Vault,
    *,
    require_write: bool = False,
) -> Matter | None:
    """Enforce Matter access & Ethical Wall inheritance whenever vault.linked_matter_id is set."""
    if vault.linked_matter_id is None:
        return None

    level = effective_matter_access_level(session, context, vault.linked_matter_id)
    if level is None:
        record_from_context(
            session,
            context,
            action="access_denied",
            target_type="vault",
            target_id=vault.id,
            matter_id=vault.linked_matter_id,
            result=AuditResult.DENIED,
            metadata={"reason": "linked_matter_access_or_ethical_wall"},
        )
        session.commit()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Vault not found.")

    if require_write and level == "view":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Read-only access on the linked matter prohibits modifying this Vault.",
        )

    return session.scalar(
        select(Matter).where(
            Matter.id == vault.linked_matter_id,
            Matter.company_id == context.company.id,
        )
    )


def _load_accessible_vault(
    session: Session,
    context: SessionContext,
    vault_id: str,
    *,
    require_write: bool = False,
) -> tuple[Vault, Matter | None]:
    vault = session.scalar(
        select(Vault).where(
            Vault.id == vault_id,
            Vault.company_id == context.company.id,
            Vault.status != "deleted",
        )
    )
    if vault is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Vault not found.")

    linked_matter = _assert_vault_matter_access(
        session, context, vault, require_write=require_write
    )
    return vault, linked_matter


def verify_vault_upload_access(
    session: Session,
    *,
    context: SessionContext,
    vault_id: str,
) -> Vault:
    """Verify the caller has write access to the target Vault before reading upload streams."""
    vault, _ = _load_accessible_vault(session, context, vault_id, require_write=True)
    return vault


def _serialize_vault(
    vault: Vault,
    linked_matter: Matter | None = None,
    *,
    can_delete: bool = False,
) -> VaultRecord:
    return VaultRecord(
        id=vault.id,
        company_id=vault.company_id,
        linked_matter_id=vault.linked_matter_id,
        linked_matter_title=linked_matter.title if linked_matter is not None else None,
        linked_matter_code=linked_matter.matter_code if linked_matter is not None else None,
        created_by_membership_id=vault.created_by_membership_id,
        name=vault.name,
        vault_code=vault.vault_code,
        practice_type=vault.practice_type,
        description=vault.description,
        status=vault.status,
        document_count=vault.document_count,
        is_shared_external=vault.is_shared_external,
        can_delete=can_delete,
        created_at=vault.created_at,
        updated_at=vault.updated_at,
    )


def _serialize_vault_doc(doc: VaultDocument) -> VaultDocumentRecord:
    return VaultDocumentRecord(
        id=doc.id,
        company_id=doc.company_id,
        vault_id=doc.vault_id,
        uploaded_by_membership_id=doc.uploaded_by_membership_id,
        folder_path=doc.folder_path,
        filename=doc.filename,
        content_type=doc.content_type,
        byte_size=doc.byte_size,
        content_sha256=doc.content_sha256,
        page_count=doc.page_count,
        char_count=doc.char_count,
        doc_classification=doc.doc_classification,
        processing_status=doc.processing_status,
        created_at=doc.created_at,
        updated_at=doc.updated_at,
    )


def _serialize_review_table(table: VaultReviewTable) -> VaultReviewTableRecord:
    cols = [ReviewColumnDefinition.model_validate(item) for item in (table.columns_json or [])]
    return VaultReviewTableRecord(
        id=table.id,
        company_id=table.company_id,
        vault_id=table.vault_id,
        created_by_membership_id=table.created_by_membership_id,
        name=table.name,
        template_key=table.template_key,
        columns=cols,
        last_run_status=table.last_run_status,
        last_run_at=table.last_run_at,
        created_at=table.created_at,
        updated_at=table.updated_at,
    )


def _serialize_cell(cell: VaultExtractionCell) -> VaultExtractionCellRecord:
    return VaultExtractionCellRecord(
        id=cell.id,
        company_id=cell.company_id,
        review_table_id=cell.review_table_id,
        vault_document_id=cell.vault_document_id,
        reviewed_by_membership_id=cell.reviewed_by_membership_id,
        column_key=cell.column_key,
        extracted_value=cell.extracted_value,
        normalized_value_json=cell.normalized_value_json,
        verbatim_quote=cell.verbatim_quote,
        page_number=cell.page_number,
        section_heading=cell.section_heading,
        confidence=cell.confidence,
        risk_level=cell.risk_level,
        review_status=cell.review_status,
        reviewer_note=cell.reviewer_note,
        created_at=cell.created_at,
        updated_at=cell.updated_at,
    )


# ---------------------------------------------------------------------------
# Vault CRUD
# ---------------------------------------------------------------------------


def list_vaults(session: Session, *, context: SessionContext) -> VaultListResponse:
    rows = list(
        session.scalars(
            select(Vault)
            .where(
                Vault.company_id == context.company.id,
                Vault.status != "deleted",
            )
            .order_by(Vault.updated_at.desc(), Vault.created_at.desc())
        )
    )
    visible_records: list[VaultRecord] = []
    for vault in rows:
        linked_matter: Matter | None = None
        if vault.linked_matter_id is not None:
            level = effective_matter_access_level(session, context, vault.linked_matter_id)
            if level is None:
                # Walled or restricted matter -> completely hidden from Vault listings
                continue
            linked_matter = session.scalar(
                select(Matter).where(
                    Matter.id == vault.linked_matter_id,
                    Matter.company_id == context.company.id,
                )
            )
        visible_records.append(
            _serialize_vault(vault, linked_matter, can_delete=can_delete_vault(context, vault))
        )
    return VaultListResponse(vaults=visible_records)


def _generate_unique_vault_code(
    session: Session, company_id: str, requested: str | None, name: str
) -> str:
    if requested and requested.strip():
        cleaned = re.sub(r"[^A-Za-z0-9_-]+", "-", requested.strip().upper()).strip("-")[:64]
        if cleaned:
            exists = session.scalar(
                select(Vault.id).where(Vault.company_id == company_id, Vault.vault_code == cleaned)
            )
            if exists is not None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Vault code '{cleaned}' already exists in this workspace.",
                )
            return cleaned

    prefix_tokens = [tok[:4].upper() for tok in _WORD_TOKEN_RE.findall(name)[:2] if tok]
    prefix = "-".join(prefix_tokens) if prefix_tokens else "VLT"
    for attempt in range(1, 50):
        candidate = (
            f"VLT-{prefix}-{uuid4().hex[:6].upper()}"
            if attempt > 1
            else f"VLT-{prefix}-{uuid4().hex[:4].upper()}"
        )
        exists = session.scalar(
            select(Vault.id).where(Vault.company_id == company_id, Vault.vault_code == candidate)
        )
        if exists is None:
            return candidate
    return f"VLT-{uuid4().hex[:10].upper()}"


def create_vault(
    session: Session,
    *,
    context: SessionContext,
    payload: VaultCreateRequest,
) -> VaultRecord:
    linked_matter: Matter | None = None
    if payload.linked_matter_id:
        level = effective_matter_access_level(session, context, payload.linked_matter_id)
        if level is None:
            record_from_context(
                session,
                context,
                action="access_denied",
                target_type="matter",
                target_id=payload.linked_matter_id,
                matter_id=payload.linked_matter_id,
                result=AuditResult.DENIED,
                metadata={"reason": "vault_create_on_walled_or_hidden_matter"},
            )
            session.commit()
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Linked matter not found."
            )
        if level == "view":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Read-only matter access cannot create a linked Vault.",
            )
        linked_matter = session.scalar(
            select(Matter).where(
                Matter.id == payload.linked_matter_id,
                Matter.company_id == context.company.id,
            )
        )

    # BUG-12 (2026-12-23): Serialize concurrent vault creations per tenant under a
    # company row lock and reject duplicate active (name + linked_matter_id) tuples
    # without breaking legacy historical duplicates already persisted in production.
    session.scalar(
        select(Company.id).where(Company.id == context.company.id).with_for_update()
    )
    cleaned_name = " ".join(payload.name.strip().split())
    norm_name = cleaned_name.lower()
    dup_stmt = select(Vault.id).where(
        Vault.company_id == context.company.id,
        Vault.status != "deleted",
        func.lower(func.trim(Vault.name)) == norm_name,
    )
    if linked_matter is not None:
        dup_stmt = dup_stmt.where(Vault.linked_matter_id == linked_matter.id)
    else:
        dup_stmt = dup_stmt.where(Vault.linked_matter_id.is_(None))
    if session.scalar(dup_stmt.limit(1)) is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "A Vault with this name already exists for the selected Matter. "
                "Please use a different Vault Name."
                if linked_matter is not None
                else (
                    "A Workspace Vault with this name already exists. "
                    "Please use a different Vault Name."
                )
            ),
        )

    code = _generate_unique_vault_code(
        session, context.company.id, payload.vault_code, cleaned_name
    )
    vault = Vault(
        company_id=context.company.id,
        linked_matter_id=linked_matter.id if linked_matter is not None else None,
        created_by_membership_id=context.membership.id,
        name=cleaned_name,
        vault_code=code,
        practice_type=payload.practice_type.strip() or "ma_diligence",
        description=payload.description.strip() if payload.description else None,
        status="active",
        document_count=0,
        is_shared_external=payload.is_shared_external,
    )
    session.add(vault)
    session.flush()
    record_from_context(
        session,
        context,
        action="vault.created",
        target_type="vault",
        target_id=vault.id,
        matter_id=vault.linked_matter_id,
        metadata={
            "vault_code": vault.vault_code,
            "practice_type": vault.practice_type,
            "has_linked_matter": vault.linked_matter_id is not None,
        },
    )
    session.commit()
    session.refresh(vault)
    return _serialize_vault(vault, linked_matter, can_delete=can_delete_vault(context, vault))


def can_delete_vault(context: SessionContext, vault: Vault) -> bool:
    """Return True iff caller is Owner, Admin, or the Partner who created the Vault (BUG-13)."""
    if context.membership.role in {MembershipRole.OWNER, MembershipRole.ADMIN}:
        return True
    if (
        context.membership.role == MembershipRole.PARTNER
        and vault.created_by_membership_id is not None
        and vault.created_by_membership_id == context.membership.id
    ):
        return True
    return False


def delete_vault(
    session: Session,
    *,
    context: SessionContext,
    vault_id: str,
) -> VaultDeleteResponse:
    """Soft-delete an unwanted or duplicate Vault while protecting its linked Matter (BUG-13)."""
    vault, _ = _load_accessible_vault(session, context, vault_id, require_write=True)
    if not can_delete_vault(context, vault):
        record_from_context(
            session,
            context,
            action="access_denied",
            target_type="vault",
            target_id=vault.id,
            matter_id=vault.linked_matter_id,
            result=AuditResult.DENIED,
            metadata={
                "reason": "vault_delete_requires_admin_owner_or_creator_partner",
                "actor_role": str(context.membership.role),
            },
        )
        session.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Only a Tenant Admin, Owner, or the Partner who created this Vault "
                "can delete it."
            ),
        )

    # Detach any Shared Client Spaces pointing to this vault (composite FK safety).
    linked_spaces = list(
        session.scalars(
            select(SharedClientSpace).where(
                SharedClientSpace.company_id == context.company.id,
                SharedClientSpace.vault_id == vault.id,
            )
        ).all()
    )
    for space in linked_spaces:
        space.vault_id = None
        session.add(space)

    vault.status = "deleted"
    vault.updated_at = datetime.now(UTC)
    session.add(vault)
    record_from_context(
        session,
        context,
        action="vault.deleted",
        target_type="vault",
        target_id=vault.id,
        matter_id=vault.linked_matter_id,
        metadata={
            "vault_code": vault.vault_code,
            "vault_name": vault.name,
            "linked_matter_id": vault.linked_matter_id,
            "detached_shared_space_count": len(linked_spaces),
            "retention_mode": "soft_delete",
        },
    )
    session.commit()
    return VaultDeleteResponse(
        vault_id=vault.id,
        vault_code=vault.vault_code,
        name=vault.name,
        deleted=True,
        linked_matter_preserved=True,
        detached_shared_space_count=len(linked_spaces),
        message=(
            f"Vault '{vault.name}' ({vault.vault_code}) has been deleted. "
            "Linked Matters and retained workspace documents were not affected."
        ),
    )


def get_vault_detail(
    session: Session,
    *,
    context: SessionContext,
    vault_id: str,
) -> VaultDetailResponse:
    vault, linked_matter = _load_accessible_vault(session, context, vault_id)
    docs = list(
        session.scalars(
            select(VaultDocument)
            .where(
                VaultDocument.vault_id == vault.id,
                VaultDocument.company_id == context.company.id,
            )
            .order_by(VaultDocument.folder_path.asc(), VaultDocument.filename.asc())
        )
    )
    tables = list(
        session.scalars(
            select(VaultReviewTable)
            .where(
                VaultReviewTable.vault_id == vault.id,
                VaultReviewTable.company_id == context.company.id,
            )
            .order_by(VaultReviewTable.created_at.desc())
        )
    )
    return VaultDetailResponse(
        vault=_serialize_vault(vault, linked_matter, can_delete=can_delete_vault(context, vault)),
        documents=[_serialize_vault_doc(d) for d in docs],
        review_tables=[_serialize_review_table(t) for t in tables],
    )


def get_vault_document_detail(
    session: Session,
    *,
    context: SessionContext,
    vault_id: str,
    doc_id: str,
) -> VaultDocumentDetailResponse:
    vault, _ = _load_accessible_vault(session, context, vault_id)
    doc = session.scalar(
        select(VaultDocument).where(
            VaultDocument.id == doc_id,
            VaultDocument.vault_id == vault.id,
            VaultDocument.company_id == context.company.id,
        )
    )
    if doc is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Vault document not found."
        )

    base = _serialize_vault_doc(doc)
    pages = [VaultPageEntry.model_validate(p) for p in (doc.pages_json or [])]
    return VaultDocumentDetailResponse(
        **base.model_dump(),
        extracted_text=doc.extracted_text,
        pages=pages,
    )


# ---------------------------------------------------------------------------
# Document Ingestion, Zip Unpacking, Page Extraction & Classification
# ---------------------------------------------------------------------------


def _detect_heading_lines(text: str) -> list[str]:
    headings: list[str] = []
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or len(line) > 130:
            continue
        if line.startswith("#"):
            headings.append(line.lstrip("#").strip())
            continue
        if _NUMBERED_HEADING_RE.match(line) or _ROMAN_HEADING_RE.match(line):
            headings.append(line)
            continue
        alpha_chars = [ch for ch in line if ch.isalpha()]
        if len(alpha_chars) >= 5 and all(ch.isupper() for ch in alpha_chars) and len(line) <= 90:
            headings.append(line)
    return headings[:15]


def _build_pages_from_page_texts(raw_pages: list[str]) -> tuple[str, list[dict[str, Any]]]:
    """Assemble full extracted_text with `[Page N]` markers and exact char offsets."""
    cleaned_pages = [p.strip() for p in raw_pages if p and p.strip()]
    if not cleaned_pages:
        cleaned_pages = ["[Empty Document]"]

    chunks: list[str] = []
    pages_json: list[dict[str, Any]] = []
    cursor = 0

    for idx, page_body in enumerate(cleaned_pages, start=1):
        marker = f"[Page {idx}]\n"
        block = f"{marker}{page_body}"
        if idx < len(cleaned_pages):
            block_with_sep = f"{block}\n\n"
        else:
            block_with_sep = block

        start_offset = cursor + len(marker)
        end_offset = start_offset + len(page_body)
        pages_json.append(
            {
                "page_number": idx,
                "text": page_body,
                "char_start": start_offset,
                "char_end": end_offset,
                "headings": _detect_heading_lines(page_body),
            }
        )
        chunks.append(block_with_sep)
        cursor += len(block_with_sep)

    return "".join(chunks), pages_json


def _paginate_plain_text(full_text: str) -> list[str]:
    """Split text by explicit form-feeds or `[Page N]` markers, or logical ~3,000-char pages."""
    normalized = full_text.replace("\r\n", "\n").replace("\r", "\n")
    if "\f" in normalized:
        ff_pages = [seg.strip() for seg in normalized.split("\f") if seg.strip()]
        if len(ff_pages) > 1:
            return ff_pages

    # Check explicit [Page N] lines
    explicit_pages: list[list[str]] = []
    saw_explicit = False
    current_lines: list[str] = []
    for raw_line in normalized.splitlines():
        stripped = raw_line.strip()
        if _PAGE_MARKER_RE.match(stripped):
            saw_explicit = True
            if current_lines:
                explicit_pages.append(current_lines)
                current_lines = []
            continue
        current_lines.append(raw_line)
    if saw_explicit:
        if current_lines:
            explicit_pages.append(current_lines)
        joined = ["\n".join(lines).strip() for lines in explicit_pages if "\n".join(lines).strip()]
        if joined:
            return joined

    # Logical pagination preserving paragraph breaks across long agreements (e.g., 120k+ char SPAs)
    paragraphs = [p for p in normalized.split("\n\n") if p.strip()]
    if not paragraphs:
        return [normalized.strip() or "[Empty Document]"]

    pages: list[str] = []
    buf: list[str] = []
    buf_chars = 0
    for para in paragraphs:
        if len(para) > LOGICAL_CHARS_PER_PAGE * 2:
            # Split single mega-paragraph cleanly on line/sentence boundaries
            start = 0
            while start < len(para):
                piece = para[start : start + LOGICAL_CHARS_PER_PAGE]
                if buf:
                    pages.append("\n\n".join(buf))
                    buf = []
                    buf_chars = 0
                pages.append(piece)
                start += LOGICAL_CHARS_PER_PAGE
            continue

        if buf and (buf_chars + len(para) + 2) > LOGICAL_CHARS_PER_PAGE:
            pages.append("\n\n".join(buf))
            buf = [para]
            buf_chars = len(para)
        else:
            buf.append(para)
            buf_chars += len(para) + 2

    if buf:
        pages.append("\n\n".join(buf))
    return pages


def _extract_pdf_pages(raw_bytes: bytes) -> list[str]:
    pages: list[str] = []
    try:
        import pypdfium2 as pdfium  # type: ignore[import-untyped]

        pdf = pdfium.PdfDocument(raw_bytes)
        try:
            for idx in range(len(pdf)):
                page = pdf[idx]
                textpage = page.get_textpage()
                txt = textpage.get_text_range() or ""
                pages.append(
                    txt.replace("\r\n", "\n").strip() or f"[Page {idx + 1} — scanned/no text layer]"
                )
        finally:
            pdf.close()
        if pages:
            return pages
    except Exception:
        pages = []

    try:
        from pdfminer.high_level import extract_pages
        from pdfminer.layout import LTTextContainer

        for idx, page_layout in enumerate(extract_pages(io.BytesIO(raw_bytes)), start=1):
            lines: list[str] = []
            for element in page_layout:
                if isinstance(element, LTTextContainer):
                    lines.append(element.get_text())
            joined = "".join(lines).strip()
            pages.append(joined or f"[Page {idx}]")
        if pages:
            return pages
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Unable to parse PDF document: {redact_provider_error(exc)}",
        ) from exc

    return ["[Empty PDF]"]


def _extract_docx_pages(raw_bytes: bytes) -> list[str]:
    validate_docx_archive_bytes(raw_bytes, filename="vault_document.docx", scan_malware=False)
    try:
        doc = DocxDocument(io.BytesIO(raw_bytes))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid .docx file: {redact_provider_error(exc)}",
        ) from exc

    w_ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    explicit_pages: list[list[str]] = [[]]
    saw_page_break = False

    for para in doc.paragraphs:
        for br in para._element.iter(f"{w_ns}br", f"{w_ns}lastRenderedPageBreak"):  # noqa: SLF001
            if br.tag == f"{w_ns}lastRenderedPageBreak" or br.get(f"{w_ns}type") == "page":
                saw_page_break = True
                if explicit_pages[-1]:
                    explicit_pages.append([])
        txt = para.text.strip()
        if txt:
            explicit_pages[-1].append(txt)

    for table in doc.tables:
        t_lines: list[str] = []
        for row in table.rows:
            cells = [c.text.strip().replace("\n", " ") for c in row.cells]
            if any(cells):
                t_lines.append(" | ".join(cells))
        if t_lines:
            explicit_pages[-1].append("\n".join(t_lines))

    if saw_page_break and len(explicit_pages) > 1:
        return ["\n\n".join(p) for p in explicit_pages if p]

    combined = "\n\n".join("\n\n".join(p) for p in explicit_pages if p)
    return _paginate_plain_text(combined)


def extract_document_pages_and_text(
    filename: str, raw_bytes: bytes
) -> tuple[str, list[dict[str, Any]], str]:
    ext = posixpath.splitext(filename.lower())[1]
    if ext == ".pdf":
        raw_pages = _extract_pdf_pages(raw_bytes)
        media_type = "application/pdf"
    elif ext == ".docx":
        raw_pages = _extract_docx_pages(raw_bytes)
        media_type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    elif ext in {".txt", ".md", ".csv"}:
        decoded = raw_bytes.decode("utf-8", errors="replace")
        raw_pages = _paginate_plain_text(decoded)
        media_type = (
            "text/csv" if ext == ".csv" else ("text/markdown" if ext == ".md" else "text/plain")
        )
    else:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Unsupported Vault file extension '{ext}'.",
        )

    extracted_text, pages_json = _build_pages_from_page_texts(raw_pages)
    return extracted_text, pages_json, media_type


def classify_vault_document(filename: str, extracted_text: str) -> str:
    """Classify document into canonical diligence taxonomy."""
    fname_lower = filename.lower()
    head_sample = extracted_text[:12000].lower()

    scores: dict[str, int] = {
        "spa": 0,
        "sha": 0,
        "msa": 0,
        "lease": 0,
        "credit_facility": 0,
        "nda": 0,
        "employment": 0,
        "ip_license": 0,
        "pleading": 0,
    }

    rules: tuple[tuple[str, tuple[str, ...], tuple[str, ...]], ...] = (
        (
            "spa",
            ("spa", "share_purchase", "share-purchase"),
            (
                "share purchase agreement",
                "sale shares",
                "purchase price",
                "closing date",
                "sellers and buyer",
            ),
        ),
        (
            "sha",
            ("sha", "shareholder", "jv"),
            (
                "shareholders' agreement",
                "shareholders agreement",
                "reserved matters",
                "tag-along",
                "drag-along",
                "affirmative vote",
            ),
        ),
        (
            "msa",
            ("msa", "saas", "service"),
            (
                "master services agreement",
                "statement of work",
                "service levels",
                "subscription fees",
                "uptime",
            ),
        ),
        (
            "lease",
            ("lease", "leave_and_license", "rental"),
            (
                "lease deed",
                "leave and license",
                "demised premises",
                "monthly rent",
                "lock-in period",
                "lessor",
                "lessee",
            ),
        ),
        (
            "credit_facility",
            ("loan", "credit", "facility", "hypothecation"),
            (
                "facility agreement",
                "term loan",
                "dscr",
                "mclr",
                "hypothecation",
                "events of default",
                "lender",
            ),
        ),
        (
            "nda",
            ("nda", "confidentiality", "non-disclosure"),
            (
                "non-disclosure agreement",
                "confidentiality agreement",
                "disclosing party",
                "receiving party",
            ),
        ),
        (
            "employment",
            ("employment", "offer", "executive"),
            (
                "employment agreement",
                "annual fixed ctc",
                "garden leave",
                "probation",
                "provident fund",
                "gratuity",
            ),
        ),
        (
            "ip_license",
            ("license", "ip_assignment", "patent", "royalty"),
            (
                "intellectual property license",
                "deed of assignment",
                "royalty",
                "licensed technology",
                "copyright act",
            ),
        ),
        (
            "pleading",
            ("petition", "plaint", "affidavit", "rejoinder", "exhibit"),
            (
                "hon'ble high court",
                "hon'ble supreme court",
                "petitioner",
                "respondent",
                "writ petition",
                "arbitral tribunal",
            ),
        ),
    )

    for doc_class, file_hints, body_hints in rules:
        for fh in file_hints:
            if fh in fname_lower:
                scores[doc_class] += 5
        for bh in body_hints:
            if bh in head_sample:
                scores[doc_class] += 3

    best_class, best_score = max(scores.items(), key=lambda kv: kv[1])
    return best_class if best_score >= 3 else "other"


def _sanitize_archive_member_path(member_name: str) -> tuple[str, str] | None:
    """Return `(folder_path, filename)` or `None` if member is a directory/OS artifact.
    Raises HTTPException(400) on any path traversal attempt (`..`, drive letters, absolute escape).
    """
    normalized = member_name.replace("\\", "/").strip()
    if not normalized or normalized.endswith("/"):
        return None

    parts = [seg for seg in normalized.split("/") if seg and seg != "."]
    if not parts:
        return None
    if any(seg == ".." or ":" in seg for seg in parts):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Archive contains unsafe relative path traversal.",
        )
    if parts[0] == "__MACOSX" or parts[-1].startswith("._") or parts[-1] == ".DS_Store":
        return None

    filename = parts[-1][:255]
    folder_segments = parts[:-1]
    folder_path = "/" + "/".join(folder_segments) if folder_segments else "/"
    return folder_path[:512], filename


def _unpack_zip_safely(
    archive_name: str,
    archive_bytes: bytes,
    base_folder: str,
) -> tuple[list[tuple[str, str, bytes]], list[VaultUploadSkippedItem]]:
    extracted_items: list[tuple[str, str, bytes]] = []
    rejected: list[VaultUploadSkippedItem] = []

    try:
        zf = zipfile.ZipFile(io.BytesIO(archive_bytes))
    except zipfile.BadZipFile as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Uploaded archive '{archive_name}' is not a valid .zip file.",
        ) from exc

    with zf:
        infos = zf.infolist()
        if len(infos) > MAX_ZIP_ENTRIES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"Archive '{archive_name}' exceeds {MAX_ZIP_ENTRIES} entry limit.",
            )

        total_unpacked = 0
        for info in infos:
            if info.is_dir():
                continue
            sanitized = _sanitize_archive_member_path(info.filename)
            if sanitized is None:
                continue
            rel_folder, fname = sanitized
            merged_folder = (
                posixpath.normpath(posixpath.join(base_folder or "/", rel_folder.lstrip("/")))
                if base_folder and base_folder != "/"
                else rel_folder
            )
            if not merged_folder.startswith("/"):
                merged_folder = "/" + merged_folder

            ext = posixpath.splitext(fname.lower())[1]
            if ext not in SUPPORTED_EXTENSIONS:
                rejected.append(
                    VaultUploadSkippedItem(
                        filename=fname,
                        folder_path=merged_folder,
                        reason=f"Unsupported file extension '{ext or 'none'}'",
                    )
                )
                continue

            if info.file_size > MAX_SINGLE_FILE_BYTES:
                raise HTTPException(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    detail=f"Archive member '{fname}' exceeds 25 MiB file limit.",
                )
            if info.file_size > 1024 * 1024:
                ratio = info.file_size / max(info.compress_size, 1)
                if ratio > MAX_ZIP_COMPRESSION_RATIO:
                    raise HTTPException(
                        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                        detail=(
                            f"Archive member '{fname}' rejected by "
                            "zip-bomb compression ratio guard."
                        ),
                    )

            chunks: list[bytes] = []
            member_bytes = 0
            with zf.open(info, "r") as stream:
                while True:
                    piece = stream.read(65536)
                    if not piece:
                        break
                    member_bytes += len(piece)
                    total_unpacked += len(piece)
                    if member_bytes > MAX_SINGLE_FILE_BYTES:
                        raise HTTPException(
                            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                            detail=(
                                f"Archive member '{fname}' exceeded 25 MiB during decompression."
                            ),
                        )
                    if total_unpacked > MAX_TOTAL_ARCHIVE_UNPACKED_BYTES:
                        raise HTTPException(
                            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                            detail=(
                                f"Archive '{archive_name}' exceeded 100 MiB total unpacked limit."
                            ),
                        )
                    chunks.append(piece)

            extracted_items.append((merged_folder, fname, b"".join(chunks)))

    return extracted_items, rejected


def ingest_vault_files(
    session: Session,
    *,
    context: SessionContext,
    vault_id: str,
    files: list[tuple[str, str | None, bytes]],
    folder_path: str = "/",
) -> VaultUploadResponse:
    """Ingest multiple uploaded documents and/or .zip archives into a Vault."""
    vault, _ = _load_accessible_vault(session, context, vault_id, require_write=True)

    clean_base_folder = "/" + "/".join(
        seg for seg in folder_path.replace("\\", "/").split("/") if seg and seg not in {".", ".."}
    )

    existing_sha_map: dict[str, str] = {
        row_sha: row_id
        for row_sha, row_id in session.execute(
            select(VaultDocument.content_sha256, VaultDocument.id).where(
                VaultDocument.vault_id == vault.id,
                VaultDocument.company_id == context.company.id,
            )
        ).all()
    }
    vault_id_value = vault.id
    linked_matter_id_value = vault.linked_matter_id
    company_id_value = context.company.id
    membership_id_value = context.membership.id
    checker = getattr(session, "has_read_only_unlocked_transaction", None)
    if callable(checker) and checker():
        session.rollback()

    candidate_entries: list[tuple[str, str, bytes]] = []
    rejected: list[VaultUploadSkippedItem] = []

    for raw_filename, _content_type, raw_bytes in files:
        safe_name = posixpath.basename(raw_filename.replace("\\", "/").strip()) or "document.txt"
        ext = posixpath.splitext(safe_name.lower())[1]
        if ext == ".zip":
            if raw_bytes:
                scan_bytes_for_viruses(raw_bytes, filename=safe_name)
            unpacked, zip_rejected = _unpack_zip_safely(safe_name, raw_bytes, clean_base_folder)
            candidate_entries.extend(unpacked)
            rejected.extend(zip_rejected)
        elif ext in SUPPORTED_EXTENSIONS:
            if len(raw_bytes) > MAX_SINGLE_FILE_BYTES:
                raise HTTPException(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    detail=f"File '{safe_name}' exceeds 25 MiB limit.",
                )
            candidate_entries.append((clean_base_folder, safe_name, raw_bytes))
        else:
            rejected.append(
                VaultUploadSkippedItem(
                    filename=safe_name,
                    folder_path=clean_base_folder,
                    reason=f"Unsupported file extension '{ext or 'none'}'",
                )
            )

    dedup_skipped: list[VaultUploadSkippedItem] = []
    staged_docs: list[tuple[str, str, str, int, str, str, list[dict[str, object]], str]] = []
    staged_digests: set[str] = set()

    for entry_folder, entry_filename, entry_bytes in candidate_entries:
        if not entry_bytes:
            rejected.append(
                VaultUploadSkippedItem(
                    filename=entry_filename,
                    folder_path=entry_folder,
                    reason="Empty 0-byte file",
                )
            )
            continue

        scan_bytes_for_viruses(entry_bytes, filename=entry_filename)

        digest = hashlib.sha256(entry_bytes).hexdigest()
        existing_id = existing_sha_map.get(digest)
        if existing_id is not None or digest in staged_digests:
            dedup_skipped.append(
                VaultUploadSkippedItem(
                    filename=entry_filename,
                    folder_path=entry_folder,
                    reason="Duplicate SHA-256 content already present in Vault",
                    existing_document_id=existing_id,
                )
            )
            continue

        extracted_text, pages_json, media_type = extract_document_pages_and_text(
            entry_filename, entry_bytes
        )
        doc_class = classify_vault_document(entry_filename, extracted_text)
        staged_digests.add(digest)
        staged_docs.append(
            (
                entry_folder,
                entry_filename,
                media_type,
                len(entry_bytes),
                digest,
                extracted_text,
                pages_json,
                doc_class,
            )
        )

    vault, _ = _load_accessible_vault(session, context, vault_id_value, require_write=True)
    uploaded_records: list[VaultDocumentRecord] = []
    for (
        entry_folder,
        entry_filename,
        media_type,
        byte_size,
        digest,
        extracted_text,
        pages_json,
        doc_class,
    ) in staged_docs:
        doc = VaultDocument(
            company_id=company_id_value,
            vault_id=vault.id,
            uploaded_by_membership_id=membership_id_value,
            folder_path=entry_folder[:512],
            filename=entry_filename[:255],
            content_type=media_type,
            byte_size=byte_size,
            content_sha256=digest,
            storage_object_key=f"vaults/{company_id_value}/{vault.id}/{digest[:16]}_{entry_filename}",
            page_count=len(pages_json),
            char_count=len(extracted_text),
            extracted_text=extracted_text,
            pages_json=pages_json,
            doc_classification=doc_class,
            processing_status="ready",
        )
        session.add(doc)
        session.flush()
        existing_sha_map[digest] = doc.id
        uploaded_records.append(_serialize_vault_doc(doc))

    vault.document_count = len(existing_sha_map)
    vault.updated_at = datetime.now(UTC)

    record_from_context(
        session,
        context,
        action="vault.documents_ingested",
        target_type="vault",
        target_id=vault.id,
        matter_id=linked_matter_id_value,
        metadata={
            "uploaded_count": len(uploaded_records),
            "deduplicated_count": len(dedup_skipped),
            "rejected_count": len(rejected),
            "total_vault_documents": vault.document_count,
        },
    )
    session.commit()

    return VaultUploadResponse(
        vault_id=vault.id,
        uploaded=uploaded_records,
        deduplicated_skipped=dedup_skipped,
        rejected=rejected,
        total_vault_documents=vault.document_count,
    )


# ---------------------------------------------------------------------------
# Full-Document Hierarchical Section Map-Reduce Extraction Engine (GAP-08 Fix)
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class _SectionWindow:
    window_index: int
    page_number: int
    section_heading: str
    char_start: int
    char_end: int
    text: str


def _build_full_document_windows(doc: VaultDocument) -> list[_SectionWindow]:
    """Partition 100% of a VaultDocument (from char 0 to EOF — NEVER truncating at 30k!)
    into page-anchored, heading-aware section windows.
    """
    full_text = doc.extracted_text or ""
    pages = doc.pages_json or [
        {
            "page_number": 1,
            "text": full_text,
            "char_start": 0,
            "char_end": len(full_text),
            "headings": _detect_heading_lines(full_text),
        }
    ]

    windows: list[_SectionWindow] = []
    current_heading = "Preamble / Definitions"
    win_idx = 0

    for page in pages:
        page_num = int(page.get("page_number", 1))
        page_text = str(page.get("text", ""))
        page_char_start = int(page.get("char_start", 0))
        if not page_text:
            continue

        # Split page into blocks by heading lines while keeping exact slices into page_text
        blocks: list[tuple[str, int, int]] = []
        lines = page_text.splitlines(keepends=True)
        line_offset = 0
        block_start = 0
        block_heading = current_heading

        for raw_line in lines:
            stripped = raw_line.strip()
            is_heading = False
            if stripped and len(stripped) <= 130:
                if (
                    stripped.startswith("#")
                    or _NUMBERED_HEADING_RE.match(stripped)
                    or _ROMAN_HEADING_RE.match(stripped)
                ):
                    is_heading = True
                else:
                    alpha = [c for c in stripped if c.isalpha()]
                    if len(alpha) >= 5 and all(c.isupper() for c in alpha) and len(stripped) <= 90:
                        is_heading = True

            if is_heading and line_offset > block_start:
                blocks.append((block_heading, block_start, line_offset))
                block_start = line_offset
                block_heading = stripped.lstrip("#").strip()[:240]
                current_heading = block_heading
            elif is_heading and line_offset == block_start:
                block_heading = stripped.lstrip("#").strip()[:240]
                current_heading = block_heading

            line_offset += len(raw_line)

        if line_offset > block_start:
            blocks.append((block_heading, block_start, line_offset))

        for heading, b_start, b_end in blocks:
            segment = page_text[b_start:b_end]
            if not segment.strip():
                continue

            if len(segment) <= MAP_WINDOW_MAX_CHARS:
                windows.append(
                    _SectionWindow(
                        window_index=win_idx,
                        page_number=page_num,
                        section_heading=heading,
                        char_start=page_char_start + b_start,
                        char_end=page_char_start + b_end,
                        text=segment,
                    )
                )
                win_idx += 1
            else:
                step = max(MAP_WINDOW_MAX_CHARS - MAP_WINDOW_OVERLAP_CHARS, 400)
                sub_pos = 0
                while sub_pos < len(segment):
                    sub_end = min(sub_pos + MAP_WINDOW_MAX_CHARS, len(segment))
                    sub_text = segment[sub_pos:sub_end]
                    if sub_text.strip():
                        windows.append(
                            _SectionWindow(
                                window_index=win_idx,
                                page_number=page_num,
                                section_heading=heading,
                                char_start=page_char_start + b_start + sub_pos,
                                char_end=page_char_start + b_start + sub_end,
                                text=sub_text,
                            )
                        )
                        win_idx += 1
                    if sub_end >= len(segment):
                        break
                    sub_pos += step

    return windows


def _build_column_search_profile(
    col: ReviewColumnDefinition,
) -> tuple[list[str], list[str]]:
    """Build `(phrases, significant_tokens)` for Map phase scoring."""
    phrases: list[str] = []
    if col.section_hints:
        phrases.extend(h.strip().lower() for h in col.section_hints if h.strip())

    combined_meta = f"{col.key.replace('_', ' ')} {col.label} {col.extraction_instructions}".lower()
    for concept_key, synonyms in _CONCEPT_EXPANSIONS.items():
        if concept_key.replace("_", " ") in combined_meta or any(
            s in combined_meta for s in synonyms[:2]
        ):
            phrases.extend(synonyms)

    label_phrase = col.label.strip().lower()
    if len(label_phrase) >= 4:
        phrases.append(label_phrase)

    key_phrase = col.key.replace("_", " ").strip().lower()
    if len(key_phrase) >= 4:
        phrases.append(key_phrase)

    dedup_phrases: list[str] = []
    seen_p: set[str] = set()
    for p in phrases:
        if p and p not in seen_p:
            seen_p.add(p)
            dedup_phrases.append(p)

    tokens: list[str] = []
    seen_t: set[str] = set()
    for raw_tok in _WORD_TOKEN_RE.findall(combined_meta):
        tok = raw_tok.lower()
        if len(tok) >= 3 and tok not in _STOPWORDS and tok not in seen_t:
            seen_t.add(tok)
            tokens.append(tok)

    return dedup_phrases, tokens


def _score_window_for_column(
    window: _SectionWindow,
    col: ReviewColumnDefinition,
    phrases: list[str],
    tokens: list[str],
) -> float:
    text_lower = window.text.lower()
    heading_lower = window.section_heading.lower()
    score = 0.0

    for phrase in phrases:
        if phrase in heading_lower:
            score += 7.5
        if phrase in text_lower:
            score += 5.5

    matched_tokens = 0
    for tok in tokens:
        if tok in heading_lower:
            score += 2.5
            matched_tokens += 1
        elif tok in text_lower:
            score += 1.4
            matched_tokens += 1

    if matched_tokens >= 3:
        score += 2.0

    if col.data_type == "currency":
        if _CURRENCY_SNIPPET_RE.search(window.text) or _PERCENT_SNIPPET_RE.search(window.text):
            score += 2.2
    elif col.data_type == "date":
        if _ISO_OR_DMY_DATE_RE.search(window.text) or _DURATION_SNIPPET_RE.search(window.text):
            score += 2.0
    elif col.data_type == "enum" and col.enum_options:
        for opt in col.enum_options:
            if opt.lower() in text_lower:
                score += 3.0

    if col.risk_trigger_keywords:
        for rk in col.risk_trigger_keywords:
            if rk.lower() in text_lower:
                score += 2.5

    return score


def _select_verified_verbatim_quote(
    full_doc_text: str,
    window: _SectionWindow,
    phrases: list[str],
    tokens: list[str],
) -> str:
    """Extract the highest-signal sentence/clause span and guarantee it is a
    100% exact verbatim substring of `full_doc_text`.
    """
    win_text = window.text
    best_line = ""
    best_line_score = -1.0

    # Score paragraph chunks (splitting on \n\n so heading + operative clause stay together)
    candidates: list[tuple[int, int]] = []
    para_cursor = 0
    for para in win_text.split("\n\n"):
        p_stripped = para.strip()
        if len(p_stripped) >= 25:
            start_in_para = para.find(p_stripped)
            c_start = para_cursor + start_in_para
            c_end = c_start + len(p_stripped)
            candidates.append((c_start, c_end))
            # Also add non-heading body lines inside multi-line blocks for pinpoint focus
            line_cursor = para_cursor
            for raw_ln in para.split("\n"):
                ln_s = raw_ln.strip()
                alpha = [ch for ch in ln_s if ch.isalpha()]
                is_pure_caps_heading = (
                    len(ln_s) < 90 and len(alpha) >= 4 and all(ch.isupper() for ch in alpha)
                )
                if len(ln_s) >= 45 and not is_pure_caps_heading:
                    ln_off = raw_ln.find(ln_s)
                    candidates.append((line_cursor + ln_off, line_cursor + ln_off + len(ln_s)))
                line_cursor += len(raw_ln) + 1
        para_cursor += len(para) + 2

    if not candidates and win_text.strip():
        s_txt = win_text.strip()
        s_idx = win_text.find(s_txt)
        candidates.append((s_idx, s_idx + min(len(s_txt), 420)))

    best_span = candidates[0] if candidates else (0, min(len(win_text), 300))
    for c_start, c_end in candidates:
        snippet = win_text[c_start:c_end]
        low = snippet.lower()
        sc = 0.0
        for p in phrases:
            if p in low:
                sc += 5.0
        for t in tokens:
            if t in low:
                sc += 1.5
        if _CURRENCY_SNIPPET_RE.search(snippet) or _PERCENT_SNIPPET_RE.search(snippet):
            sc += 3.0
        if "." in snippet and len(snippet) >= 60:
            sc += 2.0
        if sc > best_line_score:
            best_line_score = sc
            best_span = (c_start, c_end)
            best_line = snippet

    # Clip cleanly on word boundary up to 460 chars while remaining an exact slice
    span_start, span_end = best_span
    if (span_end - span_start) > 460:
        clipped_end = span_start + 460
        space_pos = win_text.rfind(" ", span_start + 200, clipped_end)
        if space_pos > span_start:
            span_end = space_pos
        else:
            span_end = clipped_end

    quote = win_text[span_start:span_end].strip()
    if not quote:
        quote = best_line[:400].strip()

    # Final hard invariant check: quote MUST be an exact substring of full_doc_text
    if quote and quote in full_doc_text:
        return quote

    # Fallback direct slice from full_doc_text at window coordinates
    direct_slice = full_doc_text[
        window.char_start : min(window.char_end, window.char_start + 360)
    ].strip()
    return direct_slice


def _assess_risk_level(
    col: ReviewColumnDefinition,
    quote: str,
    window_text: str,
) -> str:
    combined = f"{quote} {window_text}".lower()

    critical_signals = (
        "uncapped indemnity",
        "unlimited liability",
        "unlimited indemnity",
        "automatic termination upon change of control",
        "sole discretion without notice",
        "compounded penal interest",
        "post-termination non-compete for 5 years",
    )
    for sig in critical_signals:
        if sig in combined:
            return "critical"

    if col.risk_trigger_keywords:
        hits = sum(1 for kw in col.risk_trigger_keywords if kw.lower() in combined)
        if hits >= 2:
            return "high"
        if hits == 1:
            return "high" if col.data_type == "risk_rating" else "medium"

    high_signals = (
        "uncapped",
        "unlimited",
        "prior written consent",
        "immediate termination",
        "without cure",
        "tipping basket",
        "first rupee",
        "sole and exclusive remedy",
        "casting vote",
        "russian roulette",
        "assured return",
        "unregistered",
        "72 hours",
    )
    if any(sig in combined for sig in high_signals):
        return "high"

    medium_signals = (
        "subject to",
        "automatic renewal",
        "auto-renew",
        "non-refundable",
        "lock-in",
        "liquidated damages",
        "cross-default",
    )
    if any(sig in combined for sig in medium_signals):
        return "medium"

    return "low"


def _synthesize_typed_value(
    col: ReviewColumnDefinition,
    quote: str,
    window: _SectionWindow,
    risk_level: str,
) -> tuple[str, dict[str, Any]]:
    """Reduce phase: synthesize concise attorney-ready value + normalized JSON."""
    low = quote.lower()
    win_low = window.text.lower()
    compact_quote = " ".join(quote.split())
    short_summary = compact_quote[:220] + ("..." if len(compact_quote) > 220 else "")

    if col.data_type == "boolean":
        affirmative_signals = (
            "prior written consent",
            "requires consent",
            "shall obtain",
            "automatically renew",
            "auto-renew",
            "shall purge",
            "shall delete",
            "assigns all",
            "hereby assigns",
            "acknowledges",
            "triggers termination",
            "right to terminate",
            "unaided memory",
            "standstill",
        )
        negative_signals = (
            "shall not require consent",
            "without prior consent",
            "does not auto-renew",
            "no automatic renewal",
            "expressly excluded",
            "no residuals",
        )
        if any(ns in low or ns in win_low for ns in negative_signals):
            bool_val = False
        elif any(aff in low or aff in win_low for aff in affirmative_signals):
            bool_val = True
        else:
            bool_val = "not " not in low and "no " not in low

        prefix = "Yes" if bool_val else "No"
        return f"{prefix} — {short_summary}", {"boolean": bool_val, "risk_level": risk_level}

    if col.data_type == "currency":
        currencies = _CURRENCY_SNIPPET_RE.findall(quote) or _CURRENCY_SNIPPET_RE.findall(
            window.text
        )
        percents = _PERCENT_SNIPPET_RE.findall(quote) or _PERCENT_SNIPPET_RE.findall(window.text)
        parts: list[str] = []
        if currencies:
            parts.append(currencies[0].strip())
        if percents:
            parts.append(f"({percents[0].strip()})" if parts else percents[0].strip())
        if parts:
            extracted = f"{' '.join(parts)} — {short_summary}"
        else:
            extracted = short_summary
        return extracted[:360], {
            "currency_mentions": [c.strip() for c in currencies[:3]],
            "percentage_mentions": [p.strip() for p in percents[:3]],
        }

    if col.data_type == "date":
        dates = _ISO_OR_DMY_DATE_RE.findall(quote) or _ISO_OR_DMY_DATE_RE.findall(window.text)
        durations = _DURATION_SNIPPET_RE.findall(quote) or _DURATION_SNIPPET_RE.findall(window.text)
        lead = dates[0] if dates else (durations[0] if durations else "")
        if lead and re.match(r"^\d{4}-\d{2}-\d{2}$", lead):
            yyyy, mm, dd = lead.split("-")
            lead = f"{dd}-{mm}-{yyyy}"
        extracted = f"{lead} — {short_summary}" if lead else short_summary
        return extracted[:320], {"dates": dates[:3], "durations": durations[:3]}

    if col.data_type == "enum" and col.enum_options:
        chosen = col.enum_options[-1]
        for opt in col.enum_options:
            opt_low = opt.lower().split("(")[0].strip()
            if opt_low and (opt_low in low or opt_low in win_low):
                chosen = opt
                break
        return f"{chosen} — {short_summary}"[:320], {"selected_option": chosen}

    if col.data_type == "risk_rating":
        label_map = {
            "critical": "Critical Risk",
            "high": "High Risk",
            "medium": "Medium Risk",
            "low": "Low Risk",
        }
        r_label = label_map.get(risk_level, "Medium Risk")
        return f"{r_label} — {short_summary}"[:360], {"rating": r_label, "risk_level": risk_level}

    # Default text data_type: surface key durations/percentages/locations cleanly
    durations = _DURATION_SNIPPET_RE.findall(quote)
    percents = _PERCENT_SNIPPET_RE.findall(quote)
    highlights = [h.strip() for h in (*percents[:1], *durations[:1]) if h.strip()]
    if highlights:
        return f"[{' / '.join(highlights)}] {short_summary}"[:380], {"highlights": highlights}
    return short_summary, {"heading": window.section_heading}


def _extract_column_for_document(
    doc: VaultDocument,
    windows: list[_SectionWindow],
    col: ReviewColumnDefinition,
) -> dict[str, Any]:
    """Run Map-Reduce across 100% of `windows` for one `(document, column)` cell."""
    if not windows or not (doc.extracted_text or "").strip():
        return {
            "extracted_value": "Not found in document",
            "normalized_value_json": {"found": False},
            "verbatim_quote": None,
            "page_number": None,
            "section_heading": None,
            "confidence": 0,
            "risk_level": "low",
        }

    phrases, tokens = _build_column_search_profile(col)

    # MAP phase: score every window across the entire document (0 .. N chars)
    scored: list[tuple[float, _SectionWindow]] = []
    for win in windows:
        sc = _score_window_for_column(win, col, phrases, tokens)
        if sc > 0:
            scored.append((sc, win))

    if not scored:
        return {
            "extracted_value": "No explicit clause detected",
            "normalized_value_json": {"found": False},
            "verbatim_quote": None,
            "page_number": None,
            "section_heading": None,
            "confidence": 20,
            "risk_level": "medium",
        }

    scored.sort(key=lambda item: (-item[0], item[1].window_index))
    top_score, winning_window = scored[0]

    # REDUCE phase: extract verified verbatim quote + typed value + risk + confidence
    quote = _select_verified_verbatim_quote(doc.extracted_text, winning_window, phrases, tokens)
    risk_level = _assess_risk_level(col, quote, winning_window.text)
    extracted_value, normalized_json = _synthesize_typed_value(
        col, quote, winning_window, risk_level
    )
    normalized_json["found"] = True
    normalized_json["window_char_start"] = winning_window.char_start

    confidence = min(98, max(58, int(55 + min(top_score, 22.0) * 1.95)))
    return {
        "extracted_value": extracted_value,
        "normalized_value_json": normalized_json,
        "verbatim_quote": quote,
        "page_number": winning_window.page_number,
        "section_heading": winning_window.section_heading[:255]
        if winning_window.section_heading
        else None,
        "confidence": confidence,
        "risk_level": risk_level,
    }


# ---------------------------------------------------------------------------
# Review Table Creation, Matrix Execution, Cell Review & Excel Export
# ---------------------------------------------------------------------------


def _resolve_review_columns(payload: VaultReviewTableCreateRequest) -> list[ReviewColumnDefinition]:
    columns: list[ReviewColumnDefinition] = []
    seen_keys: set[str] = set()

    if payload.template_key:
        tpl = _TEMPLATE_BY_KEY.get(payload.template_key)
        if tpl is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Unknown review table template '{payload.template_key}'.",
            )
        for col in tpl.columns:
            columns.append(col)
            seen_keys.add(col.key)

    if payload.custom_columns:
        for col in payload.custom_columns:
            norm_key = (
                re.sub(r"[^a-z0-9_]+", "_", col.key.strip().lower()).strip("_")[:80] or "custom_col"
            )
            if norm_key in seen_keys:
                norm_key = f"{norm_key}_{len(seen_keys) + 1}"[:80]
            seen_keys.add(norm_key)
            columns.append(col.model_copy(update={"key": norm_key}))

    if not columns:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Provide either a valid template_key or at least one custom column.",
        )
    return columns


def create_vault_review_table(
    session: Session,
    *,
    context: SessionContext,
    vault_id: str,
    payload: VaultReviewTableCreateRequest,
) -> VaultReviewTableMatrixResponse:
    vault, _ = _load_accessible_vault(session, context, vault_id, require_write=True)
    columns = _resolve_review_columns(payload)

    table = VaultReviewTable(
        company_id=context.company.id,
        vault_id=vault.id,
        created_by_membership_id=context.membership.id,
        name=payload.name.strip(),
        template_key=payload.template_key,
        columns_json=[c.model_dump() for c in columns],
        last_run_status="idle",
    )
    session.add(table)
    session.flush()

    record_from_context(
        session,
        context,
        action="vault.review_table_created",
        target_type="vault_review_table",
        target_id=table.id,
        matter_id=vault.linked_matter_id,
        metadata={
            "vault_id": vault.id,
            "template_key": table.template_key,
            "column_count": len(columns),
        },
    )
    session.commit()

    if payload.auto_run:
        return run_vault_review_table_extraction(
            session,
            context=context,
            vault_id=vault.id,
            table_id=table.id,
        )

    return get_vault_review_table_matrix(
        session,
        context=context,
        vault_id=vault.id,
        table_id=table.id,
    )


def _compute_matrix_summary(
    docs: list[VaultDocument],
    cells: list[VaultExtractionCell],
    col_count: int,
) -> VaultMatrixSummaryStats:
    total_expected = len(docs) * col_count
    approved = sum(1 for c in cells if c.review_status == "approved")
    flagged = sum(1 for c in cells if c.review_status == "flagged")
    pending = sum(1 for c in cells if c.review_status == "pending")
    high_risk = sum(1 for c in cells if c.risk_level in {"high", "critical"})
    total_chars = sum(d.char_count for d in docs)
    return VaultMatrixSummaryStats(
        total_cells=max(total_expected, len(cells)),
        populated_cells=len(cells),
        approved_cells=approved,
        flagged_cells=flagged,
        pending_cells=pending,
        high_risk_cells=high_risk,
        total_char_indexed=total_chars,
    )


def get_vault_review_table_matrix(
    session: Session,
    *,
    context: SessionContext,
    vault_id: str,
    table_id: str,
) -> VaultReviewTableMatrixResponse:
    vault, _ = _load_accessible_vault(session, context, vault_id)
    table = session.scalar(
        select(VaultReviewTable).where(
            VaultReviewTable.id == table_id,
            VaultReviewTable.vault_id == vault.id,
            VaultReviewTable.company_id == context.company.id,
        )
    )
    if table is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Review table not found.")

    docs = list(
        session.scalars(
            select(VaultDocument)
            .where(
                VaultDocument.vault_id == vault.id,
                VaultDocument.company_id == context.company.id,
            )
            .order_by(VaultDocument.folder_path.asc(), VaultDocument.filename.asc())
        )
    )
    cells = list(
        session.scalars(
            select(VaultExtractionCell).where(
                VaultExtractionCell.review_table_id == table.id,
                VaultExtractionCell.company_id == context.company.id,
            )
        )
    )
    table_rec = _serialize_review_table(table)
    return VaultReviewTableMatrixResponse(
        table=table_rec,
        documents=[_serialize_vault_doc(d) for d in docs],
        cells=[_serialize_cell(c) for c in cells],
        summary_stats=_compute_matrix_summary(docs, cells, len(table_rec.columns)),
    )


def run_vault_review_table_extraction(
    session: Session,
    *,
    context: SessionContext,
    vault_id: str,
    table_id: str,
) -> VaultReviewTableMatrixResponse:
    """Execute full-document hierarchical section Map-Reduce extraction
    across all Vault documents."""
    vault, _ = _load_accessible_vault(session, context, vault_id, require_write=True)
    table = session.scalar(
        select(VaultReviewTable).where(
            VaultReviewTable.id == table_id,
            VaultReviewTable.vault_id == vault.id,
            VaultReviewTable.company_id == context.company.id,
        )
    )
    if table is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Review table not found.")

    columns = [ReviewColumnDefinition.model_validate(c) for c in (table.columns_json or [])]
    docs = list(
        session.scalars(
            select(VaultDocument)
            .where(
                VaultDocument.vault_id == vault.id,
                VaultDocument.company_id == context.company.id,
            )
            .order_by(VaultDocument.folder_path.asc(), VaultDocument.filename.asc())
        )
    )

    existing_cells: dict[tuple[str, str], VaultExtractionCell] = {
        (c.vault_document_id, c.column_key): c
        for c in session.scalars(
            select(VaultExtractionCell).where(
                VaultExtractionCell.review_table_id == table.id,
                VaultExtractionCell.company_id == context.company.id,
            )
        )
    }

    for doc in docs:
        # Build 100% full-document section windows once per document (even 150k+ chars!)
        windows = _build_full_document_windows(doc)
        for col in columns:
            existing = existing_cells.get((doc.id, col.key))
            # Preserve human lawyer sign-off if a cell was already explicitly approved
            if existing is not None and existing.review_status == "approved":
                continue

            extracted = _extract_column_for_document(doc, windows, col)
            if existing is None:
                cell = VaultExtractionCell(
                    company_id=context.company.id,
                    review_table_id=table.id,
                    vault_document_id=doc.id,
                    column_key=col.key,
                    extracted_value=extracted["extracted_value"],
                    normalized_value_json=extracted["normalized_value_json"],
                    verbatim_quote=extracted["verbatim_quote"],
                    page_number=extracted["page_number"],
                    section_heading=extracted["section_heading"],
                    confidence=extracted["confidence"],
                    risk_level=extracted["risk_level"],
                    review_status="pending",
                )
                session.add(cell)
                existing_cells[(doc.id, col.key)] = cell
            else:
                existing.extracted_value = extracted["extracted_value"]
                existing.normalized_value_json = extracted["normalized_value_json"]
                existing.verbatim_quote = extracted["verbatim_quote"]
                existing.page_number = extracted["page_number"]
                existing.section_heading = extracted["section_heading"]
                existing.confidence = extracted["confidence"]
                existing.risk_level = extracted["risk_level"]
                existing.updated_at = datetime.now(UTC)

    table.last_run_status = "completed"
    table.last_run_at = datetime.now(UTC)
    table.updated_at = datetime.now(UTC)
    session.flush()

    record_from_context(
        session,
        context,
        action="vault.review_table_extracted",
        target_type="vault_review_table",
        target_id=table.id,
        matter_id=vault.linked_matter_id,
        metadata={
            "vault_id": vault.id,
            "document_count": len(docs),
            "column_count": len(columns),
            "cell_count": len(existing_cells),
        },
    )
    session.commit()
    return get_vault_review_table_matrix(
        session,
        context=context,
        vault_id=vault.id,
        table_id=table.id,
    )


def update_vault_extraction_cell(
    session: Session,
    *,
    context: SessionContext,
    vault_id: str,
    cell_id: str,
    payload: VaultCellUpdateRequest,
) -> VaultExtractionCellRecord:
    vault, _ = _load_accessible_vault(session, context, vault_id, require_write=True)
    cell = session.scalar(
        select(VaultExtractionCell)
        .join(
            VaultReviewTable,
            (VaultReviewTable.id == VaultExtractionCell.review_table_id)
            & (VaultReviewTable.company_id == VaultExtractionCell.company_id),
        )
        .where(
            VaultExtractionCell.id == cell_id,
            VaultExtractionCell.company_id == context.company.id,
            VaultReviewTable.vault_id == vault.id,
        )
    )
    if cell is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Extraction cell not found."
        )

    cell.review_status = payload.review_status
    cell.reviewer_note = payload.reviewer_note.strip() if payload.reviewer_note else None
    if payload.extracted_value is not None:
        cell.extracted_value = payload.extracted_value.strip()
    cell.reviewed_by_membership_id = context.membership.id
    cell.updated_at = datetime.now(UTC)

    record_from_context(
        session,
        context,
        action="vault.cell_reviewed",
        target_type="vault_extraction_cell",
        target_id=cell.id,
        matter_id=vault.linked_matter_id,
        metadata={
            "vault_id": vault.id,
            "review_status": cell.review_status,
            "column_key": cell.column_key,
        },
    )
    session.commit()
    session.refresh(cell)
    return _serialize_cell(cell)


# ---------------------------------------------------------------------------
# Grounded "Ask this Vault" Q&A Across All Vault Documents
# ---------------------------------------------------------------------------


def ask_vault(
    session: Session,
    *,
    context: SessionContext,
    vault_id: str,
    payload: VaultAskRequest,
) -> VaultAskResponse:
    vault, _ = _load_accessible_vault(session, context, vault_id)

    stmt = select(VaultDocument).where(
        VaultDocument.vault_id == vault.id,
        VaultDocument.company_id == context.company.id,
    )
    if payload.document_ids:
        stmt = stmt.where(VaultDocument.id.in_(payload.document_ids))
    docs = list(session.scalars(stmt.order_by(VaultDocument.filename.asc())))

    if not docs:
        return VaultAskResponse(
            vault_id=vault.id,
            question=payload.question,
            answer="This Vault currently contains no documents to search.",
            citations=[],
            searched_document_count=0,
            total_chars_scanned=0,
        )

    q_lower = payload.question.lower()
    q_tokens = [
        tok.lower()
        for tok in _WORD_TOKEN_RE.findall(q_lower)
        if len(tok) >= 3 and tok.lower() not in _STOPWORDS
    ]
    q_phrases: list[str] = []
    for concept_key, synonyms in _CONCEPT_EXPANSIONS.items():
        if concept_key.replace("_", " ") in q_lower or any(s in q_lower for s in synonyms[:3]):
            q_phrases.extend(synonyms)

    scored_passages: list[tuple[float, VaultDocument, _SectionWindow]] = []
    total_chars_scanned = 0

    for doc in docs:
        total_chars_scanned += doc.char_count
        windows = _build_full_document_windows(doc)
        for win in windows:
            w_low = win.text.lower()
            h_low = win.section_heading.lower()
            sc = 0.0
            for ph in q_phrases:
                if ph in h_low:
                    sc += 6.0
                if ph in w_low:
                    sc += 4.5
            for tok in q_tokens:
                if tok in h_low:
                    sc += 2.5
                if tok in w_low:
                    sc += 1.5
            if sc > 0:
                scored_passages.append((sc, doc, win))

    scored_passages.sort(key=lambda item: (-item[0], item[1].filename, item[2].page_number))

    citations: list[VaultCitationItem] = []
    seen_doc_pages: set[tuple[str, int]] = set()
    for sc, doc, win in scored_passages:
        key = (doc.id, win.page_number)
        if key in seen_doc_pages:
            continue
        seen_doc_pages.add(key)
        quote = _select_verified_verbatim_quote(doc.extracted_text, win, q_phrases, q_tokens)
        tag = f"[{doc.filename}, Page {win.page_number}]"
        citations.append(
            VaultCitationItem(
                document_id=doc.id,
                filename=doc.filename,
                folder_path=doc.folder_path,
                page_number=win.page_number,
                section_heading=win.section_heading,
                citation_tag=tag,
                verbatim_quote=quote,
                relevance_score=round(sc, 2),
            )
        )
        if len(citations) >= 6:
            break

    if not citations:
        answer = (
            f"Across {len(docs)} Vault document(s) ({total_chars_scanned:,} characters scanned), "
            "no matching passage directly addressed this query."
        )
    else:
        bullet_lines = [
            f'• {c.citation_tag} ({c.section_heading or "Clause"}): "{c.verbatim_quote}"'
            for c in citations
        ]
        answer = (
            f"Grounded synthesis across {len(docs)} Vault document(s) "
            f"({total_chars_scanned:,} characters indexed):\n\n" + "\n".join(bullet_lines)
        )

    return VaultAskResponse(
        vault_id=vault.id,
        question=payload.question,
        answer=answer,
        citations=citations,
        searched_document_count=len(docs),
        total_chars_scanned=total_chars_scanned,
    )


# ---------------------------------------------------------------------------
# Styled openpyxl .xlsx Review Matrix Workbook Export
# ---------------------------------------------------------------------------


def _safe_excel_val(raw_val: Any) -> Any:
    """Neutralize spreadsheet formula injection (CWE-1236) in exported Excel text cells."""
    if not isinstance(raw_val, str) or not raw_val:
        return raw_val
    if raw_val[0] in ("=", "+", "-", "@", "\t", "\r") or raw_val.lstrip()[0:1] in (
        "=",
        "+",
        "-",
        "@",
    ):
        return f"'{raw_val}"
    return raw_val


def export_review_table_xlsx(
    session: Session,
    *,
    context: SessionContext,
    vault_id: str,
    table_id: str,
) -> tuple[bytes, str]:
    """Generate a styled 2-sheet openpyxl .xlsx Review Matrix + Citations Audit Ledger."""
    import openpyxl
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    matrix = get_vault_review_table_matrix(
        session,
        context=context,
        vault_id=vault_id,
        table_id=table_id,
    )
    vault, _ = _load_accessible_vault(session, context, vault_id)
    today_dmy = company_today(context.company).strftime("%d-%m-%Y")

    wb = openpyxl.Workbook()
    ws_matrix = wb.active
    assert ws_matrix is not None
    ws_matrix.title = "Review Matrix"

    # Visual styling tokens
    navy_fill = PatternFill(fill_type="solid", start_color="1E293B", end_color="1E293B")
    sub_fill = PatternFill(fill_type="solid", start_color="F1F5F9", end_color="F1F5F9")
    risk_fills: dict[str, PatternFill] = {
        "critical": PatternFill(fill_type="solid", start_color="FECDD3", end_color="FECDD3"),
        "high": PatternFill(fill_type="solid", start_color="FEE2E2", end_color="FEE2E2"),
        "medium": PatternFill(fill_type="solid", start_color="FEF3C7", end_color="FEF3C7"),
        "low": PatternFill(fill_type="solid", start_color="DCFCE7", end_color="DCFCE7"),
    }
    header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
    title_font = Font(name="Calibri", size=14, bold=True, color="0F172A")
    meta_font = Font(name="Calibri", size=10, italic=True, color="475569")
    body_font = Font(name="Calibri", size=10, color="0F172A")
    thin_side = Side(style="thin", color="CBD5E1")
    grid_border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)

    # Banner rows
    ws_matrix.cell(
        row=1, column=1, value=f"CaseOps Vault Diligence Matrix — {vault.name} ({vault.vault_code})"
    ).font = title_font
    ws_matrix.cell(
        row=2,
        column=1,
        value=(
            f"Table: {matrix.table.name} | Template: {matrix.table.template_key or 'custom'} | "
            f"Exported: {today_dmy} | Documents: {len(matrix.documents)} | "
            f"Indexed Characters: {matrix.summary_stats.total_char_indexed:,}"
        ),
    ).font = meta_font
    ws_matrix.cell(row=2, column=1).fill = sub_fill

    # Header row (Row 4)
    fixed_headers = ["Document Filename", "Folder Path", "Classification"]
    all_headers = [*fixed_headers, *(col.label for col in matrix.table.columns)]
    for col_idx, header_text in enumerate(all_headers, start=1):
        c = ws_matrix.cell(row=4, column=col_idx, value=_safe_excel_val(header_text))
        if isinstance(c.value, str):
            c.data_type = "s"
        c.font = header_font
        c.fill = navy_fill
        c.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
        c.border = grid_border

    ws_matrix.row_dimensions[4].height = 30
    ws_matrix.freeze_panes = "D5"

    cell_lookup: dict[tuple[str, str], VaultExtractionCellRecord] = {
        (c.vault_document_id, c.column_key): c for c in matrix.cells
    }

    for doc_offset, doc in enumerate(matrix.documents, start=5):
        ws_matrix.row_dimensions[doc_offset].height = 54
        base_vals = [doc.filename, doc.folder_path, (doc.doc_classification or "other").upper()]
        for c_i, val in enumerate(base_vals, start=1):
            c = ws_matrix.cell(row=doc_offset, column=c_i, value=_safe_excel_val(val))
            if isinstance(c.value, str):
                c.data_type = "s"
            c.font = Font(name="Calibri", size=10, bold=(c_i == 1), color="0F172A")
            c.alignment = Alignment(vertical="top", wrap_text=True)
            c.border = grid_border

        for col_pos, col_def in enumerate(matrix.table.columns, start=4):
            cell_rec = cell_lookup.get((doc.id, col_def.key))
            if cell_rec is None:
                display = "—"
                r_fill = None
            else:
                status_tag = f"[{cell_rec.review_status.upper()}]"
                page_tag = f"[p. {cell_rec.page_number}]" if cell_rec.page_number else ""
                display = f"{cell_rec.extracted_value or '—'}\n{status_tag} {page_tag}".strip()
                r_fill = risk_fills.get(cell_rec.risk_level or "")

            xl_cell = ws_matrix.cell(row=doc_offset, column=col_pos, value=_safe_excel_val(display))
            xl_cell.data_type = "s"
            xl_cell.font = body_font
            xl_cell.alignment = Alignment(vertical="top", wrap_text=True)
            xl_cell.border = grid_border
            if r_fill is not None:
                xl_cell.fill = r_fill

    for idx in range(1, len(all_headers) + 1):
        width = 30 if idx == 1 else (20 if idx in {2, 3} else 38)
        ws_matrix.column_dimensions[get_column_letter(idx)].width = width

    # Sheet 2: Citations & Verbatim Quotes Audit Ledger
    ws_quotes = wb.create_sheet(title="Citations & Verbatim Quotes")
    audit_headers = [
        "Document Filename",
        "Folder Path",
        "Column Key",
        "Column Label",
        "Extracted Value",
        "Risk Level",
        "Confidence %",
        "Page Number",
        "Section Heading",
        "Verbatim Quote",
        "Review Status",
        "Reviewer Note",
    ]
    for col_idx, h_text in enumerate(audit_headers, start=1):
        c = ws_quotes.cell(row=1, column=col_idx, value=h_text)
        c.font = header_font
        c.fill = navy_fill
        c.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
        c.border = grid_border
    ws_quotes.freeze_panes = "A2"

    audit_row = 2
    for doc in matrix.documents:
        for col_def in matrix.table.columns:
            cell_rec = cell_lookup.get((doc.id, col_def.key))
            if cell_rec is None:
                continue
            row_values = [
                doc.filename,
                doc.folder_path,
                col_def.key,
                col_def.label,
                cell_rec.extracted_value or "",
                (cell_rec.risk_level or "low").upper(),
                cell_rec.confidence,
                cell_rec.page_number or "",
                cell_rec.section_heading or "",
                cell_rec.verbatim_quote or "",
                cell_rec.review_status.upper(),
                cell_rec.reviewer_note or "",
            ]
            for c_i, r_val in enumerate(row_values, start=1):
                safe_val = _safe_excel_val(r_val)
                ac = ws_quotes.cell(row=audit_row, column=c_i, value=safe_val)
                if isinstance(safe_val, str):
                    ac.data_type = "s"
                ac.font = body_font
                ac.alignment = Alignment(vertical="top", wrap_text=True)
                ac.border = grid_border
                if c_i == 6 and (cell_rec.risk_level or "") in risk_fills:
                    ac.fill = risk_fills[cell_rec.risk_level or "low"]
            audit_row += 1

    audit_widths = [28, 18, 22, 26, 36, 14, 14, 13, 28, 56, 15, 30]
    for idx, w in enumerate(audit_widths, start=1):
        ws_quotes.column_dimensions[get_column_letter(idx)].width = w

    out = io.BytesIO()
    wb.save(out)
    safe_slug = re.sub(r"[^A-Za-z0-9_-]+", "-", f"{vault.vault_code}_{matrix.table.name}").strip(
        "-"
    )[:80]
    filename = f"{safe_slug}_{today_dmy}.xlsx"
    return out.getvalue(), filename
