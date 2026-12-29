"""Lint-style sweep over the live FastAPI app: every mutating route
MUST pass through a recognized authorization dependency before its handler
runs, unless it is on the deliberate public/own-auth allowlist. Tenant routes
use ``require_capability`` or ``require_role``; machine writers use their
dedicated exact-body HMAC dependencies and have no browser/session authority.

The hand-rolled ``if role not in (...)`` pattern the codebase used to
ship is a correctness footgun — one forgotten guard is a permission
leak at enterprise scale. This lint is the single source of truth.
"""

from __future__ import annotations

import inspect

import pytest
from fastapi import Depends
from fastapi.routing import APIRoute

from caseops_api.api.dependencies import (
    require_all_capabilities,
    require_any_capability,
    require_capability,
    require_role,
)
from caseops_api.api.routes.machine_readiness import (
    require_machine_readiness_evidence_auth,
)
from caseops_api.api.routes.portfolio_export_worker import require_export_task
from caseops_api.main import create_application

MUTATING_METHODS = {"POST", "PATCH", "PUT", "DELETE"}
MACHINE_AUTH_MUTATING_ROUTES = {
    "/api/internal/machine-readiness/evidence": require_machine_readiness_evidence_auth,
    "/api/internal/portfolio-exports/run": require_export_task,
}


