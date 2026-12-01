from __future__ import annotations

import asyncio
import json
import os
import subprocess
import sys
from concurrent.futures import Future
from pathlib import Path
from threading import Event
from xml.etree import ElementTree

import httpx
import pytest

from caseops_api.services.case_tracking_providers import CaseTrackingProviderError
from tests.provider_deadline_diagnostics import ProviderDeadlineDiagnostics


class Node:
    def __init__(self):
        self.user_properties = []
        self.sections = []

    def add_report_section(self, *args):
        self.sections.append(args)


def payload(diagnostic, future):
    node = Node()
    diagnostic.retain(node, future, Event(), Event())
    assert node.sections[0][:2] == ("call", "provider deadline diagnostic")
    assert node.sections[0][2] == node.user_properties[0][1]
    return json.loads(node.user_properties[0][1])


def test_observer_returns_original_coroutine_without_an_async_wrapper():
    diagnostic = ProviderDeadlineDiagnostics()

    async def operation():
        return 42

    original = operation()
    wrapped = diagnostic.observe("transport_dispatch", lambda *_args, **_kwargs: original)
    try:
        assert wrapped("not-retained", token="not-retained") is original
        assert not asyncio.iscoroutinefunction(wrapped)
    finally:
        original.close()


def test_observer_preserves_exact_synchronous_exception_and_cause():
    diagnostic = ProviderDeadlineDiagnostics()
    cause = httpx.ReadTimeout("private cause")
    error = RuntimeError("private message")
    error.__cause__ = cause

    def fail():
        raise error

    with pytest.raises(RuntimeError) as observed:
        diagnostic.observe("client_enter", fail)()
    assert observed.value is error
    assert observed.value.__cause__ is cause


def test_pending_and_cancelled_futures_are_never_waited_for_diagnostics():
    class Pending(Future):
        def exception(self, timeout=None):
            pytest.fail("diagnostics waited for an incomplete/cancelled future")

    pending = Pending()
    assert payload(ProviderDeadlineDiagnostics(), pending)["pending"] == {
        "done": False, "cancelled": False,
    }
    pending.cancel()
    assert payload(ProviderDeadlineDiagnostics(), pending)["pending"] == {
        "done": True, "cancelled": True,
    }


def test_failure_payload_is_bounded_and_contains_only_allowlisted_fields():
    diagnostic = ProviderDeadlineDiagnostics()
    for _ in range(100):
        diagnostic.stage("provider_enter")
    diagnostic.stage("private-route-or-argument")
    future = Future()
    cause = httpx.ReadTimeout("private URL https://secret.invalid/case/private?token=secret")
    error = CaseTrackingProviderError("private body", response_class="timeout")
    error.__cause__ = cause
    future.set_exception(error)
    report = payload(diagnostic, future)
    assert len(report["events"]) == 64
    assert report["dropped_events"] == 36
    assert report["pending"]["exception_chain"] == [
        {"type": "CaseTrackingProviderError", "response_class": "timeout"},
        {"type": "ReadTimeout", "response_class": None},
    ]
    assert set(report) == {
        "kind", "provider_budget_seconds", "entry_wait_seconds", "entered", "transport_closed",
        "pending", "events", "events_cap", "dropped_events",
    }
    assert set(report["events"][0]) == {
        "stage", "elapsed_us", "thread", "running_loop", "anyio_asyncio_loaded",
        "httpcore_anyio_loaded",
    }
    encoded = json.dumps(report)
    for forbidden in ("private", "secret", "https:", "token", "body", "argument"):
        assert forbidden not in encoded


def test_diagnostic_sink_failure_cannot_replace_original_assertion():
    class BrokenNode:
        @property
        def user_properties(self):
            raise RuntimeError("unavailable optional sink")

    pending = Future()
    diagnostic = ProviderDeadlineDiagnostics()
    original = AssertionError("original entry failure")
    try:
        diagnostic.retain(BrokenNode(), pending, Event(), Event())
        raise original
    except AssertionError as observed:
        assert observed is original
        assert observed.__cause__ is None


def test_real_fixture_pre_tcp_failure_retains_safe_diagnostics_in_existing_junit(tmp_path):
    # Run the actual unchanged assertion on an immediate, deterministic client
    # failure. This is an expected red child, not a replacement passing fixture.
    api_root = Path(__file__).resolve().parents[1]
    (tmp_path / "conftest.py").write_text('''
import httpx
import pytest
from caseops_api.services.case_tracking_providers import EcourtsIndiaApiProvider

@pytest.fixture(autouse=True)
def pre_tcp_failure(monkeypatch):
    def fail(self):
        try:
            raise httpx.ReadTimeout("PRIVATE_DIAGNOSTIC_SENTINEL_URL_AND_ARGUMENT")
        except httpx.ReadTimeout as cause:
            raise RuntimeError("PRIVATE_DIAGNOSTIC_SENTINEL_BODY") from cause
    monkeypatch.setattr(EcourtsIndiaApiProvider, "_client", fail)
''')
    (tmp_path / "test_entry_failure.py").write_text(
        "from tests.test_20260909_provider_deadline import "
        "test_real_loopback_transport_cancels_stalled_response_without_starvation\n"
    )
    junit = tmp_path / "api-shard-diagnostic.xml"
    environment = dict(os.environ)
    environment.update({
        "PYTHONPATH": os.pathsep.join((str(api_root), str(api_root / "src"))),
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTEST_DISABLE_PLUGIN_AUTOLOAD": "1",
    })
    environment.pop("PYTEST_ADDOPTS", None)
    result = subprocess.run(
        [sys.executable, "-B", "-m", "pytest", "-q", "-p", "no:cacheprovider",
         "--confcutdir=" + str(tmp_path), "--junitxml=" + str(junit),
         str(tmp_path / "test_entry_failure.py"), "-k", "headers"],
        cwd=tmp_path, env=environment, capture_output=True, text=True, timeout=20,
    )
    assert result.returncode == 1, result.stdout + result.stderr
    tree = ElementTree.parse(junit)
    cases = tree.findall(".//testcase")
    assert len(cases) == 1
    failure = cases[0].find("failure")
    assert failure is not None
    assert "the real TCP request never reached the fixture" in failure.attrib["message"]
    properties = cases[0].findall("properties/property")
    assert len(properties) == 1
    assert properties[0].attrib["name"] == "provider_deadline_diagnostic"
    report = json.loads(properties[0].attrib["value"])
    assert report["pending"] == {
        "done": True, "cancelled": False,
        "exception_chain": [
            {"type": "RuntimeError", "response_class": None},
            {"type": "ReadTimeout", "response_class": None},
        ],
    }
    stages = [event["stage"] for event in report["events"]]
    assert stages == [
        "fixture_ready", "provider_enter", "client_enter", "client_exit", "provider_exit",
    ]
    assert report["entered"] is False
    assert "transport_dispatch" not in stages
    assert report["provider_budget_seconds"] == 0.25
    assert report["entry_wait_seconds"] == 2
    assert "provider deadline diagnostic" in result.stdout
    for retained in (properties[0].attrib["value"], result.stdout, junit.read_text()):
        assert "PRIVATE_DIAGNOSTIC_SENTINEL" not in retained
