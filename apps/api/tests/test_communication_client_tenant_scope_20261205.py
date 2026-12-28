"""A communication may name only a client the caller's own firm holds.

Found by code review on 5 December 2026. Both writers of
``Communication.client_id`` (log a communication, send an email) stored the
id from the request unchecked. The column was a plain foreign key to
``clients.id``, so a signed-in user of one firm could save a row that points
at another firm's client, and "saved" against "foreign-key failure" told the
caller whether a client id existed anywhere. The send path also delivered the
email before the row was written.

The contract pinned here: the id is resolved through the shared tenant-checked
loader (``client_access.get_client_model``); a client outside the firm is
answered exactly like one that does not exist, before anything is sent, and no
row is written. Any client of the firm may be named, linked to the Matter or
not, and the field stays optional.

Under that check sits a database key (migration 20261205_0001,
``fk_communications_client_company``): the column now references
``clients (id, company_id)``, so a writer that skips the service is refused by
the database itself. The last test here states that on the application's own
SQLite engine; ``test_communication_client_firm_key_migration_20261205.py``
repeats it on PostgreSQL, covers the migration, and keeps the reader checks
for a cross-firm row on the schema before the key, where production can still
hold one.
"""

from __future__ import annotations

import ast
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import select, text, update
from sqlalchemy.exc import IntegrityError

from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_email_templates import _create_matter, _create_template, _preview_message

SOURCE = Path(__file__).resolve().parents[1] / "src" / "caseops_api"

# Read-only audit for rows the unchecked writers may already have stored: a
# communication whose client belongs to a different firm than the row itself.
# Plain SQL so the same statement can be run by hand on PostgreSQL. Migration
# 20261205_0001 refuses to add the firm key while this returns a row; its test
# runs this statement against such a row on the schema before the key.
CROSS_FIRM_COMMUNICATION_CLIENTS_SQL = """
SELECT c.id AS communication_id,
       c.company_id AS communication_company_id,
       c.matter_id,
       c.client_id,
       cl.company_id AS client_company_id,
       c.created_by_membership_id,
       c.created_at
FROM communications AS c
JOIN clients AS cl ON cl.id = c.client_id
WHERE cl.company_id <> c.company_id
ORDER BY c.created_at, c.id
"""

FOREIGN_CLIENT_NAME = "Firm B Confidential Holdings"
FOREIGN_CLIENT_EMAIL = "secret-contact@firm-b.example"


def _create_client(client: TestClient, headers: dict[str, str], name: str, **extra: str) -> str:
    response = client.post("/api/clients/", headers=headers, json={"name": name, **extra})
    assert response.status_code == 200, response.text
    return str(response.json()["id"])


def _stored(company_id: str) -> list[tuple[str, str | None]]:
    from caseops_api.db.models import Communication
    from caseops_api.db.session import get_session_factory

    with get_session_factory()() as session:
        return [
            (row.id, row.client_id)
            for row in session.scalars(
                select(Communication).where(Communication.company_id == company_id)
            )
        ]


REFUSED = {"http": 404, "status": 404, "detail": "Client not found."}


def _answer(response) -> dict[str, object]:
    """The parts of a refusal a caller could tell two misses apart by."""
    body = response.json()
    parts = {key: body.get(key) for key in ("type", "title", "status", "detail", "code")}
    return {"http": response.status_code, **parts}


def _refused(answer: dict[str, object]) -> bool:
    return {key: answer[key] for key in REFUSED} == REFUSED


@pytest.fixture
def firms(client: TestClient) -> SimpleNamespace:
    """Firm A with one Matter; firm B with one client firm A must never reach."""
    firm_a = bootstrap_company(client)
    headers_a = auth_headers(str(firm_a["access_token"]))
    firm_b = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": "Firm B LLP",
            "company_slug": "firm-b-comm-scope",
            "company_type": "law_firm",
            "owner_full_name": "Firm B Owner",
            "owner_email": "owner@firm-b.example",
            "owner_password": "OtherStrong!234",
        },
    )
    assert firm_b.status_code == 200, firm_b.text
    headers_b = auth_headers(str(firm_b.json()["access_token"]))
    foreign_client = _create_client(
        client, headers_b, FOREIGN_CLIENT_NAME, primary_contact_email=FOREIGN_CLIENT_EMAIL,
    )
    matter = _create_matter(client, headers_a, "COMM-SCOPE", hearing_date="2026-12-20")
    return SimpleNamespace(
        company_a=str(firm_a["company"]["id"]),
        company_b=str(firm_b.json()["company"]["id"]),
        headers_a=headers_a,
        headers_b=headers_b,
        foreign_client=foreign_client,
        matter=matter,
        path=f"/api/matters/{matter}/communications",
    )