# Intentionally unauthenticated or their own-auth'd path. Each entry is
# a (method, path_prefix) tuple; an exact match or prefix match
# exempts the route. Additions require founder-level review.
PUBLIC_MUTATING_ROUTES: set[tuple[str, str]] = {
    ("POST", "/api/auth/login"),
    # Refresh takes the current-valid bearer token via get_current_context
    # and re-issues a new one; no role / capability gate makes sense since
    # every authenticated user may extend their own session. Hard-expired
    # tokens fall through to 401 and the web client redirects to sign-in.
    ("POST", "/api/auth/refresh"),
    # EG-001 (2026-04-23) — logout clears the session cookie.
    # Anyone may log themselves out; idempotent server-side.
    ("POST", "/api/auth/logout"),
    # LW-S5 employee onboarding. The one-time token is the auth factor
    # for setup/reset completion; start is enumeration-safe and rate-
    # limited, returning the same shape on hit/miss.
    ("POST", "/api/auth/account-setup/complete"),
    ("POST", "/api/auth/password-reset/start"),
    # Poll & challenge-based completion for Email 6-digit code and WhatsApp
    # 1-tap reset; both are rate-limited and verify HMAC-keyed poll_key +
    # single-use challenge state with zero PII/enumeration on miss.
    ("POST", "/api/auth/password-reset/status"),
    ("POST", "/api/auth/password-reset/complete-challenge"),
    ("POST", "/api/auth/password-reset/complete"),
    # P0 paid-production safety (2026-06-09) - MFA self-service routes
    # are guarded by get_current_context plus per-user TOTP/recovery-code
    # verification, not by tenant roles/capabilities. These mutate only
    # the caller's own MFA state or recent step-up state.
    ("POST", "/api/auth/mfa/enroll"),
    ("POST", "/api/auth/mfa/enroll/verify"),
    ("POST", "/api/auth/mfa/step-up"),
    ("POST", "/api/auth/mfa/recovery-codes/regenerate"),
    ("POST", "/api/auth/mfa/disable"),
    ("POST", "/api/bootstrap/company"),
    # Billing trial/demo enrollment is public lead capture. Tenant
    # billing checkout/report mutations below remain workspace-admin gated.
    ("POST", "/api/billing/trials"),
    ("POST", "/api/billing/enrollments/demo-request"),
    # Pine Labs payment notifications — their own signature is the
    # auth layer; the handler enforces cross-tenant + idempotency.
    ("POST", "/api/payments/pine-labs/webhook"),
    # Pine Labs browser return callback — accepts cross-origin form POSTs from
    # Hosted Checkout / Payment Link / Subscription redirect flows, verifies
    # optional return signature, triggers server-to-server provider status sync,
    # and issues a strict same-origin 303 redirect to public_app_url.
    ("POST", "/api/payments/pine-labs/return"),
    # Demo-request form on the marketing site; rate-limited, emails out.
    ("POST", "/api/demo-request"),
    # SendGrid event webhook (BUG-013) — signed by SendGrid's own
    # ECDSA key, verified server-side via _verify_sendgrid_signature
    # against ``CASEOPS_SENDGRID_WEBHOOK_PUBLIC_KEY``. Tenancy is
    # implicit: events are matched back to ``hearing_reminders`` rows
    # by ``sg_message_id``, and rows are written only from the
    # worker's authenticated send path. No session context available
    # (SendGrid is a third party), so a role/capability guard would
    # reject every legitimate event.
    ("POST", "/api/webhooks/sendgrid/events"),
    # WhatsApp Cloud API webhook - signed by Meta with X-Hub-Signature-256
    # (HMAC-SHA256 of the body with CASEOPS_WHATSAPP_APP_SECRET), refused
    # with 503 outside local envs when the secret is absent. It can only
    # withdraw WhatsApp consent (STOP replies) or advance a matching
    # WhatsApp intent's delivery status; Meta has no CaseOps session.
    ("POST", "/api/webhooks/whatsapp"),
    # Gmail Pub/Sub push webhook (BUG-053) - verified by
    # CASEOPS_GMAIL_WEBHOOK_VERIFICATION_TOKEN and mapped back to the
    # tenant by connected mailbox display_email. Raw payloads are hashed
    # before persistence and no browser session exists for Google.
    ("POST", "/api/mailbox/gmail/webhook"),
    # Inbound email provider webhook - verified by
    # CASEOPS_INBOUND_EMAIL_WEBHOOK_SECRET in every provider mode (EH-SGR-06
    # removed the mock-mode bypass) and disabled
    # by default when CASEOPS_INBOUND_EMAIL_PROVIDER_MODE=disabled. No
    # browser session exists for provider delivery; accepted events store
    # metadata only and remain tenant-scoped through matched aliases.
    ("POST", "/api/mailbox/inbound/webhook"),
    # Phase C-1 (2026-04-24, MOD-TS-014) — portal sign-in surface.
    # request-link is intentionally unauthenticated and returns the
    # same response on hit/miss to defeat email enumeration.
    ("POST", "/api/portal/auth/request-link"),
    # verify-link consumes a one-time token; the token IS the auth.
    ("POST", "/api/portal/auth/verify-link"),
    # logout clears the portal session cookie; idempotent.
    ("POST", "/api/portal/auth/logout"),
    # Phase C-2 (2026-04-24, MOD-TS-015) — client portal mutations.
    # These ride on get_current_portal_user (cookie-based) + a
    # MatterPortalGrant scope check; require_capability would be the
    # wrong gate because PortalUser is intentionally NOT a Membership
    # (D1 in PHASE_C_KICKOFF_2026-04-24.md). Per-route auth is
    # exercised by tests/test_portal_matters.py.
    ("POST", "/api/portal/matters/{matter_id}/communications"),
    ("POST", "/api/portal/matters/{matter_id}/kyc"),
    # BUG-003 KYC files: same portal principal + client grant boundary;
    # the service admits the client only through a granted Matter it is
    # linked to and lets a portal user remove only their own files
    # (tests/test_client_kyc_documents.py).
    ("POST", "/api/portal/matters/{matter_id}/kyc/documents"),
    ("DELETE", "/api/portal/matters/{matter_id}/kyc/documents/{document_id}"),
    # IPLF-055 client instructions use the same portal principal boundary:
    # get_current_portal_user authenticates the cookie, while the service
    # requires an active matching grant, a visible non-stale publication,
    # and target/version alignment. Portal users are not memberships, so a
    # firm capability dependency cannot apply. Authorization, revocation,
    # stale-target, and cross-tenant paths are covered by test_portal_ip.py.
    ("POST", "/api/portal/publications/{publication_id}/instructions"),
    # Phase C-3 (2026-04-25, MOD-TS-016) — outside-counsel portal
    # mutations. Same justification as the C-2 entries above:
    # get_current_portal_user + role='outside_counsel' grant gate
    # in services/portal_outside_counsel._assert_oc_grant. Per-route
    # auth is exercised by tests/test_portal_outside_counsel.py
    # (FT-074, FT-075, role gate, tenant iso, CSRF, cross-counsel iso).
    ("POST", "/api/portal/oc/matters/{matter_id}/work-product"),
    ("POST", "/api/portal/oc/matters/{matter_id}/invoices"),
    ("POST", "/api/portal/oc/matters/{matter_id}/time-entries"),
    # Outside Counsel Enhancement (2026-12-10) — OC portal task workflow and
    # file mutations use the exact same get_current_portal_user + active
    # outside_counsel MatterPortalGrant + task assignee fence in
    # services/outside_counsel_tasks.py (tested in
    # tests/test_bugs6_outside_counsel_and_invoices.py).
    ("POST", "/api/portal/oc/matters/{matter_id}/tasks/{task_id}/start"),
    ("PATCH", "/api/portal/oc/matters/{matter_id}/tasks/{task_id}/status"),
    ("POST", "/api/portal/oc/matters/{matter_id}/tasks/{task_id}/files"),
    ("POST", "/api/portal/oc/matters/{matter_id}/tasks/{task_id}/files/{file_id}/replace"),
    ("DELETE", "/api/portal/oc/matters/{matter_id}/tasks/{task_id}/files/{file_id}"),
    ("POST", "/api/portal/oc/matters/{matter_id}/tasks/{task_id}/submit"),
}


