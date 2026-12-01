"""The ENH-001 branding writer fences on PostgreSQL, where row locks are real.

SQLite ignores ``FOR UPDATE``; these replay the same interleavings against
PostgreSQL so the membership, user and branding-row locks are exercised.
"""

from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from sqlalchemy import select, text

from caseops_api.db.models import CompanyDocumentBranding, CompanyMembership
from caseops_api.db.session import get_session_factory
from caseops_api.services import document_branding
from caseops_api.services.document_storage import resolve_storage_path
from tests import test_enh001_branding_writer_fences as journey
from tests.test_postgres_validation import _wait_for_postgres_lock_wait

pytestmark = pytest.mark.postgres


@pytest.mark.parametrize("change", journey.ACCESS_CHANGES)
def test_upload_access_change_after_storage_on_postgres(
    isolated_postgres_client, monkeypatch, change
):
    journey.test_upload_refuses_an_admin_who_lost_access_while_the_image_was_stored(
        isolated_postgres_client, monkeypatch, change
    )


@pytest.mark.parametrize(
    "check",
    [
        journey.test_upload_keeps_an_image_whose_commit_persisted_but_raised,
        journey.test_upload_deletes_an_image_whose_commit_did_not_persist,
        journey.test_upload_keeps_the_image_when_the_commit_outcome_cannot_be_read,
    ],
)
def test_upload_commit_outcomes_on_postgres(isolated_postgres_client, monkeypatch, check):
    check(isolated_postgres_client, monkeypatch)


@pytest.mark.parametrize("change", ["demoted", "signed_out"])
def test_remove_and_update_access_change_on_postgres(
    isolated_postgres_client, monkeypatch, change
):
    journey.test_remove_refuses_an_admin_who_lost_access_after_the_request_was_admitted(
        isolated_postgres_client, monkeypatch, change
    )
    monkeypatch.undo()
    journey.test_settings_update_refuses_an_admin_who_lost_access_after_the_request_was_admitted(
        isolated_postgres_client, monkeypatch, change
    )


def test_unchanged_admin_round_trip_on_postgres(isolated_postgres_client):
    journey.test_an_admin_who_keeps_access_still_uploads_replaces_and_removes(
        isolated_postgres_client
    )


def test_probe_waits_for_an_in_doubt_first_upload_on_postgres(isolated_postgres_client):
    """A first upload's commit may still be landing when the probe runs.

    PostgreSQL's FOR UPDATE does not wait for another transaction's
    uncommitted INSERT, so a probe that only read the branding row would find
    nothing and delete the image the commit then publishes. The publishing
    transaction holds the actor's Membership lock; the probe must wait on it.
    """

    _, company_id = journey._owner(isolated_postgres_client, "brandprobe")
    factory = get_session_factory()
    key = f"{company_id}/branding/firm/{uuid4()}.png"
    path = resolve_storage_path(key)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"stored image")

    def probe(actor_membership_id: str) -> None:
        with factory() as session:
            session.execute(
                text("SELECT set_config('application_name', 'branding-probe-waiter', true)")
            )
            document_branding._delete_if_unreferenced(
                session,
                company_id=company_id,
                actor_membership_id=actor_membership_id,
                kind="logo",
                storage_key=key,
            )

    with factory() as publishing:
        actor = publishing.scalar(
            select(CompanyMembership)
            .where(CompanyMembership.company_id == company_id)
            .with_for_update(of=CompanyMembership)
        )
        publishing.add(
            CompanyDocumentBranding(
                company_id=company_id, logo_storage_key=key, logo_sha256="0" * 64,
                logo_width=64, logo_height=32,
            )
        )
        publishing.flush()
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(probe, actor.id)
            _wait_for_postgres_lock_wait(
                publishing.get_bind(), application_name="branding-probe-waiter"
            )
            publishing.commit()
            future.result(timeout=30)

    assert path.exists()
