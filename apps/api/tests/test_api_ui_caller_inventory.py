"""Ratchet: no new mutating API route without a web/mobile caller or a waiver.

Matter tag writes (Uday workbook, 2026-11-29) existed only in the API for
months while the Matters screen filtered on tags. The route-level matcher in
scripts/api_ui_caller_inventory.py flags such routes (run against the
pre-fix commit 3cd7da027 it reports tag create, rename, delete and detach,
contract PATCH and every tenant-playbook write). It cannot see a field that
a called route accepts but no form sends, as with the claim amount; that
stays a review duty. The committed waiver list may only shrink unless a
reviewed entry is added.
"""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPT = REPO_ROOT / "scripts" / "api_ui_caller_inventory.py"
_spec = importlib.util.spec_from_file_location("api_ui_caller_inventory", SCRIPT)
assert _spec and _spec.loader
inventory = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(inventory)

ALLOWED_CLASSES = {
    "provider-callback",
    "internal-worker",
    "operations-tooling",
    "platform-operator",
    "superseded",
    "user-facing-gap",
}


def test_every_uncalled_mutating_route_has_a_reviewed_waiver() -> None:
    problems = inventory.check()
    assert problems == [], "\n".join(problems)


def test_waiver_classes_are_known_and_gaps_are_tracked() -> None:
    waivers = json.loads(inventory.WAIVER_PATH.read_text(encoding="utf-8"))["routes"]
    for key, entry in waivers.items():
        assert entry["class"] in ALLOWED_CLASSES, key
        if entry["class"] == "user-facing-gap":
            assert entry.get("ledger"), f"{key}: a user-facing gap must name its ledger item"


def test_matcher_sees_the_tag_and_claim_writers_added_on_2026_11_29() -> None:
    uncalled = set(inventory.uncalled_routes())
    # The screens now create tags, attach and detach them, and save claims.
    for key in (
        "POST /api/matter-tags/",
        "POST /api/matters/{matter_id}/tags",
        "DELETE /api/matters/{matter_id}/tags/{tag_id}",
        "PATCH /api/matters/{matter_id}",
    ):
        assert key not in uncalled, key


def test_a_later_function_cannot_lend_its_method(tmp_path, monkeypatch) -> None:
    """Review finding: a GET literal borrowed the next function's POST."""

    client = tmp_path / "client.ts"
    client.write_text(
        "export async function listTags() {\n"
        '  return apiRequest("/api/matter-tags/");\n'
        "}\n"
        "export async function bulkAssign(ids: string[]) {\n"
        '  return apiRequest("/api/matters/bulk-tags", { method: "POST", body: { ids } });\n'
        "}\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(inventory, "_client_files", lambda: [client])
    calls = inventory.client_calls()
    assert (None, "/api/matter-tags/") in calls
    assert ("POST", "/api/matters/bulk-tags") in calls
    assert ("POST", "/api/matter-tags/") not in calls
    uncalled = set(inventory.uncalled_routes())
    # The GET literal is not a caller of the POST that shares its path.
    assert "POST /api/matter-tags/" in uncalled
    assert "POST /api/matters/bulk-tags" not in uncalled


def test_an_absolute_url_fetch_is_a_caller(tmp_path, monkeypatch) -> None:
    """Batch 2026-11-29: `${API_BASE_URL}/api/...` fetches were invisible.

    The portal KYC remove button calls fetchWithTimeout on an absolute URL, so
    its DELETE route was reported as having no caller.
    """

    client = tmp_path / "portal.ts"
    client.write_text(
        "export async function removeDoc(matterId: string, documentId: string) {\n"
        "  return fetchWithTimeout(\n"
        "    `${API_BASE_URL}/api/portal/matters/${encodeURIComponent(matterId)}"
        "/kyc/documents/${encodeURIComponent(documentId)}?client_id=${c}`,\n"
        '    { method: "DELETE", credentials: "include" },\n'
        "  );\n"
        "}\n"
        "export async function listDocs(matterId: string) {\n"
        "  return fetchWithTimeout(\n"
        "    `${API_BASE_URL}/api/portal/matters/${matterId}/kyc/documents`,\n"
        "  );\n"
        "}\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(inventory, "_client_files", lambda: [client])
    calls = inventory.client_calls()
    assert ("DELETE", "/api/portal/matters/{}/kyc/documents/{}") in calls
    # The later GET literal still ends the DELETE call's method window.
    assert (None, "/api/portal/matters/{}/kyc/documents") in calls
    # Only one leading constant is an origin; a path that does not start with
    # /api/ after it is still ignored.
    assert not any(literal.startswith("${") for _, literal in calls)


def test_matcher_flags_a_route_with_no_caller() -> None:
    # Positive control for detection: a path no client literal can match.
    calls = inventory.client_calls()
    assert not any(
        inventory._path_matches("/api/__never__/{item_id}/write", literal) for _, literal in calls
    )
    # And the matcher recognises a wildcarded template literal.
    assert inventory._path_matches("/api/matters/{matter_id}/tags", "/api/matters/{}/tags")
    assert not inventory._path_matches("/api/matters/{matter_id}/tags", "/api/matters/{}/notes")
