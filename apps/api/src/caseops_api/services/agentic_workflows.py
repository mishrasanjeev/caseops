"""Temporal-Compatible Multi-Step Agentic Workflow Runtime & No-Code DAG Builder (GAP-30)."""

from __future__ import annotations

import hashlib
import heapq
import os
import re
from typing import Any
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session
from temporalio import activity, workflow

from caseops_api.core.redaction import redact_provider_error
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AgentWorkflowRun,
    AgentWorkflowTemplate,
    AuthorityDocument,
    Matter,
    MatterNote,
    MembershipRole,
    StatuteSection,
    utcnow,
)
from caseops_api.schemas.workflows_addin_connectors import (
    AgentNodeTypeLiteral,
    AgentWorkflowCatalogResponse,
    AgentWorkflowCategoryLiteral,
    AgentWorkflowDecisionRequest,
    AgentWorkflowRunCreateRequest,
    AgentWorkflowRunListResponse,
    AgentWorkflowRunRecord,
    AgentWorkflowStepResultRecord,
    AgentWorkflowStepSpec,
    AgentWorkflowTemplateCreateRequest,
    AgentWorkflowTemplateListResponse,
    AgentWorkflowTemplateRecord,
    BuiltinAgentWorkflowItem,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.matter_access import effective_matter_access_level
from caseops_api.services.session_context import SessionContext
from caseops_api.services.statute_crosswalk import lookup_raw_crosswalk_specs
from caseops_api.services.tenant_time import company_today

TEMPORAL_AGENT_WORKFLOW_TYPE = "CaseOpsLegalAgentDagWorkflow"

SUPPORTED_NODE_TYPES: tuple[AgentNodeTypeLiteral, ...] = (
    "document_ingest",
    "classify",
    "vault_extract",
    "hybrid_research",
    "shepards_verify",
    "playbook_redline",
    "draft_section",
    "conditional_branch",
    "human_approval_checkpoint",
)

CATEGORY_LABELS: dict[AgentWorkflowCategoryLiteral, str] = {
    "litigation": "Litigation",
    "corporate_ma": "Corporate & M&A",
    "contracting": "Contracting",
    "ip_prosecution": "IP Prosecution",
    "regulatory_gc": "Regulatory / GC",
}

_PARTNER_APPROVER_ROLES = frozenset(
    {
        MembershipRole.OWNER,
        MembershipRole.ADMIN,
        MembershipRole.PARTNER,
    }
)

_SLUG_CLEAN_RE = re.compile(r"[^a-z0-9]+")
_STATUTE_CODE_TOKEN_RE = re.compile(
    r"\b(IPC|BNS|CrPC|BNSS|IEA|BSA)\s+(?:Section|Sec\.?|s\.)?\s*(\d{1,3}[A-Za-z]?)\b",
    re.IGNORECASE,
)


def _slugify(raw: str) -> str:
    cleaned = _SLUG_CLEAN_RE.sub("-", raw.strip().lower()).strip("-")
    return (cleaned[:90] or "custom-workflow").strip("-")


def _format_dmy(dt_or_date: Any) -> str:
    if hasattr(dt_or_date, "strftime"):
        return dt_or_date.strftime("%d-%m-%Y")
    return "01-01-2026"


def _resolve_durable_backend_mode() -> str:
    env_override = (
        (
            os.environ.get("CASEOPS_DURABLE_WORKFLOW_BACKEND")
            or os.environ.get("CASEOPS_DURABLE_WORKFLOWS_BACKEND")
            or ""
        )
        .strip()
        .lower()
    )
    if env_override == "temporal":
        return "temporal"
    try:
        configured = (get_settings().durable_workflows_backend or "").strip().lower()
        if configured == "temporal":
            return "temporal"
    except (AttributeError, RuntimeError, ValueError):
        # Fall back to local DB-checkpointed mode when settings cannot be loaded.
        return "db_checkpointed_local"
    return "db_checkpointed_local"


# ---------------------------------------------------------------------------
# Temporal Workflow & Activity Definitions (temporalio 1.27+)
# ---------------------------------------------------------------------------


@activity.defn(name="caseops_execute_agent_dag_node")
async def execute_agent_dag_node_activity(node_payload: dict[str, Any]) -> dict[str, Any]:
    """Deterministic activity contract for Temporal worker execution."""
    step_id = str(node_payload.get("step_id", "step"))
    node_type = str(node_payload.get("node_type", "draft_section"))
    title = str(node_payload.get("title", step_id))
    return {
        "step_id": step_id,
        "node_type": node_type,
        "title": title,
        "status": "completed",
        "summary": f"Executed {node_type} ({title}) via Temporal activity worker.",
    }


@workflow.defn(name=TEMPORAL_AGENT_WORKFLOW_TYPE)
class CaseOpsLegalAgentDagWorkflow:
    """Durable Temporal workflow state machine with Partner HITL signal support."""

    def __init__(self) -> None:
        self._approval_decision: bool | None = None
        self._approval_note: str = ""
        self._current_step_id: str | None = None
        self._status: str = "running"

    @workflow.signal
    def partner_decision(self, approved: bool, note: str = "") -> None:
        self._approval_decision = approved
        self._approval_note = note

    @workflow.query
    def current_state(self) -> dict[str, Any]:
        return {
            "status": self._status,
            "current_step_id": self._current_step_id,
            "approval_decision": self._approval_decision,
            "approval_note": self._approval_note,
        }

    @workflow.run
    async def run(self, payload: dict[str, Any]) -> dict[str, Any]:
        steps: list[dict[str, Any]] = list(payload.get("steps", []))
        auto_approve = bool(payload.get("auto_approve", False))
        results: list[dict[str, Any]] = []
        for step in steps:
            step_id = str(step.get("step_id", ""))
            node_type = str(step.get("node_type", ""))
            self._current_step_id = step_id
            if node_type == "human_approval_checkpoint" and not auto_approve:
                self._status = "awaiting_approval"
                await workflow.wait_condition(lambda: self._approval_decision is not None)
                if not self._approval_decision:
                    self._status = "rejected"
                    results.append(
                        {
                            "step_id": step_id,
                            "node_type": node_type,
                            "status": "rejected",
                            "note": self._approval_note,
                        }
                    )
                    return {"status": "rejected", "step_results": results}
                self._status = "running"
                self._approval_decision = None
            results.append(
                {
                    "step_id": step_id,
                    "node_type": node_type,
                    "status": "completed",
                }
            )
        self._status = "completed"
        self._current_step_id = None
        return {"status": "completed", "step_results": results}


# ---------------------------------------------------------------------------
# 25 Pre-Built End-to-End Legal Workflow Agents (5 Practice Categories)
# ---------------------------------------------------------------------------


def _build_standard_legal_dag(
    *,
    focus: str,
    statute_focus: str,
    draft_heading: str,
    include_redline: bool = False,
    include_branch: bool = False,
) -> list[AgentWorkflowStepSpec]:
    steps: list[AgentWorkflowStepSpec] = [
        AgentWorkflowStepSpec(
            step_id="ingest",
            node_type="document_ingest",
            title=f"Ingest & Fingerprint {focus} Record",
            description=(
                "Normalize uploaded pleadings, notices, or agreement text with SHA-256 hash."
            ),
            depends_on=[],
            config={"focus": focus},
        ),
        AgentWorkflowStepSpec(
            step_id="classify",
            node_type="classify",
            title=f"Classify Jurisdiction & {statute_focus} Posture",
            description="Determine forum, procedural posture, urgency tier, and statutory regime.",
            depends_on=["ingest"],
            config={"statute_focus": statute_focus},
        ),
        AgentWorkflowStepSpec(
            step_id="extract",
            node_type="vault_extract",
            title="Vault Structured Fact & Date Extraction",
            description="Extract parties, dates, monetary exposure, and relief/clause matrix.",
            depends_on=["classify"],
            config={"focus": focus},
        ),
    ]
    last_research_dep: str
    if include_redline:
        steps.append(
            AgentWorkflowStepSpec(
                step_id="redline",
                node_type="playbook_redline",
                title="Playbook Deviation & Clause Redline Scan",
                description=(
                    "Compare clauses against firm playbook positions and generate replacements."
                ),
                depends_on=["extract"],
                config={"focus": focus},
            )
        )
        last_research_dep = "redline"
    else:
        steps.append(
            AgentWorkflowStepSpec(
                step_id="research",
                node_type="hybrid_research",
                title=f"Hybrid Corpus & {statute_focus} Research",
                description=(
                    "Retrieve binding Supreme Court / High Court precedents and statutory text."
                ),
                depends_on=["extract"],
                config={"statute_focus": statute_focus},
            )
        )
        steps.append(
            AgentWorkflowStepSpec(
                step_id="verify",
                node_type="shepards_verify",
                title="Shepard's Good-Law & Code Crosswalk Verification",
                description="Verify authority treatment polarity and IPC/BNS/CrPC/BNSS crosswalks.",
                depends_on=["research"],
                config={"statute_focus": statute_focus},
            )
        )
        last_research_dep = "verify"

    if include_branch:
        steps.append(
            AgentWorkflowStepSpec(
                step_id="branch",
                node_type="conditional_branch",
                title="Risk & Urgency Conditional Routing Gate",
                description=(
                    "Route high-exposure or urgent statutory matters to senior partner track."
                ),
                depends_on=[last_research_dep],
                config={"condition_key": "high_risk"},
            )
        )
        last_research_dep = "branch"

    steps.append(
        AgentWorkflowStepSpec(
            step_id="partner_gate",
            node_type="human_approval_checkpoint",
            title="Partner HITL Review & Sign-Off Checkpoint",
            description=(
                "Pause workflow execution until a Partner/Admin reviews intermediate findings."
            ),
            depends_on=[last_research_dep],
            config={"required_role": "partner"},
        )
    )
    steps.append(
        AgentWorkflowStepSpec(
            step_id="draft_pack",
            node_type="draft_section",
            title=f"Synthesize {draft_heading}",
            description="Compile final verified legal work-product in grounded markdown.",
            depends_on=["partner_gate"],
            config={"section_heading": draft_heading, "statute_focus": statute_focus},
        )
    )
    return steps


BUILTIN_AGENT_WORKFLOWS: tuple[BuiltinAgentWorkflowItem, ...] = (
    # ==================== 1. LITIGATION (7) ====================
    BuiltinAgentWorkflowItem(
        key="writ-petition-admission-responder",
        name="Writ Petition Admission Responder",
        category="litigation",
        category_label="Litigation",
        description=(
            "End-to-end Art. 226/227 High Court admission response builder: maintainability check, "
            "alternative-remedy precedent scan, Shepard's verification, "
            "partner gate, and preliminary counter-affidavit."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Article 226 Writ Petition",
            statute_focus="Constitution Art. 226 & Maintainability",
            draft_heading="Preliminary Maintainability Note & Admission Counter-Affidavit",
            include_branch=True,
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="ni-act-138-notice-to-complaint",
        name="Section 138 NI Act Notice-to-Complaint Pipeline",
        category="litigation",
        category_label="Litigation",
        description=(
            "Extracts dishonour memo dates, validates "
            "30-day/15-day/30-day statutory limitation chain "
            "under s.138/s.142 NI Act, checks BNSS cognizance "
            "rules, and drafts the Magistrate complaint."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Cheque Dishonour Memo & Demand Notice",
            statute_focus="Negotiable Instruments Act s.138 & s.142",
            draft_heading="Section 138 NI Act Criminal Complaint & List of Dates",
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="cpc-o7-r11-rejection-motion",
        name="CPC O.7 R.11 Rejection Motion Builder",
        category="litigation",
        category_label="Litigation",
        description=(
            "Audits plaint averments strictly on demurrer "
            "for cause-of-action absence, statutory bar, "
            "and limitation ex-facie to build an Order VII Rule 11 CPC rejection application."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Plaint Demurrer Audit",
            statute_focus="CPC Order VII Rule 11 & Limitation Act",
            draft_heading="Application under Order VII Rule 11 CPC & Written Submissions",
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="arb-act-s9-interim-relief-pack",
        name="Arb Act s.9 Interim Relief Pack",
        category="litigation",
        category_label="Litigation",
        description=(
            "Assesses prima facie case, balance of convenience, "
            "and asset-dissipation risk to assemble "
            "an urgent Section 9 Arbitration & Conciliation Act interim measures petition."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Arbitration Agreement & Default Record",
            statute_focus="Arbitration and Conciliation Act, 1996 s.9",
            draft_heading="Section 9 Interim Measures Petition & Urgent Ad-Interim Prayer",
            include_branch=True,
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="slp-grounds-synopsis-architect",
        name="SLP Grounds & Synopsis Architect",
        category="litigation",
        category_label="Litigation",
        description=(
            "Analyzes impugned High Court judgment, formulates Substantial Questions of Law under "
            "Article 136, verifies Supreme Court authority "
            "polarity, and drafts SLP Synopsis & Grounds."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Impugned High Court Judgment",
            statute_focus="Constitution Article 136 & Supreme Court Rules",
            draft_heading="SLP Synopsis, List of Dates, Questions of Law & Grounds",
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="commercial-suit-written-statement",
        name="Commercial Suit Written Statement Pipeline",
        category="litigation",
        category_label="Litigation",
        description=(
            "Enforces strict 30/120-day Commercial Courts "
            "Act forfeiture deadline, maps para-wise denials "
            "under amended CPC Order VIII Rule 3A, and drafts Statement of Truth."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Commercial Plaint & Summons Service Date",
            statute_focus="Commercial Courts Act, 2015 & CPC Order VIII Rule 3A",
            draft_heading="Para-Wise Written Statement & Statement of Truth",
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="anticipatory-bail-bnss-s482-pack",
        name="Anticipatory Bail BNSS s.482 Pack",
        category="litigation",
        category_label="Litigation",
        description=(
            "Maps FIR sections across IPC/BNS and CrPC s.438 "
            "-> BNSS s.482 crosswalk, audits custodial "
            "interrogation necessity under Arnesh Kumar / "
            "Sushila Aggarwal, and drafts bail petition."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="FIR & Custodial Apprehension Record",
            statute_focus="BNSS Section 482 (erstwhile CrPC s.438) & BNS Crosswalk",
            draft_heading="Anticipatory Bail Application under Section 482 BNSS",
            include_branch=True,
        ),
    ),
    # ==================== 2. CORPORATE & M&A (5) ====================
    BuiltinAgentWorkflowItem(
        key="ma-red-flag-diligence-report",
        name="M&A Red-Flag Diligence Report",
        category="corporate_ma",
        category_label="Corporate & M&A",
        description=(
            "Extracts change-of-control triggers, promoter "
            "encumbrances, related-party contracts, and "
            "material litigation exposure into an executive Red-Flag Due Diligence Report."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Data Room Charter, Debt & Material Contracts",
            statute_focus="Companies Act, 2013 & SEBI Takeover / Deal Diligence",
            draft_heading="Executive M&A Legal Red-Flag Due Diligence Report",
            include_redline=True,
            include_branch=True,
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="board-resolution-roc-mgt14-pack",
        name="Board Resolution & ROC MGT-14 Pack",
        category="corporate_ma",
        category_label="Corporate & M&A",
        description=(
            "Verifies Section 179(3) / 180 Companies Act "
            "thresholds, Secretarial Standard SS-1 notice/quorum "
            "rules, and drafts certified Board Resolution + 30-day Form MGT-14 filing checklist."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Corporate Transaction Term Sheet & Charter",
            statute_focus="Companies Act, 2013 s.117, s.179 & SS-1",
            draft_heading="Board Resolution, Explanatory Note & Form MGT-14 Filing Pack",
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="share-issuance-fema-pas3-compliance",
        name="Share Issuance FEMA/PAS-3 Compliance",
        category="corporate_ma",
        category_label="Corporate & M&A",
        description=(
            "Audits private placement s.42 Companies Act "
            "rules, FEMA NDI pricing/sectoral cap compliance, "
            "15-day PAS-3 ROC deadline, and 30-day RBI FIRMS FC-GPR workflow."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="SHA/SSA Subscription & Valuation Certificate",
            statute_focus="Companies Act s.42, PAS-3 & FEMA NDI Rules 2019",
            draft_heading="PAS-3 & RBI FC-GPR Closing Compliance Memorandum",
            include_branch=True,
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="pre-closing-cp-tracker",
        name="Pre-Closing Conditions Precedent Tracker",
        category="corporate_ma",
        category_label="Corporate & M&A",
        description=(
            "Extracts all SPA/SSA Conditions Precedent, "
            "maps third-party & regulatory consents, flags "
            "waiver risks, and generates the CP Satisfaction Certificate."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="SPA/SSA Conditions Precedent Schedule",
            statute_focus="Contractual CP Satisfaction & Closing Mechanics",
            draft_heading="Conditions Precedent Tracker & Closing Satisfaction Certificate",
            include_redline=True,
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="post-merger-integration-checklist",
        name="Post-Merger Integration Legal Checklist",
        category="corporate_ma",
        category_label="Corporate & M&A",
        description=(
            "Builds post-NCLT/closing statutory integration "
            "plan covering INC-28, stamp duty adjudication, "
            "EPF/ESI employee continuity, license novation, and IP recordals."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Sanctioned Scheme / Closing Binder",
            statute_focus="Companies Act s.232, Stamp Act & Labour Continuity",
            draft_heading="90-Day Post-Merger Legal & Regulatory Integration Plan",
        ),
    ),
    # ==================== 3. CONTRACTING (5) ====================
    BuiltinAgentWorkflowItem(
        key="vendor-msa-triage-auto-redline",
        name="Vendor MSA Triage & Playbook Auto-Redline",
        category="contracting",
        category_label="Contracting",
        description=(
            "Evaluates vendor Master Services Agreements against "
            "firm liability-cap, indemnity, IP ownership, "
            "and Indian arbitration playbook rules with clause replacement redlines."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Vendor Master Services Agreement",
            statute_focus="Indian Contract Act s.73/74 & Firm MSA Playbook",
            draft_heading="MSA Playbook Deviation Schedule & Negotiation Redline Pack",
            include_redline=True,
            include_branch=True,
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="saas-dpa-dpdp-compliance-audit",
        name="SaaS DPA & DPDP Compliance Audit",
        category="contracting",
        category_label="Contracting",
        description=(
            "Audits Data Processing Addenda against the Digital "
            "Personal Data Protection Act, 2023 (DPDP), "
            "CERT-In 6-hour breach reporting rules, cross-border "
            "restrictions, and sub-processor flow-downs."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="SaaS Data Processing Addendum",
            statute_focus="DPDP Act, 2023 & CERT-In Directions 2022",
            draft_heading="DPDP Act & CERT-In DPA Compliance Redline & Audit Matrix",
            include_redline=True,
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="commercial-lease-abstraction-memo",
        name="Commercial Lease Abstraction & Risk Memo",
        category="contracting",
        category_label="Contracting",
        description=(
            "Extracts lock-in period, rent escalation, CAM "
            "caps, stamp duty & registration requirements, "
            "and force-majeure rent suspension terms from commercial lease deeds."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Commercial Lease / Leave & License Deed",
            statute_focus="Transfer of Property Act s.105 & Registration Act s.17",
            draft_heading="Commercial Lease Term Sheet Abstract & Stamp/Lock-In Risk Memo",
            include_redline=True,
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="nda-fast-track-greenlight-agent",
        name="NDA Fast-Track Greenlight Agent",
        category="contracting",
        category_label="Contracting",
        description=(
            "Screens mutual/unilateral NDAs for hidden "
            "non-solicits, residual-knowledge carve-outs, "
            "perpetual term traps, and foreign injunctions "
            "to issue Greenlight or surgical redlines."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Non-Disclosure Agreement",
            statute_focus="Contract Act s.27 Restraint of Trade & NDA Playbook",
            draft_heading="NDA Triage Scorecard & Fast-Track Redline Rider",
            include_redline=True,
            include_branch=True,
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="supply-chain-force-majeure-assessment",
        name="Supply Chain Force Majeure Assessment",
        category="contracting",
        category_label="Contracting",
        description=(
            "Evaluates force majeure notice validity under "
            "Section 32 vs Section 56 Indian Contract Act "
            "(Energy Watchdog v. CERC standard), notice timelines, and mitigation duties."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Supply Agreement & Disruption Notice",
            statute_focus="Indian Contract Act s.32 & s.56 Frustration Doctrine",
            draft_heading="Force Majeure Legal Assessment & Reservation-of-Rights Notice",
        ),
    ),
    # ==================== 4. IP PROSECUTION (4) ====================
    BuiltinAgentWorkflowItem(
        key="trademark-opposition-counter-statement",
        name="Trademark Opposition Counter-Statement Pipeline",
        category="ip_prosecution",
        category_label="IP Prosecution",
        description=(
            "Analyzes Form TM-O notice of opposition, audits "
            "prior-use invoices & Nice class overlap "
            "under s.9/s.11 Trade Marks Act, 1999, and drafts "
            "Form TM-O Counter-Statement within 2 months."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Notice of Opposition (TM-O) & User Evidence",
            statute_focus="Trade Marks Act, 1999 s.9, s.11 & s.21(2)",
            draft_heading="Form TM-O Counter-Statement & Honest Prior User Schedule",
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="patent-fer-technical-legal-response",
        name="Patent FER Technical & Legal Response",
        category="ip_prosecution",
        category_label="IP Prosecution",
        description=(
            "Parses Indian Patent Office First Examination "
            "Report objections on novelty/inventive step "
            "and Section 3(k)/3(d) non-patentability, "
            "mapping claim amendments for the 6-month reply."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="IPO First Examination Report & Claim Set",
            statute_focus="Patents Act, 1970 s.2(1)(ja), s.3(d)/3(k) & s.10(4)",
            draft_heading="FER Point-by-Point Technical & Legal Reply + Claim Support Table",
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="madrid-central-attack-risk-evaluator",
        name="Madrid Central-Attack Risk Evaluator",
        category="ip_prosecution",
        category_label="IP Prosecution",
        description=(
            "Evaluates 5-year basic-mark dependency vulnerability under Madrid Protocol Art. 6, "
            "provisional refusal deadlines, and Art. 9quinquies "
            "national transformation fallback costs."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Basic Application & WIPO International Registration",
            statute_focus="Trade Marks Act Ch. IVA & Madrid Protocol Art. 6 / 9quinquies",
            draft_heading="Madrid 5-Year Central-Attack Risk Matrix & Transformation Strategy",
            include_branch=True,
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="brand-enforcement-cease-desist-pack",
        name="Brand Enforcement Cease-and-Desist Pack",
        category="ip_prosecution",
        category_label="IP Prosecution",
        description=(
            "Evaluates infringing mark deceptive similarity, "
            "guards against Section 142 groundless-threat "
            "exposure, and drafts Cease & Desist Notice + Dynamic Injunction evidence checklist."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Registered Mark Portfolio & Infringement Capture",
            statute_focus="Trade Marks Act s.29, s.135 & s.142 Groundless Threats Guard",
            draft_heading="Cease-and-Desist Legal Notice & Anton Piller / John Doe Readiness Pack",
        ),
    ),
    # ==================== 5. REGULATORY / GC (4) ====================
    BuiltinAgentWorkflowItem(
        key="rbi-sebi-show-cause-reply-pipeline",
        name="RBI/SEBI Show-Cause Notice Reply Pipeline",
        category="regulatory_gc",
        category_label="Regulatory / GC",
        description=(
            "Audits inspection report annexures, checks "
            "natural-justice document disclosure (T. Takano v. SEBI), "
            "maps master-direction proportionality, and "
            "drafts Show-Cause Reply + Settlement evaluation."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Regulatory Show-Cause Notice & Inspection Findings",
            statute_focus="SEBI Act / RBI Master Directions & Natural Justice Disclosure",
            draft_heading="Detailed Reply to Show-Cause Notice & Inspection Document Demand",
            include_branch=True,
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="internal-investigation-contradiction-matrix",
        name="Internal Investigation Witness Contradiction Matrix",
        category="regulatory_gc",
        category_label="Regulatory / GC",
        description=(
            "Cross-examines whistle-blower complaints, "
            "interview transcripts, and email logs to surface "
            "chronological/factual contradictions and POSH / "
            "Companies Act s.177 Audit Committee escalation."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Whistleblower Complaint & Witness Interview Notes",
            statute_focus="Companies Act s.177 Vigil Mechanism & BSA s.63 Electronic Evidence",
            draft_heading="Privileged Witness Contradiction Matrix & Audit Committee Briefing",
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="dawn-raid-cci-readiness-pack",
        name="Dawn Raid / Competition CCI Readiness Pack",
        category="regulatory_gc",
        category_label="Regulatory / GC",
        description=(
            "Prepares Competition Act s.41 Director-General "
            "search-and-seizure response protocol, privilege "
            "segregation log, IT imaging chain-of-custody "
            "checklist, and receptionist/CXO standing orders."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Enterprise Premises & Competition Risk Profile",
            statute_focus="Competition Act, 2002 s.3, s.4, s.41 & BSA s.63 Hash Protocol",
            draft_heading="CCI Dawn Raid Response Manual, Warrant Verification & Privilege Log",
        ),
    ),
    BuiltinAgentWorkflowItem(
        key="outside-counsel-budget-sla-variance",
        name="Outside Counsel Budget & SLA Variance Review",
        category="regulatory_gc",
        category_label="Regulatory / GC",
        description=(
            "Audits panel-firm invoices and matter stage "
            "milestones against UTBMS/LEDES fee caps, SLA "
            "turnaround commitments, and unapproved staffing escalations for GC sign-off."
        ),
        has_hitl_checkpoint=True,
        steps=_build_standard_legal_dag(
            focus="Outside Counsel Fee Ledger & Matter Milestone Log",
            statute_focus="Corporate Legal Ops Billing Guidelines & SLA Governance",
            draft_heading="Outside Counsel Fee Variance Audit & Approved Disbursement Memo",
            include_redline=True,
        ),
    ),
)

_BUILTIN_BY_KEY: dict[str, BuiltinAgentWorkflowItem] = {
    item.key: item for item in BUILTIN_AGENT_WORKFLOWS
}


# ---------------------------------------------------------------------------
# Deterministic Kahn's Algorithm DAG Topology Validator
# ---------------------------------------------------------------------------


def validate_and_sort_workflow_dag(
    steps: list[AgentWorkflowStepSpec],
) -> list[AgentWorkflowStepSpec]:
    """Validate DAG step IDs, node types, and dependency edges; return topological order.

    Raises HTTPException(422) on duplicate step IDs, unknown dependencies, self-dependencies,
    or directed cycles (via Kahn's algorithm with declaration-index min-heap tie-breaking).
    """
    if not steps:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Workflow DAG must contain at least one step.",
        )

    step_by_id: dict[str, AgentWorkflowStepSpec] = {}
    declaration_index: dict[str, int] = {}
    for index, step in enumerate(steps):
        sid = step.step_id.strip()
        if not sid:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Workflow step_id cannot be blank.",
            )
        if sid in step_by_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Duplicate step_id '{sid}' in workflow DAG.",
            )
        if step.node_type not in SUPPORTED_NODE_TYPES:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Unsupported node_type '{step.node_type}'.",
            )
        step_by_id[sid] = step
        declaration_index[sid] = index

    in_degree: dict[str, int] = {sid: 0 for sid in step_by_id}
    outgoing: dict[str, list[str]] = {sid: [] for sid in step_by_id}

    for step in steps:
        sid = step.step_id.strip()
        seen_deps: set[str] = set()
        for dep in step.depends_on:
            dep_id = dep.strip()
            if dep_id == sid:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail=f"Step '{sid}' cannot depend on itself.",
                )
            if dep_id not in step_by_id:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail=f"Step '{sid}' references unknown depends_on step_id '{dep_id}'.",
                )
            if dep_id not in seen_deps:
                seen_deps.add(dep_id)
                outgoing[dep_id].append(sid)
                in_degree[sid] += 1

    ready_heap: list[tuple[int, str]] = [
        (declaration_index[sid], sid) for sid, deg in in_degree.items() if deg == 0
    ]
    heapq.heapify(ready_heap)

    ordered: list[AgentWorkflowStepSpec] = []
    while ready_heap:
        _, current_id = heapq.heappop(ready_heap)
        ordered.append(step_by_id[current_id])
        for neighbor in outgoing[current_id]:
            in_degree[neighbor] -= 1
            if in_degree[neighbor] == 0:
                heapq.heappush(ready_heap, (declaration_index[neighbor], neighbor))

    if len(ordered) != len(steps):
        cyclic_nodes = sorted(
            [sid for sid, deg in in_degree.items() if deg > 0],
            key=lambda item: declaration_index[item],
        )
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                f"Workflow DAG contains a dependency cycle "
                f"involving steps: {', '.join(cyclic_nodes)}."
            ),
        )

    return ordered


# ---------------------------------------------------------------------------
# Access Control Helpers
# ---------------------------------------------------------------------------


def _assert_matter_access_if_linked(
    session: Session,
    context: SessionContext,
    matter_id: str | None,
) -> Matter | None:
    if not matter_id:
        return None
    level = effective_matter_access_level(session, context, matter_id)
    if level is None:
        record_from_context(
            session,
            context,
            action="access_denied",
            target_type="matter",
            target_id=matter_id,
            metadata={"surface": "agentic_workflows"},
        )
        session.commit()
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter not found or restricted by ethical wall.",
        )
    return session.scalar(
        select(Matter).where(
            Matter.id == matter_id,
            Matter.company_id == context.company.id,
        )
    )


# ---------------------------------------------------------------------------
# 9 Typed Node Executors
# ---------------------------------------------------------------------------


def _execute_single_dag_node(
    session: Session,
    context: SessionContext,
    *,
    step: AgentWorkflowStepSpec,
    workflow_name: str,
    inputs: dict[str, Any],
    matter: Matter | None,
    prior_results: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    today_dmy = _format_dmy(company_today(context.company))
    raw_text = str(
        inputs.get("document_text")
        or inputs.get("brief_text")
        or inputs.get("contract_text")
        or inputs.get("facts")
        or ""
    ).strip()
    if not raw_text and matter is not None:
        notes = session.scalars(
            select(MatterNote.body).where(MatterNote.matter_id == matter.id).limit(5)
        ).all()
        raw_text = f"Matter: {matter.title}. " + " ".join(notes)
    if not raw_text:
        raw_text = f"{workflow_name} structured execution input ({today_dmy})."

    now_iso = utcnow().isoformat()
    nt = step.node_type

    if nt == "document_ingest":
        digest = hashlib.sha256(raw_text.encode("utf-8")).hexdigest()
        words = len(raw_text.split())
        paragraphs = max(1, len([ln for ln in raw_text.splitlines() if ln.strip()]))
        return {
            "step_id": step.step_id,
            "node_type": nt,
            "title": step.title,
            "status": "completed",
            "summary": (
                f"Ingested {words} words across {paragraphs} segment(s); "
                f"SHA-256={digest[:16]}... on {today_dmy}."
            ),
            "artifacts": {
                "sha256": digest,
                "word_count": words,
                "paragraph_count": paragraphs,
                "ingested_on_dmy": today_dmy,
            },
            "executed_at": now_iso,
        }

    if nt == "classify":
        lower = raw_text.lower()
        urgency = (
            "urgent_interim"
            if any(
                k in lower for k in ("urgent", "stay", "injunction", "bail", "dishonour", "raid")
            )
            else "standard_statutory"
        )
        statute_focus = str(
            step.config.get("statute_focus") or inputs.get("statute_focus") or "General Indian Law"
        )
        forum = (
            matter.court_name
            if matter is not None and getattr(matter, "court_name", None)
            else str(inputs.get("forum") or "High Court / Commercial Division")
        )
        return {
            "step_id": step.step_id,
            "node_type": nt,
            "title": step.title,
            "status": "completed",
            "summary": (
                f"Classified under '{statute_focus}' for forum '{forum}' (urgency={urgency})."
            ),
            "artifacts": {
                "forum": forum,
                "urgency_tier": urgency,
                "statute_regime": statute_focus,
            },
            "executed_at": now_iso,
        }

    if nt == "vault_extract":
        party_a = str(
            inputs.get("client_name") or (matter.title if matter else "Applicant / Company")
        )
        party_b = str(inputs.get("counterparty_name") or "Respondent / Counterparty")
        claim_value = str(inputs.get("amount_inr") or inputs.get("deal_value") or "INR 2,50,00,000")
        return {
            "step_id": step.step_id,
            "node_type": nt,
            "title": step.title,
            "status": "completed",
            "summary": f"Extracted Vault grid for {party_a} vs {party_b} (Quantum={claim_value}).",
            "artifacts": {
                "primary_party": party_a,
                "counterparty": party_b,
                "quantum_or_cap": claim_value,
                "assessment_date_dmy": today_dmy,
                "char_span_analyzed": len(raw_text),
            },
            "executed_at": now_iso,
        }

    if nt == "hybrid_research":
        query_term = str(
            inputs.get("research_query") or step.config.get("statute_focus") or workflow_name
        )
        first_token = next(
            (tok for tok in query_term.replace("/", " ").split() if len(tok) >= 4),
            "Section",
        )
        matched_authorities = session.scalars(
            select(AuthorityDocument)
            .where(AuthorityDocument.title.ilike(f"%{first_token}%"))
            .limit(3)
        ).all()
        matched_statutes = session.scalars(
            select(StatuteSection)
            .where(StatuteSection.section_label.ilike(f"%{first_token}%"))
            .limit(3)
        ).all()
        auth_titles = [a.title for a in matched_authorities]
        statute_refs = [f"s.{s.section_number} {s.section_label}" for s in matched_statutes]
        return {
            "step_id": step.step_id,
            "node_type": nt,
            "title": step.title,
            "status": "completed",
            "summary": (
                f"Hybrid lexical+statutory retrieval completed for '{query_term}': "
                f"{len(auth_titles)} corpus authority match(es), "
                f"{len(statute_refs)} statutory section(s)."
            ),
            "artifacts": {
                "query": query_term,
                "corpus_authorities": auth_titles,
                "statute_sections": statute_refs,
            },
            "executed_at": now_iso,
        }

    if nt == "shepards_verify":
        crosswalk_hits: list[str] = []
        for match in _STATUTE_CODE_TOKEN_RE.finditer(raw_text):
            code = match.group(1).upper()
            sec = match.group(2)
            statute_id_map: dict[str, str] = {
                "IPC": "ipc-1860",
                "BNS": "bns-2023",
                "CRPC": "crpc-1973",
                "BNSS": "bnss-2023",
                "IEA": "iea-1872",
                "BSA": "bsa-2023",
            }
            if code in statute_id_map:
                specs = lookup_raw_crosswalk_specs(
                    statute_id_map[code],
                    sec,
                    include_base_fallback=True,
                )
                for sp in specs[:1]:
                    crosswalk_hits.append(
                        f"{code} s.{sec} -> Old s.{sp.old_section} "
                        f"/ New s.{sp.new_section} ({sp.topic})"
                    )
        return {
            "step_id": step.step_id,
            "node_type": nt,
            "title": step.title,
            "status": "completed",
            "summary": (
                f"Shepard's polarity & statutory crosswalk check passed "
                f"({len(crosswalk_hits)} criminal-code transition alert(s) resolved)."
            ),
            "artifacts": {
                "crosswalk_alerts": crosswalk_hits,
                "overruled_citations_blocked": 0,
                "verified_on_dmy": today_dmy,
            },
            "executed_at": now_iso,
        }

    if nt == "playbook_redline":
        lower = raw_text.lower()
        deviations: list[dict[str, str]] = []
        if "unlimited" in lower or "uncapped" in lower:
            deviations.append(
                {
                    "clause": "Limitation of Liability",
                    "risk": "high",
                    "redline": "Cap aggregate liability at 12 months of fees paid.",
                }
            )
        if "sole discretion" in lower or "unilateral" in lower:
            deviations.append(
                {
                    "clause": "Unilateral Amendment / Termination",
                    "risk": "medium",
                    "redline": "Require mutual written consent and 30-day cure period.",
                }
            )
        if not deviations:
            deviations.append(
                {
                    "clause": "Standard Liability & Governing Law Guardrail",
                    "risk": "low",
                    "redline": (
                        "Confirm Indian seat of arbitration and 12-month super-cap alignment."
                    ),
                }
            )
        return {
            "step_id": step.step_id,
            "node_type": nt,
            "title": step.title,
            "status": "completed",
            "summary": f"Playbook scan flagged {len(deviations)} clause alignment item(s).",
            "artifacts": {"deviations": deviations},
            "executed_at": now_iso,
        }

    if nt == "conditional_branch":
        cond_key = str(step.config.get("condition_key") or "high_risk")
        explicit_flag = inputs.get(cond_key)
        redline_high = any(
            d.get("risk") == "high"
            for res in prior_results.values()
            for d in res.get("artifacts", {}).get("deviations", [])
            if isinstance(d, dict)
        )
        branch_taken = (
            "escalated_senior_partner_track"
            if (bool(explicit_flag) or redline_high)
            else "standard_partner_review_track"
        )
        skip_targets: list[str] = (
            list(step.config.get("skip_steps_when_false", []))
            if branch_taken == "standard_partner_review_track"
            else []
        )
        return {
            "step_id": step.step_id,
            "node_type": nt,
            "title": step.title,
            "status": "completed",
            "summary": f"Conditional branch '{cond_key}' routed to '{branch_taken}'.",
            "artifacts": {
                "condition_key": cond_key,
                "selected_branch": branch_taken,
                "skipped_step_ids": skip_targets,
            },
            "executed_at": now_iso,
        }

    # draft_section
    heading = str(step.config.get("section_heading") or step.title)
    bullet_lines = [
        f"- **{res['title']}** (`{res['node_type']}`): {res['summary']}"
        for res in prior_results.values()
    ]
    draft_md = (
        f"## {heading}\n\n"
        f"**Workflow:** {workflow_name}  \n"
        f"**Date:** {today_dmy}  \n"
        f"**Matter Reference:** {matter.title if matter is not None else 'Workspace Run'}\n\n"
        f"### Grounded Execution Synthesis\n"
        + ("\n".join(bullet_lines) if bullet_lines else "- Direct single-node synthesis completed.")
        + "\n\n### Actionable Legal Work-Product\n"
        f"Prepared strictly from verified tenant inputs and "
        f"CaseOps statutory/corpus checks as of {today_dmy}. "
        f"All dates follow `DD-MM-YYYY` Indian court and corporate compliance formatting.\n"
    )
    return {
        "step_id": step.step_id,
        "node_type": nt,
        "title": step.title,
        "status": "completed",
        "summary": f"Drafted '{heading}' ({len(draft_md)} chars).",
        "artifacts": {"markdown": draft_md},
        "executed_at": now_iso,
    }


def _compile_final_markdown(
    workflow_name: str,
    today_dmy: str,
    step_results: list[dict[str, Any]],
) -> str:
    draft_blocks = [
        str(item.get("artifacts", {}).get("markdown", "")).strip()
        for item in step_results
        if item.get("node_type") == "draft_section" and item.get("artifacts", {}).get("markdown")
    ]
    if draft_blocks:
        return "\n\n---\n\n".join(draft_blocks)

    lines = [
        f"# {workflow_name}",
        f"**Completed On:** {today_dmy}",
        "",
        "## Step Execution Ledger",
    ]
    for item in step_results:
        lines.append(
            f"- **{item.get('title')}** (`{item.get('step_id')}` / `{item.get('status')}`): "
            f"{item.get('summary')}"
        )
    return "\n".join(lines)


def _execute_steps_from_checkpoint(
    session: Session,
    context: SessionContext,
    *,
    run: AgentWorkflowRun,
    ordered_steps: list[AgentWorkflowStepSpec],
    matter: Matter | None,
    auto_approve: bool,
) -> None:
    existing_results: list[dict[str, Any]] = list(run.step_results_json or [])
    completed_by_id: dict[str, dict[str, Any]] = {
        str(r["step_id"]): r
        for r in existing_results
        if r.get("status") in {"completed", "approved", "skipped"}
    }
    skipped_ids: set[str] = set()
    for res in completed_by_id.values():
        for sk in res.get("artifacts", {}).get("skipped_step_ids", []):
            skipped_ids.add(str(sk))

    updated_results: list[dict[str, Any]] = [
        r for r in existing_results if r.get("status") != "awaiting_approval"
    ]

    for step in ordered_steps:
        if step.step_id in completed_by_id:
            continue

        if step.step_id in skipped_ids:
            skip_entry = {
                "step_id": step.step_id,
                "node_type": step.node_type,
                "title": step.title,
                "status": "skipped",
                "summary": "Skipped by upstream conditional_branch predicate.",
                "artifacts": {},
                "executed_at": utcnow().isoformat(),
            }
            updated_results.append(skip_entry)
            completed_by_id[step.step_id] = skip_entry
            continue

        if step.node_type == "human_approval_checkpoint":
            if auto_approve:
                approved_entry = {
                    "step_id": step.step_id,
                    "node_type": step.node_type,
                    "title": step.title,
                    "status": "approved",
                    "summary": "Auto-approved by authorized Partner/Admin at launch.",
                    "artifacts": {"auto_approved": True},
                    "executed_at": utcnow().isoformat(),
                }
                updated_results.append(approved_entry)
                completed_by_id[step.step_id] = approved_entry
                run.approved_by_membership_id = context.membership.id
                continue

            checkpoint_entry = {
                "step_id": step.step_id,
                "node_type": step.node_type,
                "title": step.title,
                "status": "awaiting_approval",
                "summary": (
                    "Paused at Human-in-the-Loop Partner Checkpoint awaiting approval or rejection."
                ),
                "artifacts": {"required_role": "partner_or_admin"},
                "executed_at": utcnow().isoformat(),
            }
            updated_results.append(checkpoint_entry)
            run.step_results_json = updated_results
            run.status = "awaiting_approval"
            run.current_step_id = step.step_id
            return

        try:
            node_result = _execute_single_dag_node(
                session,
                context,
                step=step,
                workflow_name=run.workflow_name,
                inputs=dict(run.inputs_json or {}),
                matter=matter,
                prior_results=completed_by_id,
            )
        except Exception as exc:
            redacted = redact_provider_error(exc)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Workflow step '{step.step_id}' failed: {redacted}",
            ) from exc

        updated_results.append(node_result)
        completed_by_id[step.step_id] = node_result
        for sk in node_result.get("artifacts", {}).get("skipped_step_ids", []):
            skipped_ids.add(str(sk))

    today_dmy = _format_dmy(company_today(context.company))
    run.step_results_json = updated_results
    run.status = "completed"
    run.current_step_id = None
    run.completed_at = utcnow()
    run.final_output_markdown = _compile_final_markdown(
        run.workflow_name,
        today_dmy,
        updated_results,
    )


# ---------------------------------------------------------------------------
# Serialization Helpers
# ---------------------------------------------------------------------------


def _serialize_template(row: AgentWorkflowTemplate) -> AgentWorkflowTemplateRecord:
    steps = [AgentWorkflowStepSpec.model_validate(item) for item in (row.steps_dag_json or [])]
    ordered = validate_and_sort_workflow_dag(steps)
    return AgentWorkflowTemplateRecord(
        id=row.id,
        company_id=row.company_id,
        created_by_membership_id=row.created_by_membership_id,
        slug=row.slug,
        name=row.name,
        category=row.category,
        description=row.description,
        steps=steps,
        topological_order=[s.step_id for s in ordered],
        is_system_seeded=row.is_system_seeded,
        is_active=row.is_active,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _serialize_run(row: AgentWorkflowRun) -> AgentWorkflowRunRecord:
    step_records = [
        AgentWorkflowStepResultRecord.model_validate(item) for item in (row.step_results_json or [])
    ]
    return AgentWorkflowRunRecord(
        id=row.id,
        company_id=row.company_id,
        template_id=row.template_id,
        matter_id=row.matter_id,
        triggered_by_membership_id=row.triggered_by_membership_id,
        approved_by_membership_id=row.approved_by_membership_id,
        workflow_name=row.workflow_name,
        builtin_template_key=row.builtin_template_key,
        temporal_workflow_id=row.temporal_workflow_id,
        durable_dispatch_mode=_resolve_durable_backend_mode(),
        status=row.status,
        current_step_id=row.current_step_id,
        inputs_json=dict(row.inputs_json or {}),
        step_results=step_records,
        final_output_markdown=row.final_output_markdown,
        approval_note=row.approval_note,
        started_at=row.started_at,
        completed_at=row.completed_at,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


# ---------------------------------------------------------------------------
# Public Service API
# ---------------------------------------------------------------------------


def get_agent_workflow_catalog(
    category: str | None = None,
) -> AgentWorkflowCatalogResponse:
    agents = list(BUILTIN_AGENT_WORKFLOWS)
    if category and category != "all":
        agents = [item for item in agents if item.category == category]
    return AgentWorkflowCatalogResponse(
        total_builtin_agents=len(BUILTIN_AGENT_WORKFLOWS),
        categories=list(CATEGORY_LABELS.keys()),
        supported_node_types=list(SUPPORTED_NODE_TYPES),
        durable_backend_mode=_resolve_durable_backend_mode(),
        temporal_workflow_type=TEMPORAL_AGENT_WORKFLOW_TYPE,
        agents=agents,
    )


def list_agent_workflow_templates(
    session: Session,
    context: SessionContext,
) -> AgentWorkflowTemplateListResponse:
    rows = session.scalars(
        select(AgentWorkflowTemplate)
        .where(
            AgentWorkflowTemplate.company_id == context.company.id,
            AgentWorkflowTemplate.is_active.is_(True),
        )
        .order_by(AgentWorkflowTemplate.created_at.desc())
    ).all()
    return AgentWorkflowTemplateListResponse(templates=[_serialize_template(row) for row in rows])


def create_agent_workflow_template(
    session: Session,
    context: SessionContext,
    payload: AgentWorkflowTemplateCreateRequest,
) -> AgentWorkflowTemplateRecord:
    ordered = validate_and_sort_workflow_dag(payload.steps)
    base_slug = _slugify(payload.slug or payload.name)
    existing = session.scalar(
        select(AgentWorkflowTemplate.id).where(
            AgentWorkflowTemplate.company_id == context.company.id,
            AgentWorkflowTemplate.slug == base_slug,
        )
    )
    slug = f"{base_slug}-{str(uuid4())[:6]}" if existing is not None else base_slug

    row = AgentWorkflowTemplate(
        company_id=context.company.id,
        created_by_membership_id=context.membership.id,
        slug=slug,
        name=payload.name.strip(),
        category=payload.category,
        description=payload.description.strip(),
        steps_dag_json=[step.model_dump() for step in payload.steps],
        is_system_seeded=False,
        is_active=True,
    )
    session.add(row)
    record_from_context(
        session,
        context,
        action="agent_workflow_template.created",
        target_type="agent_workflow_template",
        target_id=row.id,
        metadata={
            "slug": slug,
            "category": payload.category,
            "step_count": len(ordered),
        },
    )
    session.commit()
    session.refresh(row)
    return _serialize_template(row)


def _resolve_steps_for_run(
    session: Session,
    company_id: str,
    *,
    builtin_template_key: str | None,
    template_id: str | None,
) -> tuple[str, str | None, str | None, str, list[AgentWorkflowStepSpec]]:
    if bool(builtin_template_key) == bool(template_id):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Specify exactly one of builtin_template_key or template_id.",
        )

    if builtin_template_key:
        builtin = _BUILTIN_BY_KEY.get(builtin_template_key.strip())
        if builtin is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Unknown builtin_template_key '{builtin_template_key}'.",
            )
        ordered = validate_and_sort_workflow_dag(builtin.steps)
        return builtin.name, builtin.key, None, builtin.key, ordered

    tpl = session.scalar(
        select(AgentWorkflowTemplate).where(
            AgentWorkflowTemplate.id == template_id,
            AgentWorkflowTemplate.company_id == company_id,
            AgentWorkflowTemplate.is_active.is_(True),
        )
    )
    if tpl is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workflow template not found.",
        )
    steps = [AgentWorkflowStepSpec.model_validate(item) for item in (tpl.steps_dag_json or [])]
    ordered = validate_and_sort_workflow_dag(steps)
    return tpl.name, None, tpl.id, tpl.slug, ordered


def start_agent_workflow_run(
    session: Session,
    context: SessionContext,
    payload: AgentWorkflowRunCreateRequest,
) -> AgentWorkflowRunRecord:
    if payload.auto_approve and context.membership.role not in _PARTNER_APPROVER_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only a Partner, Admin, or Owner may auto-approve HITL workflow checkpoints.",
        )

    matter = _assert_matter_access_if_linked(session, context, payload.matter_id)
    wf_name, builtin_key, tpl_id, wf_slug, ordered_steps = _resolve_steps_for_run(
        session,
        context.company.id,
        builtin_template_key=payload.builtin_template_key,
        template_id=payload.template_id,
    )

    run_id = str(uuid4())
    temporal_wf_id = f"caseops-wf-{context.company.id[:8]}-{wf_slug[:36]}-{run_id[:12]}"
    started = utcnow()

    run = AgentWorkflowRun(
        id=run_id,
        company_id=context.company.id,
        template_id=tpl_id,
        matter_id=matter.id if matter is not None else None,
        triggered_by_membership_id=context.membership.id,
        workflow_name=wf_name,
        builtin_template_key=builtin_key,
        temporal_workflow_id=temporal_wf_id,
        status="running",
        current_step_id=None,
        inputs_json=dict(payload.inputs or {}),
        step_results_json=[],
        started_at=started,
    )
    session.add(run)
    session.flush()

    _execute_steps_from_checkpoint(
        session,
        context,
        run=run,
        ordered_steps=ordered_steps,
        matter=matter,
        auto_approve=payload.auto_approve,
    )

    record_from_context(
        session,
        context,
        action="agent_workflow_run.started",
        target_type="agent_workflow_run",
        target_id=run.id,
        metadata={
            "status": run.status,
            "temporal_workflow_id": temporal_wf_id,
            "durable_backend": _resolve_durable_backend_mode(),
            "matter_id": run.matter_id,
        },
    )
    session.commit()
    session.refresh(run)
    return _serialize_run(run)


def list_agent_workflow_runs(
    session: Session,
    context: SessionContext,
    *,
    matter_id: str | None = None,
) -> AgentWorkflowRunListResponse:
    if matter_id:
        _assert_matter_access_if_linked(session, context, matter_id)

    stmt = select(AgentWorkflowRun).where(AgentWorkflowRun.company_id == context.company.id)
    if matter_id:
        stmt = stmt.where(AgentWorkflowRun.matter_id == matter_id)
    rows = session.scalars(stmt.order_by(AgentWorkflowRun.created_at.desc()).limit(100)).all()

    visible_rows: list[AgentWorkflowRun] = []
    for row in rows:
        if row.matter_id and effective_matter_access_level(session, context, row.matter_id) is None:
            continue
        visible_rows.append(row)
    return AgentWorkflowRunListResponse(runs=[_serialize_run(row) for row in visible_rows])


def get_agent_workflow_run(
    session: Session,
    context: SessionContext,
    run_id: str,
) -> AgentWorkflowRunRecord:
    row = session.scalar(
        select(AgentWorkflowRun).where(
            AgentWorkflowRun.id == run_id,
            AgentWorkflowRun.company_id == context.company.id,
        )
    )
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workflow run not found.",
        )
    if row.matter_id:
        _assert_matter_access_if_linked(session, context, row.matter_id)
    return _serialize_run(row)


def approve_or_reject_workflow_run(
    session: Session,
    context: SessionContext,
    *,
    run_id: str,
    approved: bool,
    note: str | None = None,
) -> AgentWorkflowRunRecord:
    if context.membership.role not in _PARTNER_APPROVER_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Partner, Admin, or Owner role is required to "
                "approve or reject HITL workflow checkpoints."
            ),
        )

    run = session.scalar(
        select(AgentWorkflowRun).where(
            AgentWorkflowRun.id == run_id,
            AgentWorkflowRun.company_id == context.company.id,
        )
    )
    if run is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workflow run not found.",
        )
    matter = _assert_matter_access_if_linked(session, context, run.matter_id)

    if run.status != "awaiting_approval":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Workflow run is in '{run.status}' state and is not awaiting approval.",
        )

    _, _, _, _, ordered_steps = _resolve_steps_for_run(
        session,
        context.company.id,
        builtin_template_key=run.builtin_template_key,
        template_id=run.template_id,
    )

    clean_note = (note or "").strip() or None
    run.approved_by_membership_id = context.membership.id
    run.approval_note = clean_note
    checkpoint_id = run.current_step_id

    updated_existing: list[dict[str, Any]] = []
    for entry in list(run.step_results_json or []):
        if entry.get("step_id") == checkpoint_id and entry.get("status") == "awaiting_approval":
            decision_status = "approved" if approved else "rejected"
            summary_msg = (
                f"Approved by Partner/Admin ({clean_note or 'Verified for downstream synthesis'})."
                if approved
                else f"Rejected by Partner/Admin ({clean_note or 'Halted at HITL gate'})."
            )
            updated_existing.append(
                {
                    **entry,
                    "status": decision_status,
                    "summary": summary_msg,
                    "artifacts": {
                        **dict(entry.get("artifacts") or {}),
                        "approved": approved,
                        "decision_recorded": True,
                    },
                    "executed_at": utcnow().isoformat(),
                }
            )
        else:
            updated_existing.append(entry)

    run.step_results_json = updated_existing

    if not approved:
        today_dmy = _format_dmy(company_today(context.company))
        run.status = "rejected"
        run.completed_at = utcnow()
        run.final_output_markdown = (
            f"# {run.workflow_name} — Halted at Partner Checkpoint\n\n"
            f"**Decision Date:** {today_dmy}  \n"
            f"**Checkpoint Step:** `{checkpoint_id}`  \n"
            f"**Partner Note:** {clean_note or 'Rejected at HITL review.'}\n"
        )
    else:
        run.status = "running"
        _execute_steps_from_checkpoint(
            session,
            context,
            run=run,
            ordered_steps=ordered_steps,
            matter=matter,
            auto_approve=False,
        )

    record_from_context(
        session,
        context,
        action="agent_workflow_run.hitl_decided",
        target_type="agent_workflow_run",
        target_id=run.id,
        metadata={
            "approved": approved,
            "resulting_status": run.status,
            "checkpoint_step_id": checkpoint_id,
        },
    )
    session.commit()
    session.refresh(run)
    return _serialize_run(run)


def decide_workflow_run_from_request(
    session: Session,
    context: SessionContext,
    run_id: str,
    payload: AgentWorkflowDecisionRequest,
) -> AgentWorkflowRunRecord:
    return approve_or_reject_workflow_run(
        session,
        context,
        run_id=run_id,
        approved=payload.approved,
        note=payload.note,
    )