@pytest.fixture
def delivery(monkeypatch: pytest.MonkeyPatch) -> list[dict]:
    """A configured transport that records what it was asked to deliver."""
    from caseops_api.core.settings import get_settings
    from caseops_api.services import communications

    calls: list[dict] = []
    monkeypatch.setattr(
        communications,
        "_send_via_sendgrid",
        lambda **kw: (calls.append(kw) or (True, f"offline-{len(calls)}", None)),
    )
    monkeypatch.setenv("CASEOPS_SENDGRID_API_KEY", "offline-fixture")
    monkeypatch.setenv("CASEOPS_SENDGRID_SENDER_EMAIL", "offline@example.com")
    get_settings.cache_clear()
    return calls


def test_logging_refuses_another_firms_client_like_one_that_does_not_exist(
    client: TestClient, firms: SimpleNamespace,
) -> None:
    body = {"channel": "phone", "body": "Call about the filing."}
    foreign = client.post(
        firms.path, headers=firms.headers_a, json={**body, "client_id": firms.foreign_client},
    )
    assert _stored(firms.company_a) == [], "a row naming a client outside the firm was written"
    assert _refused(_answer(foreign)), foreign.text

    for missing in (str(uuid4()), "", "not-a-client-id"):
        unknown = client.post(
            firms.path, headers=firms.headers_a, json={**body, "client_id": missing},
        )
        assert _answer(unknown) == _answer(foreign), (missing, unknown.text)
    assert _stored(firms.company_a) == []
    listing = client.get(firms.path, headers=firms.headers_a)
    assert listing.json()["communications"] == []


def test_logging_keeps_any_client_of_the_firm_and_stays_optional(
    client: TestClient, firms: SimpleNamespace,
) -> None:
    # The client is not linked to the Matter: firm scope is the rule, not Matter scope.
    own = _create_client(client, firms.headers_a, "Firm A Client")
    body = {"channel": "meeting", "body": "Met at the office."}

    named = client.post(firms.path, headers=firms.headers_a, json={**body, "client_id": own})
    explicit_none = client.post(
        firms.path, headers=firms.headers_a, json={**body, "client_id": None},
    )
    omitted = client.post(firms.path, headers=firms.headers_a, json=body)

    assert named.status_code == 200, named.text
    assert named.json()["client_id"] == own
    for response in (explicit_none, omitted):
        assert response.status_code == 200, response.text
        assert response.json()["client_id"] is None
    assert sorted(client_id or "" for _, client_id in _stored(firms.company_a)) == ["", "", own]


def test_email_for_a_client_outside_the_firm_is_refused_before_anything_is_sent(
    client: TestClient, firms: SimpleNamespace, delivery: list[dict],
) -> None:
    template = _create_template(client, firms.headers_a, required_vars=())
    base = {
        "template_id": template["id"],
        "recipient_email": "client@example.com",
        "variables": {},
    }
    # An approval for the same message with no client: the send path must
    # refuse the client on its own account, not only for want of an approval.
    approved = _preview_message(client, firms.headers_a, firms.matter, base)

    answers = []
    for bad_client in (firms.foreign_client, str(uuid4())):
        message = {**base, "client_id": bad_client}
        preview = client.post(f"{firms.path}/preview-email", headers=firms.headers_a, json=message)
        token = (
            preview.json().get("preview_token") if preview.status_code == 200 else None
        ) or approved["preview_token"]
        send = client.post(
            f"{firms.path}/send-email",
            headers=firms.headers_a,
            json={**message, "preview_token": token},
        )
        assert delivery == [], "an email was delivered for a client outside the firm"
        assert _stored(firms.company_a) == [], "a row naming that client was written"
        answers += [_answer(preview), _answer(send)]

    assert _refused(answers[0]), answers
    assert all(answer == answers[0] for answer in answers), answers


def test_send_with_a_valid_approval_still_refuses_a_client_outside_the_firm(
    client: TestClient, firms: SimpleNamespace, delivery: list[dict],
) -> None:
    """The send path's own check, with nothing else standing in its way.

    An approval covers the exact request, client included, so a valid one for
    another firm's client can exist only if the client was the caller's when
    the preview ran. The client row is handed to firm B directly to build that
    state: a real client of another firm and a valid approval naming it.
    """
    from caseops_api.db.models import Client
    from caseops_api.db.session import get_session_factory

    client_id = _create_client(client, firms.headers_a, "Client Later Outside The Firm")
    template = _create_template(client, firms.headers_a, required_vars=())
    approved = _preview_message(
        client,
        firms.headers_a,
        firms.matter,
        {"template_id": template["id"], "variables": {}, "client_id": client_id},
    )
    with get_session_factory()() as session:
        session.execute(
            update(Client)
            .where(Client.id == client_id)
            .values(company_id=firms.company_b, created_by_membership_id=None)
        )
        session.commit()

    send = client.post(f"{firms.path}/send-email", headers=firms.headers_a, json=approved)

    assert delivery == [], "an approved email was delivered for a client outside the firm"
    assert _stored(firms.company_a) == [], "a row naming that client was written"
    assert _refused(_answer(send)), send.text


