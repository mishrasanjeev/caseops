import hmac
from datetime import datetime
from functools import lru_cache
from typing import Literal
from unicodedata import category

from email_validator import EmailNotValidError, validate_email
from pydantic import (
    UUID4,
    AliasChoices,
    AnyHttpUrl,
    Field,
    SecretStr,
    field_validator,
    model_validator,
)
from pydantic_settings import BaseSettings, SettingsConfigDict

PLACEHOLDER_AUTH_SECRET = "change-me-change-me-change-me-2026"

# Codex's 2026-04-19 cybersecurity review (finding #3) flagged that
# Cloud Run's `CASEOPS_ENV=cloud` was treated as local because the
# allow-list only enumerated staging/production/prod. That meant the
# placeholder-auth-secret guard and CORS auto-augment didn't fire on
# the actual deployed profile. Inverted to a strict local allow-list
# so any unknown env (including "cloud", "gke", "ee-prod", etc.)
# defaults to non-local — fail closed.
LOCAL_ENVS = {"local", "dev", "test", "ci", "e2e"}
# Kept for backwards-compatible imports; downstream code should
# prefer the helper `is_non_local_env(env)` below.
NON_LOCAL_ENVS = {"staging", "production", "prod", "cloud", "gke"}
LOCAL_POSTGRES_DATABASE_URL = "postgresql+psycopg://caseops:caseops@127.0.0.1:5432/caseops"
ACTIVITY_REPORT_RECIPIENT_MAX_LENGTH = 1024


def is_non_local_env(env_value: str | None) -> bool:
    """Strict allow-list of local/dev environments. Anything else —
    including unknown names — is treated as non-local so security
    guards (auth secret, strict CORS, docs gating) apply."""
    return (env_value or "").strip().lower() not in LOCAL_ENVS


