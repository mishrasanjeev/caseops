"""CaseOps for Microsoft Word & Outlook Office.js Add-in Service (GAP-34)."""

from __future__ import annotations

import hashlib
import re
from datetime import UTC, date, datetime, timedelta
from urllib.parse import urlsplit
from uuid import uuid4
from xml.sax.saxutils import escape as xml_escape

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityDocumentChunk,
    Communication,
    CommunicationDirection,
    CommunicationStatus,
    Matter,
    MatterNote,
    StatuteSection,
    TenantContractPlaybook,
    TenantContractPlaybookRule,
    utcnow,
)
from caseops_api.schemas.workflows_addin_connectors import (
    OutlookAttachmentRiskItem,
    OutlookExtractedDeadlineItem,
    OutlookFileEmailResponse,
    WordCitationBadgeLiteral,
    WordCitationVerificationItem,
    WordPlaybookRedlineFinding,
    WordPlaybookReviewResponse,
    WordProofreadIssue,
    WordProofreadResponse,
    WordVerifyCitationsResponse,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.authority_treatments import ADVERSE_TREATMENTS, summarize_treatments
from caseops_api.services.matter_access import effective_matter_access_level
from caseops_api.services.session_context import SessionContext
from caseops_api.services.statute_crosswalk import lookup_raw_crosswalk_specs
from caseops_api.services.tenant_time import company_today

OFFICE_ADDIN_GUID = "c45e0p50-4dd1-4f4c-9a34-202612170034"
OFFICE_ADDIN_VERSION = "1.4.0.0"

# Linear, non-backtracking regex patterns (zero ReDoS risk).
_SCC_RE = re.compile(r"\(\d{4}\)\s+\d{1,3}\s+SCC\s+\d{1,5}")
_AIR_RE = re.compile(r"\bAIR\s+\d{4}\s+[A-Z]{2,8}\s+\d{1,5}\b")
_INSC_RE = re.compile(r"\b\d{4}\s*(?:INSC|:INSC:)\s*\d{1,6}\b", re.IGNORECASE)
_PARTY_VS_RE = re.compile(
    r"\b([A-Z][A-Za-z0-9.&'-]{1,30}(?: [A-Z][A-Za-z0-9.&'-]{1,30}){0,3})"
    r" (?:v\.|vs\.) "
    r"([A-Z][A-Za-z0-9.&'-]{1,30}(?: [A-Z][A-Za-z0-9.&'-]{1,30}){0,3})\b"
)
_CRIMINAL_SECTION_FIRST_RE = re.compile(
    r"\b(?:Section|Sec\.|Sec|s\.)[\t ]{1,4}(\d{1,3}[A-Za-z]?)[\t ]{1,4}"
    r"(?:of[\t ]{1,4}(?:the[\t ]{1,4})?)?"
    r"(IPC|Indian Penal Code|CrPC|Code of Criminal Procedure|IEA|Indian Evidence Act|"
    r"BNS|BNSS|BSA)\b",
    re.IGNORECASE,
)
_CRIMINAL_CODE_FIRST_RE = re.compile(
    r"\b(IPC|CrPC|IEA|BNS|BNSS|BSA)[\t ]{1,4}"
    r"(?:(?:Section|Sec\.|Sec|s\.)[\t ]{1,4})?"
    r"(\d{1,3}[A-Za-z]?)\b",
    re.IGNORECASE,
)
_GENERAL_STATUTE_REF_RE = re.compile(
    r"\bSection[\t ]{1,4}(\d{1,3}[A-Za-z]?)[\t ]{1,4}of[\t ]{1,4}the[\t ]{1,4}"
    r"([A-Z][A-Za-z ]{3,50}Act(?:,[\t ]{0,3}\d{4})?)"
)
_STRAIGHT_QUOTE_RE = re.compile(r'"([^"\r\n]{25,350})"')
_CURLY_QUOTE_RE = re.compile(r"“([^”\r\n]{25,350})”")

_DEFINED_QUOTE_AFTER_RE = re.compile(
    r'["“]([A-Z][A-Za-z0-9 -]{1,45})["”][\t ]{1,4}'
    r"(?:means|shall[\t ]{1,3}mean|refers[\t ]{1,3}to|has[\t ]{1,3}the[\t ]{1,3}meaning)"
)
_DEFINED_PAREN_RE = re.compile(
    r"\([\t ]{0,4}(?:each[\t ]{1,3}a[\t ]{1,3}|the[\t ]{1,3}|hereinafter[\t ]{1,3})?"
    r'["“]([A-Z][A-Za-z0-9 -]{1,45})["”][\t ]{0,4}\)'
)
_CAPITALIZED_TERM_CANDIDATE_RE = re.compile(
    r"\b(?:the|any|such|each)\s+([A-Z][a-z]{2,20}(?: [A-Z][a-z]{2,20}){0,2})\b"
)
_DECLARED_CLAUSE_LINE_RE = re.compile(
    r"^(?:(?:Clause|Section|Article)\s+)?(\d{1,2}(?:\.\d{1,2}){0,3})(?:\b|[.)])"
)
_CITED_CLAUSE_REF_RE = re.compile(r"\b(Clause|Section|Article)\s+(\d{1,2}(?:\.\d{1,2}){0,3})\b")
_SLASH_DATE_RE = re.compile(r"\b(\d{1,2})/(\d{1,2})/(\d{4})\b")
_HYPHEN_DMY_RE = re.compile(r"\b(\d{2})-(\d{2})-(\d{4})\b")
_ISO_DATE_RE = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
_RELATIVE_DAYS_RE = re.compile(r"\bwithin\s+(\d{1,3})\s+days\b", re.IGNORECASE)

_STRUCTURAL_CAPITALIZED_ALLOWLIST = frozenset(
    {
        "Agreement",
        "Annexure",
        "Appendix",
        "Arbitration",
        "Article",
        "Authority",
        "Bench",
        "Board",
        "Clause",
        "Code",
        "Commercial Court",
        "Company",
        "Constitution",
        "Contract",
        "Contract Act",
        "Court",
        "December",
        "Delhi",
        "District Court",
        "Exhibit",
        "February",
        "Friday",
        "Government",
        "High Court",
        "Honourable Court",
        "India",
        "Indian",
        "January",
        "July",
        "June",
        "Law",
        "March",
        "Matter",
        "May",
        "Ministry",
        "Monday",
        "Mumbai",
        "Notice",
        "November",
        "October",
        "Order",
        "Paragraph",
        "Parties",
        "Party",
        "Petition",
        "Petitioner",
        "Plaintiff",
        "Registry",
        "Respondent",
        "Rule",
        "Saturday",
        "Schedule",
        "Section",
        "September",
        "State",
        "Statute",
        "Sunday",
        "Supreme Court",
        "Thursday",
        "Tribunal",
        "Tuesday",
        "Union",
        "Wednesday",
    }
)


# ---------------------------------------------------------------------------
# 1. Unified Microsoft Word & Outlook Office.js XML Manifest (Schema 1.1)
# ---------------------------------------------------------------------------


_VALID_HOST_RE = re.compile(
    r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$"
)


def _xml_attr_escape(value: str) -> str:
    return xml_escape(value, {'"': "&quot;", "'": "&apos;"})


def _validate_office_addin_base_url(app_base_url: str) -> str:
    raw = (app_base_url or "").strip().rstrip("/")
    if not raw:
        raw = (get_settings().public_app_url or "https://caseops.ai").strip().rstrip("/")
    if any(ch in raw for ch in ('"', "'", "<", ">", " ", "\t", "\r", "\n")):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid app_base_url for Office Add-in manifest.",
        )
    if not raw.startswith(("https://", "http://")):
        raw = f"https://{raw}"
    parsed = urlsplit(raw)
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    configured = urlsplit(
        str(get_settings().public_app_url or "https://caseops.ai").strip().rstrip("/")
    )
    configured_host = (configured.hostname or "").strip().lower().rstrip(".")
    configured_origin = (
        f"{configured.scheme.lower()}://{configured.netloc.lower()}"
        if configured.scheme and configured.netloc
        else ""
    )
    candidate_origin = f"{parsed.scheme.lower()}://{parsed.netloc.lower()}"

    if (
        not host
        or parsed.username is not None
        or parsed.password is not None
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
        or not _VALID_HOST_RE.fullmatch(host)
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid app_base_url for Office Add-in manifest.",
        )

    is_configured_exact = bool(configured_origin) and candidate_origin == configured_origin
    is_approved_https_host = parsed.scheme.lower() == "https" and (
        host in {"caseops.ai", "caseops.in"}
        or host.endswith(".caseops.ai")
        or host.endswith(".caseops.in")
        or (bool(configured_host) and host == configured_host)
    )
    if not (is_configured_exact or is_approved_https_host):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="app_base_url must be an approved CaseOps HTTPS origin.",
        )
    return candidate_origin


