"""Registry sync from the public Trade Marks Journal (owner decision 2026-12-04).

"Build the registry sync using the IP India journals." IP India has no API and
its register pages are CAPTCHA/OTP gated, so the sync reads only the weekly
journal the feed already stores. These tests use synthetic advertisements; no
real application or personal data is used.

What must hold:
- a workspace switches it on through the ordinary setup path, with no dead end;
- a journal match is a candidate until a member confirms it;
- a confirmed match gets one snapshot per advertisement, as reviewable
  differences, and a re-run records nothing twice;
- it never writes a status, and never reaches another tenant, a walled docket,
  a foreign application, or a workspace that did not opt in;
- the platform switch, an incident stop and a lost permission each stop it.
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from hashlib import sha256

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuditEvent,
    CompanyMembership,
    IpIncidentKillSwitch,
    IpPublicJournalDocument,
    IpPublicJournalEntry,
    IpRegistryDiff,
    IpRegistryLink,
    IpRegistrySnapshot,
    IpRegistrySyncAttempt,
    IpWorkspaceConfiguration,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services import ip_journal_feed as feed
from caseops_api.services.ip_india_journal_source import SOURCE_KEY
from caseops_api.services.ip_registry_journal_sync import run_journal_registry_sync
from caseops_api.services.provider_adapter_catalog import (
    JOURNAL_REGISTRY_PROVIDER_KEY,
    ip_registry_provider_available,
    provider_adapter_definition,
)
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_authorities import _bootstrap_second_company
from tests.test_ip_features_on_by_default_20261203 import (
    MOBILE_REASONS,
    _readiness,
    platform_defaults,  # noqa: F401 - pytest fixture
)
from tests.test_ip_official_search_20261123 import (
    NUMBER,
    _foreign_numbered_application,
    _numbered_application,
)
from tests.test_ip_workspace_configuration import _configuration, _run_test

RETRIEVED = datetime(2026, 12, 1, 6, 0, tzinfo=UTC)


def _opt_in(client: TestClient, headers: dict[str, str], membership_id: str) -> None:
    """The setup path a workspace admin follows in Workspace configuration."""

    saved = client.put(
        "/api/ip/workspace/configuration",
        headers=headers,
        json=_configuration(membership_id, provider_keys=[JOURNAL_REGISTRY_PROVIDER_KEY]),
    )
    assert saved.status_code == 200, saved.text
    for test_kind in ("connection", "source_open"):
        outcome = _run_test(
            client,
            headers,
            version=1,
            test_kind=test_kind,
            provider_key=JOURNAL_REGISTRY_PROVIDER_KEY,
        )
        assert outcome["status"] == "passed", outcome

    enabled = client.post(
        "/api/ip/workspace/enable",
        headers=headers,
        json={"expected_config_version": 1, "enabled_automations": ["registry_sync"]},
    )
    assert enabled.status_code == 200, enabled.text


def _workspace(client: TestClient) -> tuple[dict[str, str], dict]:
    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    _opt_in(client, headers, str(bootstrap["membership"]["id"]))
    return headers, bootstrap


def _registry_admin(client: TestClient, owner_headers: dict[str, str]) -> tuple[dict, str]:
    """A second admin, so the sync can act as someone other than the owner."""

    created = client.post(
        "/api/companies/current/users",
        headers=owner_headers,
        json={
            "full_name": "Synthetic Registry Admin",
            "email": "registry-admin@asterlegal.in",
            "password": "RegistryAdmin123!",
            "role": "admin",
        },
    )
    assert created.status_code == 200, created.text
    login = client.post(
        "/api/auth/login",
        json={
            "email": "registry-admin@asterlegal.in",
            "password": "RegistryAdmin123!",
            "company_slug": "aster-legal",
        },
    )
    assert login.status_code == 200, login.text
    body = login.json()
    return auth_headers(str(body["access_token"])), str(body["membership"]["id"])


def _advertise(
    *,
    journal_number: str = "2190",
    journal_date: date = date(2026, 11, 30),
    application_number: str | None = NUMBER,
    status: str = "parsed",
    proprietor: str = "Synthetic Proprietor Private Limited",
    mark: str = "SYNTHETIC ASTRA",
) -> str:
    """Store one advertisement in the shared public journal store."""

    with get_session_factory()() as session:
        document = session.scalar(
            select(IpPublicJournalDocument).where(
                IpPublicJournalDocument.journal_number == journal_number
            )
        )
        if document is None:
            document = IpPublicJournalDocument(
                source_key=SOURCE_KEY,
                journal_number=journal_number,
                journal_date=journal_date,
                file_name=f"ipo-docs/journal-{journal_number}.pdf",
                source_url=(
                    "https://search.ipindia.gov.in/IPOJournal/Journal/ViewJournal"
                    f"?file=journal-{journal_number}.pdf"
                ),
                status="parsed",
                attempts=1,
                content_sha256=sha256(journal_number.encode()).hexdigest(),
                parser_version="ipindia-tmj-pdf-v1",
                discovered_at=RETRIEVED,
                retrieved_at=RETRIEVED,
                updated_at=RETRIEVED,
            )
            session.add(document)
            session.flush()
        index = len(
            session.scalars(
                select(IpPublicJournalEntry.id).where(
                    IpPublicJournalEntry.document_id == document.id
                )
            ).all()
        )
        entry = IpPublicJournalEntry(
            document_id=document.id,
            entry_index=index,
            status=status,
            review_reason=None if status == "parsed" else "unreliable_text",
            page_start=12,
            page_end=12,
            journal_page="412",
            application_number=application_number,
            filing_date=date(2024, 3, 14),
            mark_text=mark,
            proprietor_name=proprietor,
            class_numbers_json=[9],
            goods_services_json={"9": ["Synthetic downloadable software"]},
            registry_office="DELHI",
            text_sha256=sha256(f"{journal_number}:{index}".encode()).hexdigest(),
            created_at=RETRIEVED,
        )
        session.add(entry)
        session.commit()
        return entry.id


def _sync():
    with get_session_factory()() as session:
        return run_journal_registry_sync(session)


def _links(company_id: str) -> list[IpRegistryLink]:
    with get_session_factory()() as session:
        return list(
            session.scalars(
                select(IpRegistryLink)
                .where(IpRegistryLink.company_id == company_id)
                .order_by(IpRegistryLink.created_at)
            )
        )


def _count(model, company_id: str) -> int:
    with get_session_factory()() as session:
        return len(session.scalars(select(model.id).where(model.company_id == company_id)).all())


def _confirm(client: TestClient, headers: dict[str, str], link: IpRegistryLink) -> None:
    decided = client.post(
        f"/api/ip/registry-links/{link.id}/match-decision",
        headers=headers,
        json={
            "expected_version": link.version,
            "decision": "confirm",
            "reason": "Journal mark and proprietor match our file.",
        },
    )
    assert decided.status_code == 200, decided.text


def test_the_journal_adapter_is_connectable_and_states_its_limits() -> None:
    adapter = provider_adapter_definition(JOURNAL_REGISTRY_PROVIDER_KEY)
    assert adapter is not None
    assert adapter.domain == "ip_office_registry"
    assert adapter.adapter_status == "implemented"
    assert adapter.commercial_terms_status == "public_source_terms_reviewed"
    assert "search" not in adapter.implemented_capabilities
    assert adapter.activation_blockers == ()
    [coverage] = adapter.legal_coverage
    assert coverage.coverage_status == "partial"
    assert "status" not in coverage.register_fields
    assert any("does not report examination" in text for text in adapter.limitations)
    assert ip_registry_provider_available() is True
    # The full register is still not connected, and still says so.
    register = provider_adapter_definition("ipindia-registry")
    assert register is not None
    assert register.adapter_status == "blocked_pending_provider_contract"


def test_readiness_stops_reporting_a_provider_gap_and_setup_reaches_available(
    client: TestClient,
    platform_defaults: None,  # noqa: F811
) -> None:
    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    membership_id = str(bootstrap["membership"]["id"])
    saved = client.put(
        "/api/ip/workspace/configuration", headers=headers, json=_configuration(membership_id)
    )
    assert saved.status_code == 200, saved.text
    manual = client.post(
        "/api/ip/workspace/enable",
        headers=headers,
        json={"expected_config_version": 1, "enabled_automations": []},
    )
    assert manual.status_code == 200, manual.text
    before = _readiness(client, headers)["registry_sync"]
    # One reason left, and the workspace's own admin can clear it.
    assert before["blocked_reasons"] == ["tenant_disabled"]

    resaved = client.put(
        "/api/ip/workspace/configuration",
        headers=headers,
        json={
            **_configuration(membership_id, provider_keys=[JOURNAL_REGISTRY_PROVIDER_KEY]),
            "expected_version": 1,
        },
    )
    assert resaved.status_code == 200, resaved.text
    for test_kind in ("connection", "source_open"):
        outcome = _run_test(
            client,
            headers,
            version=2,
            test_kind=test_kind,
            provider_key=JOURNAL_REGISTRY_PROVIDER_KEY,
        )
        assert outcome["status"] == "passed", outcome
    enabled = client.post(
        "/api/ip/workspace/enable",
        headers=headers,
        json={"expected_config_version": 2, "enabled_automations": ["registry_sync"]},
    )
    assert enabled.status_code == 200, enabled.text

    after = _readiness(client, headers)
    assert after["registry_sync"]["available"] is True
    assert after["registry_sync"]["blocked_reasons"] == []
    for row in after.values():
        assert row["reason"] in MOBILE_REASONS


def test_a_match_is_a_candidate_until_a_member_confirms_then_becomes_differences(
    client: TestClient,
) -> None:
    headers, bootstrap = _workspace(client)
    company_id = str(bootstrap["company"]["id"])
    docket, application = _numbered_application(client, headers, "Journal sync")
    entry_id = _advertise()

    first = _sync()
    assert first.status == "ran"
    assert first.workspaces == {"completed": 1}
    assert (first.candidate_links_created, first.snapshots_recorded) == (1, 0)
    [link] = _links(company_id)
    assert link.provider_key == JOURNAL_REGISTRY_PROVIDER_KEY
    assert link.match_status == "candidate"
    assert link.docket_id == docket["id"]
    assert link.application_id == application["id"]
    assert link.source_url.startswith("https://search.ipindia.gov.in/")
    assert link.match_evidence_json["method"] == "exact_identifier_in_public_journal"
    assert link.match_evidence_json["published_values"]["mark_text"] == "SYNTHETIC ASTRA"
    assert link.created_by_membership_id == bootstrap["membership"]["id"]

    # Waiting for the member: no snapshot, and no second candidate.
    waiting = _sync()
    assert (waiting.candidate_links_created, waiting.snapshots_recorded) == (0, 0)
    assert _count(IpRegistrySnapshot, company_id) == 0

    _confirm(client, headers, link)
    synced = _sync()
    assert (synced.candidate_links_created, synced.snapshots_recorded) == (0, 1)
    with get_session_factory()() as session:
        snapshot = session.scalar(
            select(IpRegistrySnapshot).where(IpRegistrySnapshot.company_id == company_id)
        )
        attempt = session.scalar(
            select(IpRegistrySyncAttempt).where(IpRegistrySyncAttempt.company_id == company_id)
        )
        diffs = {
            row.field_path: row
            for row in session.scalars(
                select(IpRegistryDiff).where(IpRegistryDiff.company_id == company_id)
            )
        }
        audit = session.scalars(
            select(AuditEvent).where(
                AuditEvent.company_id == company_id,
                AuditEvent.action == "ip_registry.snapshot_recorded",
            )
        ).all()
    assert snapshot is not None and attempt is not None
    assert attempt.operation_kind == "journal_snapshot"
    assert attempt.metadata_json["source"] == "public_journal_feed"
    assert attempt.external_call is False
    assert attempt.idempotency_key == f"tm-journal-{entry_id}"
    assert snapshot.source_url == link.source_url
    assert snapshot.attribution_json["source_key"] == SOURCE_KEY
    assert snapshot.raw_json["public_entry_id"] == entry_id
    assert snapshot.raw_json["published_values"]["journal_page"] == "412"
    normalized = snapshot.normalized_json
    assert normalized["journal_number"] == "2190"
    assert normalized["publication_date"] == "2026-11-30"
    assert normalized["proprietor_as_published"] == "Synthetic Proprietor Private Limited"
    assert normalized["classes"] == [9]
    # The journal is not the register: the accepted status is carried, not replaced.
    assert normalized["status"] == link.accepted_state_json["status"]
    assert not any("status" in path for path in diffs)
    # Nothing accepted is reported as removed.
    assert {row.change_kind for row in diffs.values()} == {"added"}
    assert all(row.resolution_status == "pending" for row in diffs.values())
    assert diffs["/publication_date"].deadline_recalculation_state == "required"
    assert diffs["/proprietor_as_published"].risk_level == "high"
    assert len(audit) == 1

    # A re-run records nothing twice.
    again = _sync()
    assert (again.candidate_links_created, again.snapshots_recorded) == (0, 0)
    assert _count(IpRegistrySnapshot, company_id) == 1
    assert _count(IpRegistrySyncAttempt, company_id) == 1

    # A later advertisement (a corrigendum, say) is a new snapshot.
    _advertise(journal_number="2191", journal_date=date(2026, 12, 7))
    later = _sync()
    assert later.snapshots_recorded == 1
    assert _count(IpRegistrySnapshot, company_id) == 2


def test_a_rejected_match_is_never_synced(client: TestClient) -> None:
    headers, bootstrap = _workspace(client)
    company_id = str(bootstrap["company"]["id"])
    _numbered_application(client, headers, "Rejected match")
    _advertise()
    _sync()
    [link] = _links(company_id)
    rejected = client.post(
        f"/api/ip/registry-links/{link.id}/match-decision",
        headers=headers,
        json={
            "expected_version": link.version,
            "decision": "mismatch",
            "reason": "Our number was mistyped; this is another mark.",
        },
    )
    assert rejected.status_code == 200, rejected.text

    after = _sync()
    assert (after.candidate_links_created, after.snapshots_recorded) == (0, 0)
    assert len(_links(company_id)) == 1
    assert _count(IpRegistrySnapshot, company_id) == 0


def test_unreadable_and_unrelated_advertisements_are_ignored(client: TestClient) -> None:
    headers, bootstrap = _workspace(client)
    _numbered_application(client, headers, "Unrelated")
    _advertise(application_number="7099999")
    _advertise(application_number=None, status="needs_review")

    result = _sync()
    assert result.workspaces == {"completed": 1}
    assert result.candidate_links_created == 0
    assert _links(str(bootstrap["company"]["id"])) == []


def test_only_the_workspace_that_opted_in_is_touched(client: TestClient) -> None:
    headers, bootstrap = _workspace(client)
    other = _bootstrap_second_company(client)
    other_headers = auth_headers(str(other["access_token"]))
    # Same application number, no registry sync: enabled for manual work only.
    saved = client.put(
        "/api/ip/workspace/configuration",
        headers=other_headers,
        json=_configuration(str(other["membership"]["id"])),
    )
    assert saved.status_code == 200, saved.text
    assert (
        client.post(
            "/api/ip/workspace/enable",
            headers=other_headers,
            json={"expected_config_version": 1, "enabled_automations": []},
        ).status_code
        == 200
    )
    _numbered_application(client, other_headers, "Other tenant")
    _numbered_application(client, headers, "Opted in")
    _advertise()

    result = _sync()
    assert result.workspaces == {"completed": 1}
    assert len(_links(str(bootstrap["company"]["id"]))) == 1
    assert _links(str(other["company"]["id"])) == []
    # The opted-in tenant cannot see the other tenant's records through it.
    listed = client.get("/api/ip/registry-links", headers=other_headers)
    assert listed.status_code == 200, listed.text
    assert listed.json()["items"] == []


def test_a_foreign_application_with_the_same_number_is_not_matched(client: TestClient) -> None:
    headers, bootstrap = _workspace(client)
    _foreign_numbered_application(client, headers)
    _advertise()

    result = _sync()
    assert result.candidate_links_created == 0
    assert _links(str(bootstrap["company"]["id"])) == []


def test_the_platform_switch_stops_the_stage(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    headers, bootstrap = _workspace(client)
    _numbered_application(client, headers, "Switched off")
    _advertise()
    monkeypatch.setenv("CASEOPS_IP_REGISTRY_SYNC_ENABLED", "false")
    get_settings.cache_clear()
    try:
        result = _sync()
    finally:
        monkeypatch.delenv("CASEOPS_IP_REGISTRY_SYNC_ENABLED")
        get_settings.cache_clear()
    assert result.status == "disabled"
    assert _links(str(bootstrap["company"]["id"])) == []


def test_a_deactivated_acting_member_stops_the_workspace(client: TestClient) -> None:
    owner = bootstrap_company(client)
    owner_headers = auth_headers(str(owner["access_token"]))
    company_id = str(owner["company"]["id"])
    admin_headers, admin_membership_id = _registry_admin(client, owner_headers)
    _opt_in(client, admin_headers, admin_membership_id)
    _numbered_application(client, owner_headers, "Lost actor")
    _advertise()

    def _set_active(active: bool) -> None:
        with get_session_factory()() as session:
            membership = session.get(CompanyMembership, admin_membership_id)
            assert membership is not None
            membership.is_active = active
            session.commit()

    _set_active(False)
    lost = _sync()
    assert lost.workspaces == {"actor_unavailable": 1}
    assert _links(company_id) == []

    _set_active(True)
    assert _sync().candidate_links_created == 1


def test_an_incident_stop_on_registry_sync_stops_the_workspace(client: TestClient) -> None:
    from tests.test_ip_039d_deadline_incidents import _open_incident, _setup

    headers, docket, bootstrap = _setup(client)
    company_id = str(bootstrap["company"]["id"])
    _opt_in(client, headers, str(bootstrap["membership"]["id"]))
    _numbered_application(client, headers, "Incident stop")
    _advertise()
    _open_incident(
        client,
        headers,
        docket["id"],
        defect_scope="platform_wide",
        kill_switch_features=["registry_sync"],
        kill_switch_evidence_reference="incident-command:2026-12-04:stop-1",
    )
    with get_session_factory()() as session:
        assert session.scalar(
            select(IpIncidentKillSwitch.id).where(
                IpIncidentKillSwitch.company_id == company_id,
                IpIncidentKillSwitch.feature_id == "registry_sync",
                IpIncidentKillSwitch.status == "active",
            )
        )

    stopped = _sync()
    assert stopped.candidate_links_created == 0
    assert _links(company_id) == []

    # Even a configuration that still lists registry sync stays stopped.
    with get_session_factory()() as session:
        row = session.scalar(
            select(IpWorkspaceConfiguration).where(
                IpWorkspaceConfiguration.company_id == company_id
            )
        )
        assert row is not None
        row.enabled_automations_json = ["registry_sync"]
        session.commit()
    retained = _sync()
    assert retained.workspaces == {"incident_kill_switch": 1}
    assert _links(company_id) == []


def test_a_docket_walled_from_the_acting_member_is_skipped(client: TestClient) -> None:
    owner = bootstrap_company(client)
    owner_headers = auth_headers(str(owner["access_token"]))
    company_id = str(owner["company"]["id"])
    # The admin accepts the provider terms, so the sync acts as the admin.
    admin_headers, admin_membership_id = _registry_admin(client, owner_headers)
    _opt_in(client, admin_headers, admin_membership_id)
    _numbered_application(client, owner_headers, "Walled", restricted=True)
    _advertise()

    result = _sync()
    assert result.workspaces == {"completed": 1}
    assert result.skipped_inaccessible == 1
    assert result.candidate_links_created == 0
    assert _links(company_id) == []


def test_the_feed_fetches_the_journal_for_a_registry_sync_workspace(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Registry sync alone is a subscriber of the public source."""

    from tests.test_ip_journal_feed_20261122 import (
        NOW,
        _enable_platform,
        _journal_pages,
        _pdf,
        _run,
        _site,
    )

    _enable_platform(monkeypatch)
    source = _site(_pdf(_journal_pages()))
    # Nobody opted in to anything: the public source receives no request.
    idle = _run(source, NOW)
    assert idle.status == "no_subscribers"
    assert idle.registry_sync is None

    _workspace(client)
    ran = _run(source, NOW)
    assert ran.status == "ran"
    assert ran.documents_fetched >= 1
    assert ran.registry_sync is not None
    assert ran.registry_sync.status == "ran"
    assert ran.registry_sync.workspaces == {"completed": 1}
    assert feed.JournalFeedRunResult(status="disabled").registry_sync is None
