"""String enum definitions shared across all ``db.models`` domain modules."""

from __future__ import annotations

from enum import StrEnum


class CompanyType(StrEnum):
    LAW_FIRM = "law_firm"
    CORPORATE_LEGAL = "corporate_legal"
    SOLO = "solo"


class MembershipRole(StrEnum):
    # Sprint 8b: three roles added (partner / paralegal / viewer) to
    # let firms map real-world responsibilities without either
    # over-provisioning (everyone is admin) or under-provisioning
    # (everyone is member with no read-only option). Capability mapping
    # lives in services/capability_catalog.CAPABILITY_ROLES; the frontend mirror
    # is in apps/web/lib/capabilities.ts.
    OWNER = "owner"
    ADMIN = "admin"
    PARTNER = "partner"
    MEMBER = "member"
    PARALEGAL = "paralegal"
    VIEWER = "viewer"


class EmployeeEmploymentStatus(StrEnum):
    INVITED = "invited"
    ACTIVE = "active"
    INACTIVE = "inactive"
    OFFBOARDING = "offboarding"


class AccountSetupTokenPurpose(StrEnum):
    ACCOUNT_SETUP = "account_setup"
    PASSWORD_RESET = "password_reset"


class EmployeeImportJobStatus(StrEnum):
    PREVIEWED = "previewed"
    COMMITTING = "committing"
    COMMITTED = "committed"
    CANCELLED = "cancelled"
    FAILED = "failed"


class EmployeeImportRowStatus(StrEnum):
    VALID = "valid"
    INVALID = "invalid"
    CREATED = "created"
    FAILED = "failed"


class MatterImportJobStatus(StrEnum):
    VALIDATED = "validated"
    IMPORTING = "importing"
    COMPLETED = "completed"
    COMPLETED_WITH_ERRORS = "completed_with_errors"
    CANCELLED = "cancelled"
    FAILED = "failed"
    EXPIRED = "expired"


class MatterImportRowStatus(StrEnum):
    VALID = "valid"
    INVALID = "invalid"
    # A row whose only problem is that the matter already exists (in this file
    # or in the tenant). Excluded from the submission rather than blocking it.
    DUPLICATE = "duplicate"
    CREATED = "created"
    FAILED = "failed"


class MatterIntakeStatus(StrEnum):
    # GC intake queue (BG-025). Status machine:
    #   new -> triaging -> in_progress -> (completed | rejected)
    # triaging is the legal team reviewing; in_progress means work is
    # scoped (often as a matter); completed / rejected are terminal.
    NEW = "new"
    TRIAGING = "triaging"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    REJECTED = "rejected"