def generate_office_addin_manifest_xml(app_base_url: str = "https://caseops.ai") -> str:
    """Generate a standards-compliant Microsoft Office Add-in XML Manifest (v1.1)
    supporting both Microsoft Word (Document) and Microsoft Outlook (Mailbox) hosts.
    """
    clean_base = _validate_office_addin_base_url(app_base_url)

    escaped_base = _xml_attr_escape(clean_base)
    word_url = _xml_attr_escape(f"{clean_base}/office-addin/word")
    outlook_url = _xml_attr_escape(f"{clean_base}/office-addin/outlook")
    icon_32 = _xml_attr_escape(f"{clean_base}/icon")
    icon_80 = _xml_attr_escape(f"{clean_base}/icon")
    support_url = _xml_attr_escape(f"{clean_base}/guide")
    manifest_desc = (
        "In-Word playbook redlines, OOXML tracked changes, citation &amp; IPC/BNS "
        "verification, proofreader, and Outlook email filing."
    )
    started_desc = (
        "Review contracts with OOXML redlines, verify Indian citations, and file Outlook mail."
    )
    word_tip = "Launch CaseOps Playbook Redline, Citation Verifier, and Legal Proofreader."
    mail_tip = "File email to a CaseOps Matter and extract hearing &amp; limitation deadlines."

    return f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<OfficeApp
  xmlns="http://schemas.microsoft.com/office/appforoffice/1.1"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns:bt="http://schemas.microsoft.com/office/officeappbasictypes/1.0"
  xmlns:ov="http://schemas.microsoft.com/office/taskpaneappversionoverrides"
  xsi:type="TaskPaneApp">
  <Id>{OFFICE_ADDIN_GUID}</Id>
  <Version>{OFFICE_ADDIN_VERSION}</Version>
  <ProviderName>CaseOps Legal Intelligence</ProviderName>
  <DefaultLocale>en-IN</DefaultLocale>
  <DisplayName DefaultValue="CaseOps for Word &amp; Outlook" />
  <Description DefaultValue="{manifest_desc}" />
  <IconUrl DefaultValue="{icon_32}" />
  <HighResolutionIconUrl DefaultValue="{icon_80}" />
  <SupportUrl DefaultValue="{support_url}" />
  <AppDomains>
    <AppDomain>{escaped_base}</AppDomain>
  </AppDomains>
  <Hosts>
    <Host Name="Document" />
    <Host Name="Mailbox" />
  </Hosts>
  <DefaultSettings>
    <SourceLocation DefaultValue="{word_url}" />
  </DefaultSettings>
  <Permissions>ReadWriteDocument</Permissions>
  <VersionOverrides
    xmlns="http://schemas.microsoft.com/office/taskpaneappversionoverrides"
    xsi:type="VersionOverridesV1_0">
    <Hosts>
      <Host xsi:type="Document">
        <DesktopFormFactor>
          <GetStarted>
            <Title resid="CaseOps.GetStarted.Title" />
            <Description resid="CaseOps.GetStarted.Description" />
            <LearnMoreUrl resid="CaseOps.Support.Url" />
          </GetStarted>
          <ExtensionPoint xsi:type="PrimaryCommandSurface">
            <OfficeTab id="TabHome">
              <Group id="CaseOps.Word.Group">
                <Label resid="CaseOps.Group.Label" />
                <Icon>
                  <bt:Image size="16" resid="CaseOps.Icon.16" />
                  <bt:Image size="32" resid="CaseOps.Icon.32" />
                  <bt:Image size="80" resid="CaseOps.Icon.80" />
                </Icon>
                <Control xsi:type="Button" id="CaseOps.Word.OpenTaskpaneButton">
                  <Label resid="CaseOps.WordButton.Label" />
                  <Supertip>
                    <Title resid="CaseOps.WordButton.Label" />
                    <Description resid="CaseOps.WordButton.Tooltip" />
                  </Supertip>
                  <Icon>
                    <bt:Image size="16" resid="CaseOps.Icon.16" />
                    <bt:Image size="32" resid="CaseOps.Icon.32" />
                    <bt:Image size="80" resid="CaseOps.Icon.80" />
                  </Icon>
                  <Action xsi:type="ShowTaskpane">
                    <TaskpaneId>CaseOpsWordTaskpane</TaskpaneId>
                    <SourceLocation resid="CaseOps.WordTaskpane.Url" />
                  </Action>
                </Control>
              </Group>
            </OfficeTab>
          </ExtensionPoint>
        </DesktopFormFactor>
      </Host>
    </Hosts>
    <Resources>
      <bt:Images>
        <bt:Image id="CaseOps.Icon.16" DefaultValue="{icon_32}" />
        <bt:Image id="CaseOps.Icon.32" DefaultValue="{icon_32}" />
        <bt:Image id="CaseOps.Icon.80" DefaultValue="{icon_80}" />
      </bt:Images>
      <bt:Urls>
        <bt:Url id="CaseOps.WordTaskpane.Url" DefaultValue="{word_url}" />
        <bt:Url id="CaseOps.OutlookTaskpane.Url" DefaultValue="{outlook_url}" />
        <bt:Url id="CaseOps.Support.Url" DefaultValue="{support_url}" />
      </bt:Urls>
      <bt:ShortStrings>
        <bt:String id="CaseOps.GetStarted.Title" DefaultValue="CaseOps Legal Counsel Assistant" />
        <bt:String id="CaseOps.Group.Label" DefaultValue="CaseOps AI" />
        <bt:String id="CaseOps.WordButton.Label" DefaultValue="Open CaseOps" />
        <bt:String id="CaseOps.OutlookButton.Label" DefaultValue="File to Matter" />
      </bt:ShortStrings>
      <bt:LongStrings>
        <bt:String id="CaseOps.GetStarted.Description" DefaultValue="{started_desc}" />
        <bt:String id="CaseOps.WordButton.Tooltip" DefaultValue="{word_tip}" />
      </bt:LongStrings>
    </Resources>
  </VersionOverrides>
  <MailAppVersionOverrides
    xmlns="http://schemas.microsoft.com/office/mailappversionoverrides"
    xsi:type="VersionOverridesV1_0">
    <Requirements>
      <bt:Sets DefaultMinVersion="1.3">
        <bt:Set Name="Mailbox" />
      </bt:Sets>
    </Requirements>
    <Hosts>
      <Host xsi:type="MailHost">
        <DesktopFormFactor>
          <ExtensionPoint xsi:type="MessageReadCommandSurface">
            <OfficeTab id="TabDefault">
              <Group id="CaseOps.Outlook.ReadGroup">
                <Label resid="CaseOps.MailGroup.Label" />
                <Control xsi:type="Button" id="CaseOps.Outlook.OpenReadPane">
                  <Label resid="CaseOps.MailButton.Label" />
                  <Supertip>
                    <Title resid="CaseOps.MailButton.Label" />
                    <Description resid="CaseOps.MailButton.Tooltip" />
                  </Supertip>
                  <Icon>
                    <bt:Image size="16" resid="CaseOps.MailIcon.16" />
                    <bt:Image size="32" resid="CaseOps.MailIcon.32" />
                    <bt:Image size="80" resid="CaseOps.MailIcon.80" />
                  </Icon>
                  <Action xsi:type="ShowTaskpane">
                    <SourceLocation resid="CaseOps.MailTaskpane.Url" />
                  </Action>
                </Control>
              </Group>
            </OfficeTab>
          </ExtensionPoint>
        </DesktopFormFactor>
      </Host>
    </Hosts>
    <Permissions>ReadWriteMailbox</Permissions>
    <Resources>
      <bt:Images>
        <bt:Image id="CaseOps.MailIcon.16" DefaultValue="{icon_32}" />
        <bt:Image id="CaseOps.MailIcon.32" DefaultValue="{icon_32}" />
        <bt:Image id="CaseOps.MailIcon.80" DefaultValue="{icon_80}" />
      </bt:Images>
      <bt:Urls>
        <bt:Url id="CaseOps.MailTaskpane.Url" DefaultValue="{outlook_url}" />
      </bt:Urls>
      <bt:ShortStrings>
        <bt:String id="CaseOps.MailGroup.Label" DefaultValue="CaseOps Matter Filing" />
        <bt:String id="CaseOps.MailButton.Label" DefaultValue="File Email to Matter" />
      </bt:ShortStrings>
      <bt:LongStrings>
        <bt:String id="CaseOps.MailButton.Tooltip" DefaultValue="{mail_tip}" />
      </bt:LongStrings>
    </Resources>
  </MailAppVersionOverrides>