def test_a_caller_who_cannot_open_the_matter_learns_nothing_about_clients(
    client: TestClient, firms: SimpleNamespace, delivery: list[dict],
) -> None:
    """The Matter is checked first, so the client check is no oracle there.

    Firm B's owner tries firm A's Matter with a client of their own firm, a
    client of firm A and an id that does not exist. All nine answers match.
    """
    of_firm_a = _create_client(client, firms.headers_a, "Firm A Client")
    answers = []
    for client_id in (firms.foreign_client, of_firm_a, str(uuid4())):
        email = {
            "subject": "Status update",
            "body": "A short status update.",
            "recipient_email": "probe@example.com",
            "variables": {},
            "client_id": client_id,
        }
        logged = client.post(
            firms.path,
            headers=firms.headers_b,
            json={"channel": "note", "body": "Probe.", "client_id": client_id},
        )
        preview = client.post(
            f"{firms.path}/preview-email", headers=firms.headers_b, json=email,
        )
        send = client.post(
            f"{firms.path}/send-email",
            headers=firms.headers_b,
            json={**email, "preview_token": "not-a-valid-preview"},
        )
        answers += [_answer(response) for response in (logged, preview, send)]

    assert (answers[0]["http"], answers[0]["detail"]) == (404, "Matter not found."), answers
    assert all(answer == answers[0] for answer in answers), answers
    assert delivery == []
    assert _stored(firms.company_a) == _stored(firms.company_b) == []


def test_email_for_a_client_of_the_firm_is_sent_and_recorded(
    client: TestClient, firms: SimpleNamespace, delivery: list[dict],
) -> None:
    own = _create_client(client, firms.headers_a, "Firm A Client")
    template = _create_template(client, firms.headers_a, required_vars=())
    message = _preview_message(
        client,
        firms.headers_a,
        firms.matter,
        {"template_id": template["id"], "variables": {}, "client_id": own},
    )

    sent = client.post(f"{firms.path}/send-email", headers=firms.headers_a, json=message)

    assert sent.status_code == 200, sent.text
    assert sent.json()["client_id"] == own
    assert len(delivery) == 1
    assert _stored(firms.company_a) == [(sent.json()["id"], own)]