# PRA-04..08 uses an independent, tenant-less report principal. These exact
# paths prove credentials/single-use links or call the canonical console
# context resolver, including CSRF, MFA, live revocation and manager step-up.
# Tenant role dependencies would authenticate the wrong realm. Runtime denial
# coverage is in test_platform_console's complete route matrix, supplemented
# below with matching CSRF but no report-session authority. Never prefix-match.
CONSOLE_OWN_AUTH_MUTATING_ROUTES = frozenset(
    {
        ("POST", "/api/platform-console/auth/login"),
        ("POST", "/api/platform-console/auth/mfa/enroll"),
        ("POST", "/api/platform-console/auth/mfa/verify"),
        ("POST", "/api/platform-console/auth/logout"),
        ("POST", "/api/platform-console/auth/invitations/complete"),
        ("POST", "/api/platform-console/auth/invitations/inspect"),
        ("POST", "/api/platform-console/auth/password-reset/start"),
        ("POST", "/api/platform-console/auth/invitations/resend"),
        ("POST", "/api/platform-console/auth/password-reset/complete"),
        ("POST", "/api/platform-console/admins/invitations"),
        ("POST", "/api/platform-console/admins/{admin_id}/revoke"),
        ("POST", "/api/platform-console/admins/{admin_id}/remove"),
        ("POST", "/api/platform-console/admins/{admin_id}/invitations/resend"),
        ("POST", "/api/platform-console/trials/{company_id}/extend"),
    }
)


def _is_guarded(route: APIRoute) -> bool:
    """Return whether the dependency chain contains an approved auth boundary."""
    for dep in route.dependant.dependencies:
        call = getattr(dep, "call", None)
        if call is None:
            continue
        if route.methods == {"POST"} and call is MACHINE_AUTH_MUTATING_ROUTES.get(route.path):
            return True
        # Both require_role and require_capability return an inner
        # closure named `_dep`. Identify them by their __closure__
        # contents — this is brittle across decorators but matches the
        # simple closures we ship in apps/api/src/caseops_api/api/
        # dependencies.py.
        if getattr(call, "__name__", "") == "_dep":
            closure = call.__closure__ or ()
            vals = {c.cell_contents for c in closure if _hashable(c.cell_contents)}
            freevars = call.__code__.co_freevars or ()
            if (
                "allowed" in freevars
                or "capabilities" in freevars
                or "roles" in freevars
                or "platform_capability" in freevars
            ):
                return True
            del vals  # unused — keep for debugging
    return False


def _hashable(value: object) -> bool:
    try:
        hash(value)
        return True
    except TypeError:
        return False


NATIVE_OWN_AUTH_MUTATING_ROUTES = {
    # Cookie + CSRF/current MFA handoff; PKCE code and rotating refresh-secret
    # possession for exchange/refresh/logout; caller-owned family revocation.
    # Native auth service tests prove each boundary without tenant role grants.
    ("POST", "/api/auth/native/authorize"),
    ("POST", "/api/auth/native/token"),
    ("POST", "/api/auth/native/refresh"),
    ("POST", "/api/auth/native/logout"),
    ("DELETE", "/api/auth/native/sessions/{session_id}"),
}