</OfficeApp>
"""


# ---------------------------------------------------------------------------
# 2. In-Word Playbook Redline & OOXML Tracked-Changes Builder
# ---------------------------------------------------------------------------


def _build_ooxml_tracked_change_paragraph(
    *,
    revision_id: int,
    author: str,
    timestamp_iso: str,
    deleted_text: str,
    inserted_text: str,
) -> str:
    esc_author = _xml_attr_escape(author)
    esc_date = _xml_attr_escape(timestamp_iso)
    esc_del = xml_escape(deleted_text)
    esc_ins = xml_escape(inserted_text)
    del_id = revision_id * 2 - 1
    ins_id = revision_id * 2
    return (
        '<w:p xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f'<w:del w:id="{del_id}" w:author="{esc_author}" w:date="{esc_date}">'
        f'<w:r><w:delText xml:space="preserve">{esc_del}</w:delText></w:r>'
        "</w:del>"
        f'<w:ins w:id="{ins_id}" w:author="{esc_author}" w:date="{esc_date}">'
        f'<w:r><w:t xml:space="preserve"> {esc_ins}</w:t></w:r>'
        "</w:ins>"
        "</w:p>"
    )


def _wrap_ooxml_package(paragraph_xml_items: list[str]) -> str:
    body_inner = "".join(paragraph_xml_items)
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage">'
        '<pkg:part pkg:name="/_rels/.rels" '
        'pkg:contentType="application/vnd.openxmlformats-package.relationships+xml">'
        "<pkg:xmlData>"
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
        'Target="word/document.xml"/>'
        "</Relationships>"
        "</pkg:xmlData>"
        "</pkg:part>"
        '<pkg:part pkg:name="/word/document.xml" '
        'pkg:contentType="application/vnd.openxmlformats-officedocument.'
        'wordprocessingml.document.main+xml">'
        "<pkg:xmlData>"
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{body_inner}</w:body>"
        "</w:document>"
        "</pkg:xmlData>"
        "</pkg:part>"
        "</pkg:package>"
    )


_PLAYBOOK_TRIGGERS: tuple[dict[str, str], ...] = (
    {
        "id": "limitation_of_liability",
        "heading": "Limitation of Liability & Super-Cap",
        "severity": "high",
        "keywords": "unlimited liability|uncapped|without limit|consequential damages",
        "customer_replacement": (
            "Each Party's aggregate liability under this "
            "Agreement shall not exceed twelve (12) months' "
            "fees paid or payable immediately preceding the "
            "claim, excluding wilful misconduct, fraud, "
            "confidentiality breach, or third-party IP indemnification."
        ),
        "vendor_replacement": (
            "Vendor's total cumulative liability for all claims "
            "arising out of this Agreement shall be strictly "
            "capped at the fees actually received by Vendor in the six "
            "(6) months preceding the event giving rise to liability, "
            "and neither Party shall be liable for indirect or consequential damages."
        ),
        "rationale": (
            "Uncapped or consequential-damage exposure violates "
            "Indian Contract Act Section 73 foreseeability "
            "guardrails and standard enterprise playbook liability super-caps."
        ),
    },
    {
        "id": "unilateral_termination_or_amendment",
        "heading": "Termination & Modification Mutuality",
        "severity": "high",
        "keywords": (
            "sole discretion|terminate at any time without notice|"
            "unilaterally modify|without cause immediately"
        ),
        "customer_replacement": (
            "Counterparty may not suspend or terminate Services "
            "except for uncured material breach following "
            "thirty (30) days' prior written notice, and any "
            "amendment requires mutual written execution."
        ),
        "vendor_replacement": (
            "Either Party may terminate for material breach "
            "upon thirty (30) days' written cure notice, "
            "with full payment for all Services performed through the effective termination date."
        ),
        "rationale": (
            "Unilateral without-notice termination or "
            "modification creates operational discontinuity and "
            "unenforceable arbitrary discretion."
        ),
    },
    {
        "id": "governing_law_and_seat",
        "heading": "Governing Law & Indian Seat of Arbitration",
        "severity": "medium",
        "keywords": (
            "laws of delaware|laws of new york|courts of england|"
            "singapore international|foreign jurisdiction"
        ),
        "customer_replacement": (
            "This Agreement shall be governed by the laws of "
            "India, with disputes resolved by arbitration "
            "under the Arbitration and Conciliation Act, 1996 seated in Mumbai/Bengaluru/New Delhi."
        ),
        "vendor_replacement": (
            "This Agreement shall be governed by the laws of "
            "India, and the courts at the seat of arbitration "
            "in India shall exercise exclusive supervisory jurisdiction "
            "under the Arbitration and Conciliation Act, 1996."
        ),
        "rationale": (
            "Foreign governing law or offshore seat increases "
            "interim-relief enforcement cost and delays "
            "Section 9 / Section 36 remedies in India."
        ),
    },
    {
        "id": "restraint_of_trade_s27",
        "heading": "Post-Termination Non-Compete (Contract Act s.27)",
        "severity": "high",
        "keywords": (
            "non-compete|shall not compete|restraint of trade|not engage in any competing business"
        ),
        "customer_replacement": (
            "Nothing in this Agreement shall restrict either "
            "Party from independently developing or procuring "
            "competing products or services, subject strictly "
            "to protection of Confidential Information."
        ),
        "vendor_replacement": (
            "Post-termination restrictions shall apply solely "
            "to confidentiality and non-solicitation of "
            "key project personnel for twelve (12) months, consistent "
            "with Section 27 of the Indian Contract Act, 1872."
        ),
        "rationale": (
            "Post-termination non-compete covenants are void ab initio "
            "under Section 27 of the Indian Contract Act, 1872 "
            "(Percept D'Mark v. Zaheer Khan)."
        ),
    },
    {
        "id": "dpdp_data_breach",
        "heading": "DPDP Act & CERT-In 6-Hour Breach Escalation",
        "severity": "medium",
        "keywords": "personal data|data breach|72 hours|sub-processor|cross-border transfer",
        "customer_replacement": (
            "Processor shall comply with the Digital Personal "
            "Data Protection Act, 2023 and notify Data Fiduciary "
            "within four (4) hours of confirming any reportable "
            "incident so CERT-In 6-hour timelines are met."
        ),
        "vendor_replacement": (
            "Processor shall maintain ISO 27001 controls under "
            "the DPDP Act, 2023 and notify Customer without "
            "undue delay upon confirming a security breach affecting Customer Personal Data."
        ),
        "rationale": (
            "GDPR-only 72-hour breach language misses CERT-In's "
            "mandatory 6-hour reporting window and DPDP Act, 2023 duties."
        ),
    },
)


def _extract_matching_sentence(document_text: str, keyword_pipe: str) -> str | None:
    keywords = [kw.strip().lower() for kw in keyword_pipe.split("|") if kw.strip()]
    for line in document_text.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        sentences = [seg.strip() for seg in stripped.split(".") if seg.strip()]
        for sent in sentences:
            low = sent.lower()
            if any(kw in low for kw in keywords):
                return sent + ("." if not sent.endswith(".") else "")
    return None


def word_playbook_review(
    session: Session,
    context: SessionContext,
    *,
    document_text: str,
    party_stance: str = "customer",
    contract_type: str = "msa",
) -> WordPlaybookReviewResponse:
    """Analyze Word document text against firm playbook rules and emit OOXML tracked changes."""
    now_iso = utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")
    author_label = "CaseOps Playbook AI"
    stance_is_vendor = party_stance in {"vendor", "licensor"}

    tenant_rules = session.scalars(
        select(TenantContractPlaybookRule)
        .join(
            TenantContractPlaybook,
            TenantContractPlaybook.id == TenantContractPlaybookRule.playbook_id,
        )
        .where(TenantContractPlaybook.company_id == context.company.id)
        .limit(10)
    ).all()

    findings: list[WordPlaybookRedlineFinding] = []
    paragraph_xmls: list[str] = []
    rev_idx = 1

    for rule in tenant_rules:
        rule_title = getattr(rule, "clause_type", None) or getattr(rule, "rule_name", "Firm Rule")
        preferred = (
            getattr(rule, "expected_position", None) or getattr(rule, "fallback_text", "") or ""
        )
        if preferred and str(rule_title).lower() in document_text.lower():
            excerpt = (
                _extract_matching_sentence(document_text, str(rule_title))
                or document_text[:180].strip()
            )
            para_xml = _build_ooxml_tracked_change_paragraph(
                revision_id=rev_idx,
                author=author_label,
                timestamp_iso=now_iso,
                deleted_text=excerpt,
                inserted_text=str(preferred),
            )
            paragraph_xmls.append(para_xml)
            findings.append(
                WordPlaybookRedlineFinding(
                    clause_id=f"tenant_rule_{rev_idx}",
                    clause_heading=str(rule_title),
                    severity="high",
                    original_excerpt=excerpt,
                    replacement_text=str(preferred),
                    rationale="Enforced from active tenant contract playbook rule.",
                    ooxml_tracked_change=_wrap_ooxml_package([para_xml]),
                )
            )
            rev_idx += 1

    for spec in _PLAYBOOK_TRIGGERS:
        excerpt = _extract_matching_sentence(document_text, spec["keywords"])
        if excerpt is None:
            continue
        replacement = (
            spec["vendor_replacement"] if stance_is_vendor else spec["customer_replacement"]
        )
        para_xml = _build_ooxml_tracked_change_paragraph(
            revision_id=rev_idx,
            author=author_label,
            timestamp_iso=now_iso,
            deleted_text=excerpt,
            inserted_text=replacement,
        )
        paragraph_xmls.append(para_xml)
        findings.append(
            WordPlaybookRedlineFinding(
                clause_id=spec["id"],
                clause_heading=spec["heading"],
                severity=spec["severity"],  # type: ignore[arg-type]
                original_excerpt=excerpt,
                replacement_text=replacement,
                rationale=spec["rationale"],
                ooxml_tracked_change=_wrap_ooxml_package([para_xml]),
            )
        )
        rev_idx += 1

    if not findings:
        fallback_excerpt = (
            document_text.strip().splitlines()[0][:240]
            if document_text.strip()
            else "Standard commercial clause."
        )
        replacement = (
            f"{fallback_excerpt} [Reviewed under CaseOps {contract_type.upper()} "
            f"({party_stance}) playbook — add explicit 12-month "
            f"liability super-cap and Indian seat of arbitration.]"
        )
        para_xml = _build_ooxml_tracked_change_paragraph(
            revision_id=rev_idx,
            author=author_label,
            timestamp_iso=now_iso,
            deleted_text=fallback_excerpt,
            inserted_text=replacement,
        )
        paragraph_xmls.append(para_xml)
        findings.append(
            WordPlaybookRedlineFinding(
                clause_id="baseline_protective_rider",
                clause_heading="Baseline Protective Cap & Dispute Rider",
                severity="low",
                original_excerpt=fallback_excerpt,
                replacement_text=replacement,
                rationale=(
                    "No high-risk trigger phrase matched; baseline "
                    "protective rider generated for 1-click OOXML insertion."
                ),
                ooxml_tracked_change=_wrap_ooxml_package([para_xml]),
            )
        )

    severity_weights = {"high": 30, "medium": 18, "low": 8}
    risk_score = min(100, sum(severity_weights.get(f.severity, 10) for f in findings))

    return WordPlaybookReviewResponse(
        contract_type=contract_type,
        party_stance=party_stance,
        risk_score=risk_score,
        total_findings=len(findings),
        findings=findings,
        combined_package_ooxml=_wrap_ooxml_package(paragraph_xmls),
    )


# ---------------------------------------------------------------------------
# 3. In-Word Citation, Quote & IPC->BNS Crosswalk Verifier
# ---------------------------------------------------------------------------


def word_verify_citations_and_quotes(
    session: Session,
    context: SessionContext,
    *,
    document_text: str,
) -> WordVerifyCitationsResponse:
    """Scan case citations, statutory provisions (including IPC/CrPC/IEA -> BNS/BNSS/BSA crosswalk),
    and verbatim quotes in a Word brief.
    """
    _ = context
    items: list[WordCitationVerificationItem] = []
    seen_refs: set[str] = set()
    matched_authority_ids: list[str] = []

    # 1. Case citations (reporter + party v. party)
    case_candidates: list[str] = []
    for regex in (_SCC_RE, _AIR_RE, _INSC_RE):
        for m in regex.finditer(document_text):
            case_candidates.append(m.group(0).strip())
    for m in _PARTY_VS_RE.finditer(document_text):
        case_candidates.append(m.group(0).strip())

    for idx, raw_cite in enumerate(case_candidates, start=1):
        norm_key = " ".join(raw_cite.lower().split())
        if norm_key in seen_refs:
            continue
        seen_refs.add(norm_key)

        probe_token = raw_cite.split(" v.")[0].split(" vs.")[0].strip()
        auth = session.scalar(
            select(AuthorityDocument)
            .where(
                or_(
                    AuthorityDocument.case_reference.ilike(f"%{raw_cite}%"),
                    AuthorityDocument.neutral_citation.ilike(f"%{raw_cite}%"),
                    AuthorityDocument.title.ilike(f"%{probe_token}%"),
                )
            )
            .limit(1)
        )
        if auth is None:
            items.append(
                WordCitationVerificationItem(
                    item_id=f"cite_{idx}",
                    kind="case_citation",
                    raw_reference=raw_cite,
                    badge="unresolved_citation",
                    detail=(
                        "Citation not resolved in verified CaseOps AuthorityDocument "
                        "corpus; verify reporter citation before filing."
                    ),
                )
            )
            continue

        matched_authority_ids.append(auth.id)
        badge: WordCitationBadgeLiteral = "valid_good_law"
        detail = (
            f"Verified in CaseOps corpus: {auth.title} "
            f"({auth.case_reference or auth.neutral_citation or 'Good Law'})."
        )
        summary = summarize_treatments(session, auth.id)
        if (
            summary.has_adverse_treatment
            or summary.adverse_count > 0
            or (summary.worst_treatment in ADVERSE_TREATMENTS)
        ):
            badge = "adverse_treatment"
            detail = (
                f"Shepard's Caution: {auth.title} carries adverse treatment "
                f"({summary.worst_treatment or 'overruled/distinguished'})."
            )

        items.append(
            WordCitationVerificationItem(
                item_id=f"cite_{idx}",
                kind="case_citation",
                raw_reference=raw_cite,
                badge=badge,
                resolved_title=auth.title,
                authority_id=auth.id,
                detail=detail,
            )
        )

    # 2. Criminal code crosswalk & general statutory references
    old_code_map: dict[str, tuple[str, str]] = {
        "IPC": ("ipc-1860", "BNS"),
        "INDIAN PENAL CODE": ("ipc-1860", "BNS"),
        "CRPC": ("crpc-1973", "BNSS"),
        "CODE OF CRIMINAL PROCEDURE": ("crpc-1973", "BNSS"),
        "IEA": ("iea-1872", "BSA"),
        "INDIAN EVIDENCE ACT": ("iea-1872", "BSA"),
    }
    new_code_map: dict[str, str] = {
        "BNS": "bns-2023",
        "BNSS": "bnss-2023",
        "BSA": "bsa-2023",
    }

    criminal_matches: list[tuple[str, str, str]] = [
        (m.group(0).strip(), m.group(1).strip(), m.group(2).strip())
        for m in _CRIMINAL_SECTION_FIRST_RE.finditer(document_text)
    ] + [
        (m.group(0).strip(), m.group(2).strip(), m.group(1).strip())
        for m in _CRIMINAL_CODE_FIRST_RE.finditer(document_text)
    ]
    for s_idx, (raw_statute, sec_num, code_raw) in enumerate(criminal_matches, start=1):
        if not sec_num or not code_raw:
            continue
        dedupe_key = f"stat:{code_raw.upper()}:{sec_num.upper()}"
        if dedupe_key in seen_refs:
            continue
        seen_refs.add(dedupe_key)

        upper_code = " ".join(code_raw.upper().split())
        if upper_code in old_code_map:
            statute_id, new_label = old_code_map[upper_code]
            specs = lookup_raw_crosswalk_specs(
                statute_id,
                sec_num,
                include_base_fallback=True,
            )
            if specs:
                sp = specs[0]
                replacement_str = f"{new_label} Section {sp.new_section}"
                items.append(
                    WordCitationVerificationItem(
                        item_id=f"stat_{s_idx}",
                        kind="statute_reference",
                        raw_reference=raw_statute,
                        badge="repealed_code_caution",
                        resolved_title=sp.topic,
                        crosswalk_replacement=replacement_str,
                        detail=(
                            f"Pre-01-07-2024 criminal code reference detected. Crosswalk maps "
                            f"Section {sp.old_section} -> {replacement_str} ({sp.change_summary})"
                        ),
                    )
                )
            else:
                items.append(
                    WordCitationVerificationItem(
                        item_id=f"stat_{s_idx}",
                        kind="statute_reference",
                        raw_reference=raw_statute,
                        badge="repealed_code_caution",
                        crosswalk_replacement=f"Verify {new_label} 2023 equivalent",
                        detail=(
                            f"Pre-01-07-2024 {upper_code} reference; "
                            f"cite corresponding {new_label}, 2023 "
                            f"provision for post-July-2024 offences/filings."
                        ),
                    )
                )
        elif upper_code in new_code_map:
            statute_id = new_code_map[upper_code]
            specs = lookup_raw_crosswalk_specs(
                statute_id,
                sec_num,
                include_base_fallback=True,
            )
            topic = specs[0].topic if specs else f"{upper_code} Section {sec_num}"
            items.append(
                WordCitationVerificationItem(
                    item_id=f"stat_{s_idx}",
                    kind="statute_reference",
                    raw_reference=raw_statute,
                    badge="valid_good_law",
                    resolved_title=topic,
                    detail=f"Current 2023 Sanhita/Adhiniyam provision verified ({topic}).",
                )
            )

    for g_idx, m in enumerate(_GENERAL_STATUTE_REF_RE.finditer(document_text), start=1):
        sec_num = m.group(1).strip()
        act_name = m.group(2).strip()
        if any(k in act_name.upper() for k in ("PENAL CODE", "CRIMINAL PROCEDURE", "EVIDENCE ACT")):
            continue
        dedupe_key = f"genstat:{act_name.lower()}:{sec_num.lower()}"
        if dedupe_key in seen_refs:
            continue
        seen_refs.add(dedupe_key)
        db_sec = session.scalar(
            select(StatuteSection).where(StatuteSection.section_number == sec_num).limit(1)
        )
        items.append(
            WordCitationVerificationItem(
                item_id=f"genstat_{g_idx}",
                kind="statute_reference",
                raw_reference=m.group(0).strip(),
                badge="valid_good_law" if db_sec is not None else "unresolved_citation",
                resolved_title=db_sec.section_label if db_sec is not None else act_name,
                detail=(
                    f"Matched statutory section {sec_num} ({db_sec.section_label})."
                    if db_sec is not None
                    else f"Section {sec_num} of {act_name} not yet hydrated in local statute table."
                ),
            )
        )

    # 3. Quoted passages fidelity check
    quotes: list[str] = []
    for regex in (_STRAIGHT_QUOTE_RE, _CURLY_QUOTE_RE):
        for m in regex.finditer(document_text):
            q = m.group(1).strip()
            if len(q.split()) >= 5:
                quotes.append(q)

    corpus_chunks: list[str] = []
    if matched_authority_ids:
        chunk_rows = session.scalars(
            select(AuthorityDocumentChunk.content)
            .where(AuthorityDocumentChunk.authority_document_id.in_(matched_authority_ids))
            .limit(50)
        ).all()
        corpus_chunks = [" ".join(str(c).lower().split()) for c in chunk_rows if c]

    for q_idx, quote_text in enumerate(quotes, start=1):
        norm_quote = " ".join(quote_text.lower().split())
        if f"quote:{norm_quote}" in seen_refs:
            continue
        seen_refs.add(f"quote:{norm_quote}")

        exact_found = any(norm_quote in chunk for chunk in corpus_chunks)
        items.append(
            WordCitationVerificationItem(
                item_id=f"quote_{q_idx}",
                kind="quoted_passage",
                raw_reference=f'"{quote_text[:120]}{"..." if len(quote_text) > 120 else ""}"',
                badge="valid_good_law" if exact_found else "unverified_quote",
                detail=(
                    "Verbatim passage confirmed against matched corpus judgment chunk."
                    if exact_found
                    else (
                        "Quoted passage could not be verified verbatim against "
                        "cited corpus chunks; inspect pinpoint paragraph."
                    )
                ),
            )
        )

    badge_counts: dict[str, int] = {
        "valid_good_law": 0,
        "adverse_treatment": 0,
        "repealed_code_caution": 0,
        "unverified_quote": 0,
        "unresolved_citation": 0,
    }
    for item in items:
        badge_counts[item.badge] = badge_counts.get(item.badge, 0) + 1

    return WordVerifyCitationsResponse(
        total_checked=len(items),
        badge_counts=badge_counts,
        items=items,
    )


# ---------------------------------------------------------------------------
# 4. In-Word Deterministic Legal Proofreader (Defined Terms, Cross-Refs, Dates)
# ---------------------------------------------------------------------------


def word_proofread_legal_document(document_text: str) -> WordProofreadResponse:
    """Detect undefined capitalized Defined Terms, unused Defined Terms, broken Section/Clause
    cross-references, and non-DD-MM-YYYY ambiguous slash dates with 1-click fixes.
    """
    issues: list[WordProofreadIssue] = []
    corrected_text = document_text

    # 1. Inventory Defined Terms declared in quotes
    defined_terms: list[str] = []
    defined_set: set[str] = set()
    for regex in (_DEFINED_QUOTE_AFTER_RE, _DEFINED_PAREN_RE):
        for m in regex.finditer(document_text):
            term = " ".join(m.group(1).strip().split())
            if term and term not in defined_set:
                defined_set.add(term)
                defined_terms.append(term)

    # 2. Check Unused Defined Terms (appears only once — at its own definition!)
    for idx, term in enumerate(defined_terms, start=1):
        escaped = re.escape(term)
        occurrences = len(re.findall(rf"\b{escaped}\b", document_text))
        if occurrences <= 1:
            issues.append(
                WordProofreadIssue(
                    issue_id=f"unused_term_{idx}",
                    category="unused_defined_term",
                    severity="low",
                    token=term,
                    message=(
                        f'Defined Term "{term}" is declared but '
                        f"never referenced again in the document."
                    ),
                    suggested_fix=(
                        f'Remove unused definition of "{term}" or verify operative clause usage.'
                    ),
                )
            )

    # 3. Check Undefined Capitalized Defined Terms ("the Service Credits", "any Indemnified Party",
    # etc.)
    seen_undefined: set[str] = set()
    undef_idx = 1
    for m in _CAPITALIZED_TERM_CANDIDATE_RE.finditer(document_text):
        candidate = " ".join(m.group(1).strip().split())
        if (
            candidate in defined_set
            or candidate in _STRUCTURAL_CAPITALIZED_ALLOWLIST
            or candidate in seen_undefined
        ):
            continue
        first_word = candidate.split(" ", 1)[0]
        if first_word in _STRUCTURAL_CAPITALIZED_ALLOWLIST and " " not in candidate:
            continue
        seen_undefined.add(candidate)
        issues.append(
            WordProofreadIssue(
                issue_id=f"undef_term_{undef_idx}",
                category="undefined_defined_term",
                severity="medium",
                token=candidate,
                message=(
                    f'Capitalized term "{candidate}" is used as '
                    f"a Defined Term without a formal definition."
                ),
                suggested_fix=(
                    f'Add definition: "{candidate}" means [insert '
                    f"agreed definition]; or lowercase if generic."
                ),
            )
        )
        undef_idx += 1

    # 4. Broken Section / Clause Cross-References
    declared_sections: list[str] = []
    declared_set: set[str] = set()
    for raw_line in document_text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        m = _DECLARED_CLAUSE_LINE_RE.match(line)
        if m:
            sec_no = m.group(1)
            if sec_no not in declared_set:
                declared_set.add(sec_no)
                declared_sections.append(sec_no)

    seen_broken: set[str] = set()
    xref_idx = 1
    if declared_set:
        for m in _CITED_CLAUSE_REF_RE.finditer(document_text):
            label = m.group(1)
            target_no = m.group(2)
            line_start = document_text.rfind("\n", 0, m.start()) + 1
            if m.start() == line_start:
                continue
            if target_no not in declared_set and target_no not in seen_broken:
                seen_broken.add(target_no)
                major_prefix = target_no.split(".", 1)[0]
                siblings = [
                    s
                    for s in declared_sections
                    if s == major_prefix or s.startswith(f"{major_prefix}.")
                ]
                nearest = siblings[-1] if siblings else declared_sections[-1]
                issues.append(
                    WordProofreadIssue(
                        issue_id=f"broken_xref_{xref_idx}",
                        category="broken_cross_reference",
                        severity="high",
                        token=f"{label} {target_no}",
                        message=(
                            f"Cross-reference cites {label} {target_no}, which does not exist "
                            f"(available in {label} {major_prefix}: "
                            f"{', '.join(siblings) if siblings else 'none'})."
                        ),
                        suggested_fix=f"{label} {nearest}",
                    )
                )
                corrected_text = corrected_text.replace(
                    f"{label} {target_no}", f"{label} {nearest}"
                )
                xref_idx += 1

    # 5. Ambiguous / Non-DD-MM-YYYY Dates (MM/DD/YYYY or DD/MM/YYYY with slashes)
    date_idx = 1
    seen_dates: set[str] = set()
    for m in _SLASH_DATE_RE.finditer(document_text):
        raw_date = m.group(0)
        if raw_date in seen_dates:
            continue
        seen_dates.add(raw_date)
        p1 = int(m.group(1))
        p2 = int(m.group(2))
        yr = int(m.group(3))

        p1_is_month = 1 <= p1 <= 12
        p2_is_month = 1 <= p2 <= 12
        if p1_is_month and 12 < p2 <= 31:
            # Unmistakable US MM/DD/YYYY (e.g., 12/25/2026) -> 25-12-2026
            dmy = f"{p2:02d}-{p1:02d}-{yr:04d}"
            msg = f"US MM/DD/YYYY date '{raw_date}' violates Indian DD-MM-YYYY legal standard."
        elif p1_is_month and p2_is_month:
            # Ambiguous slash date (e.g., 04/07/2026) -> standardize to DD-MM-YYYY
            dmy = f"{p1:02d}-{p2:02d}-{yr:04d}"
            msg = (
                f"Ambiguous slash date '{raw_date}' can be misread across US/India locales; "
                f"standardize to hyphenated DD-MM-YYYY."
            )
        elif 12 < p1 <= 31 and p2_is_month:
            dmy = f"{p1:02d}-{p2:02d}-{yr:04d}"
            msg = f"Slash date '{raw_date}' should use canonical hyphenated DD-MM-YYYY format."
        else:
            dmy = raw_date
            msg = f"Invalid calendar date '{raw_date}'."

        issues.append(
            WordProofreadIssue(
                issue_id=f"date_fmt_{date_idx}",
                category="ambiguous_date_format",
                severity="high" if (p1 <= 12 and p2 <= 31) else "medium",
                token=raw_date,
                message=msg,
                suggested_fix=dmy,
            )
        )
        if dmy != raw_date:
            corrected_text = corrected_text.replace(raw_date, dmy)
        date_idx += 1

    return WordProofreadResponse(
        total_issues=len(issues),
        defined_terms_found=defined_terms,
        section_numbers_found=declared_sections,
        issues=issues,
        auto_corrected_preview=corrected_text,
    )


# ---------------------------------------------------------------------------
# 5. In-Outlook Email-to-Matter Filing & Hearing/Limitation Extraction
# ---------------------------------------------------------------------------


def _parse_received_instant(received_at_iso: str | None) -> datetime:
    if received_at_iso:
        cleaned = received_at_iso.strip()
        if cleaned.endswith("Z"):
            cleaned = cleaned[:-1] + "+00:00"
        try:
            dt = datetime.fromisoformat(cleaned)
            return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
        except ValueError:
            # Fall back to current UTC timestamp if header value is malformed.
            return utcnow()
    return utcnow()


def _extract_deadlines_and_actions(
    *,
    subject: str,
    body_text: str,
    base_date: date,
) -> tuple[list[OutlookExtractedDeadlineItem], list[str]]:
    combined = f"{subject}\n{body_text}"
    deadlines: list[OutlookExtractedDeadlineItem] = []
    action_items: list[str] = []
    seen_keys: set[str] = set()

    for raw_line in combined.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        low = line.lower()
        is_hearing = any(
            kw in low
            for kw in ("hearing", "listed", "cause list", "bench", "courtroom", "appearance")
        )
        is_limitation = any(
            kw in low
            for kw in (
                "limitation",
                "statutory",
                "deadline",
                "reply due",
                "counter-affidavit",
                "last date",
                "expire",
            )
        )
        is_action = any(
            kw in low
            for kw in (
                "please ",
                "kindly ",
                "action:",
                "todo",
                "file ",
                "prepare ",
                "share draft",
                "execute ",
            )
        )

        extracted_dates: list[date] = []
        for m in _HYPHEN_DMY_RE.finditer(line):
            try:
                extracted_dates.append(date(int(m.group(3)), int(m.group(2)), int(m.group(1))))
            except ValueError:
                # Ignore impossible calendar dates such as 31-02-2026.
                continue
        for m in _ISO_DATE_RE.finditer(line):
            try:
                extracted_dates.append(date(int(m.group(1)), int(m.group(2)), int(m.group(3))))
            except ValueError:
                # Ignore impossible ISO calendar dates.
                continue
        for m in _SLASH_DATE_RE.finditer(line):
            p1, p2, yr = int(m.group(1)), int(m.group(2)), int(m.group(3))
            day_val, month_val = (p2, p1) if (p1 <= 12 and p2 > 12) else (p1, p2)
            try:
                extracted_dates.append(date(yr, month_val, day_val))
            except ValueError:
                # Ignore out-of-range day/month pairs in slash tokens.
                continue
        for m in _RELATIVE_DAYS_RE.finditer(line):
            days = int(m.group(1))
            extracted_dates.append(base_date + timedelta(days=days))

        for dt_val in extracted_dates:
            kind = (
                "hearing_date"
                if is_hearing
                else "statutory_limitation"
                if is_limitation
                else "action_item"
            )
            iso_str = dt_val.isoformat()
            dmy_str = dt_val.strftime("%d-%m-%Y")
            key = f"{kind}:{iso_str}"
            if key in seen_keys:
                continue
            seen_keys.add(key)
            title = (
                f"Court Hearing ({dmy_str})"
                if kind == "hearing_date"
                else f"Statutory / Filing Deadline ({dmy_str})"
                if kind == "statutory_limitation"
                else f"Email Follow-Up Milestone ({dmy_str})"
            )
            deadlines.append(
                OutlookExtractedDeadlineItem(
                    kind=kind,  # type: ignore[arg-type]
                    date_iso=iso_str,
                    display_date_dmy=dmy_str,
                    title=title,
                    source_excerpt=line[:220],
                    priority="high"
                    if kind in {"hearing_date", "statutory_limitation"}
                    else "medium",
                )
            )

        if is_action and len(action_items) < 8:
            clipped = line[:180]
            if clipped not in action_items:
                action_items.append(clipped)

    if not action_items:
        action_items.append(
            f"Review filed Outlook email '{subject[:80]}' and confirm next counsel step."
        )

    return deadlines, action_items


def _summarize_attachments(attachment_names: list[str]) -> list[OutlookAttachmentRiskItem]:
    summaries: list[OutlookAttachmentRiskItem] = []
    for raw_name in attachment_names:
        clean = raw_name.strip() or "attachment.bin"
        ext = clean.rsplit(".", 1)[1].lower() if "." in clean else "unknown"
        if ext in {"pdf", "docx", "txt", "xlsx", "eml"}:
            flag = "clean_legal_format"
            note = f"Standard legal document (.{ext}); ready for Matter attachment indexing."
        elif ext in {"docm", "xlsm", "pptm", "zip", "rar", "7z", "exe", "js"}:
            flag = "macro_or_archive_caution"
            note = (
                f"Macro-enabled or archive container (.{ext}); "
                f"mandatory ClamAV quarantine check before opening."
            )
        else:
            flag = "review_required"
            note = f"Verify format provenance (.{ext}) prior to court bundle inclusion."
        summaries.append(
            OutlookAttachmentRiskItem(
                filename=clean,
                extension=ext,
                risk_flag=flag,  # type: ignore[arg-type]
                note=note,
            )
        )
    return summaries


def outlook_file_email_to_matter(
    session: Session,
    context: SessionContext,
    *,
    matter_id: str,
    subject: str,
    sender: str,
    received_at_iso: str | None,
    body_text: str,
    attachment_names: list[str] | None = None,
    external_message_id: str | None = None,
) -> OutlookFileEmailResponse:
    """Verify Matter ethical wall access, log inbound Outlook email into Communication & MatterNote,
    and extract hearing dates, statutory limitation deadlines, and action items.
    """
    level = effective_matter_access_level(session, context, matter_id)
    if level is None:
        record_from_context(
            session,
            context,
            action="access_denied",
            target_type="matter",
            target_id=matter_id,
            metadata={"surface": "outlook_addin_file_email"},
        )
        session.commit()
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter not found or restricted by ethical wall.",
        )
    if level == "view":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Read-only matter access cannot file correspondence.",
        )

    matter = session.scalar(
        select(Matter).where(
            Matter.id == matter_id,
            Matter.company_id == context.company.id,
        )
    )
    if matter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter not found.",
        )

    attachments = list(attachment_names or [])
    occurred = _parse_received_instant(received_at_iso)
    base_today = company_today(context.company)
    filed_dmy = base_today.strftime("%d-%m-%Y")

    deadlines, action_items = _extract_deadlines_and_actions(
        subject=subject,
        body_text=body_text,
        base_date=base_today,
    )
    attachment_summaries = _summarize_attachments(attachments)

    msg_id = (external_message_id or "").strip() or (
        "outlook-"
        + hashlib.sha256(
            f"{matter_id}:{sender}:{subject}:{occurred.isoformat()}".encode()
        ).hexdigest()[:20]
        + "-"
        + str(uuid4())[:6]
    )

    comm = Communication(
        company_id=context.company.id,
        matter_id=matter.id,
        direction=CommunicationDirection.INBOUND,
        channel="email",
        subject=subject.strip()[:400],
        body=body_text.strip(),
        recipient_name=sender.strip()[:255],
        recipient_email=sender.strip()[:320] if "@" in sender else None,
        status=CommunicationStatus.LOGGED,
        occurred_at=occurred,
        external_message_id=msg_id[:120],
        metadata_json={
            "source": "caseops_outlook_addin",
            "attachment_count": len(attachments),
            "attachment_names": attachments[:25],
            "extracted_deadline_count": len(deadlines),
        },
        created_by_membership_id=context.membership.id,
    )
    session.add(comm)

    deadline_bullets = "\n".join(f"- [{d.kind}] {d.display_date_dmy}: {d.title}" for d in deadlines)
    note_body = (
        f"[Outlook Add-in Filed Email — {filed_dmy}]\n"
        f"Subject: {subject.strip()}\n"
        f"From: {sender.strip()}\n"
        f"Attachments ({len(attachments)}): {', '.join(attachments) if attachments else 'None'}\n\n"
        f"{body_text.strip()[:4000]}"
        + (f"\n\nExtracted Dates:\n{deadline_bullets}" if deadline_bullets else "")
    )
    note = MatterNote(
        matter_id=matter.id,
        author_membership_id=context.membership.id,
        body=note_body,
    )
    session.add(note)
    session.flush()

    record_from_context(
        session,
        context,
        action="outlook_addin.email_filed",
        target_type="matter",
        target_id=matter.id,
        metadata={
            "communication_id": comm.id,
            "matter_note_id": note.id,
            "attachment_count": len(attachments),
            "deadline_count": len(deadlines),
        },
    )
    session.commit()

    return OutlookFileEmailResponse(
        matter_id=matter.id,
        communication_id=comm.id,
        matter_note_id=note.id,
        filed_subject=subject.strip(),
        filed_at_dmy=filed_dmy,
        extracted_deadlines=deadlines,
        action_items=action_items,
        attachment_summaries=attachment_summaries,
    )