def test_every_entry_point_asks_the_shared_loader_and_send_asks_again(
    client: TestClient,
    firms: SimpleNamespace,
    delivery: list[dict],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Stand-in for a client the caller may not see.

    On this branch the shared loader checks the firm only. When it also hides
    a client behind an ethical wall, these three entry points must follow
    without further change, including a send whose preview was approved while
    the client was still visible.
    """
    from caseops_api.services import communications

    own = _create_client(client, firms.headers_a, "Firm A Client")
    template = _create_template(client, firms.headers_a, required_vars=())
    message = {"template_id": template["id"], "variables": {}, "client_id": own}
    approved = _preview_message(client, firms.headers_a, firms.matter, message)

    asked: list[str] = []

    def hidden(session, *, context, client_id):
        asked.append(client_id)
        raise HTTPException(status_code=404, detail="Client not found.")

    monkeypatch.setattr(communications, "get_client_model", hidden)

    logged = client.post(
        firms.path,
        headers=firms.headers_a,
        json={"channel": "note", "body": "File note.", "client_id": own},
    )
    preview = client.post(
        f"{firms.path}/preview-email",
        headers=firms.headers_a,
        json={k: v for k, v in approved.items() if k != "preview_token"},
    )
    send = client.post(f"{firms.path}/send-email", headers=firms.headers_a, json=approved)

    assert all(_refused(_answer(response)) for response in (logged, preview, send))
    assert asked == [own, own, own]
    assert delivery == []
    assert _stored(firms.company_a) == []


def test_only_a_resolved_client_id_reaches_a_communication_row() -> None:
    """Source audit of every ``Communication(...)`` constructor in the API.

    Only the two writers in ``services/communications.py`` set ``client_id``,
    and each passes the local name ``client_id`` that it assigned from
    ``_named_client_id``. A new writer that sets the column, or one that goes
    back to the request value, fails here until it resolves the id the same
    way. Attribute assignment on a loaded row is outside what this can see;
    there is none today, and the database key refuses a cross-firm value
    from such a writer (last test of this module).
    """
    passed: dict[str, list[str]] = {}
    for path in sorted(SOURCE.rglob("*.py")):
        source = path.read_text(encoding="utf-8")
        if "Communication(" not in source:
            continue
        for node in ast.walk(ast.parse(source)):
            if not (isinstance(node, ast.Call) and getattr(node.func, "id", "") == "Communication"):
                continue
            for keyword in node.keywords:
                # ``**values`` could carry the column unseen, so it counts too.
                if keyword.arg in ("client_id", None):
                    module = path.relative_to(SOURCE).as_posix()
                    passed.setdefault(module, []).append(ast.unparse(keyword.value))
    assert passed == {
        "services/communications.py": ["client_id", "client_id"],
        "services/invoice_notifications.py": ["client_id"],
        "services/next_hearing.py": ["client.id"],
        "services/notice_email.py": ["resolved_client_id"],
    }
    next_hearing_source = (SOURCE / "services" / "next_hearing.py").read_text(encoding="utf-8")
    assert "Client.company_id == matter.company_id" in next_hearing_source
    invoice_notify_source = (SOURCE / "services" / "invoice_notifications.py").read_text(
        encoding="utf-8"
    )
    assert "Client.company_id == matter.company_id" in invoice_notify_source
    notice_email_source = (SOURCE / "services" / "notice_email.py").read_text(encoding="utf-8")
    assert "get_client_model(" in notice_email_source
    assert "resolved_client_id = _named_notice_client_id(" in notice_email_source

    writers = ast.parse((SOURCE / "services" / "communications.py").read_text(encoding="utf-8"))
    assigned = []
    for node in ast.walk(writers):
        if isinstance(node, ast.Assign) and any(
            isinstance(target, ast.Name) and target.id == "client_id" for target in node.targets
        ):
            value = node.value
            assigned.append(ast.unparse(value.func if isinstance(value, ast.Call) else value))
    assert assigned == ["_named_client_id", "_named_client_id"]


def test_the_database_refuses_another_firms_client_whoever_writes_the_row(
    client: TestClient, firms: SimpleNamespace,
) -> None:
    """The key under the service check, exercised without the service.

    Before migration 20261205_0001 the first insert below was stored: the
    column referenced ``clients.id`` alone, and this test's earlier form wrote
    that row to show what the audit query finds. At this migration the state
    cannot be written, so the rejection is the assertion. Every statement runs
    on the application's own engine, which turns SQLite's foreign keys on; the
    migration test repeats them on PostgreSQL. A database not yet migrated can
    still hold such a row (the migration refuses to run while it does), so the
    audit and reader checks for it now run on the schema before the key, in
    ``test_communication_client_firm_key_migration_20261205.py``.
    """
    from caseops_api.db.models import Communication
    from caseops_api.db.session import get_session_factory

    own = _create_client(client, firms.headers_a, "Firm A Client")

    def row(client_id: str | None, subject: str) -> Communication:
        return Communication(
            company_id=firms.company_a,
            matter_id=firms.matter,
            client_id=client_id,
            channel="note",
            subject=subject,
            body="Written without the service.",
        )

    with get_session_factory()() as session:
        kept = [row(own, "own client"), row(None, "no client")]
        session.add_all(kept)
        session.commit()
        own_row, bare_row = (item.id for item in kept)

        # A direct insert.
        session.add(row(firms.foreign_client, "points across firms"))
        with pytest.raises(IntegrityError, match="FOREIGN KEY constraint failed"):
            session.commit()
        session.rollback()

        # A direct update, as a statement and as an edit of a loaded row.
        with pytest.raises(IntegrityError, match="FOREIGN KEY constraint failed"):
            session.execute(
                update(Communication)
                .where(Communication.id == own_row)
                .values(client_id=firms.foreign_client)
            )
        session.rollback()
        loaded = session.get(Communication, bare_row)
        loaded.client_id = firms.foreign_client
        with pytest.raises(IntegrityError, match="FOREIGN KEY constraint failed"):
            session.commit()
        session.rollback()

        # The same client is fine for its own firm, so the firm is what failed.
        of_firm_b = Communication(
            company_id=firms.company_b,
            client_id=firms.foreign_client,
            channel="note",
            body="Firm B's own note.",
        )
        session.add(of_firm_b)
        session.commit()

        assert session.execute(text(CROSS_FIRM_COMMUNICATION_CLIENTS_SQL)).all() == []

    assert sorted(_stored(firms.company_a), key=lambda item: item[1] or "") == sorted(
        [(own_row, own), (bare_row, None)], key=lambda item: item[1] or ""
    )
    assert [client_id for _, client_id in _stored(firms.company_b)] == [firms.foreign_client]
    listing = client.get(firms.path, headers=firms.headers_a)
    assert listing.status_code == 200, listing.text
    assert sorted(item["client_id"] or "" for item in listing.json()["communications"]) == ["", own]
