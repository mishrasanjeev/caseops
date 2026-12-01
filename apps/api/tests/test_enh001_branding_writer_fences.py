"""ENH-001 branding writers: the acting admin is fenced, and a stored image is
never deleted while a saved row may point at it.

Review of #692 (Codex P1, 2026-11-30):

1. The upload checked admin access only before its virus scan and storage
   I/O, so an admin demoted, deactivated or signed out during that window
   still published the logo or signature. Every branding writer now fences
   the actor and authorizes the session again immediately before it writes.
2. When ``commit()`` raised, the upload deleted the image it had just stored.
   A commit can persist before its acknowledgement is lost; the saved row
   then pointed at missing bytes and every PDF silently dropped the image.
"""

from __future__ import annotations

import functools
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from caseops_api.api import dependencies
from caseops_api.db.models import (
    AuditEvent,
    Company,
    CompanyDocumentBranding,
    CompanyMembership,
    MembershipRole,
    User,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services import document_branding
from caseops_api.services.document_storage import resolve_storage_path
from tests.test_auth_company import auth_headers
from tests.test_enh001_branded_billing_documents import _png, _upload
from tests.test_gba_law_office_prd import _bootstrap

ACCESS_CHANGES = (
    "demoted",
    "membership_deactivated",
    "user_deactivated",
    "signed_out",
    "workspace_deactivated",
)


def _change_access(company_id: str, change: str) -> None:
    """What an owner or security admin commits in another request."""

    with get_session_factory()() as other:
        membership = other.scalar(
            select(CompanyMembership).where(CompanyMembership.company_id == company_id)
        )
        assert membership is not None
        if change == "demoted":
            membership.role = MembershipRole.MEMBER
            membership.custom_role_id = None
        elif change == "membership_deactivated":
            membership.is_active = False
        elif change == "user_deactivated":
            other.get(User, membership.user_id).is_active = False
        elif change == "signed_out":
            membership.sessions_valid_after = datetime.now(UTC) + timedelta(minutes=1)
        elif change == "workspace_deactivated":
            other.get(Company, company_id).is_active = False
        else:
            raise AssertionError(change)
        other.commit()


def _branding_row(company_id: str) -> dict[str, object] | None:
    with get_session_factory()() as session:
        row = session.scalar(
            select(CompanyDocumentBranding).where(CompanyDocumentBranding.company_id == company_id)
        )
        if row is None:
            return None
        return {
            "logo_storage_key": row.logo_storage_key,
            "logo_sha256": row.logo_sha256,
            "signatory_name": row.signatory_name,
        }


def _audit_count(company_id: str, action: str) -> int:
    with get_session_factory()() as session:
        return int(
            session.scalar(
                select(func.count())
                .select_from(AuditEvent)
                .where(AuditEvent.company_id == company_id, AuditEvent.action == action)
            )
        )


def _record_stored(monkeypatch: pytest.MonkeyPatch, after_store: Callable[[], None]) -> list[str]:
    """Run ``after_store`` once the new image is in storage, before any write."""

    stored_keys: list[str] = []
    real = document_branding.persist_workspace_attachment

    def persist(**kwargs: object):
        stored = real(**kwargs)
        stored_keys.append(stored.storage_key)
        after_store()
        return stored

    monkeypatch.setattr(document_branding, "persist_workspace_attachment", persist)
    return stored_keys


def _owner(client: TestClient, seed: str) -> tuple[str, str]:
    boot = _bootstrap(client, slug_seed=seed)
    return str(boot["access_token"]), str(boot["company"]["id"])


@pytest.mark.parametrize("change", ACCESS_CHANGES)
def test_upload_refuses_an_admin_who_lost_access_while_the_image_was_stored(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, change: str,
) -> None:
    token, company_id = _owner(client, f"brandfence-{ACCESS_CHANGES.index(change)}")
    first = _upload(client, token, "logo", "logo.png", _png(200, 100, (0, 0, 0)), "image/png")
    assert first.status_code == 200, first.text
    before = _branding_row(company_id)
    assert before is not None and before["logo_storage_key"]

    stored_keys = _record_stored(monkeypatch, lambda: _change_access(company_id, change))
    response = _upload(
        client, token, "logo", "replacement.png", _png(300, 150, (200, 0, 0)), "image/png"
    )

    assert response.status_code in (401, 403), response.text
    assert _branding_row(company_id) == before
    assert len(stored_keys) == 1
    assert not resolve_storage_path(stored_keys[0]).exists()
    assert resolve_storage_path(str(before["logo_storage_key"])).exists()
    assert _audit_count(company_id, "document_branding.logo.uploaded") == 1


def _arm_commit(monkeypatch: pytest.MonkeyPatch, *, persists: bool) -> dict[str, bool]:
    """The next commit after storage raises; it either persisted first or did not."""

    armed = {"on": False, "raised": False}
    real_commit = Session.commit

    def commit(self: Session) -> None:
        if not armed["on"]:
            real_commit(self)
            return
        armed["on"] = False
        if persists:
            real_commit(self)
        else:
            self.rollback()
        armed["raised"] = True
        raise OperationalError("COMMIT", None, ConnectionError("acknowledgement lost"))

    monkeypatch.setattr(Session, "commit", commit)
    return armed


def _upload_through_failed_commit(client: TestClient, token: str) -> None:
    try:
        response = _upload(
            client, token, "logo", "logo.png", _png(300, 150, (0, 90, 30)), "image/png"
        )
    except OperationalError:
        return
    assert response.status_code == 503, response.text


def test_upload_keeps_an_image_whose_commit_persisted_but_raised(
    client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    token, company_id = _owner(client, "brandcommit-lost")
    armed = _arm_commit(monkeypatch, persists=True)
    stored_keys = _record_stored(monkeypatch, lambda: armed.update(on=True))

    _upload_through_failed_commit(client, token)

    row = _branding_row(company_id)
    assert row is not None and row["logo_storage_key"] == stored_keys[0]
    assert resolve_storage_path(stored_keys[0]).exists()
    monkeypatch.undo()
    image = client.get("/api/admin/document-branding/logo", headers=auth_headers(token))
    assert image.status_code == 200, image.text
    with get_session_factory()() as session:
        assert document_branding.load_firm_branding(session, company_id).logo_png == image.content


def test_upload_deletes_an_image_whose_commit_did_not_persist(
    client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    token, company_id = _owner(client, "brandcommit-fail")
    armed = _arm_commit(monkeypatch, persists=False)
    stored_keys = _record_stored(monkeypatch, lambda: armed.update(on=True))

    _upload_through_failed_commit(client, token)

    row = _branding_row(company_id)
    assert row is None or row["logo_storage_key"] is None
    assert not resolve_storage_path(stored_keys[0]).exists()


def test_upload_keeps_the_image_when_the_commit_outcome_cannot_be_read(
    client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    token, company_id = _owner(client, "brandcommit-unknown")
    armed = _arm_commit(monkeypatch, persists=False)
    stored_keys = _record_stored(monkeypatch, lambda: armed.update(on=True))
    real_row = document_branding._row

    def row(session: Session, company_id: str, *, lock: bool = False):
        if armed["raised"]:
            raise OperationalError("SELECT", None, ConnectionError("database unreachable"))
        return real_row(session, company_id, lock=lock)

    monkeypatch.setattr(document_branding, "_row", row)

    _upload_through_failed_commit(client, token)

    # Unknown outcome: an orphan object is the safe failure, not a dangling row.
    assert armed["raised"]
    assert resolve_storage_path(stored_keys[0]).exists()


def _change_access_after_admission(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, company_id: str, change: str,
) -> None:
    """The route admits the request, then access changes before the service runs."""

    real = dependencies.get_current_context

    @functools.wraps(real)
    def racing(*args: object, **kwargs: object):
        context = real(*args, **kwargs)
        _change_access(company_id, change)
        return context

    monkeypatch.setitem(client.app.dependency_overrides, real, racing)


@pytest.mark.parametrize("change", ACCESS_CHANGES)
def test_remove_refuses_an_admin_who_lost_access_after_the_request_was_admitted(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, change: str,
) -> None:
    token, company_id = _owner(client, f"brandremove-{ACCESS_CHANGES.index(change)}")
    uploaded = _upload(client, token, "logo", "logo.png", _png(200, 100, (0, 0, 0)), "image/png")
    assert uploaded.status_code == 200, uploaded.text
    before = _branding_row(company_id)

    _change_access_after_admission(client, monkeypatch, company_id, change)
    response = client.delete("/api/admin/document-branding/logo", headers=auth_headers(token))

    assert response.status_code in (401, 403), response.text
    assert _branding_row(company_id) == before
    assert resolve_storage_path(str(before["logo_storage_key"])).exists()
    assert _audit_count(company_id, "document_branding.logo.removed") == 0


@pytest.mark.parametrize("change", ACCESS_CHANGES)
def test_settings_update_refuses_an_admin_who_lost_access_after_the_request_was_admitted(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, change: str,
) -> None:
    token, company_id = _owner(client, f"brandpatch-{ACCESS_CHANGES.index(change)}")

    _change_access_after_admission(client, monkeypatch, company_id, change)
    response = client.patch(
        "/api/admin/document-branding",
        headers=auth_headers(token),
        json={"signatory_name": "Not Authorised"},
    )

    assert response.status_code in (401, 403), response.text
    row = _branding_row(company_id)
    assert row is None or row["signatory_name"] is None
    assert _audit_count(company_id, "document_branding.updated") == 0


def test_an_admin_who_keeps_access_still_uploads_replaces_and_removes(
    client: TestClient,
) -> None:
    token, company_id = _owner(client, "brandfence-ok")
    first = _upload(client, token, "logo", "logo.png", _png(200, 100, (0, 0, 0)), "image/png")
    assert first.status_code == 200, first.text
    first_key = str(_branding_row(company_id)["logo_storage_key"])
    second = _upload(client, token, "logo", "new.png", _png(300, 150, (9, 9, 9)), "image/png")
    assert second.status_code == 200, second.text
    second_key = str(_branding_row(company_id)["logo_storage_key"])
    assert second_key != first_key
    assert not resolve_storage_path(first_key).exists()
    patched = client.patch(
        "/api/admin/document-branding", headers=auth_headers(token),
        json={"signatory_name": "Anil Mehta"},
    )
    assert patched.status_code == 200, patched.text
    removed = client.delete("/api/admin/document-branding/logo", headers=auth_headers(token))
    assert removed.status_code == 200 and removed.json()["has_logo"] is False
    assert not resolve_storage_path(second_key).exists()