class MatterIntakePriority(StrEnum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    URGENT = "urgent"


class MatterStatus(StrEnum):
    INTAKE = "intake"
    ACTIVE = "active"
    ON_HOLD = "on_hold"
    DISPOSED = "disposed"

# Product-wide creation policy. Intake promotion deliberately passes
# ``MatterStatus.INTAKE`` explicitly; every producer that omits a status must
# create an operational matter. Keep both the ORM and database defaults tied to
# this value so background scripts and direct SQL cannot silently resurrect the
# retired Intake-by-default behavior.
DEFAULT_MATTER_STATUS = MatterStatus.ACTIVE


class MatterForumLevel(StrEnum):
    LOWER_COURT = "lower_court"
    HIGH_COURT = "high_court"
    SUPREME_COURT = "supreme_court"
    TRIBUNAL = "tribunal"
    ARBITRATION = "arbitration"
    ADVISORY = "advisory"


class MatterHearingStatus(StrEnum):
    SCHEDULED = "scheduled"
    COMPLETED = "completed"
    ADJOURNED = "adjourned"
    CANCELLED = "cancelled"


class MatterTaskStatus(StrEnum):
    TODO = "todo"
    IN_PROGRESS = "in_progress"
    BLOCKED = "blocked"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


class MatterTaskPriority(StrEnum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    URGENT = "urgent"


class MatterConflictCheckStatus(StrEnum):
    # PG-001 conflict-review states. These describe the advisory review record
    # and do not control Matter lifecycle transitions.
    #   pending     — check ran, ≥1 candidate flagged, awaiting partner review
    #   cleared     — no overlap OR partner reviewed and cleared
    #   conflicted  — partner reviewed and confirms a conflict for follow-up
    #   waived      — partner reviewed and explicitly waived (must record reason)
    PENDING = "pending"
    CLEARED = "cleared"
    CONFLICTED = "conflicted"
    WAIVED = "waived"


class MatterCourtSyncStatus(StrEnum):
    COMPLETED = "completed"
    FAILED = "failed"


class MatterCourtOrderKind(StrEnum):
    DAILY_ORDER = "daily_order"
    INTERIM_ORDER = "interim_order"
    STAY_ORDER = "stay_order"
    FINAL_JUDGMENT = "final_judgment"
    OTHER = "other"


class MatterStayStatus(StrEnum):
    NONE = "none"
    GRANTED = "granted"
    CONTINUED = "continued"
    MODIFIED = "modified"
    VACATED = "vacated"
    UNKNOWN = "unknown"


class MatterProceedingSignalType(StrEnum):
    NEXT_HEARING = "next_hearing"
    FILING_DEFECT = "filing_defect"
    COMPLIANCE_DIRECTION = "compliance_direction"
    REPLY_AFFIDAVIT_DEADLINE = "reply_affidavit_deadline"
    COUNSEL_APPEARANCE = "counsel_appearance"
    INTERIM_OBSERVATION = "interim_observation"
    ORDER_KIND = "order_kind"
    ACTION_REQUIRED = "action_required"


class MatterProceedingConfidence(StrEnum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class MatterProceedingReviewStatus(StrEnum):
    REVIEW_REQUIRED = "review_required"
    REVIEWED = "reviewed"
    AUTO_PROMOTED = "auto_promoted"
    INSUFFICIENT_EVIDENCE = "insufficient_evidence"


class MatterComplianceExtractionStatus(StrEnum):
    QUEUED = "queued"
    PROCESSING = "processing"
    COMPLETED = "completed"
    FAILED = "failed"
    SKIPPED = "skipped"


class MatterComplianceSourceType(StrEnum):
    AUTO_FETCHED_ORDER = "auto_fetched_order"
    MANUAL_ORDER = "manual_order"
    MANUAL_UPLOAD = "manual_upload"


class MatterComplianceTrigger(StrEnum):
    CASE_TRACKING = "case_tracking"
    COURT_SYNC = "court_sync"
    MANUAL_ORDER_CREATE = "manual_order_create"
    ATTACHMENT_PROCESSED = "attachment_processed"
    MANUAL_RETRY = "manual_retry"


class MatterComplianceStatus(StrEnum):
    PENDING = "pending"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    WAIVED = "waived"
    NOT_APPLICABLE = "not_applicable"


class MatterComplianceReviewStatus(StrEnum):
    REVIEW_REQUIRED = "review_required"
    CONFIRMED = "confirmed"
    EDITED = "edited"
    REJECTED = "rejected"


class MatterBillingMode(StrEnum):
    HOURLY = "hourly"
    FIXED_FEE = "fixed_fee"
    MILESTONE = "milestone"
    MIXED = "mixed"


class MatterBillingRateScope(StrEnum):
    USER = "user"
    ROLE = "role"
    PRACTICE_AREA = "practice_area"
    DEFAULT = "default"


class MatterNextHearingSource(StrEnum):
    MANUAL = "manual"
    CASE_TRACKING = "case_tracking"
    COURT_SYNC = "court_sync"
    PROCEEDING_INTELLIGENCE = "proceeding_intelligence"
    CAUSE_LIST = "cause_list"
    UNKNOWN = "unknown"


class MatterNextHearingSuggestionStatus(StrEnum):
    PENDING = "pending"
    ACCEPTED = "accepted"
    REJECTED = "rejected"


class MatterDocumentType(StrEnum):
    COMPLAINT_PETITION = "complaint_petition"
    NOTICE = "notice"
    VAKALATNAMA = "vakalatnama"
    PLEADING_REPLY = "pleading_reply"
    AFFIDAVIT = "affidavit"
    CHIEF_AFFIDAVIT = "chief_affidavit"
    COUNTER_AFFIDAVIT = "counter_affidavit"
    EVIDENCE = "evidence"
    WRITTEN_SUBMISSION = "written_submission"
    INTERIM_APPLICATION = "interim_application"
    ORDER_JUDGMENT = "order_judgment"
    CORRESPONDENCE = "correspondence"
    RESEARCH = "research"
    BILLING = "billing"
    OTHER = "other"


class MatterDocumentLifecycleStage(StrEnum):
    INITIATION = "initiation"
    PLEADINGS = "pleadings"
    INTERIM_APPLICATIONS = "interim_applications"
    EVIDENCE = "evidence"
    ARGUMENTS = "arguments"
    ORDERS = "orders"
    POST_ORDER = "post_order"
    ADMINISTRATIVE = "administrative"
    OTHER = "other"


class AffidavitIntelligenceRunStatus(StrEnum):
    COMPLETED = "completed"
    INSUFFICIENT_SOURCE_TEXT = "insufficient_source_text"
    NO_FINDINGS = "no_findings"


class AffidavitStatementType(StrEnum):
    KEY_STATEMENT = "key_statement"
    FACT_ASSERTION = "fact_assertion"
    TIMELINE_POINT = "timeline_point"
    MONETARY_FIGURE = "monetary_figure"
    NAMED_ENTITY = "named_entity"
    EXHIBIT_REFERENCE = "exhibit_reference"
    EVIDENCE_GAP = "evidence_gap"
    CONTRADICTION = "contradiction"


class AffidavitQuestionCategory(StrEnum):
    FACT_BASED = "fact_based"
    TIMELINE_INCONSISTENCY = "timeline_inconsistency"
    FINANCIAL_SCRUTINY = "financial_scrutiny"
    EVIDENCE_CONTRADICTION = "evidence_contradiction"
    DOCUMENT_SUPPORT = "document_support"
    INTENT_MOTIVE = "intent_motive"


class AffidavitIntelligenceReviewStatus(StrEnum):
    REVIEW_REQUIRED = "review_required"
    REVIEWED = "reviewed"
    INSUFFICIENT_EVIDENCE = "insufficient_evidence"


class MockHearingMode(StrEnum):
    CLIENT_PREPARATION = "client_preparation"
    COUNSEL_PRACTICE = "counsel_practice"
    WITNESS_PREPARATION = "witness_preparation"


class MockHearingSessionStatus(StrEnum):
    ACTIVE = "active"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


class MockHearingQuestionStatus(StrEnum):
    PENDING = "pending"
    ANSWERED = "answered"


class MockHearingReviewStatus(StrEnum):
    REVIEW_REQUIRED = "review_required"
    REVIEWED = "reviewed"


class LegalKnowledgeGraphRunStatus(StrEnum):
    COMPLETED = "completed"
    NO_SOURCE_RECORDS = "no_source_records"


class LegalKnowledgeGraphNodeType(StrEnum):
    MATTER = "matter"
    PROCEEDING_SIGNAL = "proceeding_signal"
    AFFIDAVIT_STATEMENT = "affidavit_statement"
    AFFIDAVIT_QUESTION = "affidavit_question"
    MOCK_HEARING_QUESTION = "mock_hearing_question"
    MOCK_HEARING_RESPONSE = "mock_hearing_response"
    PREDICTIVE_SIGNAL = "predictive_signal"
    BENCH_CONTEXT = "bench_context"
    LEGAL_SOURCE = "legal_source"
    STATUTE_OR_ISSUE = "statute_or_issue"
    REVIEW_ACTION = "review_action"


class LegalKnowledgeGraphEdgeType(StrEnum):
    SUPPORTS = "supports"
    CONTRADICTS = "contradicts"
    REFERENCES = "references"
    DERIVED_FROM = "derived_from"
    PROMPTS = "prompts"
    RELATES_TO = "relates_to"
    HAS_LIMITATION = "has_limitation"


class LegalKnowledgeGraphSourceType(StrEnum):
    MATTER = "matter"
    MATTER_COURT_ORDER = "matter_court_order"
    MATTER_PROCEEDING_SIGNAL = "matter_proceeding_signal"
    MATTER_DOCUMENT = "matter_document"
    MATTER_ATTACHMENT_CHUNK = "matter_attachment_chunk"
    AFFIDAVIT_STATEMENT = "affidavit_statement"
    AFFIDAVIT_QUESTION = "affidavit_question"
    MOCK_HEARING_SESSION = "mock_hearing_session"
    MOCK_HEARING_QUESTION = "mock_hearing_question"
    MOCK_HEARING_RESPONSE = "mock_hearing_response"
    PREDICTIVE_SIGNAL_ITEM = "predictive_signal_item"
    PREDICTIVE_SIGNAL_RUN = "predictive_signal_run"
    AUTHORITY_DOCUMENT = "authority_document"
    AGGREGATE_SNAPSHOT = "aggregate_snapshot"
    LITIGATION_INTELLIGENCE_REVIEW_ACTION = "litigation_intelligence_review_action"
    UNAVAILABLE = "unavailable"


class MatterCourtSyncJobStatus(StrEnum):
    QUEUED = "queued"
    PROCESSING = "processing"
    COMPLETED = "completed"
    FAILED = "failed"


class InvoiceStatus(StrEnum):
    DRAFT = "draft"
    NEEDS_REVIEW = "needs_review"
    ISSUED = "issued"
    PARTIALLY_PAID = "partially_paid"
    PAID = "paid"
    REJECTED = "rejected"
    VOID = "void"


class PaymentAttemptStatus(StrEnum):
    PENDING = "pending"
    CREATED = "created"
    PARTIALLY_PAID = "partially_paid"
    PAID = "paid"
    # EH-SGR-02: services/pine_labs.py maps a refund_processed webhook to
    # "refunded", which services/payments.py assigns to attempt.status. Without
    # this member the value was storable but unreadable, and the owning matter
    # returned 500 on every subsequent load.
    REFUNDED = "refunded"
    FAILED = "failed"
    CANCELLED = "cancelled"
    EXPIRED = "expired"
    UNKNOWN = "unknown"


class BillingSubscriptionStatus(StrEnum):
    TRIALING = "trialing"
    CHECKOUT_STARTED = "checkout_started"
    PAYMENT_PENDING = "payment_pending"
    ACTIVE = "active"
    PAST_DUE = "past_due"
    GRACE = "grace"
    SUSPENDED = "suspended"
    CANCELLED = "cancelled"
    EXPIRED = "expired"
    MANUAL_ACTIVE = "manual_active"


class BillingCheckoutStatus(StrEnum):
    CREATED = "created"
    PROVIDER_DISABLED = "provider_disabled"
    PAYMENT_PENDING = "payment_pending"
    PAID = "paid"
    FAILED = "failed"
    CANCELLED = "cancelled"
    EXPIRED = "expired"


class BillingPaymentOrderStatus(StrEnum):
    CREATED = "created"
    AUTHORIZED = "authorized"
    PENDING = "pending"
    PAID = "paid"
    FAILED = "failed"
    CANCELLED = "cancelled"
    REFUNDED = "refunded"
    UNKNOWN = "unknown"


class BillingCreditLedgerEventType(StrEnum):
    INCLUDED_MONTHLY_GRANT = "included_monthly_grant"
    TOPUP_PURCHASE = "topup_purchase"
    MANUAL_ADMIN_GRANT = "manual_admin_grant"
    USAGE_DEBIT = "usage_debit"
    USAGE_REFUND = "usage_refund"
    EXPIRY = "expiry"
    PLAN_CHANGE_ADJUSTMENT = "plan_change_adjustment"


class BillingWalletEntryType(StrEnum):
    WALLET_TOPUP = "wallet_topup"
    USAGE_DEBIT = "usage_debit"
    INVOICE_SETTLEMENT = "invoice_settlement"
    MANUAL_CREDIT = "manual_credit"
    REFUND_CREDIT = "refund_credit"
    ADJUSTMENT = "adjustment"


class BillingMandateStatus(StrEnum):
    NONE = "none"
    PENDING = "pending"
    ACTIVE = "active"
    PAUSED = "paused"
    HALTED = "halted"
    CANCELLED = "cancelled"
    EXPIRED = "expired"


class BillingMode(StrEnum):
    SUBSCRIPTION = "subscription"
    PREPAID_WALLET = "prepaid_wallet"
    HYBRID = "hybrid"


class ProviderCostCategory(StrEnum):
    CASE_REFRESH = "case_refresh"
    BULK_CASE_REFRESH = "bulk_case_refresh"
    LLM = "llm"
    LLM_INPUT = "llm_input"
    LLM_OUTPUT = "llm_output"
    EMBEDDING = "embedding"
    DOCUMENT_PROCESSING = "document_processing"
    OCR_PAGE = "ocr_page"
    # Machine translation, priced per 1,000 source characters.
    TRANSLATION_CHARACTERS = "translation_characters"
    STORAGE = "storage"
    BANDWIDTH_EXPORT = "bandwidth_export"
    PAYMENT_MDR = "payment_mdr"
    PAYMENT_FIXED_FEE = "payment_fixed_fee"
    PAYMENT_REFUND_FEE = "payment_refund_fee"
    PAYMENT_CHARGEBACK_FEE = "payment_chargeback_fee"
    EMAIL = "email"
    SMS = "sms"
    WHATSAPP = "whatsapp"
    MANUAL_SUPPORT = "manual_support"
    LEGAL_SOURCE_SEARCH = "legal_source_search"
    LEGAL_SOURCE_DOCUMENT = "legal_source_document"
    LEGAL_SOURCE_ORIGINAL_DOCUMENT = "legal_source_original_document"
    LEGAL_SOURCE_FRAGMENT = "legal_source_fragment"
    LEGAL_SOURCE_METADATA = "legal_source_metadata"


class DocumentProcessingStatus(StrEnum):
    PENDING = "pending"
    INDEXED = "indexed"
    NEEDS_OCR = "needs_ocr"
    FAILED = "failed"


class DocumentProcessingTargetType(StrEnum):
    MATTER_ATTACHMENT = "matter_attachment"
    CONTRACT_ATTACHMENT = "contract_attachment"
    IP_DOCUMENT_VERSION = "ip_document_version"
    # attachment_id holds a matter_attachment_renditions.id for these two.
    MATTER_ATTACHMENT_OCR = "matter_attachment_ocr"
    MATTER_ATTACHMENT_TRANSLATION = "matter_attachment_translation"


class DocumentProcessingAction(StrEnum):
    INITIAL_INDEX = "initial_index"
    RETRY = "retry"
    REINDEX = "reindex"


class DocumentProcessingJobStatus(StrEnum):
    QUEUED = "queued"
    PROCESSING = "processing"
    COMPLETED = "completed"
    FAILED = "failed"


class ContractStatus(StrEnum):
    DRAFT = "draft"
    UNDER_REVIEW = "under_review"
    NEGOTIATION = "negotiation"
    EXECUTED = "executed"
    EXPIRED = "expired"
    TERMINATED = "terminated"


class ContractClauseRiskLevel(StrEnum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class ContractObligationStatus(StrEnum):
    PENDING = "pending"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    WAIVED = "waived"


class ContractObligationPriority(StrEnum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class ContractPlaybookSeverity(StrEnum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class ContractTypeKey(StrEnum):
    AGREEMENT = "agreement"
    NDA = "nda"
    ADDENDUM = "addendum"
    PURCHASE_ORDER = "purchase_order"
    MASTER_SERVICES_AGREEMENT = "master_services_agreement"
    STATEMENT_OF_WORK = "statement_of_work"
    LEASE = "lease"
    EMPLOYMENT = "employment"
    SETTLEMENT = "settlement"
    AMENDMENT = "amendment"
    OTHER = "other"


class ContractLegalReferenceSource(StrEnum):
    MANUAL = "manual"
    AI_SUGGESTED = "ai_suggested"
    IMPORTED = "imported"


class ContractReviewStatus(StrEnum):
    SUGGESTED = "suggested"
    ACCEPTED = "accepted"
    REJECTED = "rejected"


class ContractAttachmentRole(StrEnum):
    PRIMARY_CONTRACT = "primary_contract"
    AMENDMENT = "amendment"
    ADDENDUM = "addendum"
    ANNEXURE = "annexure"
    EMAIL_APPROVAL = "email_approval"
    BOARD_RESOLUTION = "board_resolution"
    PURCHASE_ORDER = "purchase_order"
    STATEMENT_OF_WORK = "statement_of_work"
    SUPPORTING_DOCUMENT = "supporting_document"
    OTHER = "other"


class OutsideCounselPanelStatus(StrEnum):
    ACTIVE = "active"
    PREFERRED = "preferred"
    INACTIVE = "inactive"


class OutsideCounselAssignmentStatus(StrEnum):
    PROPOSED = "proposed"
    APPROVED = "approved"
    ACTIVE = "active"
    CLOSED = "closed"


class OutsideCounselSpendStatus(StrEnum):
    SUBMITTED = "submitted"
    APPROVED = "approved"
    PARTIALLY_APPROVED = "partially_approved"
    DISPUTED = "disputed"
    PAID = "paid"


class AuthorityCitationTreatment(StrEnum):
    """Good-law signal — how a citing case treats a cited authority.

    Values follow the standard citator vocabulary used by Westlaw /
    Manupatra / SCC OnLine, narrowed to seven categories that map onto
    cue-verb heuristics in Indian judgments:

    - ``followed``      — citing case applies / approves / relies on the
                          authority. Positive treatment.
    - ``distinguished`` — citing case sets the authority aside on the
                          facts. Mildly negative — still good law, but
                          not on point.
    - ``overruled``     — later case explicitly overrules. Bad law.
    - ``doubted``       — citing case expresses doubt or reservation.
                          Caution.
    - ``reversed``      — appellate reversal of the cited decision. Bad
                          law for the original holding.
    - ``dissented``     — cited only in a dissent (not majority). Weak
                          authority.
    - ``considered``    — discussed without applying or rejecting.
                          Default fallback when cues are weak.
    - ``neutral``       — no cue verb detected; pure citation reference.
    """

    FOLLOWED = "followed"
    AFFIRMED = "affirmed"
    APPROVED = "approved"
    DISTINGUISHED = "distinguished"
    LIMITED = "limited"
    CRITICISED = "criticised"
    MODIFIED = "modified"
    CORRECTED = "corrected"
    OVERRULED = "overruled"
    REVERSED = "reversed"
    SUPERSEDED = "superseded"
    REVOKED = "revoked"
    OBSOLETE = "obsolete"
    RESCINDED = "rescinded"
    DOUBTED = "doubted"
    QUESTIONED = "questioned"
    DISSENTED = "dissented"
    CONSIDERED = "considered"
    EXPLAINED = "explained"
    NEUTRAL = "neutral"
    CITED_ONLY = "cited_only"


class AuthorityDocumentType(StrEnum):
    JUDGMENT = "judgment"
    ORDER = "order"
    PRACTICE_DIRECTION = "practice_direction"
    NOTICE = "notice"


class AuthorityIngestionStatus(StrEnum):
    COMPLETED = "completed"
    FAILED = "failed"


class HearingReminderChannel(StrEnum):
    EMAIL = "email"
    SMS = "sms"
    # MOD-TS-007 (2026-04-26) — WhatsApp via Meta Cloud API. Adapter
    # returns "provider not configured" until CASEOPS_WHATSAPP_ENABLED=true
    # AND template approval is in place. Solo-lawyer pitch surfaces it
    # as a roadmap channel; today only EMAIL + SMS are wired.
    WHATSAPP = "whatsapp"
    IN_APP = "in_app"


class HearingReminderStatus(StrEnum):
    # Persisted at hearing-create time, waiting for ``scheduled_for``
    # to fall inside the worker's "due now" window.
    QUEUED = "queued"
    # Worker picked it up, handed off to the provider, provider returned
    # a message-id (message delivered to provider, not yet delivered to
    # recipient).
    SENT = "sent"
    # Provider confirmed delivery (via webhook) to the recipient.
    DELIVERED = "delivered"
    # Provider reported a permanent failure; won't retry.
    FAILED = "failed"
    # Operator cancelled before send (hearing moved / cancelled).
    CANCELLED = "cancelled"


class CalendarProvider(StrEnum):
    OUTLOOK = "outlook"
    GOOGLE_CALENDAR = "google_calendar"


class CalendarConnectionStatus(StrEnum):
    CONNECTED = "connected"
    REVOKED = "revoked"
    ERROR = "error"


class CalendarSyncSourceType(StrEnum):
    MATTER_HEARING = "matter_hearing"
    MATTER_DEADLINE = "matter_deadline"
    MATTER_TASK = "matter_task"


class CalendarEventSyncStatus(StrEnum):
    PENDING = "pending"
    SYNCED = "synced"
    FAILED = "failed"
    RETRY_SCHEDULED = "retry_scheduled"
    DEAD_LETTER = "dead_letter"
    DELETED = "deleted"
    DELETE_PENDING = "delete_pending"


class MailboxProvider(StrEnum):
    GMAIL = "gmail"
    OUTLOOK_MAIL = "outlook_mail"


class DriveProvider(StrEnum):
    GOOGLE_DRIVE = "google_drive"
    ONEDRIVE_SHAREPOINT = "onedrive_sharepoint"


class MailboxConnectionStatus(StrEnum):
    CONNECTED = "connected"
    REVOKED = "revoked"
    ERROR = "error"


class DriveConnectionStatus(StrEnum):
    CONNECTED = "connected"
    REVOKED = "revoked"
    ERROR = "error"


class MailboxImportStatus(StrEnum):
    QUEUED = "queued"
    NEW = "new"
    IMPORTED = "imported"
    UNMATCHED = "unmatched"
    DUPLICATE = "duplicate"
    FAILED = "failed"
    DEAD_LETTER = "dead_letter"
    IGNORED = "ignored"
    RESOLVED = "resolved"
    LINKED_METADATA = "linked_metadata"
    CONTENT_IMPORT_REQUESTED = "content_import_requested"
    CONTENT_IMPORTED = "content_imported"


class MailboxAttachmentCandidateStatus(StrEnum):
    NEEDS_REVIEW = "needs_review"
    APPROVED_IMPORTED = "approved_imported"
    REJECTED = "rejected"
    DUPLICATE_SKIPPED = "duplicate_skipped"


class MailboxWebhookStatus(StrEnum):
    QUEUED = "queued"
    PROCESSED = "processed"
    FAILED = "failed"
    DEAD_LETTER = "dead_letter"


class ConnectorHealthProvider(StrEnum):
    CASE_TRACKING = "case_tracking"
    GOOGLE_WORKSPACE = "google_workspace"
    GMAIL = "gmail"
    GOOGLE_DRIVE = "google_drive"
    GOOGLE_CALENDAR = "google_calendar"
    MICROSOFT_365 = "microsoft_365"
    OUTLOOK_MAIL = "outlook_mail"
    OUTLOOK_CALENDAR = "outlook_calendar"
    ONEDRIVE_SHAREPOINT = "onedrive_sharepoint"
    EMAIL_DELIVERY = "email_delivery"
    SMS = "sms"
    WHATSAPP = "whatsapp"


class ConnectorHealthStatus(StrEnum):
    DISABLED = "disabled"
    MISSING_CONFIG = "missing_config"
    CONFIGURED = "configured"
    CONNECTED = "connected"
    HEALTHY = "healthy"
    DEGRADED = "degraded"
    TOKEN_EXPIRED = "token_expired"
    SCOPE_MISSING = "scope_missing"
    RATE_LIMITED = "rate_limited"
    PROVIDER_OUTAGE = "provider_outage"
    BLOCKED_BY_POLICY = "blocked_by_policy"


class ReviewCandidateStatus(StrEnum):
    NEW = "new"
    IGNORED = "ignored"
    LINKED_METADATA = "linked_metadata"
    CONTENT_IMPORT_REQUESTED = "content_import_requested"
    CONTENT_IMPORTED = "content_imported"
    FAILED = "failed"


class CalendarEventCandidateStatus(StrEnum):
    NEW = "new"
    CONFLICT = "conflict"
    ACCEPTED = "accepted"
    REJECTED = "rejected"
    IGNORED = "ignored"
    FAILED = "failed"


class InboundEmailAliasStatus(StrEnum):
    ENABLED = "enabled"
    DISABLED = "disabled"


class InboundEmailEventStatus(StrEnum):
    NEW = "new"
    LINKED_METADATA = "linked_metadata"
    CONTENT_IMPORT_REQUESTED = "content_import_requested"
    CONTENT_IMPORTED = "content_imported"
    IGNORED = "ignored"
    REJECTED = "rejected"
    FAILED = "failed"


class NotificationDigestFrequency(StrEnum):
    IMMEDIATE = "immediate"
    DAILY = "daily"
    WEEKLY = "weekly"
    DISABLED = "disabled"


class NotificationRuleScopeType(StrEnum):
    COMPANY = "company"
    MATTER = "matter"
    USER = "user"


class NotificationRuleEventType(StrEnum):
    HEARING_UPCOMING = "hearing_upcoming"
    NEW_ORDER_UPLOADED = "new_order_uploaded"
    STAY_STATUS_CHANGED = "stay_status_changed"


class InAppNotificationStatus(StrEnum):
    UNREAD = "unread"
    READ = "read"
    DISMISSED = "dismissed"


class NotificationDeliveryChannel(StrEnum):
    IN_APP = "in_app"
    EMAIL = "email"
    SMS = "sms"
    WHATSAPP = "whatsapp"


class NotificationDeliveryStatus(StrEnum):
    QUEUED = "queued"
    SENT = "sent"
    DELIVERED = "delivered"
    RETRY_SCHEDULED = "retry_scheduled"
    BLOCKED = "blocked"
    SUPPRESSED = "suppressed"
    BOUNCED = "bounced"
    CANCELLED = "cancelled"
    DEAD_LETTER = "dead_letter"


class EmailSuppressionReason(StrEnum):
    """Why a tenant-scoped email address must not receive further mail.

    These mirror the SendGrid event names (sans hyphens) so the
    webhook handler can map directly. ``manual`` covers admin-driven
    insertions if/when an admin tool surfaces this list.
    """

    BOUNCE = "bounce"
    DROPPED = "dropped"
    SPAM_REPORT = "spam_report"
    UNSUBSCRIBE = "unsubscribe"
    GROUP_UNSUBSCRIBE = "group_unsubscribe"
    MANUAL = "manual"


class ClientType(StrEnum):
    INDIVIDUAL = "individual"
    CORPORATE = "corporate"
    GOVERNMENT = "government"
    NONPROFIT = "nonprofit"


class ClientKycStatus(StrEnum):
    NOT_REQUIRED = "not_required"
    REQUIRED = "required"
    REQUESTED = "requested"
    SUBMITTED = "submitted"
    UNDER_REVIEW = "under_review"
    VERIFIED = "verified"
    REJECTED = "rejected"
    EXPIRED = "expired"


class HearingPackStatus(StrEnum):
    DRAFT = "draft"
    REVIEWED = "reviewed"


class HearingPackItemKind(StrEnum):
    CHRONOLOGY = "chronology"
    LAST_ORDER = "last_order"
    PENDING_COMPLIANCE = "pending_compliance"
    ISSUE = "issue"
    OPPOSITION_POINT = "opposition_point"
    AUTHORITY_CARD = "authority_card"
    ORAL_POINT = "oral_point"


class DraftStatus(StrEnum):
    DRAFT = "draft"
    IN_REVIEW = "in_review"
    CHANGES_REQUESTED = "changes_requested"
    APPROVED = "approved"
    FINALIZED = "finalized"
    FILED = "filed"
    FILING_REJECTED = "filing_rejected"
    SERVED = "served"


class DraftType(StrEnum):
    BRIEF = "brief"
    NOTICE = "notice"
    REPLY = "reply"
    MEMO = "memo"
    OTHER = "other"


class DraftReviewAction(StrEnum):
    EDIT = "edit"
    SUBMIT = "submit"
    REQUEST_CHANGES = "request_changes"
    APPROVE = "approve"
    FINALIZE = "finalize"
    FILE = "file"
    REJECT_FILING = "reject_filing"
    SERVE = "serve"


class DraftingDataExtractionStatus(StrEnum):
    SUGGESTED = "suggested"
    NEEDS_REVIEW = "needs_review"
    CONFIRMED = "confirmed"
    OVERRIDDEN = "overridden"
    REJECTED = "rejected"


class DraftingDataConfidenceBand(StrEnum):
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"


class AuditActorType(StrEnum):
    HUMAN = "human"
    AGENT = "agent"
    SERVICE = "service"
    SYSTEM = "system"


class AuditResult(StrEnum):
    SUCCESS = "success"
    DENIED = "denied"
    FAILED = "failed"


class MatterAccessLevel(StrEnum):
    VIEW = "view"
    EDIT = "edit"
    MANAGE = "manage"
    # Legacy v1 value kept for backward compatibility (maps to EDIT).
    MEMBER = "member"


class AIFeedbackSurface(StrEnum):
    PRODUCT_GUIDE = "product_guide"
    WORKSPACE_ASSISTANT = "workspace_assistant"


class AIFeedbackType(StrEnum):
    RATING = "rating"
    REPORT = "report"


class AIFeedbackStatus(StrEnum):
    OPEN = "open"
    IN_REVIEW = "in_review"
    RESOLVED = "resolved"
    DISMISSED = "dismissed"


class AuditExportJobStatus(StrEnum):
    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"


class AuthorityAnnotationKind(StrEnum):
    NOTE = "note"
    FLAG = "flag"
    TAG = "tag"


class MatterAttachmentAnnotationKind(StrEnum):
    """Annotation on an uploaded matter document. Scoped to the
    matter, not to the shared authority corpus — ``AuthorityAnnotation``
    exists separately for per-tenant overlays on the public-law index.
    """

    HIGHLIGHT = "highlight"
    NOTE = "note"
    FLAG = "flag"


class MatterDeadlineStatus(StrEnum):
    OPEN = "open"
    DONE = "done"
    CANCELLED = "cancelled"
    MISSED = "missed"


class TeamKind(StrEnum):
    TEAM = "team"
    DEPARTMENT = "department"
    PRACTICE_AREA = "practice_area"


class CommunicationDirection(StrEnum):
    OUTBOUND = "outbound"
    INBOUND = "inbound"


class CommunicationChannel(StrEnum):
    EMAIL = "email"
    SMS = "sms"
    PHONE = "phone"
    MEETING = "meeting"
    NOTE = "note"


class CommunicationStatus(StrEnum):
    """Lifecycle covers both the manual-log path (slice 1, terminal
    at LOGGED) and the future SendGrid pipeline (slice 2: queued →
    sent → delivered / opened / bounced / failed)."""

    LOGGED = "logged"
    QUEUED = "queued"
    SENT = "sent"
    DELIVERED = "delivered"
    OPENED = "opened"
    BOUNCED = "bounced"
    FAILED = "failed"


class EmailCalendarCandidateStatus(StrEnum):
    NEEDS_REVIEW = "needs_review"
    APPROVED_CREATED = "approved_created"
    REJECTED = "rejected"
    DUPLICATE_SKIPPED = "duplicate_skipped"


class PortalUserRole(StrEnum):
    CLIENT = "client"
    OUTSIDE_COUNSEL = "outside_counsel"


class ApiIdempotencyState(StrEnum):
    PROCESSING = "processing"
    COMPLETED = "completed"
    FAILED = "failed"


class DomainOutboxState(StrEnum):
    QUEUED = "queued"
    PROCESSING = "processing"
    RETRY_SCHEDULED = "retry_scheduled"
    SUCCEEDED = "succeeded"
    DEAD_LETTER = "dead_letter"


class DomainConsumerEffectState(StrEnum):
    PROCESSING = "processing"
    COMPLETED = "completed"
    FAILED = "failed"


class DataRetentionPolicyStatus(StrEnum):
    ACTIVE = "active"
    RETIRED = "retired"


class DataRetentionPolicyVersionStatus(StrEnum):
    CANDIDATE = "candidate"
    APPROVED = "approved"
    ACTIVE = "active"
    RETIRED = "retired"
    DISABLED = "disabled"


class LegalHoldStatus(StrEnum):
    DRAFT = "draft"
    ACTIVE = "active"
    RELEASED = "released"
    CANCELLED = "cancelled"


class TenantDataOperationStatus(StrEnum):
    PLANNED = "planned"
    DRY_RUN_COMPLETE = "dry_run_complete"
    BLOCKED = "blocked"
    CANCELLED = "cancelled"


# IPLF-062A: canonical persistence for permission-scoped workspace assistance.
# Source records remain in their existing bounded contexts; these tables store
# only conversation state, explicit scope references, and answer provenance.
class AssistantSessionStatus(StrEnum):
    ACTIVE = "active"
    ARCHIVED = "archived"
    # Removed from its creator's workspace (Bug-006, 2026-12-02). The row and
    # its turns stay retained until retention_expires_at; destruction remains
    # the governed disposition workflow's decision, never this status.
    DELETED = "deleted"


class AssistantScopeType(StrEnum):
    TENANT = "tenant"
    CLIENT = "client"
    MATTER = "matter"
    IP_DOCKET = "ip_docket"
    IP_ASSET = "ip_asset"
    TRADEMARK_APPLICATION = "trademark_application"
    IP_PROCEEDING = "ip_proceeding"
    MATTER_DOCUMENT = "matter_document"
    IP_DOCUMENT = "ip_document"


class AssistantTurnRole(StrEnum):
    USER = "user"
    ASSISTANT = "assistant"


class AssistantTurnStatus(StrEnum):
    QUEUED = "queued"
    COMPLETED = "completed"
    ABSTAINED = "abstained"
    FAILED = "failed"
    CANCELLED = "cancelled"


class AssistantActionStatus(StrEnum):
    PENDING = "pending"
    SUPERSEDED = "superseded"
    CONFIRMED = "confirmed"


__all__ = [
    "AIFeedbackStatus",
    "AIFeedbackSurface",
    "AIFeedbackType",
    "AccountSetupTokenPurpose",
    "AffidavitIntelligenceReviewStatus",
    "AffidavitIntelligenceRunStatus",
    "AffidavitQuestionCategory",
    "AffidavitStatementType",
    "ApiIdempotencyState",
    "AssistantActionStatus",
    "AssistantScopeType",
    "AssistantSessionStatus",
    "AssistantTurnRole",
    "AssistantTurnStatus",
    "AuditActorType",
    "AuditExportJobStatus",
    "AuditResult",
    "AuthorityAnnotationKind",
    "AuthorityCitationTreatment",
    "AuthorityDocumentType",
    "AuthorityIngestionStatus",
    "BillingCheckoutStatus",
    "BillingCreditLedgerEventType",
    "BillingMandateStatus",
    "BillingMode",
    "BillingPaymentOrderStatus",
    "BillingSubscriptionStatus",
    "BillingWalletEntryType",
    "CalendarConnectionStatus",
    "CalendarEventCandidateStatus",
    "CalendarEventSyncStatus",
    "CalendarProvider",
    "CalendarSyncSourceType",
    "ClientKycStatus",
    "ClientType",
    "CommunicationChannel",
    "CommunicationDirection",
    "CommunicationStatus",
    "CompanyType",
    "ConnectorHealthProvider",
    "ConnectorHealthStatus",
    "ContractAttachmentRole",
    "ContractClauseRiskLevel",
    "ContractLegalReferenceSource",
    "ContractObligationPriority",
    "ContractObligationStatus",
    "ContractPlaybookSeverity",
    "ContractReviewStatus",
    "ContractStatus",
    "ContractTypeKey",
    "DEFAULT_MATTER_STATUS",
    "DataRetentionPolicyStatus",
    "DataRetentionPolicyVersionStatus",
    "DocumentProcessingAction",
    "DocumentProcessingJobStatus",
    "DocumentProcessingStatus",
    "DocumentProcessingTargetType",
    "DomainConsumerEffectState",
    "DomainOutboxState",
    "DraftReviewAction",
    "DraftStatus",
    "DraftType",
    "DraftingDataConfidenceBand",
    "DraftingDataExtractionStatus",
    "DriveConnectionStatus",
    "DriveProvider",
    "EmailCalendarCandidateStatus",
    "EmailSuppressionReason",
    "EmployeeEmploymentStatus",
    "EmployeeImportJobStatus",
    "EmployeeImportRowStatus",
    "HearingPackItemKind",
    "HearingPackStatus",
    "HearingReminderChannel",
    "HearingReminderStatus",
    "InAppNotificationStatus",
    "InboundEmailAliasStatus",
    "InboundEmailEventStatus",
    "InvoiceStatus",
    "LegalHoldStatus",
    "LegalKnowledgeGraphEdgeType",
    "LegalKnowledgeGraphNodeType",
    "LegalKnowledgeGraphRunStatus",
    "LegalKnowledgeGraphSourceType",
    "MailboxAttachmentCandidateStatus",
    "MailboxConnectionStatus",
    "MailboxImportStatus",
    "MailboxProvider",
    "MailboxWebhookStatus",
    "MatterAccessLevel",
    "MatterAttachmentAnnotationKind",
    "MatterBillingMode",
    "MatterBillingRateScope",
    "MatterComplianceExtractionStatus",
    "MatterComplianceReviewStatus",
    "MatterComplianceSourceType",
    "MatterComplianceStatus",
    "MatterComplianceTrigger",
    "MatterConflictCheckStatus",
    "MatterCourtOrderKind",
    "MatterCourtSyncJobStatus",
    "MatterCourtSyncStatus",
    "MatterDeadlineStatus",
    "MatterDocumentLifecycleStage",
    "MatterDocumentType",
    "MatterForumLevel",
    "MatterHearingStatus",
    "MatterImportJobStatus",
    "MatterImportRowStatus",
    "MatterIntakePriority",
    "MatterIntakeStatus",
    "MatterNextHearingSource",
    "MatterNextHearingSuggestionStatus",
    "MatterProceedingConfidence",
    "MatterProceedingReviewStatus",
    "MatterProceedingSignalType",
    "MatterStatus",
    "MatterStayStatus",
    "MatterTaskPriority",
    "MatterTaskStatus",
    "MembershipRole",
    "MockHearingMode",
    "MockHearingQuestionStatus",
    "MockHearingReviewStatus",
    "MockHearingSessionStatus",
    "NotificationDeliveryChannel",
    "NotificationDeliveryStatus",
    "NotificationDigestFrequency",
    "NotificationRuleEventType",
    "NotificationRuleScopeType",
    "OutsideCounselAssignmentStatus",
    "OutsideCounselPanelStatus",
    "OutsideCounselSpendStatus",
    "PaymentAttemptStatus",
    "PortalUserRole",
    "ProviderCostCategory",
    "ReviewCandidateStatus",
    "TeamKind",
    "TenantDataOperationStatus",
]