def _route_is_public(method: str, path: str) -> bool:
    if (method, path) in NATIVE_OWN_AUTH_MUTATING_ROUTES:
        return True
    if (method, path) in CONSOLE_OWN_AUTH_MUTATING_ROUTES:
        return True
    if (method, path) in PUBLIC_MUTATING_ROUTES:
        return True
    for ex_method, ex_prefix in PUBLIC_MUTATING_ROUTES:
        if ex_method == method and path.startswith(ex_prefix):
            return True
    return False


@pytest.fixture(scope="module")
def _app():
    return create_application()


def test_every_mutating_api_route_is_role_or_capability_guarded(_app) -> None:
    missing: list[str] = []
    for route in _app.routes:
        if not isinstance(route, APIRoute):
            continue
        path = route.path
        if not path.startswith("/api/"):
            continue
        for method in sorted(route.methods or set()):
            if method not in MUTATING_METHODS:
                continue
            if _route_is_public(method, path):
                continue
            if not _is_guarded(route):
                missing.append(f"{method} {path}")

    assert not missing, (
        "The following /api mutating routes have no recognized authorization "
        "dependency. Either gate them or add them to "
        "PUBLIC_MUTATING_ROUTES with a written justification:\n  - " + "\n  - ".join(missing)
    )


def test_console_own_auth_inventory_matches_every_current_mutating_route(_app):
    actual = {
        (method, route.path)
        for route in _app.routes
        if isinstance(route, APIRoute) and route.path.startswith("/api/platform-console/")
        for method in route.methods & MUTATING_METHODS
    }
    assert actual == CONSOLE_OWN_AUTH_MUTATING_ROUTES


def test_native_own_auth_inventory_is_exact_and_never_exempts_siblings(_app):
    actual = {
        (method, route.path)
        for route in _app.routes
        if isinstance(route, APIRoute) and route.path.startswith("/api/auth/native/")
        for method in route.methods & MUTATING_METHODS
    }
    assert actual == NATIVE_OWN_AUTH_MUTATING_ROUTES
    for method, path in actual:
        assert _route_is_public(method, path)
        assert not _route_is_public(method, path + "/unreviewed")
        assert not _route_is_public(method, path + "-unreviewed")


@pytest.mark.parametrize("method,path", sorted(CONSOLE_OWN_AUTH_MUTATING_ROUTES))
def test_console_own_auth_admission_never_exempts_siblings_or_other_methods(method, path):
    assert _route_is_public(method, path)
    assert not _route_is_public(method, path + "/unreviewed")
    assert not _route_is_public(method, path + "-unreviewed")
    assert not _route_is_public("DELETE", path)


@pytest.mark.parametrize(
    "path,payload",
    [
        ("/auth/mfa/enroll", {}),
        ("/auth/mfa/verify", {"code": "123456"}),
        ("/auth/logout", {}),
        ("/admins/invitations", {"email": "viewer@console.example", "full_name": "Viewer"}),
        ("/admins/unknown/revoke", {"reason": "Access ended"}),
        ("/admins/unknown/remove", {"reason": "Access ended", "expected_version": 1}),
        ("/admins/unknown/invitations/resend", {"expected_version": 1}),
        ("/trials/unknown/extend", {"extension_days": 30, "reason": "Pilot extension"}),
    ],
)
def test_console_session_mutations_reject_missing_authority_even_with_csrf(client, path, payload):
    from caseops_api.core.console_auth import CONSOLE_CSRF_COOKIE, CONSOLE_CSRF_HEADER

    csrf = "isolated-report-console-csrf-proof"
    client.cookies.set(CONSOLE_CSRF_COOKIE, csrf, path="/")
    response = client.post(
        "/api/platform-console" + path,
        json=payload,
        headers={CONSOLE_CSRF_HEADER: csrf, "X-CaseOps-Automated-Test": "no-paid-providers"},
    )
    assert response.status_code == 401
    assert response.json()["code"] == "console_session_invalid"


