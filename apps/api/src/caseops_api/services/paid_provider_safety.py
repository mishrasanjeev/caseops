"""Machine-enforced boundaries preventing test traffic from spending provider credits."""

from __future__ import annotations

import os
import re
from urllib.parse import urlsplit

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
from caseops_api.core.settings import get_settings
from caseops_api.db.models import Company
from caseops_api.services.session_context import SessionContext

_PAID_PROVIDER_HOSTS = frozenset(
    {
        "api.indiankanoon.org",
        "webapi.ecourtsindia.com",
        # Billable per message: SMS reminders and WhatsApp template sends.
        "control.msg91.com",
        "graph.facebook.com",
        # Billable per page (OCR) and per character (Translation LLM).
        "api.sarvam.ai",
        "translate.googleapis.com",
        "translation.googleapis.com",
    }
)
_SYNTHETIC_TENANT_TOKENS = frozenset(
    {
        "demo",
        "e2e",
        "qa",
        "debug",
        "probe",
        "smoke",
        "test",
        "verify",
    }
)


def _configured_blocked_slugs() -> set[str]:
    return {
        item.strip().lower()
        for item in re.split(r"[,;]", get_settings().paid_provider_blocked_company_slugs)
        if item.strip()
    }


def automated_qa_bot_company_slugs() -> frozenset[str]:
    """Return configured machine-owned QA bot tenant slugs locked to zero paid spend."""
    return frozenset(
        item.strip().lower()
        for item in re.split(r"[,;]", get_settings().automated_qa_bot_company_slugs)
        if item.strip()
    )


def is_automated_qa_bot_company_slug(slug: str | None) -> bool:
    normalized = (slug or "").strip().lower()
    return bool(normalized and normalized in automated_qa_bot_company_slugs())


def is_automated_qa_bot_company_id(session: Session | None, company_id: str | None) -> bool:
    if session is None or not company_id:
        return False
    slugs = automated_qa_bot_company_slugs()
    if not slugs:
        return False
    bind = session.get_bind()
    if bind is not None and bind.dialect.name == "sqlite":
        from sqlalchemy import inspect as sa_inspect

        if not sa_inspect(bind).has_table("companies"):
            return False
    with session.no_autoflush:
        slug = session.scalar(select(Company.slug).where(Company.id == company_id))
    return is_automated_qa_bot_company_slug(slug)


def paid_provider_test_tenant_reason(context: SessionContext) -> str | None:
    slug = context.company.slug.strip().lower()
    if slug in _configured_blocked_slugs():
        return "configured_test_tenant"
    tokens = {token for token in re.split(r"[^a-z0-9]+", slug) if token}
    if tokens & _SYNTHETIC_TENANT_TOKENS:
        return "synthetic_test_tenant"
    return None


def paid_provider_block_reason(
    *,
    context: SessionContext | None,
    provider: str,
    base_url: str | None,
    transport_is_mocked: bool = False,
    scheduled_tenant_filter: bool = False,
    allow_verification_fixture: bool = False,
) -> str | None:
    """Return a stable reason before a paid network request can be attempted."""

    if transport_is_mocked:
        return None
    hostname = urlsplit((base_url or "").strip()).hostname
    if (hostname or "").lower() not in _PAID_PROVIDER_HOSTS:
        return None
    # The explicit automation marker is authoritative in every environment.
    # Production Playwright uses the real tenant, so coupling this boundary to
    # the runtime environment or a test-looking slug would allow routine
    # verification to spend provider credits as soon as the tenant is enabled.
    if paid_providers_blocked_for_request():
        return "automated_test_request"
    # A test-looking tenant name is not proof that the current request is
    # automated. Human users of long-lived QA workspaces must retain paid
    # access. Only unattended scheduled polling uses the static tenant filter.
    if scheduled_tenant_filter:
        if context is None:
            raise ValueError("Scheduled provider work needs a tenant context.")
        tenant_reason = scheduled_paid_provider_tenant_reason(context, base_url=base_url)
        if tenant_reason is not None:
            return tenant_reason
    # Dedicated machine-owned QA bot tenants (caseops-qa, caseops-ip-qa) must
    # never spend paid provider credits on interactive requests or workers even
    # if a caller omitted the request marker. Human-tested workspaces such as
    # test-legal are excluded from automated_qa_bot_company_slugs.
    if (
        not allow_verification_fixture
        and context is not None
        and is_automated_qa_bot_company_slug(context.company.slug)
    ):
        return "automated_qa_bot_tenant"
    # A leaked live provider configuration must not turn a local pytest run
    # into a bill. Injected MockTransport clients remain fully testable.
    if os.environ.get("PYTEST_CURRENT_TEST"):
        return "automated_test_process"
    return None


def scheduled_paid_provider_tenant_reason(
    context: SessionContext, *, base_url: str | None
) -> str | None:
    """Report unattended tenant policy independently of the current HTTP request."""
    hostname = urlsplit((base_url or "").strip()).hostname
    if (hostname or "").lower() not in _PAID_PROVIDER_HOSTS:
        return None
    return paid_provider_test_tenant_reason(context)


def assert_paid_provider_call_allowed(
    *,
    context: SessionContext,
    provider: str,
    base_url: str | None,
    transport_is_mocked: bool = False,
) -> None:
    reason = paid_provider_block_reason(
        context=context,
        provider=provider,
        base_url=base_url,
        transport_is_mocked=transport_is_mocked,
    )
    if reason is None:
        return
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={
            "code": "paid_provider_blocked_for_test",
            "message": (
                "Automated verification may read provider readiness and CaseOps budget "
                "balances, but paid search, retrieval, refresh, and download calls are "
                "disabled. Normal authenticated live-user requests remain available when "
                "applicable readiness, tenant, and budget gates pass; no external request "
                "was made."
            ),
            "provider": provider,
            "reason": reason,
        },
    )


__all__ = [
    "assert_paid_provider_call_allowed",
    "automated_qa_bot_company_slugs",
    "is_automated_qa_bot_company_id",
    "is_automated_qa_bot_company_slug",
    "paid_provider_block_reason",
    "paid_provider_test_tenant_reason",
    "scheduled_paid_provider_tenant_reason",
]