def parse_activity_report_recipients(value: str) -> tuple[str, ...]:
    message = "Invalid activity report recipients."
    if not isinstance(value, str) or len(value) > ACTIVITY_REPORT_RECIPIENT_MAX_LENGTH:
        raise ValueError(message)
    if any(category(char).startswith(("C", "Zl", "Zp")) or char in "<>" for char in value):
        raise ValueError(message)
    recipients: dict[str, str] = {}
    for part in value.split(";"):
        address = part.strip()
        if not address:
            raise ValueError(message)
        try:
            normalized = validate_email(
                address,
                check_deliverability=False,
                allow_display_name=False,
            ).normalized
        except EmailNotValidError:
            raise ValueError(message) from None
        recipients.setdefault(normalized.casefold(), normalized)
        if len(recipients) > 4:
            raise ValueError(message)
    return tuple(recipients.values())


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_prefix="CASEOPS_",
        env_ignore_empty=True,
        extra="ignore",
    )

    env: str = Field(default="local")
    api_name: str = Field(default="CaseOps API")
    api_version: str = Field(default="0.1.0")
    # Full source revision injected by the canonical deployment script.  This
    # is intentionally not inferred from an image tag: tags are mutable and
    # the old seven-character tags cannot prove the exact released commit.
    release_sha: str | None = Field(default=None)
    api_host: str = Field(default="127.0.0.1")
    api_port: int = Field(default=8000)
    # Codex's 2026-04-19 cybersecurity review (finding #9): docs were
    # opt-out, which means an accidental cloud deploy with default
    # CASEOPS_API_DOCS_ENABLED would expose /docs + /openapi.json
    # publicly and increase reconnaissance value. The flag still
    # exists, but the effective default is now env-aware (see
    # `effective_docs_enabled`). Operators can still force-enable
    # docs in prod by setting the env explicitly.
    api_docs_enabled: bool | None = Field(default=None)
    public_app_url: AnyHttpUrl = Field(default="http://localhost:3000")
    public_api_url: AnyHttpUrl | None = Field(default=None)
    database_url: str = Field(default=LOCAL_POSTGRES_DATABASE_URL)
    # SQLAlchemy connection pool sizing for non-SQLite engines.
    # Defaults match SQLAlchemy's own defaults (pool_size=5,
    # max_overflow=10, pool_timeout=30) and stay conservative for
    # Cloud Run / API where each instance multiplies connections.
    # The ingest VM overrides via env when running concurrent
    # backfill workers — see PR #13 anchor (2026-05-04 c=16 attempt
    # exhausted the default 15-connection pool because PR #9's
    # independent audit-row session doubles per-call demand).
    db_pool_size: int = Field(default=5, ge=1)
    db_max_overflow: int = Field(default=10, ge=0)
    db_pool_timeout: int = Field(default=30, ge=1)
    db_connect_timeout_seconds: int = Field(default=10, ge=1, le=60)
    # Fail closed when a runtime forgets to supply explicit database budgets.
    # A disabled lock/idle timeout can pin the single API event loop behind an
    # abandoned transaction, while an unbounded statement can monopolise the
    # service indefinitely. Long-running maintenance paths set a larger local
    # statement timeout inside their own transaction when they need one.
    db_statement_timeout_ms: int = Field(default=60_000, ge=1)
    db_lock_timeout_ms: int = Field(default=5_000, ge=1)
    db_idle_transaction_timeout_ms: int = Field(default=60_000, ge=1)
    # Alembic is a bounded one-shot release job, not an interactive API
    # request. Keep its limits explicit and independently configurable so an
    # API tuning change cannot silently shorten or unbound schema work. The
    # 15-minute statement budget remains inside the production migration
    # job's 30-minute task timeout, leaving time for rollback and diagnostics.
    migration_db_connect_timeout_seconds: int = Field(default=10, ge=1, le=60)
    migration_db_statement_timeout_ms: int = Field(default=900_000, ge=1)
    migration_db_lock_timeout_ms: int = Field(default=5_000, ge=1)
    migration_db_idle_transaction_timeout_ms: int = Field(default=60_000, ge=1)
    auth_secret: str = Field(default=PLACEHOLDER_AUTH_SECRET, min_length=32)
    # Dedicated HMAC key for the machine-only readiness ingestion boundary.
    # It is intentionally separate from browser/app JWT signing material.
    machine_readiness_evidence_secret: str | None = Field(default=None, min_length=32)
    access_token_ttl_minutes: int = Field(default=120)
    native_auth_enabled: bool = Field(default=False)
    native_signing_enabled: bool = Field(default=False)
    # Provision with secrets.token_hex(32) or longer: 64-256 lowercase hex
    # characters encoding at least 32 random bytes. Never use a static example.
    native_signing_secret: SecretStr | None = Field(default=None, min_length=64, max_length=256)
    native_redirect_uris: list[str] = Field(default_factory=list)
    native_access_ttl_seconds: int = Field(default=300, ge=30, le=600)
    native_code_ttl_seconds: int = Field(default=60, ge=15, le=120)
    native_session_ttl_days: int = Field(default=30, ge=1, le=30)
    native_mfa_session_ttl_hours: int = Field(default=168, ge=1, le=720)
    # Unset defaults preserve clients deployed before the compatibility protocol.
    native_minimum_android_version: str | None = Field(default=None, max_length=29)
    native_minimum_ios_version: str | None = Field(default=None, max_length=29)
    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:3000"])
    # EG-002 (2026-04-23): default still True for local/dev so the
    # docker-compose stack and pytest fixtures keep their current
    # behaviour. A model_validator below errors out when env is
    # production/cloud AND auto_migrate stayed True — that
    # combination is the multi-instance migration race we banned.
    auto_migrate: bool = Field(default=True)
    document_storage_backend: str = Field(default="local")
    document_storage_path: str = Field(default="./storage/documents")
    document_storage_cache_path: str = Field(default="./storage/document-cache")
    document_storage_gcs_bucket: str | None = Field(default=None)
    document_storage_gcs_prefix: str = Field(default="documents")
    gcp_project_id: str | None = Field(default=None)
    portfolio_export_dispatch_mode: Literal["local_background", "cloud_tasks"] = "local_background"
    portfolio_export_task_region: str = Field(
        default="asia-south1",
        pattern=r"^[a-z]+-[a-z]+[0-9]$",
    )
    portfolio_export_task_queue: str = Field(
        default="caseops-portfolio-exports",
        pattern=r"^[a-z][a-z0-9-]{0,62}$",
    )
    portfolio_export_task_url: str = "https://api.caseops.ai/api/internal/portfolio-exports/run"
    portfolio_export_worker_secret: str | None = Field(default=None, min_length=32)
    document_processing_dispatch_mode: Literal["local_background", "cloud_run_job"] = (
        "local_background"
    )
    document_processing_run_region: str = Field(
        default="asia-south1", pattern=r"^[a-z]+-[a-z]+[0-9]$"
    )
    document_processing_run_job: str = Field(
        default="caseops-document-processing", pattern=r"^[a-z][a-z0-9-]{0,62}$"
    )
    # The exact synthetic store review workspace can exercise document intake
    # with local embeddings even when a store-installed app sends no QA header.
    store_review_document_no_paid_company_id: UUID4 | None = None
    max_attachment_size_bytes: int = Field(default=25 * 1024 * 1024)
    tesseract_command: str | None = Field(default=None)
    document_worker_poll_interval_seconds: int = Field(default=10, ge=1)
    document_worker_batch_size: int = Field(default=5, ge=1)
    document_worker_admission_protocol_version: Literal[0, 1] = 0
    document_worker_admission_enabled: bool | None = None
    document_processing_stale_after_minutes: int = Field(default=15, ge=15)
    document_retry_after_hours: int = Field(default=6, ge=0)
    document_reindex_after_hours: int = Field(default=168, ge=0)
    document_reprocessing_batch_size: int = Field(default=10, ge=1)
    court_sync_worker_batch_size: int = Field(default=3, ge=1)
    court_sync_stale_after_minutes: int = Field(default=15, ge=1)
    court_sync_dispatch_mode: Literal["local_background", "cloud_run_job"] = "local_background"
    court_sync_run_region: str = Field(default="asia-south1", pattern=r"^[a-z]+-[a-z]+[0-9]$")
    court_sync_run_job: str = Field(default="caseops-court-sync", pattern=r"^[a-z][a-z0-9-]{0,62}$")
    court_sync_worker_admission_protocol_version: Literal[0, 1] = 0
    court_sync_worker_admission_enabled: bool | None = None
    # Research answers, intelligent reviews and audit exports outlive the
    # request; production runs them in an independent Cloud Run job.
    ai_job_dispatch_mode: Literal["local_background", "cloud_run_job"] = "local_background"
    ai_job_run_region: str = Field(default="asia-south1", pattern=r"^[a-z]+-[a-z]+[0-9]$")
    ai_job_run_job: str = Field(default="caseops-ai-jobs", pattern=r"^[a-z][a-z0-9-]{0,62}$")
    ai_job_worker_batch_size: int = Field(default=3, ge=1, le=10)
    ai_job_worker_admission_protocol_version: Literal[0, 1] = 0
    ai_job_worker_admission_enabled: bool | None = None
    pine_labs_env: str = Field(default="disabled")
    pine_labs_api_base_url: str | None = Field(default=None)
    pine_labs_client_id: str | None = Field(default=None)
    pine_labs_client_secret: str | None = Field(default=None)
    pine_labs_payment_link_path: str | None = Field(default=None)
    pine_labs_payment_status_path: str | None = Field(default=None)
    pine_labs_payment_order_path: str | None = Field(default=None)
    pine_labs_customer_path: str = Field(default="/api/v1/customer")
    pine_labs_subscription_plan_path: str | None = Field(default=None)
    pine_labs_subscription_path: str | None = Field(default=None)
    pine_labs_subscription_status_path: str | None = Field(default=None)
    pine_labs_subscription_presentation_path: str = Field(
        default="/ps/api/v1/public/subscriptions/{subscription_id}/presentations"
    )
    pine_labs_subscription_notify_path: str = Field(
        default="/ps/api/v1/public/subscriptions/notify"
    )
    pine_labs_subscription_execute_path: str = Field(
        default="/ps/api/v1/public/subscriptions/execute"
    )
    pine_labs_subscription_retry_path: str = Field(default="/api/v1/mandate/merchant-retry")
    pine_labs_refund_path: str | None = Field(default=None)
    pine_labs_settlement_path: str | None = Field(default=None)
    pine_labs_settlement_detail_path: str = Field(default="/api/settlements/v1/detail/{utr}")
    pine_labs_merchant_id: str | None = Field(default=None)
    pine_labs_api_key: str | None = Field(default=None)
    pine_labs_api_secret: str | None = Field(default=None)
    pine_labs_webhook_secret: str | None = Field(default=None)
    pine_labs_webhook_signature_header: str = Field(default="webhook-signature")
    pine_labs_webhook_id_header: str = Field(default="webhook-id")
    pine_labs_webhook_timestamp_header: str = Field(default="webhook-timestamp")
    pine_labs_webhook_tolerance_seconds: int = Field(default=300, ge=30)
    pine_labs_request_timeout_seconds: int = Field(default=30)
    pine_labs_live_checkout_enabled: bool = Field(default=False)
    pine_labs_subscriptions_enabled: bool = Field(default=False)
    pine_labs_payment_links_enabled: bool = Field(default=True)
    pine_labs_provider_limit_max_amount_minor: int = Field(default=100000000, ge=1)
    pine_labs_allowed_payment_methods: list[str] = Field(
        default_factory=lambda: ["CARD", "UPI", "NETBANKING", "WALLET"],
    )
    pine_labs_mdr_bps_upi: int = Field(default=0, ge=0)
    pine_labs_mdr_bps_card: int = Field(default=200, ge=0)
    pine_labs_mdr_bps_netbanking: int = Field(default=200, ge=0)
    pine_labs_fixed_fee_minor: int = Field(default=0, ge=0)
    platform_super_admin_email: str | None = Field(default=None)
    billing_seller_legal_name: str = Field(default="Orchestrum Technologies LLP")
    billing_company_gstin: str = Field(default="09AANCM5923C1ZD")
    billing_seller_pan: str = Field(default="AANCM5923C")
    billing_seller_state: str = Field(default="Uttar Pradesh")
    billing_seller_state_code: str = Field(default="09")
    billing_seller_sac_code: str = Field(default="998314")
    billing_seller_address: str = Field(default="Noida, Uttar Pradesh, India")
    billing_seller_email: str = Field(default="billing@caseops.ai")
    billing_wallet_credit_rate_minor: int = Field(default=100, ge=1)
    billing_alert_wallet_enabled: bool = Field(default=True)
    billing_whatsapp_alert_rate_minor: int = Field(default=21, ge=0)
    billing_sms_alert_rate_minor: int = Field(default=30, ge=0)
    billing_email_alert_rate_minor: int = Field(default=6, ge=0)
    billing_case_refresh_cost_minor: int = Field(default=2, ge=0)
    billing_llm_cost_minor_per_credit: int = Field(default=100, ge=0)
    billing_payment_gateway_fee_bps: int = Field(default=200, ge=0)
    billing_storage_cost_minor_per_gb_month: int = Field(default=100, ge=0)

    # IPLF-020A: independent IP rollout-safety flags. Authorization and plan
    # entitlement are evaluated separately. Owner decision 2026-12-03: every IP
    # and trade mark feature is on by default, so each flag is now a platform
    # kill switch: setting it false (or an expiry in the
    # past) still turns the feature off for every tenant. Tenants still opt in
    # through their own IP workspace setup, and features that need an outside
    # provider report `provider_not_configured` until one is connected.
    # Filing operations joined them once the web filing record could append
    # submission, acknowledgement and acceptance; while on, "Filed" comes only
    # from a recorded office acceptance and the manual "Filed" phase is refused.
    ip_workspace_enabled: bool = Field(default=True)
    ip_workspace_rollout_expires_at: datetime | None = Field(default=None)
    ip_registry_sync_enabled: bool = Field(default=True)
    ip_registry_sync_rollout_expires_at: datetime | None = Field(default=None)
    ip_deadline_automation_enabled: bool = Field(default=True)
    ip_deadline_automation_rollout_expires_at: datetime | None = Field(default=None)
    ip_notification_automation_enabled: bool = Field(default=True)
    ip_notification_automation_rollout_expires_at: datetime | None = Field(default=None)
    ip_filing_operations_enabled: bool = Field(default=True)
    ip_filing_operations_rollout_expires_at: datetime | None = Field(default=None)
    ip_watch_enabled: bool = Field(default=True)
    ip_watch_rollout_expires_at: datetime | None = Field(default=None)
    # Global kill switch for the public Trade Marks Journal feed. On by default
    # (2026-12-03), but no IP India request is made until a workspace opts in
    # (ip_journal_feed_settings); the source is public and unauthenticated.
    ip_journal_feed_enabled: bool = Field(default=True)
    # The public Patent and Design Journal archive (owner decision 2026-12-04):
    # the scheduled job keeps every issue's notices, newest first, back to the
    # backfill horizon. Setting the flag false stops every request to the source.
    ip_patent_journal_archive_enabled: bool = Field(default=True)
    ip_patent_journal_backfill_days: int = Field(default=365, ge=7, le=3660)
    # Public Geographical Indications (GI) Journal & Official CGPDTM Public Registers
    # (Well-Known Trade Marks & Registered GI Part A — zero CAPTCHA, robots.txt checked).
    ip_gi_journal_archive_enabled: bool = Field(default=True)
    ip_gi_journal_backfill_days: int = Field(default=730, ge=30, le=3660)
    ip_official_registers_enabled: bool = Field(default=True)
    ip_official_registers_cache_ttl_seconds: int = Field(default=86400, ge=300, le=2592000)
    ip_costs_enabled: bool = Field(default=True)
    ip_costs_rollout_expires_at: datetime | None = Field(default=None)
    # Production takes this one from deploy/ip-rule-governance-state.json,
    # which also carries its approved expiry.
    ip_rule_governance_enabled: bool = Field(default=True)
    ip_rule_governance_rollout_expires_at: datetime | None = Field(default=None)

    # All-India & Global IP Registry live providers (CAPTCHA-free):
    # - IndiaCos licensed API (Trademarks, Patents, Designs, Copyrights; cached 24h; ?live=1)
    # - Free official EPO Open Patent Services (Indian IN + global published patents/INPADOC/family)
    # - Polite CAPTCHA-free IP India live utilities (TMR VC Hearings & Live GI Public Search)
    # - Optional plug-and-play real-time trademark APIs (Trademark Search Pro, TMSearch.ai, EUIPO)
    indiacos_enabled: bool = Field(default=False)
    indiacos_api_base_url: str = Field(default="https://indiacos.com/api/v1")
    indiacos_api_key: str | None = Field(default=None)
    indiacos_cache_ttl_seconds: int = Field(default=86400, ge=300, le=604800)
    epo_ops_enabled: bool = Field(default=True)
    epo_ops_api_base_url: str = Field(default="https://ops.epo.org/3.2")
    epo_ops_consumer_key: str | None = Field(default=None)
    epo_ops_consumer_secret: str | None = Field(default=None)
    epo_ops_cache_ttl_seconds: int = Field(default=86400, ge=300, le=2592000)
    ip_realtime_utilities_enabled: bool = Field(default=True)
    ip_realtime_utilities_cache_ttl_seconds: int = Field(default=900, ge=60, le=86400)
    trademark_search_pro_enabled: bool = Field(default=False)
    trademark_search_pro_api_base_url: str = Field(
        default="https://api.trademarksearchpro.com/india"
    )
    trademark_search_pro_api_key: str | None = Field(default=None)
    trademark_search_pro_cache_ttl_seconds: int = Field(default=21600, ge=300, le=604800)
    tmsearch_ai_enabled: bool = Field(default=False)
    tmsearch_ai_api_base_url: str = Field(default="https://api.tmsearch.ai")
    tmsearch_ai_api_key: str | None = Field(default=None)
    tmsearch_ai_cache_ttl_seconds: int = Field(default=21600, ge=300, le=604800)
    euipo_api_enabled: bool = Field(default=False)
    euipo_api_base_url: str = Field(default="https://api.euipo.europa.eu/trademark-search")
    euipo_token_url: str = Field(default="https://auth.euipo.europa.eu/oidc/accessToken")
    euipo_client_id: str | None = Field(default=None)
    euipo_client_secret: str | None = Field(default=None)
    euipo_cache_ttl_seconds: int = Field(default=21600, ge=300, le=604800)

    # IPLF-027A reliability/workflow foundations. A deploy must not start
    # draining the shared outbox merely because Temporal or a broader IP
    # workspace flag is enabled; the outbox serves every module, so it stays
    # off by default. Versioned IP workflow commands follow the 2026-12-03 IP
    # default and are on (no route reads the switch yet).
    domain_outbox_consumers_enabled: bool = Field(default=False)
    domain_outbox_consumers_rollout_expires_at: datetime | None = Field(default=None)
    ip_workflow_commands_enabled: bool = Field(default=True)
    ip_workflow_commands_rollout_expires_at: datetime | None = Field(default=None)

    # Hearing reminders (MOD-TS-007 Sprint T first slice — dark-
    # launched on 2026-04-22). Rows accumulate in ``hearing_reminders``
    # the moment a hearing is scheduled. The worker only sends when
    # both the feature flag AND the provider config are set; otherwise
    # it logs "would send" and leaves the row at QUEUED so flipping
    # the flag later doesn't need a backfill.
    hearing_reminders_enabled: bool = Field(default=False)
    hearing_reminder_offsets_hours: list[int] = Field(
        default_factory=lambda: [24, 1],
    )
    sendgrid_api_key: str | None = Field(default=None)
    sendgrid_sender_email: str | None = Field(default=None)
    sendgrid_sender_name: str = Field(default="CaseOps")
    # IPLF-007B: one rollback switch for durable-intent-owned external
    # delivery.  Disabled remains fail-closed with exactly one in-app
    # fallback; enabling never reactivates the legacy direct-send path.
    notification_external_delivery_enabled: bool = Field(default=False)
    notification_external_delivery_provider: str = Field(
        default="sendgrid",
        pattern="^(sendgrid)$",
    )
    # Keep the legacy environment key and single-address default.
    activity_report_recipient_email: str = Field(
        default="mishra.sanjeev@gmail.com",
        max_length=ACTIVITY_REPORT_RECIPIENT_MAX_LENGTH,
    )
    activity_report_enabled: bool = Field(default=True)
    # Public key that SendGrid signs event webhooks with. When set,
    # the webhook endpoint refuses to process events whose signature
    # doesn't verify — keeping an attacker from forging "delivered"
    # events against our tenants.
    sendgrid_webhook_public_key: str | None = Field(default=None)

    # SMS (MSG91, DLT) and WhatsApp (Meta Cloud API) reminder delivery.
    # Both stay off until every value below is supplied from Secret Manager
    # and the owner has registered the DLT and WhatsApp templates. The kill
    # switch halts every phone send at once, even for fully configured
    # providers. ``mock`` transport never leaves the process and is honoured
    # only in local environments; anywhere else a phone channel needs
    # ``live`` transport and full configuration before it is ready.
    phone_notifications_kill_switch: bool = Field(default=False)
    phone_notification_transport: str = Field(default="mock", pattern="^(mock|live)$")
    msg91_enabled: bool = Field(default=False)
    msg91_auth_key: str | None = Field(default=None)
    # DLT-registered six-letter header bound to the MSG91 templates.
    msg91_sender_id: str | None = Field(default=None, pattern="^[A-Z0-9]{6}$")
    msg91_api_base_url: str = Field(default="https://control.msg91.com")
    msg91_hearing_template_id: str | None = Field(default=None, max_length=64)
    msg91_hearing_dlt_template_id: str | None = Field(default=None, pattern="^[0-9]{19}$")
    msg91_alert_template_id: str | None = Field(default=None, max_length=64)
    msg91_alert_dlt_template_id: str | None = Field(default=None, pattern="^[0-9]{19}$")
    msg91_otp_template_id: str | None = Field(default=None, max_length=64)
    msg91_otp_dlt_template_id: str | None = Field(default=None, pattern="^[0-9]{19}$")
    whatsapp_enabled: bool = Field(default=False)
    whatsapp_access_token: str | None = Field(default=None)
    whatsapp_phone_number_id: str | None = Field(default=None, pattern="^[0-9]{5,32}$")
    whatsapp_api_base_url: str = Field(default="https://graph.facebook.com")
    whatsapp_api_version: str = Field(default="v21.0", pattern=r"^v[0-9]{1,3}\.[0-9]{1,2}$")
    whatsapp_template_language: str = Field(default="en", pattern="^[a-z]{2}(_[A-Z]{2})?$")
    whatsapp_hearing_template_name: str | None = Field(default=None, pattern="^[a-z0-9_]{1,512}$")
    whatsapp_alert_template_name: str | None = Field(default=None, pattern="^[a-z0-9_]{1,512}$")
    whatsapp_otp_template_name: str | None = Field(default=None, pattern="^[a-z0-9_]{1,512}$")
    whatsapp_hearing_template_url_button: bool = Field(default=False)
    whatsapp_alert_template_url_button: bool = Field(default=False)
    # Webhook verification: X-Hub-Signature-256 HMAC key and the GET
    # subscription handshake token. Without the app secret the inbound
    # webhook refuses outside local environments.
    whatsapp_app_secret: str | None = Field(default=None)
    whatsapp_webhook_verify_token: str | None = Field(default=None)
    # Public E.164 WhatsApp Business sender number (e.g. "+911140001234") used
    # for 1-tap inbound WhatsApp verification (`VERIFY <code>`). When configured
    # alongside the webhook verify token and app secret, WhatsApp does not
    # require Meta's Authentication OTP template to verify user numbers.
    whatsapp_business_phone_e164: str | None = Field(default=None, pattern=r"^\+[1-9][0-9]{7,14}$")
    phone_provider_timeout_seconds: float = Field(default=10.0, gt=0, le=30)

    # LW-S10: Outlook calendar sync. Manual sync is enabled only when
    # these Microsoft Graph OAuth settings are present. Durable automated
    # sync/retry remains blocked until Temporal exists.
    outlook_client_id: str | None = Field(default=None)
    outlook_client_secret: str | None = Field(default=None)
    outlook_tenant_id: str = Field(default="organizations")
    outlook_redirect_uri: str | None = Field(default=None)

    # BUG-053 / Google Calendar V1. Manual CaseOps-to-Google hearing
    # sync is enabled only when all three OAuth settings are present.
    # Missing config reports a blocked connector and must not call Google.
    google_calendar_client_id: str | None = Field(default=None)
    google_calendar_client_secret: str | None = Field(default=None)
    google_calendar_redirect_uri: str | None = Field(default=None)
    google_calendar_webhook_token: str | None = Field(default=None)

    # ADP-22 Gmail mailbox ingestion. Disabled unless OAuth settings are
    # present; Pub/Sub/webhook config is required before watch/webhook processing.
    gmail_client_id: str | None = Field(default=None)
    gmail_client_secret: str | None = Field(default=None)
    gmail_redirect_uri: str | None = Field(default=None)
    gmail_pubsub_topic: str | None = Field(default=None)
    gmail_webhook_verification_token: str | None = Field(default=None)

    # ADP-12: Google Drive bounded manual import. Provider config
    # status fails closed (configured=False) when any of these is
    # unset. No OAuth flow, token storage, or external Google API
    # calls are wired by this foundation — durable Drive sync is
    # an ADP-21 follow-up gated on Temporal.
    google_drive_client_id: str | None = Field(default=None)
    google_drive_client_secret: str | None = Field(default=None)
    google_drive_redirect_uri: str | None = Field(default=None)

    # Inbound email-to-matter aliases. Production mode must provide a
    # webhook secret; disabled mode rejects all inbound provider posts.
    inbound_email_provider_mode: str = Field(
        default="disabled",
        pattern="^(disabled|mock|production)$",
    )
    inbound_email_domain: str = Field(default="inbound.disabled.caseops.local")
    inbound_email_webhook_secret: str | None = Field(default=None)
    inbound_email_signature_header: str = Field(default="x-caseops-inbound-signature")

    # Legal update source ingestion. Deployment-scheduled jobs no-op
    # until explicitly enabled; admin-triggered syncs remain explicit.
    legal_update_sync_enabled: bool = Field(default=False)
    legal_update_prs_base_url: str = Field(default="https://prsindia.org")
    legal_update_sync_default_limit: int = Field(default=100, ge=1, le=500)
    legal_update_sync_frequency: str = Field(default="daily", pattern="^(daily|weekly)$")
    legal_update_summary_enabled: bool = Field(default=True)

    # CNR/case-number tracking. Provider-gated and disabled by default.
    case_tracking_enabled: bool = Field(default=False)
    case_tracking_provider: str = Field(default="disabled")
    ecourtsindia_api_base_url: str | None = Field(default=None)
    ecourtsindia_api_token: str | None = Field(default=None)
    # Paid providers are never exercised by ordinary automated suites. The
    # request marker covers every Playwright tenant, while this list also
    # protects persistent QA workspaces from background schedulers.
    paid_provider_blocked_company_slugs: str = Field(default="caseops-qa,caseops-ip-qa,test-legal")
    # Dedicated machine-owned QA bot workspaces that must NEVER incur external
    # paid AI/OCR/translation/provider spend on any interactive HTTP request or
    # background worker, even if a caller omits X-CaseOps-Automated-Test.
    # Keep human-tested workspaces (such as test-legal) out of this list so
    # manual live testing retains paid-provider access when unflagged.
    automated_qa_bot_company_slugs: str = Field(default="caseops-qa,caseops-ip-qa")
    case_tracking_poll_limit: int = Field(default=50, ge=1, le=500)
    case_tracking_auto_link_limit: int = Field(default=50, ge=1, le=500)
    case_tracking_default_poll_interval_hours: int = Field(default=24, ge=1, le=168)
    case_tracking_daily_window_start: str = Field(
        default="18:00",
        pattern=r"^\d{2}:\d{2}$",
    )
    case_tracking_daily_window_end: str = Field(
        default="20:00",
        pattern=r"^\d{2}:\d{2}$",
    )
    case_tracking_daily_timezone: str = Field(default="Asia/Kolkata")
    # Shared content-aware caching for eCourtsIndia (search, CNR detail, and
    # content-addressed order/judgment PDFs) so unchanged records are not refetched.
    ecourtsindia_shared_cache_enabled: bool = Field(default=True)
    ecourtsindia_search_cache_ttl_seconds: int = Field(default=21600, ge=0, le=604800)
    ecourtsindia_case_cache_ttl_seconds: int = Field(default=86400, ge=0, le=604800)
    ecourtsindia_order_cache_enabled: bool = Field(default=True)

    # IPLF-054: licensed legal-research access. The API token is server-only
    # and the provider remains fail-closed until terms, permitted uses, costs,
    # and explicit budgets are all configured and machine-verifiable.
    indian_kanoon_enabled: bool = Field(default=False)
    indian_kanoon_api_base_url: str = Field(default="https://api.indiankanoon.org")
    indian_kanoon_api_token: str | None = Field(default=None)
    indian_kanoon_terms_owner: str | None = Field(default=None)
    indian_kanoon_terms_approved_at: datetime | None = Field(default=None)
    indian_kanoon_terms_expires_at: datetime | None = Field(default=None)
    indian_kanoon_permitted_uses: str = Field(default="")
    indian_kanoon_daily_budget_minor: int = Field(default=0, ge=0)
    indian_kanoon_monthly_budget_minor: int = Field(default=0, ge=0)
    indian_kanoon_request_timeout_seconds: float = Field(default=8.0, ge=1.0, le=20.0)
    indian_kanoon_cache_ttl_seconds: int = Field(default=300, ge=0, le=86400)
    indian_kanoon_shared_cache_enabled: bool = Field(default=True)
    indian_kanoon_document_cache_ttl_seconds: int = Field(default=86400, ge=0, le=2592000)
    indian_kanoon_docmeta_revalidation_enabled: bool = Field(default=True)

    # Matter Documents "OCR & Translate". Keys stay server-side. Each provider
    # is off until explicitly enabled, and every paid call also needs a
    # verified provider cost profile and workspace budget headroom.
    sarvam_document_ai_enabled: bool = Field(default=False)
    sarvam_api_key: str | None = Field(
        default=None,
        validation_alias=AliasChoices("CASEOPS_SARVAM_API_KEY", "SARVAM_API_KEY"),
    )
    sarvam_api_base_url: str = Field(default="https://api.sarvam.ai")
    sarvam_request_timeout_seconds: float = Field(default=30.0, ge=5.0, le=120.0)
    sarvam_poll_interval_seconds: float = Field(default=5.0, ge=0.0, le=60.0)
    # Must stay inside the 15-minute document job lease.
    sarvam_job_max_wait_seconds: int = Field(default=600, ge=1, le=720)
    google_translation_enabled: bool = Field(default=False)
    google_translation_project_id: str | None = Field(
        default=None,
        validation_alias=AliasChoices(
            "CASEOPS_GOOGLE_TRANSLATION_PROJECT_ID",
            "GOOGLE_CLOUD_PROJECT_ID",
        ),
    )
    google_translation_location: str = Field(
        default="us-central1",
        pattern=r"^(global|[a-z]+-[a-z]+[0-9])$",
        validation_alias=AliasChoices(
            "CASEOPS_GOOGLE_TRANSLATION_LOCATION",
            "GOOGLE_CLOUD_LOCATION",
        ),
    )
    google_translation_api_base_url: str = Field(default="https://translate.googleapis.com")
    google_translation_request_timeout_seconds: float = Field(default=60.0, ge=5.0, le=120.0)
    indian_kanoon_retention_days: int = Field(default=0, ge=0, le=3650)
    indian_kanoon_max_search_page: int = Field(default=20, ge=0, le=100)
    indian_kanoon_max_results: int = Field(default=20, ge=1, le=100)

    compliance_ai_extraction_enabled: bool = Field(default=False)
    compliance_ai_extraction_auto_run_enabled: bool = Field(default=False)
    compliance_auto_activate_generated_work_enabled: bool = Field(default=False)
    matter_billing_config_enabled: bool = Field(default=True)
    cause_list_export_enabled: bool = Field(default=True)

    # WTD-5.1/WTD-5.3 durable workflow foundation. Disabled by
    # default; these slices only add safe Temporal config/worker
    # plumbing, no-op notification-intent probes, and the in-app
    # delivery foundation. Reminder scheduling and external provider
    # delivery remain blocked until separately approved.
    durable_workflows_enabled: bool = Field(default=False)
    durable_workflows_backend: str = Field(default="disabled")
    temporal_address: str | None = Field(default=None)
    temporal_namespace: str = Field(default="default")
    temporal_task_queue_notifications: str = Field(
        default="caseops-notification-workflows",
    )
    temporal_api_key: str | None = Field(default=None)
    temporal_tls_enabled: bool = Field(default=False)
    temporal_worker_identity: str = Field(default="caseops-notification-workflow-worker")
    temporal_worker_build_id: str = Field(default="caseops-wtd51b-notification-worker-v1")
    temporal_worker_graceful_shutdown_seconds: int = Field(default=10, ge=1, le=120)

    auth_rate_limit_login_per_minute: int = Field(default=20, ge=1)
    auth_rate_limit_bootstrap_per_hour: int = Field(default=10, ge=1)
    auth_rate_limit_enabled: bool = Field(default=True)
    # Dedicated rate-identity key, never an authentication/capability credential.
    rate_identity_edge_secret: SecretStr | None = Field(default=None)
    rate_identity_required: bool = Field(default=False)
    rate_identity_edge_https: bool = Field(default=False)
    mfa_existing_user_grace_days: int = Field(default=7, ge=0, le=90)
    mfa_step_up_ttl_minutes: int = Field(default=15, ge=1, le=480)
    mfa_max_failures_per_5m: int = Field(default=5, ge=1, le=50)
    billing_minimum_gross_margin_bps: int = Field(default=7000, ge=0, le=10000)
    # EG-004 (2026-04-23): per-session limit on expensive AI generation
    # routes. 30/min is generous for a partner reviewing a matter and
    # far below what runaway abuse would attempt. Bump cautiously —
    # each call is an LLM round-trip and a tenant cost driver.
    ai_route_rate_limit_per_minute: int = Field(default=30, ge=1)

    llm_provider: str = Field(default="mock")
    # Off by owner decision on 2026-11-01: OpenAI and Voyage are prepaid
    # accounts whose monthly spend cannot be reconciled, and an unreconciled
    # month refused every paid AI action in production. When an operator
    # enables it, the gate starts only in the configured period and missing
    # reconciliation blocks transport rather than inventing a zero balance.
    ai_money_budget_enabled: bool = Field(default=False)
    ai_money_budget_start_month: str = Field(default="2026-12", pattern=r"^\d{4}-(0[1-9]|1[0-2])$")
    # Fallback model when a purpose-specific one is not set. Per-purpose
    # routing lets operators use the best legal drafting model (e.g. Gemini 4
    # Neon on Gemini/Vertex) for citation-grounded drafting while keeping a
    # fast OpenAI model for bounded extraction and assistant work.
    llm_provider_drafting: str | None = Field(default=None)
    llm_provider_assistant: str | None = Field(default=None)
    llm_provider_recommendations: str | None = Field(default=None)
    llm_provider_hearing_pack: str | None = Field(default=None)
    llm_provider_metadata_extract: str | None = Field(default=None)
    llm_provider_research: str | None = Field(default=None)
    llm_provider_eval: str | None = Field(default=None)
    llm_model: str = Field(default="caseops-mock-1")
    llm_model_drafting: str | None = Field(default=None)
    llm_model_assistant: str | None = Field(default=None)
    llm_model_recommendations: str | None = Field(default=None)
    llm_model_hearing_pack: str | None = Field(default=None)
    llm_model_metadata_extract: str | None = Field(default=None)
    llm_model_research: str | None = Field(default=None)
    llm_model_eval: str | None = Field(default=None)
    llm_api_key: str | None = Field(default=None)
    llm_gemini_api_key: str | None = Field(default=None)
    llm_reasoning_effort: str = Field(default="low")
    llm_reasoning_effort_drafting: str | None = Field(default=None)
    # Bounded per-authority excerpt budget injected into drafting prompts.
    # Default stays 300 chars to keep local/unit prompt budgets deterministic;
    # production raises this to 1800 chars so Gemini 4 / frontier drafting
    # models receive full holdings, section quotes, and ratio decidendi.
    draft_authority_excerpt_chars: int = Field(default=300, ge=300, le=3000)
    # OpenAI availability fallback (owner decision, 2026-11-01): one managed
    # Gemini attempt after OpenAI quota exhaustion or transient unavailability,
    # capped at INR 10,000 per IST month (services/gemini_spend_cap.py). Off by
    # default; when off, behaviour is unchanged. The model is pinned. Vertex/ADC
    # only: CASEOPS_LLM_GEMINI_PROJECT is required and no API key is accepted.
    # gemini-3.8-flash (GA 2026-09-02, retirement "2027-09-02 or later") is
    # served from `global` and the `us`/`eu` multi-regions only; no India region
    # (model page checked 2026-11-01). It replaced gemini-3.6-flash, which the
    # same source lists for retirement on 2026-11-19.
    llm_fallback_enabled: bool = Field(default=False)
    # The platform request timeout (Cloud Run --timeout, API_TIMEOUT_SECONDS in
    # scripts/deploy-prod.sh). A fallback must finish 20 s before it.
    api_request_timeout_seconds: int = Field(default=120, ge=30, le=3600)
    llm_fallback_model: Literal["gemini-3.8-flash"] = "gemini-3.8-flash"
    llm_gemini_project: str | None = Field(default=None, pattern=r"^[a-z][a-z0-9-]{4,61}[a-z0-9]$")
    llm_gemini_location: Literal["global"] = "global"
    # 2026-05-01: $/day cap on Layer 2 corpus metadata extraction
    # (services/corpus_structured.py). Set to 0 or negative to fall
    # back to the hardcoded $20 default. The cap is enforced
    # pre-flight: each per-doc call sums today's metadata_extract
    # spend from model_runs and refuses to proceed when at/above the
    # cap. Per `feedback_corpus_spend_audit` 2026-04-23.
    layer2_daily_cap_usd: float = Field(default=20.0)
    llm_max_output_tokens: int = Field(default=2048, ge=256)
    # Drafting warrants a bigger ceiling — full bail applications /
    # review memos can hit 8-12k output tokens. Recommendations are
    # structured JSON and stay tight.
    llm_max_output_tokens_drafting: int = Field(default=8192, ge=512)
    llm_max_output_tokens_hearing_pack: int = Field(default=4096, ge=512)
    llm_max_output_tokens_assistant: int = Field(default=2048, ge=256, le=8192)
    # Three-part research answers carry nine analysis sections plus an
    # authority list; reasoning models also spend output budget on thought.
    llm_max_output_tokens_research: int = Field(default=16384, ge=2048, le=32768)
    # BUG-005 2026-04-21: the default 2048 was truncating
    # recommendations mid-rationale — provider responses ended their JSON at
    # ~2k output tokens on a real matter, and the
    # tolerant JSON loader couldn't parse a doc with no closing
    # brace. Raising to 4096 is the same budget as hearing packs
    # and gives ~500-600 words of rationale per option.
    llm_max_output_tokens_recommendations: int = Field(default=4096, ge=512)
    llm_temperature: float = Field(default=0.1, ge=0.0, le=2.0)
    # LLM cassette — record real provider responses to a JSON file in
    # "record" mode, replay them deterministically in "replay" mode,
    # bypass entirely in "off" mode (default). Powers Sprint 11 offline
    # eval runs: capture once with credentials, replay forever in CI.
    llm_cassette_mode: str = Field(default="off")
    llm_cassette_path: str | None = Field(default=None)
    recommendation_review_required_default: bool = Field(default=True)

    embedding_provider: str = Field(default="mock")
    embedding_model: str = Field(default="caseops-mock-embed")
    embedding_api_key: str | None = Field(default=None)
    embedding_dimensions: int = Field(default=1024, ge=64, le=4096)
    # Interactive query embeddings must leave time for HNSW retrieval,
    # ranking, and response serialization inside the web client's 20-second
    # deadline. Ingestion uses the provider's normal client because large
    # document batches legitimately take longer.
    embedding_query_timeout_seconds: float = Field(default=8.0, ge=1.0, le=15.0)
    # 2026-04-21 retrieval-quality gap — see
    # docs/SC_2023_QUALITY_INVESTIGATION_2026-04-21.md. The 2026-04-20
    # SC-2023 HNSW probe ran recall@10 = 83.3 % (25/30). Five misses
    # clustered on query-side normalisation (numeric citations,
    # all-caps bench names, punctuated SC reporter cites, Punjabi-
    # script party names). The fix embeds the query variants at
    # search time and unions the HNSW top-k per variant; no re-ingest
    # needed. Flag is on by default so the next probe measures the
    # uplift; operators can flip to False if quality regresses on
    # other surfaces.
    retrieval_query_normalisers_enabled: bool = Field(default=True)
    # Section-level semantic retrieval over verified statute text
    # (services/statute_vectors.py). OFF by default: exact section references
    # and judgment-cited sections keep working, and building the index does not
    # change live answers. Enable only after the statute retrieval benchmark
    # meets 4.8/5 with no negative question returning a statute on the
    # production provider (docs/runbooks/statute-vector-index-2026-11-26.md).
    statute_semantic_retrieval_enabled: bool = Field(default=False)
    # Model-backed transliteration for Indic-script queries. OFF by
    # default — every non-English query would otherwise pay an LLM
    # round-trip. Enable once the probe confirms the variant beats the
    # raw query on the Gurmukhi / Devanagari miss bucket.
    retrieval_non_english_translate: bool = Field(default=False)
    # Streaming corpus ingestion caps — keep workstation disk safe.
    corpus_ingest_batch_size: int = Field(default=25, ge=1, le=500)
    corpus_ingest_max_workdir_mb: int = Field(default=500, ge=32, le=20000)
    corpus_ingest_temp_root: str | None = Field(default=None)
    # Voyage spend ledger + daily cap. After the Apr 18-26 incident
    # ($343 over 8 days, no on-DB visibility) every embed call writes
    # a VoyageUsage row and the next batch refuses if today's
    # cumulative cost exceeds voyage_daily_cap_usd. Set to 0 to
    # disable the cap; set voyage_usage_audit_enabled=false to skip
    # writes (e.g., in offline tests where DB isn't reachable).
    voyage_usage_audit_enabled: bool = Field(default=True)
    voyage_daily_cap_usd: float = Field(default=20.0, ge=0.0)
    voyage_price_per_million_tokens_usd: float = Field(default=0.18, ge=0.0)
    # OCR fallback for scanned judgment PDFs. Defaults to rapidocr (pure
    # Python, ONNX, no native binary). Set to `none` to disable.
    ocr_provider: str = Field(default="rapidocr")
    ocr_min_chars_before_fallback: int = Field(default=600, ge=0)
    ocr_render_dpi: int = Field(default=220, ge=72, le=600)
    ocr_max_pages: int = Field(default=40, ge=1, le=1000)
    # Tesseract --lang code (eng, hin, mar, tam, tel, kan). Set to
    # "auto" (Sprint Q2) to auto-detect the dominant script from the
    # first page and pick the matching lang pack per document. Default
    # stays "eng" — operators opt in explicitly with
    # CASEOPS_OCR_LANGUAGES=auto.
    ocr_languages: str = Field(default="eng")
    # Sprint Q4 — per-page quality gate. A page is dropped from the
    # extracted text when either its mean recognition confidence falls
    # below ``ocr_min_page_confidence`` or its character count falls
    # below ``ocr_min_page_chars``. This keeps OCR-garbage (stamps,
    # seals, margin noise, handwritten flourishes the engine couldn't
    # read) out of the embedding pipeline. Leaving both at the defaults
    # rejects pages that are almost certainly noise while keeping
    # genuine short first-pages (eg., cover sheets with "ORDER").
    ocr_min_page_confidence: float = Field(default=0.4, ge=0.0, le=1.0)
    ocr_min_page_chars: int = Field(default=50, ge=0, le=10000)

    # Judicial corpus pipeline Phase 1 (Option 1 — INR 10,000/month hard cap).
    # Immutable full-judgment archival (PDF + extracted text), Tier-2 Sarvam
    # OCR escalation, Stage B structured extraction, and per-stage IST monthly
    # ceilings enforced atomically in PostgreSQL (corpus_pipeline_spend_months).
    corpus_archive_enabled: bool = Field(default=False)
    corpus_archive_backend: Literal["local", "gcs"] = "local"
    corpus_archive_local_dir: str = Field(default="./storage/legal_corpus")
    corpus_archive_gcs_bucket: str | None = Field(default=None)
    corpus_archive_gcs_prefix: str = Field(default="legal-corpus")
    corpus_sarvam_ocr_escalation_enabled: bool = Field(default=False)
    corpus_ocr_sarvam_confidence_threshold: float = Field(default=0.65, ge=0.0, le=1.0)
    corpus_stage_b_model: str = Field(default="gpt-5-mini")
    # Monthly ceilings in paise (IST month); total across all stages is hard-capped at
    # 1,000,000 paise (INR 10,000) in services/corpus_pipeline_budget.py.
    corpus_pipeline_monthly_cap_minor: int = Field(default=1_000_000, ge=0, le=1_000_000)
    corpus_pipeline_budget_enabled: bool | None = Field(default=None)
    corpus_stage_cap_voyage_embed_minor: int = Field(default=350_000, ge=0, le=1_000_000)
    corpus_stage_cap_stage_b_extract_minor: int = Field(default=350_000, ge=0, le=1_000_000)
    corpus_stage_cap_sarvam_ocr_minor: int = Field(default=200_000, ge=0, le=1_000_000)
    corpus_stage_cap_ecourtsindia_proactive_minor: int = Field(default=0, ge=0, le=1_000_000)

    # Instant Official Cause-List Engine + Multi-Channel Customer Notifications.
    # Live network fetches stay off by default in local/unit runs and are
    # enabled on the peak-window Cloud Run Job (17:00-23:30 & 07:30-10:30 IST).
    # Zero CAPTCHA bypass: eCourtsIndia partner batch API covers district/taluka
    # courts; polite non-CAPTCHA fetchers cover sci.gov.in, nclt.gov.in, nclat.nic.in.
    cause_list_live_sync_enabled: bool = Field(default=False)
    cause_list_ecourtsindia_batch_enabled: bool = Field(default=True)
    cause_list_public_feed_enabled: bool = Field(default=True)
    cause_list_cache_ttl_seconds: int = Field(default=900, ge=60, le=86400)
    cause_list_instant_notify_enabled: bool = Field(default=True)

    # Observability. JSON logging is the default; text mode is for
    # local dev. OTel is opt-in because the exporter + instrumentations
    # need a live collector to be useful.
    log_format: str = Field(default="json")
    log_level: str = Field(default="INFO")
    otel_enabled: bool = Field(default=False)
    otel_endpoint: str = Field(default="http://localhost:4318/v1/traces")
    otel_service_name: str = Field(default="caseops-api")

    @property
    def effective_ai_money_budget_enabled(self) -> bool:
        return self.ai_money_budget_enabled

    @property
    def effective_corpus_pipeline_budget_enabled(self) -> bool:
        """Enforce Option 1 per-stage monthly corpus caps automatically in all non-local envs."""
        if self.corpus_pipeline_budget_enabled is not None:
            return bool(self.corpus_pipeline_budget_enabled)
        return is_non_local_env(self.env)

    @property
    def effective_docs_enabled(self) -> bool:
        """Resolve the docs flag with an env-aware default. Local/dev
        get docs ON by default; non-local envs get docs OFF unless the
        operator explicitly set ``CASEOPS_API_DOCS_ENABLED=true``.

        This implements Codex's 2026-04-19 finding #9 fix: an
        accidental cloud deploy without the flag set no longer
        publishes /docs + /openapi.json."""
        if self.api_docs_enabled is not None:
            return bool(self.api_docs_enabled)
        return not is_non_local_env(self.env)

    @field_validator("native_minimum_android_version", "native_minimum_ios_version", mode="before")
    @classmethod
    def _validate_native_client_floor(cls, value: object) -> str | None:
        if value is None:
            return None
        from caseops_api.core.native_client_versions import version_parts

        if type(value) is not str:
            raise ValueError("Client version must contain three numeric components.")
        version_parts(value)
        return value

    @field_validator("activity_report_recipient_email")
    @classmethod
    def _validate_activity_report_recipients(cls, value: str) -> str:
        return ";".join(parse_activity_report_recipients(value))

    @field_validator(
        "document_worker_admission_protocol_version",
        "court_sync_worker_admission_protocol_version",
        "ai_job_worker_admission_protocol_version",
        mode="before",
    )
    @classmethod
    def _parse_worker_admission_protocol(cls, value: object) -> int:
        # Environment values are strings; do not admit Boolean/numeric lookalikes.
        if type(value) is str and value in ("0", "1"):
            return int(value)
        if type(value) is int and value in (0, 1):
            return value
        raise ValueError("Worker admission protocol must be exactly 0 or 1.")

    @model_validator(mode="after")
    def _reject_placeholder_secret_outside_local(self) -> "Settings":
        if is_non_local_env(self.env) and self.auth_secret == PLACEHOLDER_AUTH_SECRET:
            raise ValueError(
                "CASEOPS_AUTH_SECRET must be set to a non-placeholder value when "
                f"CASEOPS_ENV={self.env!r}.",
            )
        return self

    @model_validator(mode="after")
    def _require_managed_fallback_project(self) -> "Settings":
        if self.llm_fallback_enabled and not self.llm_gemini_project:
            raise ValueError(
                "CASEOPS_LLM_FALLBACK_ENABLED requires CASEOPS_LLM_GEMINI_PROJECT "
                "for the paid managed endpoint; an API key is not a substitute."
            )
        return self

    @model_validator(mode="after")
    def _separate_machine_readiness_secret(self) -> "Settings":
        if self.machine_readiness_evidence_secret and hmac.compare_digest(
            self.machine_readiness_evidence_secret,
            self.auth_secret,
        ):
            raise ValueError(
                "CASEOPS_MACHINE_READINESS_EVIDENCE_SECRET must be distinct from "
                "CASEOPS_AUTH_SECRET.",
            )
        return self

    @model_validator(mode="after")
    def _separate_portfolio_export_secret(self) -> "Settings":
        secret = self.portfolio_export_worker_secret
        if secret and any(
            hmac.compare_digest(secret.encode(), existing.encode())
            for existing in (self.auth_secret, self.machine_readiness_evidence_secret)
            if existing
        ):
            raise ValueError("Portfolio export worker authentication requires a dedicated key.")
        if (
            self.portfolio_export_task_url
            != "https://api.caseops.ai/api/internal/portfolio-exports/run"
        ):
            raise ValueError("Portfolio export tasks require the canonical HTTPS worker URL.")
        return self

    @model_validator(mode="after")
    def _reject_auto_migrate_in_non_local(self) -> "Settings":
        """EG-002 (2026-04-23): production / cloud API services MUST
        NOT auto-migrate at startup. Migrations belong in a separate
        Cloud Run Job (caseops-migrate-job) so the multi-instance
        race is impossible and ops gets a clean rollback boundary.

        Local + dev env keeps auto_migrate=True for the docker-compose
        flow + pytest fixtures."""
        if is_non_local_env(self.env) and self.auto_migrate:
            raise ValueError(
                "CASEOPS_AUTO_MIGRATE=true is rejected when "
                f"CASEOPS_ENV={self.env!r}. Set CASEOPS_AUTO_MIGRATE=false "
                "and run alembic via the caseops-migrate-job Cloud Run Job "
                "as a deploy step (step 2 of scripts/deploy-prod.sh).",
            )
        return self

    @model_validator(mode="after")
    def _augment_local_cors_origins(self) -> "Settings":
        """In non-prod envs, auto-allow common dev ports so the local
        dev server, the Playwright e2e prod build (port 3100), and ad-
        hoc probes (3500) all reach the API without CORS preflight
        blocks. Production envs keep the strict configured list — a
        stale dev port slipping into a deployed allow-list would be a
        real security smell.

        The bug this fixes: a Playwright run on http://127.0.0.1:3100
        kept hitting CORS preflight failures because the dev .env
        only listed :3000. Browser blocked POST /api/auth/login,
        mutation onError fired, and the page never left /sign-in —
        the exact symptom Codex reported on 2026-04-19."""
        if is_non_local_env(self.env):
            return self
        DEV_PORTS = ("3000", "3100", "3500")
        DEV_HOSTS = ("localhost", "127.0.0.1")
        augmented: list[str] = list(self.cors_origins)
        for host in DEV_HOSTS:
            for port in DEV_PORTS:
                candidate = f"http://{host}:{port}"
                if candidate not in augmented:
                    augmented.append(candidate)
        # Pydantic-settings stores the list as immutable on the model;
        # reassign via object.__setattr__ to bypass the freeze.
        object.__setattr__(self, "cors_origins", augmented)
        return self

    @model_validator(mode="after")
    def _reject_mock_pine_labs_in_non_local(self) -> "Settings":
        if is_non_local_env(self.env) and self.pine_labs_env.strip().lower() == "mock":
            raise ValueError(
                "CASEOPS_PINE_LABS_ENV=mock is rejected when "
                f"CASEOPS_ENV={self.env!r}; use 'disabled', 'uat', or 'production'.",
            )
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