# Sanity: the check itself should recognise a guarded dependency.
def test_guard_detection_recognises_require_capability():
    # Build a standalone wrapper and confirm _is_guarded would flag it.
    guard = require_capability("matters:create")
    # _is_guarded only runs against APIRoute objects, so verify the
    # closure shape directly: the inner _dep captures 'roles'.
    assert guard.__name__ == "_dep"
    assert "roles" in guard.__code__.co_freevars


def test_guard_detection_recognises_require_all_capabilities():
    guard = require_all_capabilities("ip:write", "drafts:create")
    assert guard.__name__ == "_dep"
    assert "capabilities" in guard.__code__.co_freevars


def test_guard_detection_recognises_require_any_capability():
    guard = require_any_capability("ip:write", "ip:approve")
    assert guard.__name__ == "_dep"
    assert "capabilities" in guard.__code__.co_freevars


def test_guard_detection_recognises_require_role():
    from caseops_api.db.models import MembershipRole

    guard = require_role(MembershipRole.OWNER)
    assert guard.__name__ == "_dep"
    assert "allowed" in guard.__code__.co_freevars


def test_guard_detection_recognises_platform_admin_dependency():
    from caseops_api.api.routes.platform_admin import require_platform_capability

    guard = require_platform_capability("platform:billing_manage")
    assert guard.__name__ == "_dep"
    assert "platform_capability" in guard.__code__.co_freevars


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("POST", "/api/platform-admin/enrollments/{enrollment_id}/retry-notification"),
        ("DELETE", "/api/platform-admin/enrollments/{enrollment_id}"),
    ],
)
def test_demo_admin_mutations_require_billing_dependency(_app, method, path):
    route = next(
        route
        for route in _app.routes
        if isinstance(route, APIRoute) and route.path == path and method in route.methods
    )
    assert not _route_is_public(method, path)
    assert _is_guarded(route)
    guards = [
        dep.call
        for dep in route.dependant.dependencies
        if getattr(dep.call, "__name__", "") == "_dep"
        and "platform_capability" in dep.call.__code__.co_freevars
    ]
    assert len(guards) == 1
    assert inspect.getclosurevars(guards[0]).nonlocals == {
        "platform_capability": "platform:billing_manage"
    }


def test_guard_detection_recognises_machine_evidence_auth_dependency(_app):
    route = next(
        route
        for route in _app.routes
        if isinstance(route, APIRoute) and route.path == "/api/internal/machine-readiness/evidence"
    )
    assert _is_guarded(route)


def test_exact_machine_auth_inventory_matches_current_routes(_app):
    actual = {
        route.path: dep.call
        for route in _app.routes
        if isinstance(route, APIRoute)
        for dep in route.dependant.dependencies
        if dep.call in MACHINE_AUTH_MUTATING_ROUTES.values()
    }
    assert actual == MACHINE_AUTH_MUTATING_ROUTES
    for path in actual:
        assert not _route_is_public("POST", path)


@pytest.mark.parametrize("boundary", list(MACHINE_AUTH_MUTATING_ROUTES))
@pytest.mark.parametrize(
    "mode",
    ["exact", "unsigned", "lookalike", "sibling", "method", "other-key"],
)
def test_machine_auth_recognition_is_exact_not_a_public_exemption(boundary, mode):
    async def lookalike():
        return None

    expected = MACHINE_AUTH_MUTATING_ROUTES[boundary]
    lookalike.__name__ = expected.__name__
    guard = (
        lookalike
        if mode == "lookalike"
        else next(value for value in MACHINE_AUTH_MUTATING_ROUTES.values() if value is not expected)
        if mode == "other-key"
        else expected
    )

    def endpoint():
        return {}

    route = APIRoute(
        boundary + ("/unreviewed" if mode == "sibling" else ""),
        endpoint,
        methods=["DELETE" if mode == "method" else "POST"],
        dependencies=[] if mode == "unsigned" else [Depends(guard)],
    )
    assert _is_guarded(route) is (mode == "exact")


def test_no_stray_inspect_use():
    # Keeps the linter honest — if someone moves create_application
    # into a lazy import, we'd still want this test to be importable.
    assert inspect.isfunction(create_application)
