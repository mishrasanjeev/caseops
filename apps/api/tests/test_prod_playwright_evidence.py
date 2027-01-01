from __future__ import annotations

import copy
import hashlib
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path
from types import SimpleNamespace

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[3]
BASE = "99297e17b00dd51178e21baf596ba2ebfd92c5f7"
REPORTED_DRAFT_PROOF = {
    "schema_version": 1,
    "status": "READ_ONLY_PARITY_VERIFIED",
    "matter_id": "7771c86f-a6d6-442f-a675-4be40622dc05",
    "draft_id": "3e81e0ec-e193-4be1-9f3f-b5fee1dcb4f5",
    "version_id": "cc114a40-7bb5-422d-9499-988b69c0f4d4",
    "body_sha256": "71cf6b959c63e107c46d84b93e736ed8f98418e95fbbf892dd6614490bf1f074",
    "unchanged": True,
    "attempted_mutations": 0,
}
# Pinned from the exact base's native workflow, not from the changed manifest.
# Ordinary CI shards are shallow checkouts; regressions must not fetch history.
BASE_COMMANDS = {
    "Run canonical tester production regressions": (
        "--config=playwright.prod-ram.config.ts --project=tester-prod-chromium "
        "--workers=1 --retries=0 --reporter=list --output=test-results/tester"
    ),
    "Run legacy QA production regressions": (
        "--config=playwright.prod-ram.config.ts --project=prod-chromium "
        "--workers=1 --retries=0 --reporter=list --output=test-results/legacy"
    ),
    "Run test-legal read-only hearing acceptance": (
        "--config=playwright.prod-ram.config.ts --project=test-legal-readonly-prod-chromium "
        "--workers=1 --retries=0 --reporter=list --output=test-results/test-legal-readonly"
    ),
    "Run IPLF-027B A0 quiescence acceptance": (
        "--config=playwright.ip-a0-prod.config.ts --reporter=list --output=test-results/ip-a0"
    ),
    "Run IPLF-037B renewal acceptance": (
        "--config=playwright.ip-renewal-prod.config.ts --reporter=list "
        "--output=test-results/ip-renewal"
    ),
    "Run IPLF-039F cost acceptance": (
        "--config=playwright.ip-cost-prod.config.ts --reporter=list --output=test-results/ip-cost"
    ),
    "Run prod-Playwright suite (notice module)": (
        "--config=playwright.notice-prod.config.ts --reporter=list --output=test-results/notice"
    ),
    "Run exact-release patent and domain journeys": (
        "--config=playwright.prod-ram.config.ts --project=patent-prod-chromium "
        "--workers=1 --retries=0 --reporter=list --output=test-results/patent"
    ),
    "Verify every release-owned statute source record": (
        "--config=playwright.prod-ram.config.ts --project=statute-source-prod-chromium "
        "--workers=4 --retries=0 --reporter=list --output=test-results/statute-sources"
    ),
}
SPEC = importlib.util.spec_from_file_location(
    "prod_native_evidence", ROOT / "scripts/prod_playwright_evidence.py"
)
assert SPEC and SPEC.loader
evidence = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(evidence)


@pytest.fixture
def capture(tmp_path, monkeypatch):
    config = tmp_path / "playwright.offline.config.ts"
    config.write_text("// deterministic offline contract\n", encoding="utf-8")
    (tmp_path / "offline.spec.ts").touch()
    cli = tmp_path / "node_modules/@playwright/test/cli.js"
    cli.parent.mkdir(parents=True)
    cli.touch()
    reporter = tmp_path / evidence.REPORTER
    reporter.parent.mkdir()
    reporter.touch()
    node = shutil.which("node")
    real_run = subprocess.run
    monkeypatch.setattr(evidence.shutil, "which", lambda _: "offline-node")
    monkeypatch.setattr(
        evidence.subprocess, "run", lambda *a, **k: SimpleNamespace(stdout=BASE, returncode=0)
    )
    env = {
        "CASEOPS_EXPECTED_RELEASE_SHA": BASE,
        "CASEOPS_QA_PASSWORD": "private-test-password",
        "PLAYWRIGHT_JSON_OUTPUT_DIR": "must-not-be-used",
        "PLAYWRIGHT_JUNIT_OUTPUT_NAME": "must-not-be-used.xml",
    }
    args = [
        "--config=playwright.offline.config.ts",
        "--project=offline",
        "--workers=1",
        "--retries=0",
        "--reporter=list",
        "--output=test-results/offline",
    ]
    report = {
        "config": {
            "configFile": str(config),
            "rootDir": str(tmp_path),
            "workers": 1,
            "projects": [
                {
                    "id": "offline",
                    "name": "offline",
                    "testDir": str(tmp_path),
                    "retries": 0,
                    "repeatEach": 1,
                    "timeout": 30000,
                },
            ],
        },
        "suites": [
            {
                "title": "offline.spec.ts",
                "specs": [
                    {
                        "id": "native-id",
                        "file": "offline.spec.ts",
                        "line": 5,
                        "column": 1,
                        "tags": [],
                        "title": "Unicode \u00a7 \u0939\u093f\u0902\u0926\u0940",
                        "tests": [
                            {
                                "projectId": "offline",
                                "projectName": "offline",
                                "timeout": 30000,
                                "retries": 0,
                                "repeatEachIndex": 0,
                                "annotations": [],
                                "expectedStatus": "passed",
                                "status": "skipped",
                                "results": [],
                            }
                        ],
                    }
                ],
            }
        ],
        "errors": [],
        "stats": {
            "startTime": "2026-10-09T00:00:00Z",
            "duration": 1,
            "expected": 0,
            "skipped": 1,
            "unexpected": 0,
            "flaky": 0,
        },
    }
    runtime = copy.deepcopy(report)
    test = runtime["suites"][0]["specs"][0]["tests"][0]
    test["status"] = "expected"
    test["results"] = [
        {
            "status": "passed",
            "duration": 1,
            "retry": 0,
            "errors": [{"message": "Redacted native test error"}],
            "annotations": [],
        }
    ]
    runtime["stats"].update(expected=1, skipped=0)
    state = SimpleNamespace(
        root=tmp_path,
        env=env,
        args=args,
        discovery=report,
        runtime=runtime,
        calls=[],
        discovery_exit=0,
        execution_exit=0,
        missing=None,
        junit_count=1,
        mutate_xml=None,
        node=node,
        real_run=real_run,
    )

    def launch(command, **kwargs):
        state.calls.append((command, kwargs))
        listing = "--list" in command
        invocation = kwargs["env"]["CASEOPS_PW_EVIDENCE_INVOCATION"]
        doc = copy.deepcopy(state.discovery if listing else state.runtime)
        doc.update(
            release_sha=BASE,
            invocation=invocation,
            phase="discovery" if listing else "execution",
            status=doc.get("status", "passed"),
        )
        for suite in doc["suites"]:
            for spec in suite.get("specs", []):
                for native_test in spec["tests"]:
                    native_test["annotations"] = evidence._annotations(
                        native_test["annotations"], env
                    )
                    for result in native_test["results"]:
                        result["annotations"] = evidence._annotations(
                            result.get("annotations", []), env
                        )
        key = "discovery" if listing else "json"
        if state.missing != key:
            Path(kwargs["env"]["CASEOPS_PW_EVIDENCE_JSON_FILE"]).write_text(
                json.dumps(doc, ensure_ascii=False), encoding="utf-8"
            )
        if not listing and state.missing != "junit":
            xml = ET.Element("testsuites")
            rows = evidence._inventory(doc, env)
            for row in rows[: state.junit_count]:
                suite = ET.SubElement(
                    xml,
                    "testsuite",
                    name=row["title_path"][0],
                    hostname=row["project_name"],
                    tests="1",
                    errors="0",
                    failures=str(int(row["status"] == "unexpected")),
                    skipped=str(int(row["status"] == "skipped")),
                )
                case = ET.SubElement(
                    suite,
                    "testcase",
                    {
                        "name": " \u203a ".join(row["title_path"][1:]),
                        "classname": row["title_path"][0],
                        "file": row["file"],
                        "line": str(row["line"]),
                        "column": str(row["column"]),
                        "caseops-id": row["native_spec_id"],
                        "caseops-project-id": row["project_id"],
                        "caseops-project-name": row["project_name"],
                        "caseops-title-path": json.dumps(row["title_path"], ensure_ascii=False),
                        "caseops-outcome": row["status"],
                    },
                )
                properties = ET.SubElement(case, "properties")
                for annotation in row["annotations"]:
                    ET.SubElement(
                        properties,
                        "property",
                        name=annotation["type"],
                        value=annotation.get("description", ""),
                    )
                if row["status"] == "skipped":
                    ET.SubElement(case, "skipped")
                if row["status"] == "unexpected":
                    ET.SubElement(
                        case, "failure", message="Redacted native test error"
                    ).text = "Native test failure; private detail omitted."
            if state.mutate_xml:
                state.mutate_xml(xml)
            ET.ElementTree(xml).write(
                kwargs["env"]["CASEOPS_PW_EVIDENCE_JUNIT_FILE"], encoding="utf-8"
            )
        if not listing and state.missing != "progress":
            collection = copy.deepcopy(doc["suites"])

            def strip_attempts(suites):
                for suite in suites:
                    for spec in suite.get("specs", []):
                        for native_test in spec["tests"]:
                            native_test["results"] = []
                    strip_attempts(suite.get("suites", []))

            def individual_cases(suites):
                for suite in suites:
                    for spec in suite.get("specs", []):
                        for native_test in spec["tests"]:
                            current = copy.deepcopy(spec)
                            current["tests"] = [copy.deepcopy(native_test)]
                            yield {"title": suite["title"], "specs": [current]}
                    for child in individual_cases(suite.get("suites", [])):
                        yield {"title": suite["title"], "specs": [], "suites": [child]}

            strip_attempts(collection)
            packets = [
                {"event": "invocation_started", "release_sha": BASE, "invocation": invocation},
                {
                    "event": "collection",
                    "release_sha": BASE,
                    "invocation": invocation,
                    "suites": collection,
                }
            ]
            packets.extend(
                {"event": "test_end", "suites": [suite]}
                for suite in individual_cases(doc["suites"])
            )
            packets.extend(
                {"event": "global_error", "error": value} for value in doc.get("errors", [])
            )
            packets.append(
                {
                    "event": "session_finished",
                    "status": doc["status"],
                    "test_count": len(evidence._inventory(doc, env)),
                }
            )
            if getattr(state, "mutate_progress", None):
                state.mutate_progress(packets)
            with (state.path / "progress.jsonl").open("x", encoding="utf-8") as stream:
                for packet in packets:
                    stream.write(json.dumps(packet, ensure_ascii=False) + "\n")
        return SimpleNamespace(returncode=state.discovery_exit if listing else state.execution_exit)

    state.launch = launch
    state.run = lambda: evidence.run(tmp_path, "offline", args, env=env, launch=launch)
    state.path = tmp_path / evidence.EVIDENCE / "offline"
    return state


def test_complete_native_evidence_binds_release_config_and_full_utf8_inventory(capture):
    node_environment = {
        key: "synthetic-scoped-" + key
        for key in (
            "NODE_OPTIONS", "SSL_CERT_FILE", "SSL_CERT_DIR",
            "CASEOPS_HOST_NODE_TRUST_POLICY_FILE", "CASEOPS_HOST_NODE_TRUST_POLICY_SHA256",
            "NPM_CONFIG_USERCONFIG", "NPM_CONFIG_GLOBALCONFIG",
            "NPM_CONFIG_STRICT_SSL", "NPM_CONFIG_REGISTRY",
        )
    }
    capture.env.update(node_environment)
    assert capture.run() == 0
    evidence.validate(capture.root, ["offline"], BASE)
    inventory = json.loads((capture.path / "discovery.json").read_text(encoding="utf-8"))
    assert (
        inventory["tests"][0]["title_path"][-1] == "Unicode \u00a7 \u0939\u093f\u0902\u0926\u0940"
    )
    assert inventory["tests"][0]["id"] == "native-id:offline:0"
    assert inventory["binding"]["arguments"] == capture.args
    assert inventory["binding"]["release_sha"] == inventory["binding"]["checkout_sha"] == BASE
    assert inventory["binding"]["config_sha256"] == evidence._hash(
        capture.root / "playwright.offline.config.ts"
    )
    for command, kwargs in capture.calls:
        assert {key: kwargs["env"][key] for key in node_environment} == node_environment
        assert "PLAYWRIGHT_JSON_OUTPUT_DIR" not in kwargs["env"]
        assert "PLAYWRIGHT_JUNIT_OUTPUT_NAME" not in kwargs["env"]
        assert kwargs["stdout"] == kwargs["stderr"] == subprocess.DEVNULL
        assert kwargs["check"] is False
        assert "--workers=1" in command and "--retries=0" in command
    assert "--list" in capture.calls[0][0]
    assert f"--reporter=list,{evidence.REPORTER}" in capture.calls[1][0]
    assert capture.env["PLAYWRIGHT_JSON_OUTPUT_DIR"] == "must-not-be-used"
    assert set(p.name for p in capture.path.iterdir()) == {
        "invocation.json",
        "discovery.json",
        "results.json",
        "results.xml",
        "native-discovery.json",
        "native-results.json",
        "native-results.xml",
        "progress.jsonl",
        "completion.json",
        "exit.json",
    }


BATCH3_EXPECTED_CASES = {
    "batch3-clients-desktop": (
        "batch3-clients-prod-chromium", "ram-2026-10-22-bugs.spec.ts",
        "B3-CLIENT-01/02/03 contact edits preserve retained verified KYC and matter links",
    ),
    "batch3-clients-mobile": (
        "batch3-clients-prod-mobile", "ram-2026-10-22-bugs.spec.ts",
        "[mobile] B3-CLIENT-06 verified-client contact editing persists at 393px",
    ),
    "batch3-drafts-readonly": (
        "batch3-drafts-readonly-prod-chromium", "ram-2026-10-22-drafting.prod.spec.ts",
        "B3-DRAFT-PROD read-only retained finalized and mutable Appeal controls persist after "
        "reload",
    ),
}


def _batch3_capture(state, invocation):
    project, file, title = BATCH3_EXPECTED_CASES[invocation]
    config = state.root / "playwright.prod-ram.config.ts"
    config.write_text("// synthetic offline Batch3 evidence contract\n", encoding="utf-8")
    (state.root / file).touch()
    state.args[:2] = [f"--config={config.name}", f"--project={project}"]
    state.path = state.root / evidence.EVIDENCE / invocation
    for document in (state.discovery, state.runtime):
        document["config"]["configFile"] = str(config)
        document["config"]["projects"][0].update(id=project, name=project)
        suite = document["suites"][0]
        suite["title"] = file
        suite["specs"][0].update(file=file, title=title)
        suite["specs"][0]["tests"][0].update(projectId=project, projectName=project)
    state.run = lambda: evidence.run(
        state.root, invocation, state.args, env=state.env, launch=state.launch,
    )
    return state


def _damage_batch3_capture(state, damage):
    if damage in {"skipped", "expected_failure"}:
        test = state.runtime["suites"][0]["specs"][0]["tests"][0]
        status = "skipped" if damage == "skipped" else "failed"
        test.update(expectedStatus=status, status="skipped" if status == "skipped" else "expected")
        test["results"][0]["status"] = status
        state.runtime["stats"].update(
            expected=int(status != "skipped"), skipped=int(status == "skipped"),
        )
        return
    if damage == "wrong_config":
        state.args[0] = "--config=playwright.offline.config.ts"
    elif damage == "wrong_project":
        state.args[1] = "--project=unreviewed-project"
    elif damage == "parallel_workers":
        state.args[2] = "--workers=2"
    elif damage == "missing_retry_flag":
        state.args.remove("--retries=0")
    for document in (state.discovery, state.runtime):
        suite = document["suites"][0]
        spec = suite["specs"][0]
        if damage == "missing":
            document["suites"] = []
            document["stats"].update(expected=0, skipped=0)
        elif damage == "duplicate":
            extra = copy.deepcopy(spec)
            extra["id"] += "-duplicate"
            suite["specs"].append(extra)
            document["stats"]["skipped" if document is state.discovery else "expected"] = 2
            state.junit_count = 2
        elif damage == "wrong_project":
            document["config"]["projects"][0].update(
                id="unreviewed-project", name="unreviewed-project",
            )
            spec["tests"][0].update(
                projectId="unreviewed-project", projectName="unreviewed-project",
            )
        elif damage == "wrong_title":
            spec["title"] += " substituted"
        elif damage == "wrong_file":
            suite["title"] = spec["file"] = "unreviewed.spec.ts"
            (state.root / spec["file"]).touch(exist_ok=True)
        elif damage == "substitution":
            replacement = BATCH3_EXPECTED_CASES[
                "batch3-clients-desktop" if "DRAFT" in spec["title"] else "batch3-drafts-readonly"
            ]
            suite["title"] = spec["file"] = replacement[1]
            spec["title"] = replacement[2]
            (state.root / spec["file"]).touch(exist_ok=True)
        elif damage == "wrong_config":
            document["config"]["configFile"] = str(state.root / "playwright.offline.config.ts")
        elif damage == "parallel_workers":
            document["config"]["workers"] = 2


@pytest.mark.parametrize("invocation", BATCH3_EXPECTED_CASES)
def test_batch3_full_envelope_requires_one_actual_pass_for_each_owned_case(capture, invocation):
    state = _batch3_capture(capture, invocation)
    assert state.run() == 0
    evidence.validate(state.root, [invocation], BASE)
    completion = json.loads((state.path / "completion.json").read_text(encoding="utf-8"))
    assert completion["completed"] is True and completion["test_count"] == 1
    assert set(completion["sha256"]) == evidence.REPORT_FILES
    assert len(state.calls) == 2
    assert len(list(ET.parse(state.path / "results.xml").iter("testcase"))) == 1
    assert not list(ET.parse(state.path / "results.xml").iter("skipped"))
    result = json.loads((state.path / "results.json").read_text(encoding="utf-8"))["tests"][0]
    project, file, title = BATCH3_EXPECTED_CASES[invocation]
    assert (result["project_name"], result["file"], result["title_path"]) == (
        project, file, [file, title],
    )
    assert result["expected_status"] == "passed" and result["status"] == "expected"
    assert len(result["results"]) == 1
    assert result["results"][0]["status"] == "passed" and result["results"][0]["retry"] == 0


@pytest.mark.parametrize("invocation", BATCH3_EXPECTED_CASES)
@pytest.mark.parametrize("damage", [
    "expected_failure", "skipped", "missing", "duplicate", "wrong_project", "wrong_title",
    "wrong_file", "substitution", "wrong_config", "parallel_workers", "missing_retry_flag",
])
@pytest.mark.parametrize("phase", ["run", "validate"])
def test_batch3_full_envelope_rejects_nonpositive_or_substituted_evidence(
    capture, monkeypatch, invocation, damage, phase,
):
    state = _batch3_capture(capture, invocation)
    if damage == "missing":
        reason = (
            "empty_or_duplicate_inventory" if phase == "run" else "completion_inventory_mismatch"
        )
    elif damage in {"expected_failure", "skipped"}:
        reason = "mandatory_batch3_case_not_passed"
    elif damage in {"wrong_project", "wrong_config", "parallel_workers", "missing_retry_flag"}:
        reason = "batch3_role_binding_mismatch"
    else:
        reason = "mandatory_batch3_case_inventory_mismatch"
    if phase == "run":
        _damage_batch3_capture(state, damage)
        assert state.run() == 1
        assert not (state.path / "completion.json").exists()
        exit_marker = json.loads((state.path / "exit.json").read_text(encoding="utf-8"))
        assert exit_marker["completed"] is False
        assert exit_marker["incomplete_reason"] == reason
        if damage not in {"expected_failure", "skipped"}:
            assert all("--list" in command for command, _ in state.calls)
        return

    if damage != "missing":
        _damage_batch3_capture(state, damage)
    # Simulate an older producer accepting a malformed but internally consistent
    # full envelope. Restore the real policy before independent final validation.
    with monkeypatch.context() as producer:
        producer.setattr(evidence, "_check_batch3_evidence", lambda *a, **kw: None, raising=False)
        assert state.run() == 0
    if damage == "missing":
        for name in ("discovery.json", "results.json"):
            document = json.loads((state.path / name).read_text(encoding="utf-8"))
            document["tests"] = []
            (state.path / name).write_text(json.dumps(document), encoding="utf-8")
        completion = json.loads((state.path / "completion.json").read_text(encoding="utf-8"))
        completion["test_count"] = 0
        for name in ("discovery.json", "results.json"):
            completion["sha256"][name] = evidence._hash(state.path / name)
        (state.path / "completion.json").write_text(json.dumps(completion), encoding="utf-8")
    assert (state.path / "completion.json").is_file()
    with pytest.raises(evidence.EvidenceError, match=f"^{reason}$"):
        evidence.validate(state.root, [invocation], BASE)


@pytest.mark.parametrize("invocation", ["legacy", "batch3-clients-desktop-historical"])
def test_batch3_policy_preserves_other_roles_legitimate_skipped_envelopes(capture, invocation):
    _damage_batch3_capture(capture, "skipped")
    capture.path = capture.root / evidence.EVIDENCE / invocation
    assert evidence.run(
        capture.root, invocation, capture.args, env=capture.env, launch=capture.launch,
    ) == 0
    evidence.validate(capture.root, [invocation], BASE)


BATCH4_GOVERNANCE_FILE = "ram-2026-10-31-governance-ui.spec.ts"


def test_mandatory_titles_survive_both_redactors_unchanged():
    """A mandatory title must be a fixed point of the Python and browser redactors.

    They word redactions differently (and only the browser redacts record ids), so
    a title with a query string or a UUID matched in local contract tests and
    failed the first production run (prod-verify 41428563260, batch4-desktop
    mandatory_batch4_case_inventory_mismatch).
    """
    cases = [(row[1], row[2]) for row in evidence.BATCH3_MANDATORY_CASES.values()]
    cases += [case for _, rows in evidence.BATCH4_MANDATORY_CASES.values() for case in rows]
    cases += [case for _, rows in evidence.UDAY_NOV29_MANDATORY_CASES.values() for case in rows]
    cases += [case for _, rows in evidence.NOV27_MANDATORY_CASES.values() for case in rows]
    cases += [case for _, rows in evidence.RAM_DEC02_MANDATORY_CASES.values() for case in rows]
    cases += [case for _, rows in evidence.NOVA_DEC03_MANDATORY_CASES.values() for case in rows]
    browser_redacted = re.compile(
        r"https?://|\S*\?\S+|\bBearer\s|[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}"
        r"|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b",
        re.I,
    )
    assert cases
    for file, title in cases:
        assert evidence._safe(title, {}) == title, (file, title)
        assert not browser_redacted.search(title), (file, title)


def _batch4_source_cases():
    """Derive every production-eligible Batch4 case per role from the spec sources."""
    roles = {invocation: Counter() for invocation in evidence.BATCH4_MANDATORY_CASES}
    # The same files the prod-ram BATCH4_SPECS pattern selects.
    paths = [*(ROOT / "tests/e2e").glob("ram-2026-10-31-*.spec.ts"),
             ROOT / "tests/e2e/ram-2026-11-01-adj-pickers.spec.ts"]
    for path in sorted(paths):
        source = path.read_text(encoding="utf-8")
        if path.name == "ram-2026-10-31-control-crawl.spec.ts":
            assert "for (const path of [...ROUTES, ...PROD_ROUTES]) {" in source
            assert source.count(
                "test(`BUG-015 controls on ${crawlLabel(path)} are usable or explain themselves`"
            ) == 1
            assert 'path.replace("?tab=documents", " Documents tab")' in source
            assert (
                'import reportedRoutes from "./fixtures/control-crawl-reported-routes.json";'
                in source
            )
            assert "const PROD_ROUTES = reportedRoutes.map(({ path }) => path);" in source
            block = re.search(r"\nconst ROUTES = \[(.*?)\];", source, re.S)
            assert block is not None
            routes = re.findall(r'"([^"]+)"', block.group(1))
            reported = json.loads(
                (ROOT / "tests/e2e/fixtures/control-crawl-reported-routes.json").read_text(
                    encoding="utf-8"
                )
            )
            assert len(reported) == 2
            assert all(set(row) == {"path", "label"} for row in reported)
            labels = {row["path"]: row["label"] for row in reported}
            assert len(labels) == len(reported) and not set(labels).intersection(routes)
            routes += list(labels)
            titles = [
                "BUG-015 controls on {} are usable or explain themselves".format(
                    labels.get(route, route.replace("?tab=documents", " Documents tab"))
                )
                for route in routes
            ]
        else:
            assert "test(`" not in source, path.name
            titles = re.findall(r'(?<![.\w])test\(\s*"((?:[^"\\]|\\.)*)"', source)
        assert titles, path.name
        for title in titles:
            if "[local-only]" in title:
                continue
            governance = "governance-" if path.name == BATCH4_GOVERNANCE_FILE else ""
            role = f"batch4-{governance}{'mobile' if '[mobile]' in title else 'desktop'}"
            roles[role][(path.name, title)] += 1
    return roles


def test_batch4_mandatory_inventory_is_every_production_case_in_the_specs():
    derived = _batch4_source_cases()
    assert set(evidence.BATCH4_MANDATORY_CASES) == {
        "batch4-desktop", "batch4-mobile", "batch4-governance-desktop", "batch4-governance-mobile",
    }
    for invocation, (project, cases) in evidence.BATCH4_MANDATORY_CASES.items():
        assert Counter(cases) == derived[invocation], invocation
        assert len(set(cases)) == len(cases)
        assert project == {
            "batch4-desktop": "batch4-prod-chromium",
            "batch4-mobile": "batch4-prod-mobile",
            "batch4-governance-desktop": "batch4-governance-prod-chromium",
            "batch4-governance-mobile": "batch4-governance-prod-mobile",
        }[invocation]
        governance = invocation.startswith("batch4-governance-")
        assert all((file == BATCH4_GOVERNANCE_FILE) is governance for file, _ in cases)
        assert all(("[mobile]" in title) is invocation.endswith("-mobile") for _, title in cases)
        assert not any("[local-only]" in title for _, title in cases)
    assert {key: len(cases) for key, (_, cases) in evidence.BATCH4_MANDATORY_CASES.items()} == {
        "batch4-desktop": 36, "batch4-mobile": 14,
        "batch4-governance-desktop": 2, "batch4-governance-mobile": 2,
    }


def _restat_capture(state):
    for document in (state.discovery, state.runtime):
        statuses = Counter(
            test["status"] for suite in document["suites"]
            for spec in suite["specs"] for test in spec["tests"]
        )
        document["stats"].update(
            {key: statuses[key] for key in ("expected", "skipped", "unexpected", "flaky")}
        )
    state.junit_count = sum(len(suite["specs"]) for suite in state.runtime["suites"])


def _batch4_capture(state, invocation, table=None):
    table = evidence.BATCH4_MANDATORY_CASES if table is None else table
    project, cases = table[invocation]
    config = state.root / "playwright.prod-ram.config.ts"
    config.write_text("// synthetic offline Batch4 evidence contract\n", encoding="utf-8")
    state.args[:2] = [f"--config={config.name}", f"--project={project}"]
    state.path = state.root / evidence.EVIDENCE / invocation
    for document in (state.discovery, state.runtime):
        template = document["suites"][0]["specs"][0]
        document["config"]["configFile"] = str(config)
        document["config"]["projects"][0].update(id=project, name=project)
        suites = {}
        for index, (file, title) in enumerate(cases):
            (state.root / file).touch()
            spec = copy.deepcopy(template)
            spec.update(id=f"batch4-native-{index}", file=file, title=title, line=index + 1)
            spec["tests"][0].update(projectId=project, projectName=project)
            suites.setdefault(file, {"title": file, "specs": []})["specs"].append(spec)
        document["suites"] = list(suites.values())
    _restat_capture(state)
    state.run = lambda: evidence.run(
        state.root, invocation, state.args, env=state.env, launch=state.launch,
    )
    return state


def _foreign_batch4_case(invocation, table=None):
    table = table or evidence.BATCH4_MANDATORY_CASES
    other = next(key for key in table if key != invocation)
    return table[other][1][0]


def _damage_batch4_capture(state, invocation, damage, table=None):
    if damage in {"skipped", "expected_failure"}:
        test = state.runtime["suites"][-1]["specs"][-1]["tests"][0]
        status = "skipped" if damage == "skipped" else "failed"
        test.update(expectedStatus=status, status="skipped" if status == "skipped" else "expected")
        test["results"][0]["status"] = status
        _restat_capture(state)
        return
    if damage == "wrong_config":
        state.args[0] = "--config=playwright.offline.config.ts"
    elif damage == "wrong_project":
        state.args[1] = "--project=unreviewed-project"
    elif damage == "parallel_workers":
        state.args[2] = "--workers=2"
    elif damage == "missing_retry_flag":
        state.args.remove("--retries=0")
    foreign_file, foreign_title = _foreign_batch4_case(invocation, table)
    (state.root / foreign_file).touch(exist_ok=True)
    for document in (state.discovery, state.runtime):
        suite = document["suites"][-1]
        spec = suite["specs"][-1]
        if damage == "missing_case":
            suite["specs"].pop()
            if not suite["specs"]:
                document["suites"].pop()
        elif damage in {"duplicate", "extra_case"}:
            extra = copy.deepcopy(spec)
            extra["id"] += f"-{damage}"
            if damage == "extra_case":
                extra.update(file=foreign_file, title=foreign_title)
                document["suites"].append({"title": foreign_file, "specs": [extra]})
            else:
                suite["specs"].append(extra)
        elif damage == "substitution":
            spec.update(file=foreign_file, title=foreign_title)
            suite["specs"].remove(spec)
            if not suite["specs"]:
                document["suites"].remove(suite)
            document["suites"].append({"title": foreign_file, "specs": [spec]})
        elif damage == "wrong_title":
            spec["title"] += " substituted"
        elif damage == "wrong_project":
            document["config"]["projects"][0].update(
                id="unreviewed-project", name="unreviewed-project",
            )
            for each in _suite_specs(document):
                each["tests"][0].update(
                    projectId="unreviewed-project", projectName="unreviewed-project",
                )
        elif damage == "wrong_config":
            document["config"]["configFile"] = str(state.root / "playwright.offline.config.ts")
        elif damage == "parallel_workers":
            document["config"]["workers"] = 2
    _restat_capture(state)


def _suite_specs(document):
    return [spec for suite in document["suites"] for spec in suite["specs"]]


@pytest.mark.parametrize("invocation", list(evidence.BATCH4_MANDATORY_CASES))
def test_batch4_full_envelope_requires_every_owned_case_to_actually_pass(capture, invocation):
    state = _batch4_capture(capture, invocation)
    project, cases = evidence.BATCH4_MANDATORY_CASES[invocation]
    assert state.run() == 0
    evidence.validate(state.root, [invocation], BASE)
    completion = json.loads((state.path / "completion.json").read_text(encoding="utf-8"))
    assert completion["completed"] is True and completion["test_count"] == len(cases)
    assert len(list(ET.parse(state.path / "results.xml").iter("testcase"))) == len(cases)
    assert not list(ET.parse(state.path / "results.xml").iter("skipped"))
    rows = json.loads((state.path / "results.json").read_text(encoding="utf-8"))["tests"]
    assert Counter((row["file"], row["title_path"][-1]) for row in rows) == Counter(
        (file, evidence._safe(title, {})) for file, title in cases
    )
    assert all(evidence._safe(title, {}) == title for _, title in cases)
    # Mandatory titles carry no query or record id, so evidence keeps them verbatim.
    assert not any("redacted" in row["title_path"][-1] for row in rows)
    assert all(
        row["project_name"] == project and row["status"] == "expected"
        and [result["status"] for result in row["results"]] == ["passed"]
        for row in rows
    )


@pytest.mark.parametrize("invocation", list(evidence.BATCH4_MANDATORY_CASES))
def test_batch4_case_identity_uses_public_workflows_not_private_route_values(invocation):
    _, cases = evidence.BATCH4_MANDATORY_CASES[invocation]
    private = re.compile(r"[?@]|https?://|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b", re.I)
    assert len(set(cases)) == len(cases)
    assert all(
        not private.search(title) and evidence._safe(title, {}) == title
        for _, title in cases
    )
    if invocation == "batch4-desktop":
        titles = {title for _, title in cases}
        assert evidence._B4_CRAWL("/app/ip reported docket") in titles
        assert evidence._B4_CRAWL("/app/matters reported Matter billing") in titles


@pytest.mark.parametrize("invocation", list(evidence.BATCH4_MANDATORY_CASES))
@pytest.mark.parametrize("damage", [
    "expected_failure", "skipped", "missing_case", "duplicate", "extra_case", "substitution",
    "wrong_title", "wrong_project", "wrong_config", "parallel_workers", "missing_retry_flag",
])
@pytest.mark.parametrize("phase", ["run", "validate"])
def test_batch4_full_envelope_rejects_nonpositive_partial_or_substituted_evidence(
    capture, monkeypatch, invocation, damage, phase,
):
    state = _batch4_capture(capture, invocation)
    if damage in {"expected_failure", "skipped"}:
        reason = "mandatory_batch4_case_not_passed"
    elif damage in {"wrong_project", "wrong_config", "parallel_workers", "missing_retry_flag"}:
        reason = "batch4_role_binding_mismatch"
    else:
        reason = "mandatory_batch4_case_inventory_mismatch"
    _damage_batch4_capture(state, invocation, damage)
    if phase == "run":
        assert state.run() == 1
        assert not (state.path / "completion.json").exists()
        exit_marker = json.loads((state.path / "exit.json").read_text(encoding="utf-8"))
        assert exit_marker["completed"] is False
        assert exit_marker["incomplete_reason"] == reason
        if damage not in {"expected_failure", "skipped"}:
            assert all("--list" in command for command, _ in state.calls)
        return
    # An older producer accepting a malformed but internally consistent envelope
    # must still be refused by the independent final validation.
    with monkeypatch.context() as producer:
        producer.setattr(evidence, "_check_batch4_evidence", lambda *a, **kw: None)
        assert state.run() == 0
    with pytest.raises(evidence.EvidenceError, match=f"^{reason}$"):
        evidence.validate(state.root, [invocation], BASE)


def test_batch4_validation_rejects_a_missing_required_role(capture):
    state = _batch4_capture(capture, "batch4-desktop")
    assert state.run() == 0
    evidence.validate(state.root, ["batch4-desktop"], BASE)
    with pytest.raises(evidence.EvidenceError, match="^missing_or_oversized_report$"):
        evidence.validate(state.root, ["batch4-desktop", "batch4-mobile"], BASE)


UDAY_NOV29_ROLES = {
    "uday-nov29-desktop": "uday-nov29-prod-chromium",
    "uday-nov29-mobile": "uday-nov29-prod-mobile",
}
UDAY_NOV29_FILES = {
    "uday-2026-11-29-api-only-fields.spec.ts",
    "uday-2026-11-29-bugs.spec.ts",
    "uday-2026-11-29-guide.spec.ts",
}


def _uday_nov29_source_cases():
    """Derive every production Uday Nov29 case per role from the spec sources."""
    roles = {invocation: Counter() for invocation in UDAY_NOV29_ROLES}
    # The same files the prod-ram UDAY_NOV29_SPECS pattern selects.
    paths = sorted((ROOT / "tests/e2e").glob("uday-2026-11-29-*.spec.ts"))
    assert {path.name for path in paths} == UDAY_NOV29_FILES
    for path in paths:
        source = path.read_text(encoding="utf-8")
        # Top-level tests only: a describe() title would change the evidence title path.
        assert "test(`" not in source and "test.describe(" not in source, path.name
        titles = re.findall(r'(?<![.\w])test\(\s*"((?:[^"\\]|\\.)*)"', source)
        assert titles, path.name
        for title in titles:
            assert "[local-only]" not in title, (path.name, title)
            role = "uday-nov29-mobile" if "[mobile]" in title else "uday-nov29-desktop"
            roles[role][(path.name, title)] += 1
    return roles


def test_uday_nov29_mandatory_inventory_is_every_production_case_in_the_specs():
    derived = _uday_nov29_source_cases()
    assert set(evidence.UDAY_NOV29_MANDATORY_CASES) == set(UDAY_NOV29_ROLES)
    for invocation, (project, cases) in evidence.UDAY_NOV29_MANDATORY_CASES.items():
        assert project == UDAY_NOV29_ROLES[invocation]
        assert Counter(cases) == derived[invocation], invocation
        assert len(set(cases)) == len(cases)
        assert all(("[mobile]" in title) is invocation.endswith("-mobile") for _, title in cases)
        assert {file for file, _ in cases} == UDAY_NOV29_FILES
    assert {key: len(cases) for key, (_, cases) in evidence.UDAY_NOV29_MANDATORY_CASES.items()} == {
        "uday-nov29-desktop": 8, "uday-nov29-mobile": 3,
    }
    # The same journeys are pinned for the App CI projects.
    app = {(project, file, titles[-1]) for project, file, titles in evidence.APP_REQUIRED_CASES}
    for invocation, (_, cases) in evidence.UDAY_NOV29_MANDATORY_CASES.items():
        project = "app-mobile" if invocation.endswith("-mobile") else "app-chromium"
        assert all((project, file, title) in app for file, title in cases)


@pytest.mark.parametrize("invocation", list(UDAY_NOV29_ROLES))
def test_uday_nov29_full_envelope_requires_every_owned_case_to_actually_pass(capture, invocation):
    table = evidence.UDAY_NOV29_MANDATORY_CASES
    state = _batch4_capture(capture, invocation, table)
    project, cases = table[invocation]
    assert state.run() == 0
    evidence.validate(state.root, [invocation], BASE)
    completion = json.loads((state.path / "completion.json").read_text(encoding="utf-8"))
    assert completion["completed"] is True and completion["test_count"] == len(cases)
    assert not list(ET.parse(state.path / "results.xml").iter("skipped"))
    rows = json.loads((state.path / "results.json").read_text(encoding="utf-8"))["tests"]
    assert Counter((row["file"], row["title_path"][-1]) for row in rows) == Counter(cases)
    assert all(
        row["project_name"] == project and row["status"] == "expected"
        and [result["status"] for result in row["results"]] == ["passed"]
        for row in rows
    )


@pytest.mark.parametrize("invocation", list(UDAY_NOV29_ROLES))
@pytest.mark.parametrize("damage", [
    "expected_failure", "skipped", "missing_case", "duplicate", "extra_case", "substitution",
    "wrong_title", "wrong_project", "wrong_config", "parallel_workers", "missing_retry_flag",
])
@pytest.mark.parametrize("phase", ["run", "validate"])
def test_uday_nov29_full_envelope_rejects_nonpositive_partial_or_substituted_evidence(
    capture, monkeypatch, invocation, damage, phase,
):
    table = evidence.UDAY_NOV29_MANDATORY_CASES
    state = _batch4_capture(capture, invocation, table)
    if damage in {"expected_failure", "skipped"}:
        reason = "mandatory_uday_nov29_case_not_passed"
    elif damage in {"wrong_project", "wrong_config", "parallel_workers", "missing_retry_flag"}:
        reason = "uday_nov29_role_binding_mismatch"
    else:
        reason = "mandatory_uday_nov29_case_inventory_mismatch"
    _damage_batch4_capture(state, invocation, damage, table)
    if phase == "run":
        assert state.run() == 1
        assert not (state.path / "completion.json").exists()
        exit_marker = json.loads((state.path / "exit.json").read_text(encoding="utf-8"))
        assert exit_marker["completed"] is False
        assert exit_marker["incomplete_reason"] == reason
        if damage not in {"expected_failure", "skipped"}:
            assert all("--list" in command for command, _ in state.calls)
        return
    # An older producer accepting a malformed but internally consistent envelope
    # must still be refused by the independent final validation.
    with monkeypatch.context() as producer:
        producer.setattr(evidence, "_check_uday_nov29_evidence", lambda *a, **kw: None)
        assert state.run() == 0
    with pytest.raises(evidence.EvidenceError, match=f"^{reason}$"):
        evidence.validate(state.root, [invocation], BASE)


def test_uday_nov29_validation_rejects_a_missing_required_role(capture):
    state = _batch4_capture(capture, "uday-nov29-desktop", evidence.UDAY_NOV29_MANDATORY_CASES)
    assert state.run() == 0
    evidence.validate(state.root, ["uday-nov29-desktop"], BASE)
    with pytest.raises(evidence.EvidenceError, match="^missing_or_oversized_report$"):
        evidence.validate(state.root, ["uday-nov29-desktop", "uday-nov29-mobile"], BASE)


@pytest.mark.parametrize("invocation,role", [
    ("uday-nov29-tablet", "uday-nov29-desktop"),
    ("legacy", "uday-nov29-desktop"),
    ("legacy", "uday-nov29-mobile"),
])
def test_uday_nov29_reserved_roles_refuse_unreviewed_invocations(capture, invocation, role):
    # A generic or unknown invocation bound to a reserved Uday project is never accepted.
    state = _batch4_capture(capture, role, evidence.UDAY_NOV29_MANDATORY_CASES)
    state.path = state.root / evidence.EVIDENCE / invocation
    assert evidence.run(
        state.root, invocation, state.args, env=state.env, launch=state.launch,
    ) == 1
    exit_marker = json.loads((state.path / "exit.json").read_text(encoding="utf-8"))
    assert exit_marker["incomplete_reason"] == "unreviewed_uday_nov29_invocation"
    assert all("--list" in command for command, _ in state.calls)


# Reviewed against `npx playwright test --list --config playwright.prod-ram.config.ts`
# for each Nov27 project on 2026-11-28 (26 production cases in all).
NOV27_REVIEWED_ROLES = {
    "nov27-tracking": ("nov27-tracking-prod-chromium", "ram-2026-11-27-case-tracking.spec.ts", 2),
    "nov27-ocr": ("nov27-ocr-prod-chromium", "ram-2026-11-27-ocr-images.spec.ts", 3),
    "nov27-statutes-desktop": (
        "nov27-statutes-prod-chromium", "bugs7-2026-11-27-bench-statutes.spec.ts", 2,
    ),
    "nov27-statutes-mobile": (
        "nov27-statutes-prod-mobile", "bugs7-2026-11-27-bench-statutes.spec.ts", 2,
    ),
    "nov27-notices": ("nov27-notices-prod-chromium", "notice-validation-2026-11-27.spec.ts", 2),
    "nov27-invoice-desktop": (
        "nov27-invoice-prod-chromium", "ram-2026-11-27-invoice-branding.spec.ts", 1,
    ),
    "nov27-invoice-mobile": (
        "nov27-invoice-prod-mobile", "ram-2026-11-27-invoice-branding.spec.ts", 1,
    ),
    "nov27-matter-desktop": ("nov27-matter-prod-chromium", "nova-2026-11-27-matter.spec.ts", 11),
    "nov27-matter-mobile": ("nov27-matter-prod-mobile", "nova-2026-11-27-matter.spec.ts", 1),
    "nov27-kyc": ("nov27-kyc-prod-chromium", "ram-2026-11-27-kyc-documents.spec.ts", 1),
}


def test_nov27_roles_are_exactly_the_reviewed_production_cases():
    assert evidence.NOV27_CONTRACT_VERSION == 1
    assert list(evidence.NOV27_MANDATORY_CASES) == list(NOV27_REVIEWED_ROLES)
    assert evidence.NOV27_PARTITIONS == {
        "nov27-a": ("nov27-tracking", "nov27-ocr"),
        "nov27-b": (
            "nov27-statutes-desktop", "nov27-statutes-mobile", "nov27-notices",
            "nov27-invoice-desktop", "nov27-invoice-mobile", "nov27-matter-desktop",
            "nov27-matter-mobile", "nov27-kyc",
        ),
    }
    config = (ROOT / "playwright.prod-ram.config.ts").read_text(encoding="utf-8")
    for invocation, (project, file, count) in NOV27_REVIEWED_ROLES.items():
        owned, cases = evidence.NOV27_MANDATORY_CASES[invocation]
        assert owned == project and config.count(f'name: "{project}"') == 1
        assert len(cases) == count and len(set(cases)) == count
        assert {name for name, _ in cases} == {file}
        assert all(("[mobile]" in title) is invocation.endswith("-mobile") for _, title in cases)
        assert not any("[local-only]" in title for _, title in cases)
        source = (ROOT / "tests/e2e" / file).read_text(encoding="utf-8")
        for _, title in cases:
            # Looped titles share their literal stem with the source template.
            assert title.removeprefix("[mobile] ")[:30] in source, (file, title)
    assert sum(count for _, _, count in NOV27_REVIEWED_ROLES.values()) == 26
    assert evidence.nov27_contract(ROOT)["roles"] == {
        role: {"project": project, "cases": count}
        for role, (project, _, count) in NOV27_REVIEWED_ROLES.items()
    }


@pytest.mark.parametrize("invocation", list(NOV27_REVIEWED_ROLES))
def test_nov27_full_envelope_requires_every_owned_case_to_actually_pass(capture, invocation):
    state = _batch4_capture(capture, invocation, evidence.NOV27_MANDATORY_CASES)
    project, cases = evidence.NOV27_MANDATORY_CASES[invocation]
    assert state.run() == 0
    evidence.validate(state.root, [invocation], BASE)
    rows = json.loads((state.path / "results.json").read_text(encoding="utf-8"))["tests"]
    assert Counter((row["file"], row["title_path"][-1]) for row in rows) == Counter(cases)
    assert all(
        row["project_name"] == project and row["status"] == "expected"
        and [result["status"] for result in row["results"]] == ["passed"]
        for row in rows
    )


@pytest.mark.parametrize("invocation", ["nov27-tracking", "nov27-statutes-mobile",
                                        "nov27-matter-desktop"])
@pytest.mark.parametrize("damage", [
    "expected_failure", "skipped", "missing_case", "duplicate", "extra_case", "substitution",
    "wrong_title", "wrong_project", "wrong_config", "parallel_workers", "missing_retry_flag",
])
@pytest.mark.parametrize("phase", ["run", "validate"])
def test_nov27_full_envelope_rejects_nonpositive_partial_or_substituted_evidence(
    capture, monkeypatch, invocation, damage, phase,
):
    state = _batch4_capture(capture, invocation, evidence.NOV27_MANDATORY_CASES)
    if damage in {"expected_failure", "skipped"}:
        reason = "mandatory_nov27_case_not_passed"
    elif damage in {"wrong_project", "wrong_config", "parallel_workers", "missing_retry_flag"}:
        reason = "nov27_role_binding_mismatch"
    else:
        reason = "mandatory_nov27_case_inventory_mismatch"
    _damage_batch4_capture(state, invocation, damage)
    if phase == "run":
        assert state.run() == 1
        assert not (state.path / "completion.json").exists()
        exit_marker = json.loads((state.path / "exit.json").read_text(encoding="utf-8"))
        assert exit_marker["completed"] is False
        assert exit_marker["incomplete_reason"] == reason
        return
    # A producer that skipped the role check is still refused by final validation.
    with monkeypatch.context() as producer:
        producer.setattr(evidence, "_check_nov27_evidence", lambda *a, **kw: None)
        assert state.run() == 0
    with pytest.raises(evidence.EvidenceError, match=f"^{reason}$"):
        evidence.validate(state.root, [invocation], BASE)


@pytest.mark.parametrize(("invocation", "project"), [
    ("nov27-a", "nov27-ocr-prod-chromium"),
    ("nov27-extra", "offline-project"),
    ("legacy", "nov27-kyc-prod-chromium"),
])
def test_nov27_unreviewed_invocation_or_project_is_refused(invocation, project):
    binding = {"invocation": invocation, "project": project}
    with pytest.raises(evidence.EvidenceError, match="^unreviewed_nov27_invocation$"):
        evidence._check_nov27_evidence(binding, {"tests": []})


def _nov27_checkout(root):
    for _, file, _ in NOV27_REVIEWED_ROLES.values():
        (root / "tests/e2e").mkdir(parents=True, exist_ok=True)
        (root / "tests/e2e" / file).touch()
    (root / "playwright.prod-ram.config.ts").write_text("".join(
        f'name: "{project}",\n' for project, _, _ in NOV27_REVIEWED_ROLES.values()
    ), encoding="utf-8")
    return root


@pytest.mark.parametrize("damage", [None, "missing_spec", "linked_spec", "missing_project",
                                    "duplicate_project", "missing_config"])
def test_nov27_contract_requires_every_owned_source_and_project(tmp_path, damage):
    root = _nov27_checkout(tmp_path)
    spec = root / "tests/e2e/ram-2026-11-27-kyc-documents.spec.ts"
    config = root / "playwright.prod-ram.config.ts"
    if damage == "missing_spec":
        spec.unlink()
    elif damage == "linked_spec":
        spec.unlink()
        try:
            spec.symlink_to(root / "tests/e2e/ram-2026-11-27-ocr-images.spec.ts")
        except OSError:
            pytest.skip("Symbolic links are unavailable to this account.")
    elif damage == "missing_project":
        config.write_text(config.read_text().replace('name: "nov27-kyc-prod-chromium",\n', ""))
    elif damage == "duplicate_project":
        config.write_text(config.read_text() + 'name: "nov27-ocr-prod-chromium",\n')
    elif damage == "missing_config":
        config.unlink()
    if damage is None:
        receipt = evidence.nov27_contract(root)
        assert receipt["nov27_contract"] == 1
        assert {role: row["cases"] for role, row in receipt["roles"].items()} == {
            role: count for role, (_, _, count) in NOV27_REVIEWED_ROLES.items()
        }
        return
    reason = ("unreviewed_nov27_role" if damage.endswith("_project")
              else "missing_or_linked_nov27_source")
    with pytest.raises(evidence.EvidenceError, match=f"^{reason}$"):
        evidence.nov27_contract(root)


RAM_DEC02_ROLES = {
    "ram-dec02-desktop": "ram-dec02-prod-chromium",
    "ram-dec02-mobile": "ram-dec02-prod-mobile",
}
RAM_DEC02_FILES = {
    "ram-2026-12-02-ask-workspace-modules.spec.ts",
    "ram-2026-12-02-assistant-conversations.spec.ts",
    "ram-2026-12-02-cause-list.spec.ts",
    "ram-2026-12-02-invoice-view.spec.ts",
    "ram-2026-12-02-ocr-tables.spec.ts",
}
RAM_DEC02_PRODUCTION_ONLY = (
    "ram-2026-12-02-cause-list.spec.ts",
    "BUG-004 production: the tester's own matter 9587 shows its recorded court number and "
    "lawyer on 01-12-2026",
)


def _ram_dec02_source_cases():
    """Derive every production Ram Dec02 case per role from the spec sources."""
    roles = {invocation: Counter() for invocation in RAM_DEC02_ROLES}
    # The same files the prod-ram RAM_DEC02_SPECS pattern selects.
    paths = sorted((ROOT / "tests/e2e").glob("ram-2026-12-02-*.spec.ts"))
    assert {path.name for path in paths} == RAM_DEC02_FILES
    for path in paths:
        source = path.read_text(encoding="utf-8")
        # Top-level tests only: a describe() title would change the evidence title path.
        assert "test(`" not in source and "test.describe(" not in source, path.name
        titles = re.findall(r'(?<![.\w])test\(\s*"((?:[^"\\]|\\.)*)"', source)
        assert titles, path.name
        for title in titles:
            assert "[local-only]" not in title, (path.name, title)
            role = "ram-dec02-mobile" if "[mobile]" in title else "ram-dec02-desktop"
            roles[role][(path.name, title)] += 1
    return roles


def test_ram_dec02_mandatory_inventory_is_every_production_case_in_the_specs():
    derived = _ram_dec02_source_cases()
    assert set(evidence.RAM_DEC02_MANDATORY_CASES) == set(RAM_DEC02_ROLES)
    for invocation, (project, cases) in evidence.RAM_DEC02_MANDATORY_CASES.items():
        assert project == RAM_DEC02_ROLES[invocation]
        assert Counter(cases) == derived[invocation], invocation
        assert len(set(cases)) == len(cases)
        assert all(("[mobile]" in title) is invocation.endswith("-mobile") for _, title in cases)
    assert {
        file for _, cases in evidence.RAM_DEC02_MANDATORY_CASES.values() for file, _ in cases
    } == RAM_DEC02_FILES
    assert {key: len(cases) for key, (_, cases) in evidence.RAM_DEC02_MANDATORY_CASES.items()} == {
        "ram-dec02-desktop": 6, "ram-dec02-mobile": 1,
    }
    # The same journeys are pinned for the App CI projects; the one production-only
    # case skips against a local app and is pinned as an App expected skip instead.
    app = {(project, file, titles[-1]) for project, file, titles in evidence.APP_REQUIRED_CASES}
    skips = {(project, file, titles[-1]) for project, file, titles in evidence.APP_EXPECTED_SKIPS}
    for invocation, (_, cases) in evidence.RAM_DEC02_MANDATORY_CASES.items():
        project = "app-mobile" if invocation.endswith("-mobile") else "app-chromium"
        for file, title in cases:
            local_skip = (file, title) == RAM_DEC02_PRODUCTION_ONLY
            assert ((project, file, title) in app) is not local_skip, (file, title)
            assert ((project, file, title) in skips) is local_skip, (file, title)
    source = (ROOT / "tests/e2e" / RAM_DEC02_PRODUCTION_ONLY[0]).read_text(encoding="utf-8")
    body = source.split(RAM_DEC02_PRODUCTION_ONLY[1], 1)[1]
    assert "test.skip(rt.local," in body.split("\ntest(", 1)[0]


@pytest.mark.parametrize("invocation", list(RAM_DEC02_ROLES))
def test_ram_dec02_full_envelope_requires_every_owned_case_to_actually_pass(capture, invocation):
    table = evidence.RAM_DEC02_MANDATORY_CASES
    state = _batch4_capture(capture, invocation, table)
    project, cases = table[invocation]
    assert state.run() == 0
    evidence.validate(state.root, [invocation], BASE)
    completion = json.loads((state.path / "completion.json").read_text(encoding="utf-8"))
    assert completion["completed"] is True and completion["test_count"] == len(cases)
    assert not list(ET.parse(state.path / "results.xml").iter("skipped"))
    rows = json.loads((state.path / "results.json").read_text(encoding="utf-8"))["tests"]
    assert Counter((row["file"], row["title_path"][-1]) for row in rows) == Counter(cases)
    assert all(
        row["project_name"] == project and row["status"] == "expected"
        and [result["status"] for result in row["results"]] == ["passed"]
        for row in rows
    )


@pytest.mark.parametrize("invocation", list(RAM_DEC02_ROLES))
@pytest.mark.parametrize("damage", [
    "expected_failure", "skipped", "missing_case", "duplicate", "extra_case", "substitution",
    "wrong_title", "wrong_project", "wrong_config", "parallel_workers", "missing_retry_flag",
])
@pytest.mark.parametrize("phase", ["run", "validate"])
def test_ram_dec02_full_envelope_rejects_nonpositive_partial_or_substituted_evidence(
    capture, monkeypatch, invocation, damage, phase,
):
    table = evidence.RAM_DEC02_MANDATORY_CASES
    state = _batch4_capture(capture, invocation, table)
    if damage == "missing_case" and len(table[invocation][1]) == 1:
        # Dropping a one-case role's only case leaves no inventory at all; the
        # generic producer refuses that before any role check can accept it.
        _damage_batch4_capture(state, invocation, damage, table)
        with monkeypatch.context() as producer:
            if phase == "validate":
                producer.setattr(evidence, "_check_ram_dec02_evidence", lambda *a, **kw: None)
            assert state.run() == 1
        assert not (state.path / "completion.json").exists()
        exit_marker = json.loads((state.path / "exit.json").read_text(encoding="utf-8"))
        assert exit_marker["incomplete_reason"] == "empty_or_duplicate_inventory"
        return
    if damage in {"expected_failure", "skipped"}:
        reason = "mandatory_ram_dec02_case_not_passed"
    elif damage in {"wrong_project", "wrong_config", "parallel_workers", "missing_retry_flag"}:
        reason = "ram_dec02_role_binding_mismatch"
    else:
        reason = "mandatory_ram_dec02_case_inventory_mismatch"
    _damage_batch4_capture(state, invocation, damage, table)
    if phase == "run":
        assert state.run() == 1
        assert not (state.path / "completion.json").exists()
        exit_marker = json.loads((state.path / "exit.json").read_text(encoding="utf-8"))
        assert exit_marker["completed"] is False
        assert exit_marker["incomplete_reason"] == reason
        if damage not in {"expected_failure", "skipped"}:
            assert all("--list" in command for command, _ in state.calls)
        return
    # An older producer accepting a malformed but internally consistent envelope
    # must still be refused by the independent final validation.
    with monkeypatch.context() as producer:
        producer.setattr(evidence, "_check_ram_dec02_evidence", lambda *a, **kw: None)
        assert state.run() == 0
    with pytest.raises(evidence.EvidenceError, match=f"^{reason}$"):
        evidence.validate(state.root, [invocation], BASE)


def test_ram_dec02_validation_rejects_a_missing_required_role(capture):
    state = _batch4_capture(capture, "ram-dec02-desktop", evidence.RAM_DEC02_MANDATORY_CASES)
    assert state.run() == 0
    evidence.validate(state.root, ["ram-dec02-desktop"], BASE)
    with pytest.raises(evidence.EvidenceError, match="^missing_or_oversized_report$"):
        evidence.validate(state.root, ["ram-dec02-desktop", "ram-dec02-mobile"], BASE)


@pytest.mark.parametrize("invocation,role", [
    ("ram-dec02-tablet", "ram-dec02-desktop"),
    ("legacy", "ram-dec02-desktop"),
    ("legacy", "ram-dec02-mobile"),
])
def test_ram_dec02_reserved_roles_refuse_unreviewed_invocations(capture, invocation, role):
    # A generic or unknown invocation bound to a reserved Ram Dec02 project is never accepted.
    state = _batch4_capture(capture, role, evidence.RAM_DEC02_MANDATORY_CASES)
    state.path = state.root / evidence.EVIDENCE / invocation
    assert evidence.run(
        state.root, invocation, state.args, env=state.env, launch=state.launch,
    ) == 1
    exit_marker = json.loads((state.path / "exit.json").read_text(encoding="utf-8"))
    assert exit_marker["incomplete_reason"] == "unreviewed_ram_dec02_invocation"
    assert all("--list" in command for command, _ in state.calls)


NOVA_DEC03_ROLES = {
    "nova-dec03-desktop": "nova-dec03-prod-chromium",
    "nova-dec03-mobile": "nova-dec03-prod-mobile",
}
NOVA_DEC03_FILES = {
    "aishwarya-2026-12-03-assistant-composer.spec.ts",
    "aishwarya-2026-12-03-court-source.spec.ts",
    "aishwarya-2026-12-03-document-delete.spec.ts",
    "aishwarya-2026-12-03-hearings-past-listing.spec.ts",
    "aishwarya-2026-12-03-india-code-link.spec.ts",
    "aishwarya-2026-12-03-team-delete-confirm.spec.ts",
}


def _nova_dec03_source_cases():
    """Derive every production Nova Dec03 case per role from the spec sources."""
    roles = {invocation: Counter() for invocation in NOVA_DEC03_ROLES}
    # The same files the prod-ram NOVA_DEC03_SPECS pattern selects.
    paths = sorted((ROOT / "tests/e2e").glob("aishwarya-2026-12-03-*.spec.ts"))
    assert {path.name for path in paths} == NOVA_DEC03_FILES
    for path in paths:
        source = path.read_text(encoding="utf-8")
        # Top-level tests only: a describe() title would change the evidence title path.
        assert "test(`" not in source and "test.describe(" not in source, path.name
        titles = re.findall(r'(?<![.\w])test\(\s*"((?:[^"\\]|\\.)*)"', source)
        assert titles, path.name
        for title in titles:
            assert "[local-only]" not in title, (path.name, title)
            role = "nova-dec03-mobile" if "[mobile]" in title else "nova-dec03-desktop"
            roles[role][(path.name, title)] += 1
    return roles


def test_nova_dec03_mandatory_inventory_is_every_production_case_in_the_specs():
    derived = _nova_dec03_source_cases()
    assert set(evidence.NOVA_DEC03_MANDATORY_CASES) == set(NOVA_DEC03_ROLES)
    for invocation, (project, cases) in evidence.NOVA_DEC03_MANDATORY_CASES.items():
        assert project == NOVA_DEC03_ROLES[invocation]
        assert Counter(cases) == derived[invocation], invocation
        assert len(set(cases)) == len(cases)
        assert all(("[mobile]" in title) is invocation.endswith("-mobile") for _, title in cases)
    assert {
        file for _, cases in evidence.NOVA_DEC03_MANDATORY_CASES.values() for file, _ in cases
    } == NOVA_DEC03_FILES
    assert {key: len(cases) for key, (_, cases) in evidence.NOVA_DEC03_MANDATORY_CASES.items()} == {
        "nova-dec03-desktop": 6, "nova-dec03-mobile": 6,
    }
    # The same journeys are pinned for the App CI projects; none skips locally.
    app = {(project, file, titles[-1]) for project, file, titles in evidence.APP_REQUIRED_CASES}
    skips = {(project, file, titles[-1]) for project, file, titles in evidence.APP_EXPECTED_SKIPS}
    for invocation, (_, cases) in evidence.NOVA_DEC03_MANDATORY_CASES.items():
        project = "app-mobile" if invocation.endswith("-mobile") else "app-chromium"
        for file, title in cases:
            assert (project, file, title) in app, (file, title)
            assert (project, file, title) not in skips, (file, title)


@pytest.mark.parametrize("invocation", list(NOVA_DEC03_ROLES))
def test_nova_dec03_full_envelope_requires_every_owned_case_to_actually_pass(capture, invocation):
    table = evidence.NOVA_DEC03_MANDATORY_CASES
    state = _batch4_capture(capture, invocation, table)
    project, cases = table[invocation]
    assert state.run() == 0
    evidence.validate(state.root, [invocation], BASE)
    completion = json.loads((state.path / "completion.json").read_text(encoding="utf-8"))
    assert completion["completed"] is True and completion["test_count"] == len(cases)
    assert not list(ET.parse(state.path / "results.xml").iter("skipped"))
    rows = json.loads((state.path / "results.json").read_text(encoding="utf-8"))["tests"]
    assert Counter((row["file"], row["title_path"][-1]) for row in rows) == Counter(cases)
    assert all(
        row["project_name"] == project and row["status"] == "expected"
        and [result["status"] for result in row["results"]] == ["passed"]
        for row in rows
    )


@pytest.mark.parametrize("invocation", list(NOVA_DEC03_ROLES))
@pytest.mark.parametrize("damage", [
    "expected_failure", "skipped", "missing_case", "duplicate", "extra_case", "substitution",
    "wrong_title", "wrong_project", "wrong_config", "parallel_workers", "missing_retry_flag",
])
@pytest.mark.parametrize("phase", ["run", "validate"])
def test_nova_dec03_full_envelope_rejects_nonpositive_partial_or_substituted_evidence(
    capture, monkeypatch, invocation, damage, phase,
):
    table = evidence.NOVA_DEC03_MANDATORY_CASES
    state = _batch4_capture(capture, invocation, table)
    if damage == "missing_case" and len(table[invocation][1]) == 1:
        # Dropping a one-case role's only case leaves no inventory at all; the
        # generic producer refuses that before any role check can accept it.
        _damage_batch4_capture(state, invocation, damage, table)
        with monkeypatch.context() as producer:
            if phase == "validate":
                producer.setattr(evidence, "_check_nova_dec03_evidence", lambda *a, **kw: None)
            assert state.run() == 1
        assert not (state.path / "completion.json").exists()
        exit_marker = json.loads((state.path / "exit.json").read_text(encoding="utf-8"))
        assert exit_marker["incomplete_reason"] == "empty_or_duplicate_inventory"
        return
    if damage in {"expected_failure", "skipped"}:
        reason = "mandatory_nova_dec03_case_not_passed"
    elif damage in {"wrong_project", "wrong_config", "parallel_workers", "missing_retry_flag"}:
        reason = "nova_dec03_role_binding_mismatch"
    else:
        reason = "mandatory_nova_dec03_case_inventory_mismatch"
    _damage_batch4_capture(state, invocation, damage, table)
    if phase == "run":
        assert state.run() == 1
        assert not (state.path / "completion.json").exists()
        exit_marker = json.loads((state.path / "exit.json").read_text(encoding="utf-8"))
        assert exit_marker["completed"] is False
        assert exit_marker["incomplete_reason"] == reason
        if damage not in {"expected_failure", "skipped"}:
            assert all("--list" in command for command, _ in state.calls)
        return
    # An older producer accepting a malformed but internally consistent envelope
    # must still be refused by the independent final validation.
    with monkeypatch.context() as producer:
        producer.setattr(evidence, "_check_nova_dec03_evidence", lambda *a, **kw: None)
        assert state.run() == 0
    with pytest.raises(evidence.EvidenceError, match=f"^{reason}$"):
        evidence.validate(state.root, [invocation], BASE)


def test_nova_dec03_validation_rejects_a_missing_required_role(capture):
    state = _batch4_capture(capture, "nova-dec03-desktop", evidence.NOVA_DEC03_MANDATORY_CASES)
    assert state.run() == 0
    evidence.validate(state.root, ["nova-dec03-desktop"], BASE)
    with pytest.raises(evidence.EvidenceError, match="^missing_or_oversized_report$"):
        evidence.validate(state.root, ["nova-dec03-desktop", "nova-dec03-mobile"], BASE)


@pytest.mark.parametrize("invocation,role", [
    ("nova-dec03-tablet", "nova-dec03-desktop"),
    ("legacy", "nova-dec03-desktop"),
    ("legacy", "nova-dec03-mobile"),
])
def test_nova_dec03_reserved_roles_refuse_unreviewed_invocations(capture, invocation, role):
    # A generic or unknown invocation bound to a reserved Nova Dec03 project is never accepted.
    state = _batch4_capture(capture, role, evidence.NOVA_DEC03_MANDATORY_CASES)
    state.path = state.root / evidence.EVIDENCE / invocation
    assert evidence.run(
        state.root, invocation, state.args, env=state.env, launch=state.launch,
    ) == 1
    exit_marker = json.loads((state.path / "exit.json").read_text(encoding="utf-8"))
    assert exit_marker["incomplete_reason"] == "unreviewed_nova_dec03_invocation"
    assert all("--list" in command for command, _ in state.calls)


def _damage_stored_mandatory_rows(document, damage):
    """Per-row and execution damage that leaves the role binding untouched."""
    row = document["tests"][-1]
    if damage == "row_project":
        row["project_id"] = row["project_name"] = "unreviewed-project"
    elif damage == "row_retries":
        row["retries"] = 1
    elif damage == "row_repeat":
        row["repeat_each_index"] = 1
    elif damage == "flaky":
        row["status"] = "flaky"
    elif damage == "retried_pass":
        failed = copy.deepcopy(row["results"][0])
        failed["status"] = "failed"
        row["results"][0]["retry"] = 1
        row["results"].insert(0, failed)
    elif damage == "result_retry":
        row["results"][0]["retry"] = 1
    elif damage == "result_not_passed":
        row["results"][0]["status"] = "timedOut"
    elif damage == "no_result":
        row["results"] = []
    elif damage == "report_failed":
        document["report_status"] = "failed"
    elif damage == "global_error":
        document["global_error_count"] = 1


@pytest.mark.parametrize("invocation", [
    *BATCH3_EXPECTED_CASES, *evidence.BATCH4_MANDATORY_CASES, *evidence.UDAY_NOV29_MANDATORY_CASES,
    *evidence.RAM_DEC02_MANDATORY_CASES, *evidence.NOVA_DEC03_MANDATORY_CASES,
])
@pytest.mark.parametrize(("damage", "kind"), [
    ("row_project", "inventory"), ("row_retries", "inventory"), ("row_repeat", "inventory"),
    ("flaky", "not_passed"), ("retried_pass", "not_passed"), ("result_retry", "not_passed"),
    ("result_not_passed", "not_passed"), ("no_result", "not_passed"),
    ("report_failed", "not_passed"), ("global_error", "not_passed"),
])
def test_mandatory_case_checker_pins_row_and_execution_rules_of_stored_evidence(
    capture, invocation, damage, kind,
):
    # The generic producer rejects these today; the mandatory policy must reject
    # them on its own, against the stored (validate-phase) receipt.
    batch = ("batch3" if invocation.startswith("batch3-")
             else "uday_nov29" if invocation.startswith("uday-nov29-")
             else "ram_dec02" if invocation.startswith("ram-dec02-")
             else "nova_dec03" if invocation.startswith("nova-dec03-") else "batch4")
    if batch == "uday_nov29":
        state = _batch4_capture(capture, invocation, evidence.UDAY_NOV29_MANDATORY_CASES)
    elif batch == "ram_dec02":
        state = _batch4_capture(capture, invocation, evidence.RAM_DEC02_MANDATORY_CASES)
    elif batch == "nova_dec03":
        state = _batch4_capture(capture, invocation, evidence.NOVA_DEC03_MANDATORY_CASES)
    else:
        state = (_batch3_capture if batch == "batch3" else _batch4_capture)(capture, invocation)
    assert state.run() == 0
    binding = json.loads((state.path / "completion.json").read_text(encoding="utf-8"))["binding"]
    document = json.loads((state.path / "results.json").read_text(encoding="utf-8"))
    checker = getattr(evidence, f"_check_{batch}_evidence")
    checker(binding, copy.deepcopy(document), execution=True)
    _damage_stored_mandatory_rows(document, damage)
    with pytest.raises(evidence.EvidenceError, match=f"^mandatory_{batch}_case_{kind}"):
        checker(binding, document, execution=True)
    if kind == "not_passed":
        # Discovery carries no results: execution-only rules apply only to results.
        checker(binding, document, execution=False)


def test_batch4_governance_state_is_read_from_the_checked_in_release_file():
    assert type(evidence.batch4_governance_state(ROOT)) is bool


@pytest.mark.parametrize("enabled", [True, False])
def test_batch4_governance_state_reports_the_exact_switch(tmp_path, enabled):
    (tmp_path / "deploy").mkdir()
    (tmp_path / evidence.GOVERNANCE_STATE).write_text(json.dumps({
        "schema_version": 1, "enabled": enabled, "rollout_expires_at": None,
        "approved_by": None, "evidence": None,
    }), encoding="utf-8")
    assert evidence.batch4_governance_state(tmp_path) is enabled


@pytest.mark.parametrize("content", [
    None, "not json", "[]",
    ('{"schema_version": 1, "enabled": "true", "rollout_expires_at": null, '
     '"approved_by": null, "evidence": null}'),
    ('{"schema_version": 1, "enabled": 1, "rollout_expires_at": null, '
     '"approved_by": null, "evidence": null}'),
    ('{"schema_version": 2, "enabled": true, "rollout_expires_at": null, '
     '"approved_by": null, "evidence": null}'),
    '{"schema_version": 1, "enabled": true}',
    ('{"schema_version": 1, "enabled": true, "rollout_expires_at": null, '
     '"approved_by": null, "evidence": null, "override": true}'),
])
def test_batch4_governance_state_fails_closed_on_missing_or_unreviewed_state(tmp_path, content):
    if content is not None:
        (tmp_path / "deploy").mkdir()
        (tmp_path / evidence.GOVERNANCE_STATE).write_text(content, encoding="utf-8")
    with pytest.raises(evidence.EvidenceError, match="^invalid_rule_governance_state$"):
        evidence.batch4_governance_state(tmp_path)


@pytest.mark.parametrize(
    "mutation",
    [
        "wrong_release",
        "wrong_invocation",
        "missing_finish",
        "finish_status",
        "finish_count",
        "boolean_count",
        "extra_finish_key",
        "missing_attempt",
        "duplicate_attempt",
        "attempt_status",
        "collection_identity",
        "collection_tags",
        "collection_attempt",
        "extra_event_key",
        "nonobject_event",
        "multi_attempt_packet",
        "wrong_header", "missing_header", "duplicate_collection", "attempt_before_collection",
    ],
)
def test_progress_mutation_cannot_complete_an_invocation(capture, mutation):
    def mutate(packets):
        started, collection, attempt, finish = packets
        if mutation == "wrong_release":
            collection["release_sha"] = "f" * 40
        elif mutation == "wrong_invocation":
            collection["invocation"] = "other"
        elif mutation == "missing_finish":
            packets.pop()
        elif mutation == "finish_status":
            finish["status"] = "failed"
        elif mutation == "finish_count":
            finish["test_count"] = 2
        elif mutation == "boolean_count":
            finish["test_count"] = True
        elif mutation == "extra_finish_key":
            finish["extra"] = "not-reviewed"
        elif mutation == "missing_attempt":
            packets.pop(2)
        elif mutation == "duplicate_attempt":
            packets.insert(2, copy.deepcopy(attempt))
        elif mutation == "attempt_status":
            attempt["suites"][0]["specs"][0]["tests"][0]["results"][0]["status"] = "failed"
        elif mutation == "collection_identity":
            collection["suites"][0]["specs"][0]["id"] = "other-id"
        elif mutation == "collection_tags":
            collection["suites"][0]["specs"][0]["tags"] = ["@unexpected"]
        elif mutation == "collection_attempt":
            collection["suites"][0]["specs"][0]["tests"][0]["results"] = copy.deepcopy(
                attempt["suites"][0]["specs"][0]["tests"][0]["results"]
            )
        elif mutation == "extra_event_key":
            attempt["extra"] = "not-reviewed"
        elif mutation == "nonobject_event":
            packets[2] = None
        elif mutation == "multi_attempt_packet":
            other = copy.deepcopy(attempt["suites"][0])
            other["specs"][0]["id"] = "other-id"
            attempt["suites"].append(other)
        elif mutation == "wrong_header":
            started["invocation"] = "other"
        elif mutation == "missing_header":
            packets.pop(0)
        elif mutation == "duplicate_collection":
            packets.insert(1, copy.deepcopy(collection))
        elif mutation == "attempt_before_collection":
            packets[1], packets[2] = packets[2], packets[1]

    capture.mutate_progress = mutate
    assert capture.run() == 1
    assert not (capture.path / "completion.json").exists()
    marker = json.loads((capture.path / "exit.json").read_text(encoding="utf-8"))
    assert marker["completed"] is False
    assert marker["incomplete_reason"].startswith("progress_")
    assert (capture.path / "native-results.json").is_file()


def test_rehashed_incomplete_progress_still_fails_independent_validation(capture):
    assert capture.run() == 0
    progress = capture.path / "progress.jsonl"
    packets = progress.read_text(encoding="utf-8").splitlines()
    progress.write_text("\n".join([packets[0], packets[1], packets[-1]]) + "\n", encoding="utf-8")
    completion_path = capture.path / "completion.json"
    completion = json.loads(completion_path.read_text(encoding="utf-8"))
    completion["sha256"]["progress.jsonl"] = evidence._hash(progress)
    completion_path.write_text(json.dumps(completion), encoding="utf-8")
    with pytest.raises(evidence.EvidenceError, match="progress_missing_attempt_or_error"):
        evidence.validate(capture.root, ["offline"], BASE)


def test_progress_tamper_is_detected_by_completion_hash(capture):
    assert capture.run() == 0
    with (capture.path / "progress.jsonl").open("a", encoding="utf-8") as stream:
        stream.write("{}\n")
    with pytest.raises(evidence.EvidenceError, match="evidence_hash_mismatch"):
        evidence.validate(capture.root, ["offline"], BASE)


def test_missing_incremental_global_error_cannot_complete_failed_run(capture):
    capture.runtime["errors"] = [{"message": "Redacted native test error"}]
    capture.runtime["status"] = "failed"
    capture.execution_exit = 1
    capture.mutate_progress = lambda packets: packets.pop(-2)
    assert capture.run() == 1
    marker = json.loads((capture.path / "exit.json").read_text(encoding="utf-8"))
    assert marker["incomplete_reason"] == "progress_missing_attempt_or_error"
    assert not (capture.path / "completion.json").exists()


def test_incremental_global_error_must_match_the_native_final_error(capture):
    capture.runtime["errors"] = [{"message": "Redacted native test error"}]
    capture.runtime["status"] = "failed"
    capture.execution_exit = 1
    capture.mutate_progress = lambda packets: packets[-2].update(error={"message": "different"})
    assert capture.run() == 1
    marker = json.loads((capture.path / "exit.json").read_text(encoding="utf-8"))
    assert marker["incomplete_reason"] == "progress_missing_attempt_or_error"
    assert not (capture.path / "completion.json").exists()


@pytest.mark.parametrize("before_collection", [False, True])
def test_real_killed_reporter_retains_failure_but_wrapper_stays_incomplete(
    capture, before_collection,
):
    assert capture.node, "Native release evidence requires Node.js."
    shutil.copyfile(ROOT / "scripts/prod_playwright_reporter.cjs", capture.root / evidence.REPORTER)
    script = (
        '"use strict"; const path = require("node:path"); '
        'const Reporter = require("./scripts/prod_playwright_reporter.cjs"); '
        f"const doc = {json.dumps(capture.runtime)}; "
        "const spec = doc.suites[0].specs[0]; const native = spec.tests[0]; "
        "const results = []; const testcase = { ...spec, ...native, results, "
        "parent: { project: () => doc.config.projects[0] }, "
        "location: { file: path.join(doc.config.rootDir, spec.file), "
        "line: spec.line, column: spec.column }, "
        'titlePath: () => ["", "offline", "offline.spec.ts", spec.title], '
        'outcome: () => results.length ? "unexpected" : "skipped", ok: () => false }; '
        "const reporter = new Reporter(); reporter.configure(doc.config); "
        + ("" if before_collection else
           "reporter.onBegin(doc.config, { allTests: () => [testcase] }); ")
        + 'const result = { status: "failed", retry: 0, duration: 1, '
        'workerIndex: 1, parallelIndex: 0, '
        'startTime: new Date("2026-10-10T00:00:00Z"), annotations: [], attachments: [], '
        'errors: [{ message: "Authorization: Bearer private-test-password '
        'private-legal-body" }] }; '
        + ("" if before_collection else
           "results.push(result); reporter.onTestEnd(testcase, result); ")
        + 'reporter.onError({ message: "private-legal-body" }); '
        'process.stdout.write("READY\\n"); setInterval(() => {}, 1000);'
    )

    def launch(command, **kwargs):
        if "--list" in command:
            return capture.launch(command, **kwargs)
        child_env = {**os.environ, **kwargs["env"]}
        child = subprocess.Popen(
            [capture.node, "-e", script],
            cwd=capture.root,
            env=child_env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
        )
        progress = capture.path / "progress.jsonl"
        expected_packets = 2 if before_collection else 4
        try:
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline and child.poll() is None:
                if (
                    progress.is_file()
                    and len(progress.read_bytes().splitlines()) == expected_packets
                ):
                    break
                time.sleep(0.02)
            else:
                pytest.fail(
                    "Killed-process fixture did not durably emit every expected native packet."
                )
            child.kill()
            child.communicate(timeout=10)
            assert child.returncode != 0
            return SimpleNamespace(returncode=child.returncode)
        finally:
            if child.poll() is None:
                child.kill()
            child.communicate(timeout=10)

    assert evidence.run(capture.root, "offline", capture.args, env=capture.env, launch=launch) == 1
    progress = (capture.path / "progress.jsonl").read_text(encoding="utf-8")
    packets = [json.loads(line) for line in progress.splitlines()]
    expected_events = ["invocation_started", "global_error"] if before_collection else [
        "invocation_started", "collection", "test_end", "global_error",
    ]
    assert [packet["event"] for packet in packets] == expected_events
    assert packets[0]["release_sha"] == BASE
    if not before_collection:
        attempt = evidence._inventory(packets[2], {})[0]
        assert attempt["native_spec_id"] == "native-id"
        assert attempt["results"][0]["status"] == "failed"
    assert "private-test-password" not in progress and "private-legal-body" not in progress
    assert not (capture.path / "completion.json").exists()
    assert not (capture.path / "native-results.json").exists()
    marker = json.loads((capture.path / "exit.json").read_text(encoding="utf-8"))
    assert marker["completed"] is False and marker["execution_exit"] != 0
    assert (capture.path / "discovery.json").is_file()


def test_runtime_skip_reason_and_annotations_are_retained_in_json_and_native_junit(capture):
    test = capture.runtime["suites"][0]["specs"][0]["tests"][0]
    test.update(
        status="skipped",
        expectedStatus="skipped",
        annotations=[
            {
                "type": "skip",
                "description": "Owner consent remains pending "
                "\u00a7 \u0939\u093f\u0902\u0926\u0940",
            }
        ],
    )
    test["results"][0].update(status="skipped", annotations=test["annotations"])
    capture.runtime["stats"].update(expected=0, skipped=1)
    assert capture.run() == 0
    evidence.validate(capture.root, ["offline"], BASE)
    rows = json.loads((capture.path / "results.json").read_text(encoding="utf-8"))["tests"]
    assert rows[0]["annotations"] == rows[0]["results"][0]["annotations"] == test["annotations"]
    junit = ET.parse(capture.path / "results.xml")
    assert len(list(junit.iter("skipped"))) == 1
    assert next(junit.iter("property")).attrib == {
        "name": "skip",
        "value": test["annotations"][0]["description"],
    }


def test_privacy_minimization_removes_raw_detail_and_redacts_annotation_secrets(capture):
    test = capture.runtime["suites"][0]["specs"][0]["tests"][0]
    test["annotations"] = [
        {
            "type": "skip",
            "description": "private-test-password user@test.invalid https://example.invalid/?token=x",
        },
        {"type": "skip", "description": '{"private_attachment": "bytes"}'},
    ]
    assert capture.run() == 0
    archived = "\n".join(p.read_text(encoding="utf-8") for p in capture.path.iterdir())
    for secret in (
        "private-test-password",
        "user@test.invalid",
        "?token",
        "private-auth-state",
        "private raw response",
        "private-bytes",
        "private-error-body",
        "private_attachment",
    ):
        assert secret not in archived
    assert "redacted" in archived


def test_reported_draft_annotation_retains_only_the_exact_reviewed_scalar_schema():
    assert evidence.REPORTED_DRAFT_PROOF == REPORTED_DRAFT_PROOF
    annotation = {
        "type": "caseops-b5-reported-draft", "description": json.dumps(REPORTED_DRAFT_PROOF),
    }
    retained = evidence._annotations([annotation], {})
    assert json.loads(retained[0]["description"]) == REPORTED_DRAFT_PROOF
    assert evidence._annotations(retained, {}) == retained
    assert evidence._annotations([
        {"type": "skip", "description": annotation["description"]}
    ], {})[0]["description"] == "[redacted structured annotation]"


@pytest.mark.parametrize("damage", [
    "missing", "object", "oversized", "duplicate_key", "extra_private", "missing_field",
    "wrong_status", "wrong_matter", "wrong_draft", "wrong_version", "wrong_hash",
    "aggregate_fingerprint",
    "schema_bool", "schema_float", "schema_string", "changed", "changed_int",
    "mutated", "mutations_bool", "mutations_float", "mutations_string",
])
def test_reported_draft_annotation_rejects_wrong_or_private_values_without_echo(damage):
    proof = copy.deepcopy(REPORTED_DRAFT_PROOF)
    if damage == "extra_private":
        proof["body"] = "SYNTHETIC_PRIVATE_LEGAL_BODY"
    elif damage == "missing_field":
        del proof["version_id"]
    elif damage.startswith("wrong_"):
        key = {"wrong_status": "status", "wrong_matter": "matter_id", "wrong_draft": "draft_id",
               "wrong_version": "version_id", "wrong_hash": "body_sha256"}[damage]
        proof[key] = "wrong"
    elif damage.startswith("schema_"):
        proof["schema_version"] = {
            "schema_bool": True, "schema_float": 1.0, "schema_string": "1",
        }[damage]
    elif damage == "aggregate_fingerprint":
        proof["body_sha256"] = "7e83f20a36d662d4b6748542ebf2460daf141f86b9dc3a006baede20d0848504"
    elif damage in {"changed", "changed_int"}:
        proof["unchanged"] = False if damage == "changed" else 1
    elif damage in {"mutated", "mutations_bool", "mutations_float", "mutations_string"}:
        proof["attempted_mutations"] = {
            "mutated": 1, "mutations_bool": False, "mutations_float": 0.0, "mutations_string": "0",
        }[damage]
    description = json.dumps(proof)
    if damage == "missing":
        description = None
    elif damage == "object":
        description = proof
    elif damage == "oversized":
        description = " " * 1025 + description
    elif damage == "duplicate_key":
        description = description[:-1] + ', "schema_version": 1}'
    with pytest.raises(evidence.EvidenceError, match="^invalid_reported_draft_proof$") as error:
        evidence._annotations([
            {"type": "caseops-b5-reported-draft", "description": description},
        ], {})
    assert "SYNTHETIC_PRIVATE_LEGAL_BODY" not in str(error.value)


def test_actual_reporter_and_python_preserve_only_the_reviewed_draft_receipt(capture):
    assert capture.node, "The native reporter bridge requires Node.js."
    shutil.copyfile(ROOT / "scripts/prod_playwright_reporter.cjs", capture.root / evidence.REPORTER)
    capture.path.mkdir(parents=True)
    runtime = copy.deepcopy(capture.runtime)
    runtime["suites"][0]["specs"][0]["tests"][0]["annotations"] = [{
        "type": "caseops-b5-reported-draft", "description": json.dumps(REPORTED_DRAFT_PROOF),
    }]
    script = (
        'const path = require("node:path"); '
        'const Reporter = require("./scripts/prod_playwright_reporter.cjs"); '
        f"const doc = {json.dumps(runtime)}; "
        "const spec = doc.suites[0].specs[0]; const native = spec.tests[0]; "
        'const result = { status: "passed", retry: 0, duration: 1, workerIndex: 0, '
        'parallelIndex: 0, startTime: new Date("2026-10-09T00:00:00Z"), '
        'annotations: [], errors: [], attachments: [{name: "bug001-production-parity", '
        'contentType: "application/json", body: Buffer.from("SYNTHETIC_PRIVATE_LEGAL_BODY")}] }; '
        "const testcase = { ...spec, ...native, results: [result], "
        "parent: { project: () => doc.config.projects[0] }, "
        "location: { file: path.join(doc.config.rootDir, spec.file), "
        "line: spec.line, column: spec.column }, "
        'titlePath: () => ["", "offline", "offline.spec.ts", spec.title], '
        'outcome: () => "expected", ok: () => true }; '
        "const reporter = new Reporter(); reporter.configure(doc.config); "
        "reporter.onBegin(doc.config, {allTests: () => [testcase]}); "
        "reporter.onTestEnd(testcase, result); "
        'Promise.resolve(reporter.onEnd({status: "passed", '
        'startTime: new Date("2026-10-09T00:00:00Z"), duration: 1}))'
        ".catch(() => { process.exitCode = 1; });"
    )
    env = {**os.environ, **capture.env, "CASEOPS_PW_EVIDENCE_INVOCATION": "offline",
           "CASEOPS_PW_EVIDENCE_PHASE": "execution",
           "CASEOPS_PW_EVIDENCE_JSON_FILE": str(capture.path / "native-results.json"),
           "CASEOPS_PW_EVIDENCE_JUNIT_FILE": str(capture.path / "native-results.xml")}
    child = capture.real_run([capture.node, "-e", script], cwd=capture.root, env=env,
                             capture_output=True, text=True, timeout=15, check=False)
    assert child.returncode == 0, child.stderr
    # The real Node reporter emits UTF-8. Windows' legacy default code page
    # otherwise corrupts the title before it is compared with UTF-8 JUnit.
    raw = json.loads((capture.path / "native-results.json").read_text(encoding="utf-8"))
    assert raw["suites"][0]["specs"][0]["title"] == "Unicode § हिंदी"
    native_case = ET.parse(capture.path / "native-results.xml").find("./testsuite/testcase")
    assert native_case is not None and native_case.get("name") == "Unicode § हिंदी"
    normalized = evidence._inventory(raw, capture.env)
    annotation = normalized[0]["annotations"][0]
    assert annotation["type"] == "caseops-b5-reported-draft"
    assert json.loads(annotation["description"]) == REPORTED_DRAFT_PROOF
    evidence._app_native_fields(raw)
    evidence._junit(capture.path / "native-results.xml", capture.path / "results.xml",
                    capture.env, {"tests": normalized, "stats": raw["stats"]})
    for path in capture.path.iterdir():
        text = path.read_text(encoding="utf-8")
        assert "SYNTHETIC_PRIVATE_LEGAL_BODY" not in text and "private-test-password" not in text


@pytest.mark.parametrize("completion", [False, True])
@pytest.mark.parametrize("damage", ["dirty", "git_error", "changed_head"])
def test_checkout_guard_is_bounded_and_rechecks_head_after_the_tracked_diff(
    capture, monkeypatch, completion, damage,
):
    calls = []
    heads = iter([BASE, "f" * 40 if damage == "changed_head" else BASE])

    def run(command, **kwargs):
        calls.append((command, kwargs))
        assert kwargs["timeout"] == 15
        assert "core.fsmonitor=false" in command and f"core.hooksPath={os.devnull}" in command
        if "rev-parse" in command:
            return SimpleNamespace(stdout=next(heads), returncode=0)
        assert command[-6:] == ["diff", "--no-ext-diff", "--no-textconv", "--quiet", BASE, "--"]
        assert kwargs["stdout"] == kwargs["stderr"] == subprocess.DEVNULL
        return SimpleNamespace(returncode={"dirty": 1, "git_error": 128, "changed_head": 0}[damage])

    monkeypatch.setattr(evidence.subprocess, "run", run)
    if damage == "git_error":
        reason = "source_checkout_verification_failed"
    elif damage == "changed_head":
        reason = "checkout_changed_during_execution" if completion else "checkout_sha_mismatch"
    else:
        reason = "tracked_source_changed_during_execution" if completion else "tracked_source_dirty"
    with pytest.raises(evidence.EvidenceError, match="^" + reason + "$"):
        evidence._check_checkout(capture.root, BASE, completion=completion)
    assert len(calls) == (3 if damage == "changed_head" else 2)


@pytest.mark.parametrize("problem", ["discovery", "json", "junit", "progress"])
def test_missing_native_files_never_create_completion(capture, problem):
    capture.missing = problem
    assert capture.run() != 0
    assert not (capture.path / "completion.json").exists()
    marker = json.loads((capture.path / "exit.json").read_text(encoding="utf-8"))
    assert marker["completed"] is False
    with pytest.raises(evidence.EvidenceError):
        evidence.validate(capture.root, ["offline"], BASE)


@pytest.mark.parametrize(
    "problem",
    [
        "empty",
        "duplicate",
        "load-error",
        "executed",
        "bad-config",
        "bad-project",
        "outside",
        "missing-spec",
    ],
)
def test_invalid_discovery_never_launches_execution(capture, problem):
    spec = capture.discovery["suites"][0]["specs"][0]
    if problem == "empty":
        capture.discovery["suites"] = []
    elif problem == "duplicate":
        capture.discovery["suites"].append(copy.deepcopy(capture.discovery["suites"][0]))
    elif problem == "load-error":
        capture.discovery["errors"] = [{"message": "private failure"}]
    elif problem == "executed":
        spec["tests"][0]["results"] = [{"status": "passed"}]
    elif problem == "bad-config":
        capture.discovery["config"]["configFile"] += ".wrong"
    elif problem == "bad-project":
        spec["tests"][0]["projectName"] = "unselected"
    elif problem == "outside":
        capture.discovery["config"]["projects"][0]["testDir"] = str(capture.root.parent)
    else:
        spec["file"] = "missing.spec.ts"
    assert capture.run() != 0
    assert len(capture.calls) == 1
    assert not (capture.path / "completion.json").exists()


@pytest.mark.parametrize(
    "problem",
    [
        "interrupted",
        "full-interrupted",
        "negative-exit",
        "unexecuted",
        "changed-inventory",
        "stats",
        "xml-count",
        "xml-skips",
        "xml-failures",
    ],
)
def test_incomplete_or_disagreeing_runtime_preserves_failed_evidence(capture, problem):
    test = capture.runtime["suites"][0]["specs"][0]["tests"][0]
    if problem == "interrupted":
        test["results"][0]["status"] = "interrupted"
    elif problem == "full-interrupted":
        capture.runtime["status"] = "interrupted"
    elif problem == "negative-exit":
        capture.execution_exit = -9
    elif problem == "unexecuted":
        test["results"] = []
    elif problem == "changed-inventory":
        capture.runtime["suites"][0]["specs"][0]["id"] = "different-native-id"
    elif problem == "stats":
        capture.runtime["stats"]["expected"] = 2
    elif problem == "xml-count":
        capture.junit_count = 0
    elif problem == "xml-skips":
        capture.runtime["stats"].update(expected=0, skipped=1)
    else:
        capture.runtime["stats"].update(expected=0, unexpected=1)
    assert capture.run() != 0
    assert (capture.path / "discovery.json").exists()
    assert not (capture.path / "completion.json").exists()


@pytest.mark.parametrize("native_exit", [0, 1])
def test_failed_native_results_are_complete_but_never_successful(capture, native_exit):
    test = capture.runtime["suites"][0]["specs"][0]["tests"][0]
    test["status"] = "unexpected"
    test["results"][0]["status"] = "failed"
    capture.runtime["stats"].update(expected=0, unexpected=1)
    capture.execution_exit = native_exit
    assert capture.run() != 0
    marker = json.loads((capture.path / "completion.json").read_text(encoding="utf-8"))
    assert marker["completed"] is True
    assert len(list(ET.parse(capture.path / "results.xml").iter("failure"))) == 1
    with pytest.raises(evidence.EvidenceError, match="failed_invocation"):
        evidence.validate(capture.root, ["offline"], BASE)


@pytest.mark.parametrize("problem", ["sha", "missing", "tampered", "binding", "scope"])
def test_required_invocation_receipts_fail_closed(capture, problem):
    assert capture.run() == 0
    required, expected = ["offline"], BASE
    if problem == "sha":
        expected = "a" * 40
    elif problem == "missing":
        required.append("another-required-invocation")
    elif problem == "tampered":
        (capture.path / "results.xml").write_text("changed")
    elif problem == "binding":
        path = capture.path / "exit.json"
        report = json.loads(path.read_text(encoding="utf-8"))
        report["binding"]["project"] = "wrong"
        path.write_text(json.dumps(report))
    else:
        required = []
    with pytest.raises(evidence.EvidenceError):
        evidence.validate(capture.root, required, expected)


def test_duplicate_invocation_cannot_overwrite_failed_or_successful_evidence(capture):
    assert capture.run() == 0
    before = {p.name: p.read_bytes() for p in capture.path.iterdir()}
    with pytest.raises(FileExistsError):
        capture.run()
    assert {p.name: p.read_bytes() for p in capture.path.iterdir()} == before


def _two_cases(capture, outcomes=("expected", "expected")):
    for document in (capture.discovery, capture.runtime):
        spec = document["suites"][0]["specs"][0]
        second = copy.deepcopy(spec)
        second.update(id="native-second", line=9, title="Second identity")
        document["suites"][0]["specs"].append(second)
    for spec, outcome in zip(capture.runtime["suites"][0]["specs"], outcomes, strict=True):
        test = spec["tests"][0]
        test.update(status=outcome, expectedStatus="skipped" if outcome == "skipped" else "passed")
        test["results"][0]["status"] = {
            "expected": "passed",
            "skipped": "skipped",
            "unexpected": "failed",
        }[outcome]
    capture.discovery["stats"]["skipped"] = 2
    for key in ("expected", "skipped", "unexpected", "flaky"):
        capture.runtime["stats"][key] = outcomes.count(key)
    capture.junit_count = 2


@pytest.mark.parametrize(
    "problem",
    [
        "replacement",
        "duplicate",
        "outcome-permutation",
        "failure-permutation",
        "name",
        "title-path",
        "location",
        "project",
        "outcome-tag",
    ],
)
def test_equal_count_junit_identity_or_per_case_outcome_drift_is_incomplete(capture, problem):
    _two_cases(
        capture,
        ("expected", "skipped")
        if problem == "outcome-permutation"
        else ("expected", "unexpected")
        if problem == "failure-permutation"
        else ("expected", "expected"),
    )

    def mutate(xml):
        suites = list(xml)
        first, second = [suite.find("testcase") for suite in suites]
        if problem == "replacement":
            first.set("caseops-id", "different-native-id")
        elif problem == "duplicate":
            xml.remove(suites[1])
            xml.append(copy.deepcopy(suites[0]))
        elif problem == "outcome-permutation":
            second.remove(second.find("skipped"))
            ET.SubElement(first, "skipped")
            first.set("caseops-outcome", "skipped")
            second.set("caseops-outcome", "expected")
            suites[0].set("skipped", "1")
            suites[1].set("skipped", "0")
        elif problem == "failure-permutation":
            failure = second.find("failure")
            second.remove(failure)
            first.append(failure)
            first.set("caseops-outcome", "unexpected")
            second.set("caseops-outcome", "expected")
            suites[0].set("failures", "1")
            suites[1].set("failures", "0")
        elif problem == "name":
            first.set("name", "Wrong human title")
        elif problem == "title-path":
            first.set("caseops-title-path", json.dumps(["offline.spec.ts", "Wrong identity"]))
        elif problem == "location":
            first.set("line", "6")
        elif problem == "project":
            first.set("caseops-project-name", "another")
        else:
            first.set("caseops-outcome", "skipped")

    capture.mutate_xml = mutate
    assert capture.run() != 0
    assert not (capture.path / "completion.json").exists()
    assert (capture.path / "native-results.xml").is_file()
    assert (capture.path / "native-results.json").is_file()


@pytest.mark.parametrize(
    "field",
    [
        "file",
        "line",
        "column",
        "title",
        "suite-title",
        "project",
        "tags",
        "repeatEachIndex",
        "retries",
        "workers",
        "project-timeout",
    ],
)
def test_same_native_id_cannot_hide_execution_metadata_or_configuration_drift(capture, field):
    spec = capture.runtime["suites"][0]["specs"][0]
    test = spec["tests"][0]
    if field == "file":
        (capture.root / "other.spec.ts").touch()
        spec["file"] = "other.spec.ts"
    elif field in {"line", "column"}:
        spec[field] += 1
    elif field == "title":
        spec["title"] = "Different native title"
    elif field == "suite-title":
        capture.runtime["suites"][0]["title"] = "Different suite"
    elif field == "project":
        test["projectName"] = "another"
    elif field == "tags":
        spec["tags"] = ["@different"]
    elif field in {"repeatEachIndex", "retries"}:
        test[field] = 1
    elif field == "workers":
        capture.runtime["config"]["workers"] = 2
    else:
        capture.runtime["config"]["projects"][0]["timeout"] += 1
    assert capture.run() != 0
    assert not (capture.path / "completion.json").exists()


@pytest.mark.parametrize(
    "problem",
    [
        "retry-one",
        "missing-retry",
        "duplicate-attempt",
        "missing-case-retries",
        "project-retries",
        "repeat-each",
        "wrong-outcome",
        "wrong-expected-status",
    ],
)
def test_zero_retry_release_evidence_requires_exact_native_attempt_and_outcome(capture, problem):
    test = capture.runtime["suites"][0]["specs"][0]["tests"][0]
    if problem == "retry-one":
        test["results"][0]["retry"] = 1
    elif problem == "missing-retry":
        del test["results"][0]["retry"]
    elif problem == "duplicate-attempt":
        test["results"].append(copy.deepcopy(test["results"][0]))
    elif problem == "missing-case-retries":
        del test["retries"]
    elif problem == "project-retries":
        capture.runtime["config"]["projects"][0]["retries"] = 1
    elif problem == "repeat-each":
        capture.runtime["config"]["projects"][0]["repeatEach"] = 2
    elif problem == "wrong-outcome":
        test["status"] = "unexpected"
        capture.runtime["stats"].update(expected=0, unexpected=1)
    else:
        test["expectedStatus"] = "failed"
    assert capture.run() != 0
    assert not (capture.path / "completion.json").exists()


@pytest.mark.parametrize(
    "title_path",
    [
        ["offline.spec.ts", "Root title"],
        ["offline.spec.ts", "Outer", "Inner", "Nested title"],
        ["offline.spec.ts", "", "Whitespace\t\r\n \u00a7 \u0939\u093f\u0902\u0926\u0940"],
        ["offline.spec.ts", "Joined \u203a title", "Leaf"],
        ["offline.spec.ts", "Joined", "title \u203a Leaf"],
    ],
)
def test_canonical_title_shapes_and_xml_whitespace_are_preserved_without_normalization(
    capture, title_path
):
    for document in (capture.discovery, capture.runtime):
        spec = document["suites"][0]["specs"][0]
        spec["title"] = title_path[-1]
        node = {"title": title_path[0], "specs": []}
        document["suites"] = [node]
        for title in title_path[1:-1]:
            child = {"title": title, "specs": []}
            node["suites"] = [child]
            node = child
        node["specs"].append(spec)
    assert capture.run() == 0
    evidence.validate(capture.root, ["offline"], BASE)
    row = json.loads((capture.path / "results.json").read_text(encoding="utf-8"))["tests"][0]
    case = next(ET.parse(capture.path / "results.xml").iter("testcase"))
    assert row["title_path"] == title_path
    assert json.loads(case.get("caseops-title-path")) == title_path
    assert case.get("name") == " \u203a ".join(title_path[1:])


def test_junit_order_is_not_identity_and_colliding_display_names_remain_distinct(capture):
    _two_cases(capture)
    for document in (capture.discovery, capture.runtime):
        specs = document["suites"][0]["specs"]
        specs[1]["title"] = specs[0]["title"]
    capture.mutate_xml = lambda xml: xml.append(xml[0]) or xml.remove(xml[0])
    assert capture.run() == 0
    evidence.validate(capture.root, ["offline"], BASE)


def test_legitimate_runtime_expected_failure_skip_and_timeout_changes_are_not_identity_drift(
    capture,
):
    test = capture.runtime["suites"][0]["specs"][0]["tests"][0]
    test.update(expectedStatus="failed", timeout=60000)
    test["results"][0]["status"] = "failed"
    assert capture.run() == 0
    evidence.validate(capture.root, ["offline"], BASE)


@pytest.mark.parametrize("arguments", list(BASE_COMMANDS.values()), ids=list(BASE_COMMANDS))
def test_every_original_config_project_binding_has_exact_json_xml_identity(capture, arguments):
    capture.args[:] = arguments.split()
    options = dict(argument[2:].split("=", 1) for argument in capture.args)
    config = capture.root / options["config"]
    config.write_text("// deterministic original invocation binding\n", encoding="utf-8")
    project = options.get(
        "project",
        {
            "playwright.ip-a0-prod.config.ts": "ip-a0-prod-chromium",
            "playwright.ip-renewal-prod.config.ts": "ip-renewal-prod-chromium",
            "playwright.ip-cost-prod.config.ts": "",
            "playwright.notice-prod.config.ts": "notice-prod-chromium",
        }.get(options["config"], ""),
    )
    for document in (capture.discovery, capture.runtime):
        document["config"].update(configFile=str(config), workers=int(options.get("workers", "1")))
        document["config"]["projects"][0].update(id=project, name=project)
        document["suites"][0]["specs"][0]["tests"][0].update(projectId=project, projectName=project)
    assert capture.run() == 0
    evidence.validate(capture.root, ["offline"], BASE)
    row = json.loads((capture.path / "results.json").read_text(encoding="utf-8"))["tests"][0]
    case = next(ET.parse(capture.path / "results.xml").iter("testcase"))
    assert (
        case.get("caseops-project-id")
        == case.get("caseops-project-name")
        == row["project_id"]
        == project
    )


@pytest.mark.parametrize("status", ["failed", "timedout"])
def test_failed_full_native_status_cannot_be_hidden_by_green_case_or_exit(capture, status):
    capture.runtime["status"] = status
    assert capture.run() != 0
    marker = json.loads((capture.path / "completion.json").read_text(encoding="utf-8"))
    assert marker["completed"] is True
    with pytest.raises(evidence.EvidenceError, match="failed_invocation"):
        evidence.validate(capture.root, ["offline"], BASE)


def test_missing_release_owned_reporter_fails_before_native_execution(capture):
    (capture.root / evidence.REPORTER).unlink()
    assert capture.run() != 0
    assert not capture.calls
    assert not (capture.path / "completion.json").exists()


def test_reviewed_native_network_diagnostics_survive_normalized_runtime_and_hashed_receipts(
    capture,
):
    diagnostic = {
        "status": "retained",
        "name": "sanitized-network-evidence",
        "contentType": "application/json",
        "snapshot": {
            "schemaVersion": 1,
            "drainTimedOut": False,
            "omitted": 0,
            "records": [
                {
                    "route": "matter/attachment",
                    "method": "POST",
                    "startedAt": "2026-10-10T00:00:00.000Z",
                    "finishedAt": "2026-10-10T00:00:00.100Z",
                    "outcome": "response_completed",
                    "status": 503,
                    "requestId": "01234567-89ab-cdef-0123-456789abcdef",
                    "problemType": "database_lock_timeout",
                }
            ],
        },
    }
    capture.runtime["suites"][0]["specs"][0]["tests"][0]["results"][0]["networkEvidence"] = (
        diagnostic
    )
    assert capture.run() == 0
    evidence.validate(capture.root, ["offline"], BASE)
    result = json.loads((capture.path / "results.json").read_text(encoding="utf-8"))
    assert result["tests"][0]["results"][0]["network_evidence"] == diagnostic
    completion = json.loads((capture.path / "completion.json").read_text(encoding="utf-8"))
    assert "native-results.json" in completion["sha256"]


def test_complete_native_reporter_pre_disk_privacy_contracts(tmp_path, record_property):
    node = shutil.which("node")
    assert node, "The standard release evidence contracts require Node.js."
    result = subprocess.run(
        [
            node,
            "--test",
            "--test-reporter=tap",
            str(ROOT / "scripts/prod_playwright_reporter.test.cjs"),
        ],
        cwd=ROOT,
        capture_output=True,
        encoding="utf-8",
        check=False,
    )
    path = tmp_path / "native-reporter.tap"
    path.write_text(result.stdout + result.stderr, encoding="utf-8")
    record_property("native_reporter_inventory", str(path))
    assert result.returncode == 0, result.stdout + result.stderr
    counts = {name: int(count) for name, count in re.findall(
        r"^# (tests|pass|fail|skipped|cancelled|todo) (\d+)$", result.stdout, re.MULTILINE
    )}
    assert counts.keys() == {"tests", "pass", "fail", "skipped", "cancelled", "todo"}
    assert counts["tests"] == 43 and counts["pass"] == counts["tests"]
    assert all(counts[key] == 0 for key in ("fail", "skipped", "cancelled", "todo"))
    native_ids = [int(value) for value in re.findall(r"^ok (\d+) - ", result.stdout, re.MULTILINE)]
    assert native_ids == list(range(1, counts["tests"] + 1))
    assert f"1..{counts['tests']}" in result.stdout.splitlines()
    record_property("native_reporter_test_count", str(counts["tests"]))


def test_bug015_operational_fixture_read_contracts(tmp_path, record_property):
    node = shutil.which("node")
    assert node, "The standard release evidence contracts require Node.js."
    # This offline unit owns no network adapter and needs no trust preload or
    # product credentials. Explicit lookup retains Windows' SystemRoot casing.
    environment = {
        name: os.environ[name]
        for name in ("SystemRoot", "WINDIR", "PATH", "TEMP", "TMP")
        if name in os.environ
    }
    stdout_path = tmp_path / "bug015-operational-fixture.stdout"
    stderr_path = tmp_path / "bug015-operational-fixture.stderr"
    with stdout_path.open("xb", buffering=0) as stdout_stream, stderr_path.open(
        "xb", buffering=0,
    ) as stderr_stream:
        # Publish raw stream paths before construction, including timeout/error
        # paths. Direct files survive TimeoutExpired without decoding or retry.
        record_property("operational_fixture_stdout", str(stdout_path))
        record_property("operational_fixture_stderr", str(stderr_path))
        record_property("operational_fixture_test_count", "34")
        result = subprocess.run(
            [
                node,
                "--experimental-strip-types",
                "--test",
                "--test-reporter=tap",
                str(ROOT / "scripts/tests/operational-matter-fixture.test.mjs"),
            ],
            cwd=ROOT,
            env=environment,
            stdout=stdout_stream,
            stderr=stderr_stream,
            check=False,
            timeout=30,
        )
    stdout = stdout_path.read_bytes().decode("utf-8", errors="replace")
    stderr = stderr_path.read_bytes().decode("utf-8", errors="replace")
    # Preserve native stderr diagnostics; the exit status determines success.
    assert result.returncode == 0, stdout + stderr
    counts = dict(re.findall(
        r"^# (tests|pass|fail|cancelled|skipped|todo) (\d+)$",
        stdout,
        re.MULTILINE,
    ))
    assert counts == {
        "tests": "34",
        "pass": "34",
        "fail": "0",
        "cancelled": "0",
        "skipped": "0",
        "todo": "0",
    }


@pytest.mark.parametrize("mode", ["timeout", "constructor", "nonzero", "pass"])
def test_bug015_launcher_retains_raw_streams_and_original_failure(
    tmp_path, monkeypatch, mode,
):
    stdout_path = tmp_path / "bug015-operational-fixture.stdout"
    stderr_path = tmp_path / "bug015-operational-fixture.stderr"
    properties = {}
    calls = []
    timeout = subprocess.TimeoutExpired(["offline-node"], 30)
    constructor_error = OSError("offline constructor refusal")
    summary = (
        b"# tests 34\n# pass 34\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n"
    )
    partial_stdout = b"partial stdout\xff\n"
    partial_stderr = b"partial stderr\xfe\n"

    def run(arguments, **options):
        calls.append((arguments, options))
        assert stdout_path.is_file() and stderr_path.is_file()
        assert stdout_path.read_bytes() == stderr_path.read_bytes() == b""
        assert properties == {
            "operational_fixture_stdout": str(stdout_path),
            "operational_fixture_stderr": str(stderr_path),
            "operational_fixture_test_count": "34",
        }
        assert options["timeout"] == 30 and options["check"] is False
        assert "capture_output" not in options and "encoding" not in options
        assert "NODE_OPTIONS" not in options["env"]
        assert Path(options["stdout"].name) == stdout_path
        assert Path(options["stderr"].name) == stderr_path
        if mode == "constructor":
            raise constructor_error
        options["stdout"].write(partial_stdout if mode == "timeout" else summary)
        options["stderr"].write(partial_stderr if mode == "timeout" else b"native diagnostic\n")
        if mode == "timeout":
            raise timeout
        return subprocess.CompletedProcess(arguments, 17 if mode == "nonzero" else 0)

    monkeypatch.setattr(shutil, "which", lambda name: "offline-node")
    monkeypatch.setattr(subprocess, "run", run)
    if mode == "timeout":
        with pytest.raises(subprocess.TimeoutExpired) as failure:
            test_bug015_operational_fixture_read_contracts(tmp_path, properties.__setitem__)
        assert failure.value is timeout
    elif mode == "constructor":
        with pytest.raises(OSError) as failure:
            test_bug015_operational_fixture_read_contracts(tmp_path, properties.__setitem__)
        assert failure.value is constructor_error
    elif mode == "nonzero":
        with pytest.raises(AssertionError, match="native diagnostic"):
            test_bug015_operational_fixture_read_contracts(tmp_path, properties.__setitem__)
    else:
        test_bug015_operational_fixture_read_contracts(tmp_path, properties.__setitem__)
    assert len(calls) == 1
    if mode == "timeout":
        assert stdout_path.read_bytes() == partial_stdout
        assert stderr_path.read_bytes() == partial_stderr
    elif mode == "constructor":
        assert stdout_path.read_bytes() == stderr_path.read_bytes() == b""
    else:
        assert stdout_path.read_bytes() == summary
        assert stderr_path.read_bytes() == b"native diagnostic\n"
    assert calls[0][1]["stdout"].closed and calls[0][1]["stderr"].closed


@pytest.mark.parametrize("argument", ["--grep=hidden", "--workers=8", "--config=../outside.ts"])
def test_unreviewed_or_duplicate_invocation_arguments_fail_before_execution(capture, argument):
    capture.args.append(argument)
    with pytest.raises(evidence.EvidenceError):
        capture.run()
    assert not capture.calls


def test_new_native_capture_cli_parses_invocation_and_original_options(capture, monkeypatch):
    monkeypatch.setattr(evidence, "ROOT", capture.root)
    monkeypatch.setenv("CASEOPS_EXPECTED_RELEASE_SHA", BASE)
    seen = []
    monkeypatch.setattr(
        evidence, "run", lambda root, invocation, args: seen.append((root, invocation, args)) or 0
    )
    monkeypatch.setattr(
        evidence.sys, "argv", ["capture", "run", "--invocation", "offline", "--", *capture.args]
    )
    assert evidence.main() == 0
    assert seen == [(capture.root, "offline", capture.args)]


NOV15_REVIEWED_CASES = (
    ("app-chromium", "drafting-formats20261115.spec.ts",
     "Draft formats 2026-11-15 desktop: guided deed choice, version history and exact downloads"),
    ("app-mobile", "drafting-formats20261115.spec.ts",
     "Draft formats 2026-11-15 [mobile] phone: "
     "guided deed choice, version history and exact downloads"),
)


def _nov15_fixture_rows():
    return [{"id": f"nov15-{ordinal}:{project}:0", "native_spec_id": f"nov15-{ordinal}",
             "file": file, "title_path": [file, title], "project_id": project,
             "project_name": project, "expected_status": "passed", "status": "expected",
             "retries": 0, "repeat_each_index": 0,
             "results": [{"status": "passed", "retry": 0}]}
            for ordinal, (project, file, title) in enumerate(NOV15_REVIEWED_CASES)]


def test_nov15_requires_both_independent_literal_format_identities():
    assert evidence.NOV15_APP_CASES == NOV15_REVIEWED_CASES
    assert evidence.APP_PROJECT_COUNTS == {"app-chromium": 950, "app-mobile": 98}
    assert len(evidence._nov15_rows(_nov15_fixture_rows(), execution=True)) == 2


@pytest.mark.parametrize("ordinal", [0, 1])
@pytest.mark.parametrize("damage", [
    "title", "file", "missing", "duplicate", "project", "retry", "repeat", "expected_skip",
    "skipped", "failed", "no_result", "second_attempt",
])
def test_nov15_each_format_identity_requires_one_exact_passing_attempt(ordinal, damage):
    rows = _nov15_fixture_rows()
    row = rows[ordinal]
    if damage == "title":
        row["title_path"][-1] += " changed"
    elif damage == "file":
        row["file"] = "other.spec.ts"
    elif damage == "missing":
        rows.pop(ordinal)
    elif damage == "duplicate":
        rows.append(copy.deepcopy(row))
    elif damage == "project":
        row["project_id"] = row["project_name"] = "other-project"
    elif damage == "retry":
        row["retries"] = 1
    elif damage == "repeat":
        row["repeat_each_index"] = 1
    elif damage == "expected_skip":
        row["expected_status"] = "skipped"
    elif damage in {"skipped", "failed"}:
        row["results"][0]["status"] = damage
    elif damage == "no_result":
        row["results"] = []
    else:
        row["results"].append({"status": "passed", "retry": 1})
    with pytest.raises(evidence.EvidenceError, match="nov15_required_case"):
        evidence._nov15_rows(rows, execution=True)


def test_nov15_local_format_mutation_is_refused_from_production_inventory():
    canonical = {"tests": _tester_canonical_rows()}
    canonical["tests"][0]["file"] = "drafting-formats20261115.spec.ts"
    with pytest.raises(evidence.EvidenceError, match="local_draft_quality_in_production_inventory"):
        evidence._tester_inventory(canonical)


NOV14_REVIEWED_CASES = (
    ("app-chromium", "ram-2026-11-14-prod.spec.ts",
     "IP India content and form references /app/ip/registry desktop"),
    ("app-chromium", "ram-2026-11-14-prod.spec.ts",
     "IP India content and form references /app/ip/patents desktop"),
    ("app-chromium", "draft-quality20261114.spec.ts",
     "Draft quality 2026-11-14 desktop: generated findings survive correction and reload"),
    ("app-mobile", "ram-2026-11-14-prod.spec.ts",
     "[mobile] IP India content and form references /app/ip/registry phone"),
    ("app-mobile", "ram-2026-11-14-prod.spec.ts",
     "[mobile] IP India content and form references /app/ip/patents phone"),
    ("app-mobile", "draft-quality20261114.spec.ts",
     "Draft quality 2026-11-14 [mobile] phone: generated findings survive correction and reload"),
)


def _nov14_fixture_rows(production=False):
    rows = []
    for ordinal, (project, file, title) in enumerate(NOV14_REVIEWED_CASES):
        if production and file == "draft-quality20261114.spec.ts":
            continue
        owner = "test-legal-write-prod-chromium" if production else project
        rows.append({"id": f"nov14-{ordinal}:{owner}:0", "native_spec_id": f"nov14-{ordinal}",
                     "file": file, "title_path": [file, title], "project_id": owner,
                     "project_name": owner, "expected_status": "passed", "status": "expected",
                     "retries": 0, "repeat_each_index": 0,
                     "results": [{"status": "passed", "retry": 0}]})
    return rows


@pytest.mark.parametrize("production", [False, True])
def test_nov14_requires_independent_six_app_or_four_reference_only_prod_identities(production):
    assert tuple(evidence.NOV14_APP_CASES) == NOV14_REVIEWED_CASES
    rows = _nov14_fixture_rows(production)
    assert len(evidence._nov14_rows(rows, production=production, execution=True)) == (
        4 if production else 6
    )


@pytest.mark.parametrize("ordinal", range(6))
@pytest.mark.parametrize("damage", [
    "title", "file", "missing", "duplicate", "project", "retry", "repeat", "expected_skip",
    "skipped", "failed", "no_result", "second_attempt",
])
def test_nov14_each_reviewed_identity_rejects_replacement_or_nonpassing_execution(ordinal, damage):
    rows = _nov14_fixture_rows()
    row = rows[ordinal]
    if damage == "title":
        row["title_path"][-1] += " changed"
    elif damage == "file":
        row["file"] = "other.spec.ts"
    elif damage == "missing":
        rows.pop(ordinal)
    elif damage == "duplicate":
        rows.append(copy.deepcopy(row))
    elif damage == "project":
        row["project_name"] = row["project_id"] = "other-project"
    elif damage == "retry":
        row["retries"] = 1
    elif damage == "repeat":
        row["repeat_each_index"] = 1
    elif damage == "expected_skip":
        row["expected_status"] = "skipped"
    elif damage in {"skipped", "failed"}:
        row["results"][0]["status"] = damage
    elif damage == "no_result":
        row["results"] = []
    else:
        row["results"].append({"status": "passed", "retry": 1})
    with pytest.raises(evidence.EvidenceError, match="nov14_required_case"):
        evidence._nov14_rows(rows, execution=True)


def test_nov14_local_generation_can_never_enter_production_even_with_same_counts():
    canonical = {"tests": _tester_canonical_rows()}
    canonical["tests"][0]["file"] = "draft-quality20261114.spec.ts"
    with pytest.raises(evidence.EvidenceError, match="local_draft_quality_in_production_inventory"):
        evidence._tester_inventory(canonical)


def test_nov14_reference_runtime_cannot_be_a_successful_skipped_tester_case():
    rows = _nov14_fixture_rows(production=True)
    for row in rows:
        skipped = copy.deepcopy(rows)
        skipped[rows.index(row)]["results"][0]["status"] = "skipped"
        with pytest.raises(evidence.EvidenceError, match="nov14_required_case_not_passed"):
            evidence._nov14_rows(skipped, production=True, execution=True)


def _tester_canonical_rows():
    rows = []
    partitions = {
        "tester": {"ordinary-prod.spec.ts": 97},
        "tester-catalog": {evidence.TESTER_CATALOG_FILE: 18},
        "tester-index": evidence.INDEX_FILES,
        "test-legal-write-oct13-a": evidence.OCT13_FILES,
    }
    for invocation, files in partitions.items():
        for file, count in files.items():
            for index in range(count):
                native_id = f"{file}-{index}"
                project = evidence.TESTER_PARTITIONS[invocation]
                rows.append({
                    "id": f"{native_id}:{project}:0", "native_spec_id": native_id,
                    "file": file, "line": index + 1, "column": 1, "tags": [],
                    "title_path": [file, (
                        "NOTES22 newest three of four saved notes persist after reload at 1280px "
                        "and 393px" if file == "ram-2026-10-22-prod.spec.ts"
                        else f"case {index} with literal::parameter"
                    )],
                    "project_id": project, "project_name": project, "retries": 0,
                    "repeat_each_index": 0, "timeout": 120000, "status": "expected",
                    "expected_status": "passed",
                    "results": [{"status": "passed", "retry": 0}],
                })
    for ordinal, (_width, file, title) in enumerate(NOV14_REVIEWED_CASES):
        if file != "ram-2026-11-14-prod.spec.ts":
            continue
        row = copy.deepcopy(rows[0])
        row.update(id=f"nov14-{ordinal}:test-legal-write-prod-chromium:0",
                   project_id="test-legal-write-prod-chromium",
                   project_name="test-legal-write-prod-chromium",
                   native_spec_id=f"nov14-{ordinal}", file=file,
                   title_path=[file, title], line=ordinal + 1)
        rows.append(row)
    return rows


def test_reviewed_tester_inventory_includes_all_breakpoint_and_guard_cases():
    assert evidence.TESTER_PARTITION_COUNTS == {
        "tester": 97, "tester-catalog": 18,
        "tester-index": 6, "test-legal-write-oct13-a": 40, "test-legal-write-oct13-b": 15,
    }
    assert evidence.OCT13_FILES == {
        "ram-2026-10-13-hearings.spec.ts": 2,
        "ram-2026-10-13-ip-portfolio.spec.ts": 4,
        "ram-2026-10-15-ip-controls.spec.ts": 34,
        "ram-2026-10-15-ip-renewal-tracker.spec.ts": 2,
        "ram-2026-10-17-calendar-readiness.spec.ts": 2,
        "ram-2026-10-17-ip-reminders.spec.ts": 4,
        "ram-2026-10-17-ip-tracker.spec.ts": 2,
        "ram-2026-10-22-prod.spec.ts": 1,
    }
    assert len(evidence._tester_inventory({"tests": _tester_canonical_rows()})) == 176


def test_tester_budget_split_keeps_original_project_and_complete_case_counts():
    assert evidence.TESTER_PARTITION_COUNTS == {
        "tester": 97, "tester-catalog": 18,
        "tester-index": 6, "test-legal-write-oct13-a": 40, "test-legal-write-oct13-b": 15,
    }
    assert evidence.TESTER_PARTITIONS["tester-catalog"] == "tester-prod-chromium"


@pytest.mark.parametrize("execution", [False, True])
@pytest.mark.parametrize("damage", [
    None, "missing", "duplicate", "wrong_title", "wrong_project", "row_retries",
    "repeat", "expected_skip", "expected_failure", "wrong_config", "wrong_binding",
    "parallel_workers", "missing_retry_flag", "boolean_workers",
])
def test_notes22_requires_the_exact_positive_case_in_the_authorized_write_role(execution, damage):
    invocation = "test-legal-write-oct13-b"
    project = "test-legal-write-prod-chromium"
    binding = {
        "invocation": invocation, "config": "playwright.prod-ram.config.ts", "project": project,
        "arguments": ["--config=playwright.prod-ram.config.ts", f"--project={project}",
                      "--workers=1", "--retries=0"],
    }
    document = {
        "configuration": {"workers": 1}, "report_status": "passed", "global_error_count": 0,
        "tests": copy.deepcopy(evidence._tester_selected_rows(
            {"tests": _tester_canonical_rows()}, invocation,
        )),
    }
    row = next(item for item in document["tests"] if item["file"] == "ram-2026-10-22-prod.spec.ts")
    if damage == "missing":
        document["tests"].remove(row)
    elif damage == "duplicate":
        document["tests"].append(copy.deepcopy(row))
    elif damage == "wrong_title":
        row["title_path"][-1] += " substituted"
    elif damage == "wrong_project":
        row["project_id"] = row["project_name"] = "tester-prod-chromium"
    elif damage == "row_retries":
        row["retries"] = 1
    elif damage == "repeat":
        row["repeat_each_index"] = 1
    elif damage in {"expected_skip", "expected_failure"}:
        row["expected_status"] = "skipped" if damage == "expected_skip" else "failed"
    elif damage == "wrong_config":
        binding["config"] = "playwright.offline.config.ts"
    elif damage == "wrong_binding":
        binding["project"] = "tester-prod-chromium"
    elif damage == "parallel_workers":
        document["configuration"]["workers"] = 2
    elif damage == "boolean_workers":
        document["configuration"]["workers"] = True
    elif damage == "missing_retry_flag":
        binding["arguments"].remove("--retries=0")
    if damage:
        with pytest.raises(evidence.EvidenceError, match="notes22"):
            evidence._check_notes22_evidence(binding, document, execution=execution)
    else:
        evidence._check_notes22_evidence(binding, document, execution=execution)


@pytest.mark.parametrize("damage", [
    "skipped", "failed", "retry", "missing_result", "duplicate_result", "global_error",
    "interrupted_report",
])
def test_notes22_runtime_evidence_cannot_certify_a_skip_or_an_incomplete_attempt(damage):
    project = "test-legal-write-prod-chromium"
    binding = {
        "invocation": "test-legal-write-oct13-b", "config": "playwright.prod-ram.config.ts",
        "project": project, "arguments": ["--config=playwright.prod-ram.config.ts",
                                           f"--project={project}", "--workers=1", "--retries=0"],
    }
    row = copy.deepcopy(next(item for item in _tester_canonical_rows()
                             if item["file"] == "ram-2026-10-22-prod.spec.ts"))
    document = {"configuration": {"workers": 1}, "tests": [row],
                "report_status": "passed", "global_error_count": 0}
    if damage in {"skipped", "failed"}:
        row["status"] = "skipped" if damage == "skipped" else "unexpected"
        row["results"][0]["status"] = damage
    elif damage == "retry":
        row["results"][0]["retry"] = 1
    elif damage == "missing_result":
        row["results"] = []
    elif damage == "duplicate_result":
        row["results"].append(copy.deepcopy(row["results"][0]))
    elif damage == "global_error":
        document["global_error_count"] = 1
    else:
        document["report_status"] = "interrupted"
    with pytest.raises(evidence.EvidenceError, match="mandatory_notes22_case_not_passed"):
        evidence._check_notes22_evidence(binding, document, execution=True)


def test_tester_partition_selection_preserves_complete_ordered_literal_identities():
    canonical = {"tests": _tester_canonical_rows()}
    for invocation, project in evidence.TESTER_PARTITIONS.items():
        binding = {
            "config": "playwright.prod-ram.config.ts", "invocation": invocation,
            "project": project, "arguments": ["--workers=1", "--retries=0"],
        }
        selected = {"tests": evidence._tester_selected_rows(canonical, invocation)}
        evidence._check_tester_selection(binding, selected, canonical)


@pytest.mark.parametrize("invocation", ["tester", "tester-catalog"])
def test_tester_file_filters_preserve_whole_catalog_and_do_not_accept_lookalikes(invocation):
    binding = {
        "config": "playwright.prod-ram.config.ts", "invocation": invocation,
        "project": "tester-prod-chromium", "arguments": ["--workers=1", "--retries=0"],
    }
    filters = evidence._tester_file_filters(binding)
    assert len(filters) == 1
    for path in (
        "tests/e2e/ram-2026-09-05-bugs.spec.ts",
        "C:\\repo\\tests\\e2e\\ram-2026-09-05-bugs.spec.ts",
        "ram-2026-09-05-bugs.spec.ts",
        "tests/e2e/ram-2026-09-05-bugsXspecYts",
        "tests/e2e/prefix-ram-2026-09-05-bugs.spec.ts",
        "tests/e2e/ram-2026-09-05-bugs.spec.ts/other.spec.ts",
        "tests/e2e/ordinary-prod.spec.ts",
    ):
        expected = path.replace("\\", "/").split("/")[-1] == evidence.TESTER_CATALOG_FILE
        assert bool(re.search(filters[0], path)) == (expected == (invocation == "tester-catalog"))


@pytest.mark.parametrize("invocation", ["tester", "tester-catalog"])
@pytest.mark.parametrize("damage", ["missing", "extra", "foreign", "reordered", "metadata"])
def test_core_and_catalog_selection_reject_incomplete_or_overlapping_inventory(invocation, damage):
    canonical = {"tests": _tester_canonical_rows()}
    selected = copy.deepcopy(evidence._tester_selected_rows(canonical, invocation))
    other = evidence._tester_selected_rows(
        canonical, "tester-catalog" if invocation == "tester" else "tester",
    )[0]
    if damage == "missing":
        selected.pop()
    elif damage == "extra":
        selected.append(other)
    elif damage == "foreign":
        selected[-1] = other
    elif damage == "reordered":
        selected.reverse()
    else:
        selected[0]["title_path"][-1] += " changed"
    with pytest.raises(evidence.EvidenceError, match="tester_partition_selection_mismatch"):
        evidence._check_tester_selection({
            "config": "playwright.prod-ram.config.ts", "invocation": invocation,
            "project": "tester-prod-chromium", "arguments": ["--workers=1", "--retries=0"],
        }, {"tests": selected}, canonical)


def test_catalog_cannot_be_replaced_behind_unchanged_canonical_total():
    rows = _tester_canonical_rows()
    for row in rows:
        if row["file"] == evidence.TESTER_CATALOG_FILE:
            row["file"] = "replacement-prod.spec.ts"
    with pytest.raises(evidence.EvidenceError, match="mandatory_tester_catalog_inventory_mismatch"):
        evidence._tester_inventory({"tests": rows})


@pytest.mark.parametrize("file", [
    "ram-2026-10-15-ip-controls.spec.ts",
    "ram-2026-10-15-ip-renewal-tracker.spec.ts",
    "ram-2026-10-17-calendar-readiness.spec.ts",
    "ram-2026-10-17-ip-reminders.spec.ts",
    "ram-2026-10-17-ip-tracker.spec.ts",
])
def test_oct15_ip_file_cannot_disappear_behind_unchanged_partition_total(file):
    rows = _tester_canonical_rows()
    removed = next(row for row in rows if row["file"] == file)
    rows.remove(removed)
    replacement = copy.deepcopy(
        next(row for row in rows if row["file"] == "ram-2026-10-13-hearings.spec.ts")
    )
    replacement["id"] += "-substitute"
    replacement["native_spec_id"] += "-substitute"
    replacement["title_path"][-1] += " substitute"
    rows.append(replacement)
    project = evidence.OCT13_PROJECT
    reporting = [row for row in rows if row["project_name"] == project]
    assert len(reporting) == 55
    assert sum(row["file"] != "ram-2026-11-14-prod.spec.ts" for row in reporting) == 51
    assert sum(row["file"] == "ram-2026-11-14-prod.spec.ts" for row in reporting) == 4
    with pytest.raises(
        evidence.EvidenceError, match="mandatory_tester_partition_inventory_mismatch"
    ):
        evidence._tester_inventory({"tests": rows})


@pytest.mark.parametrize("damage", [
    "omitted", "extra", "duplicate", "semantic_duplicate", "rerouted",
])
def test_matching_truncated_or_changed_core_inventories_cannot_certify(damage):
    rows = _tester_canonical_rows()
    if damage == "omitted":
        rows.pop(0)
    elif damage == "extra":
        extra = copy.deepcopy(rows[0])
        extra["id"] += "-unreviewed"
        extra["native_spec_id"] += "-unreviewed"
        rows.append(extra)
    elif damage == "duplicate":
        rows.append(copy.deepcopy(rows[0]))
    elif damage == "semantic_duplicate":
        replacement = copy.deepcopy(rows[0])
        replacement.update(id=rows[1]["id"], native_spec_id=rows[1]["native_spec_id"])
        rows[1] = replacement
    else:
        rows[0]["project_id"] = rows[0]["project_name"] = evidence.TESTER_PARTITIONS[
            "tester-index"
        ]
    project = evidence.TESTER_PARTITIONS["tester"]
    selected = {"tests": [row for row in rows if row["project_name"] == project]}
    with pytest.raises(evidence.EvidenceError):
        evidence._check_tester_selection({
            "config": "playwright.prod-ram.config.ts", "invocation": "tester",
            "project": project, "arguments": ["--workers=1", "--retries=0"],
        }, selected, {"tests": rows})


@pytest.mark.parametrize("invocation", list(evidence.TESTER_PARTITIONS))
@pytest.mark.parametrize("damage", [None, "missing_case", "missing_report", "executed_discovery"])
def test_native_tester_capture_retains_unfiltered_inventory_before_execution(
    capture, invocation, damage,
):
    state = capture
    config = state.root / "playwright.prod-ram.config.ts"
    config.write_text("// offline partition contract\n", encoding="utf-8")
    project = evidence.TESTER_PARTITIONS[invocation]
    rows = _tester_canonical_rows()
    template = copy.deepcopy(state.discovery)
    template["config"]["configFile"] = str(config)
    template["config"]["projects"] = [
        {**template["config"]["projects"][0], "id": name, "name": name}
        for name in dict.fromkeys(evidence.TESTER_PARTITIONS.values())
    ]

    def document(selected, runtime=False):
        doc = copy.deepcopy(template)
        doc["suites"] = []
        for row in selected:
            (state.root / row["file"]).touch(exist_ok=True)
            spec = copy.deepcopy(state.discovery["suites"][0]["specs"][0])
            spec.update(id=row["native_spec_id"], file=row["file"], line=row["line"],
                        title=row["title_path"][-1])
            test = copy.deepcopy((state.runtime if runtime else state.discovery)[
                "suites"][0]["specs"][0]["tests"][0])
            test.update(projectId=row["project_id"], projectName=row["project_name"])
            spec["tests"] = [test]
            doc["suites"].append({"title": row["file"], "specs": [spec]})
        doc["stats"].update(expected=len(selected) if runtime else 0,
                            skipped=0 if runtime else len(selected))
        return doc

    selected = evidence._tester_selected_rows({"tests": rows}, invocation)
    state.discovery = document(selected)
    state.runtime = document(selected, runtime=True)
    state.junit_count = len(selected)
    state.path = state.root / evidence.EVIDENCE / invocation
    args = [f"--config={config.name}", f"--project={project}", *state.args[2:]]
    base_launch = state.launch

    def launch(command, **kwargs):
        canonical = kwargs["env"]["CASEOPS_PW_EVIDENCE_INVOCATION"].endswith("-canonical")
        saved = state.discovery
        if canonical:
            assert "--list" in command and not any(arg.startswith("--project=") for arg in command)
            assert not any(arg in command for arg in evidence._tester_file_filters({
                "config": config.name, "invocation": invocation, "project": project,
                "arguments": args,
            }))
            state.discovery = document(rows[:-1] if damage == "missing_case" else rows)
            if damage == "executed_discovery":
                state.discovery["suites"][0]["specs"][0]["tests"][0]["results"] = [
                    {"status": "passed", "retry": 0}
                ]
        try:
            result = base_launch(command, **kwargs)
        finally:
            state.discovery = saved
        path = Path(kwargs["env"]["CASEOPS_PW_EVIDENCE_JSON_FILE"])
        doc = json.loads(path.read_text(encoding="utf-8"))
        doc["invocation"] = kwargs["env"]["CASEOPS_PW_EVIDENCE_INVOCATION"]
        path.write_text(json.dumps(doc), encoding="utf-8")
        if canonical and damage == "missing_report":
            path.unlink()
        if "--list" not in command:
            progress = state.path / "progress.jsonl"
            packets = [
                json.loads(line) for line in progress.read_text(encoding="utf-8").splitlines()
            ]
            for packet in packets:
                if "invocation" in packet:
                    packet["invocation"] = invocation
            progress.write_text("".join(json.dumps(packet) + "\n" for packet in packets))
        return result

    code = evidence.run(state.root, invocation, args, env=state.env, launch=launch)
    execution = [command for command, _ in state.calls if "--list" not in command]
    if damage:
        assert code == 1 and execution == []
        assert not (state.path / "completion.json").exists()
        assert (state.path / "exit.json").is_file()
    else:
        assert code == 0 and len(execution) == 1
        filters = evidence._tester_file_filters({
            "config": config.name, "invocation": invocation, "project": project,
            "arguments": args,
        })
        assert all(value in execution[0] for value in filters)
        selected_calls = [command for command, kw in state.calls
                          if not kw["env"]["CASEOPS_PW_EVIDENCE_INVOCATION"].endswith("-canonical")]
        assert all(all(value in command for value in filters) for command in selected_calls)
        receipt = json.loads((state.path / "invocation.json").read_text(encoding="utf-8"))
        assert receipt["source_owned_file_filters"] == filters
        evidence.validate(state.root, [invocation], BASE)
        completion = json.loads((state.path / "completion.json").read_text(encoding="utf-8"))
        assert set(completion["sha256"]) == evidence.REPORT_FILES | evidence.TESTER_CANONICAL_FILES
        assert not (state.root / evidence.EVIDENCE / f"{invocation}-canonical").exists()


@pytest.mark.parametrize("damage", [
    "missing_core", "missing_index", "missing_oct13", "duplicate_id", "extra_index",
    "wrong_index_file", "core_index_overlap", "core_oct13_overlap",
])
def test_tester_canonical_inventory_rejects_dropped_or_overlapping_cases(damage):
    rows = _tester_canonical_rows()
    if damage == "missing_core":
        rows = rows[1:]
    elif damage in {"missing_index", "missing_oct13"}:
        project = evidence.TESTER_PARTITIONS[
            "tester-index" if damage == "missing_index" else "test-legal-write-oct13-a"
        ]
        rows.remove(next(row for row in rows if row["project_name"] == project))
    elif damage in {"duplicate_id", "extra_index"}:
        row = copy.deepcopy(next(
            row for row in rows if row["project_name"] == evidence.TESTER_PARTITIONS["tester-index"]
        ))
        if damage == "extra_index":
            row["id"] += "-extra"
        rows.append(row)
    elif damage == "wrong_index_file":
        next(row for row in rows if row["project_name"] == evidence.TESTER_PARTITIONS[
            "tester-index"
        ])["file"] = "not-the-owned-spec.ts"
    else:
        rows[0]["file"] = next(iter(
            evidence.INDEX_FILES if damage == "core_index_overlap" else evidence.OCT13_FILES
        ))
    with pytest.raises(evidence.EvidenceError):
        evidence._tester_inventory({"tests": rows})


@pytest.mark.parametrize("damage", ["missing", "reordered", "foreign", "same_id_changed_metadata"])
def test_tester_selection_rejects_noncanonical_subset(damage):
    rows = _tester_canonical_rows()
    project = evidence.TESTER_PARTITIONS["tester-index"]
    selected = copy.deepcopy([row for row in rows if row["project_name"] == project])
    if damage == "missing":
        selected.pop()
    elif damage == "reordered":
        selected.reverse()
    elif damage == "foreign":
        selected[-1] = rows[0]
    else:
        selected[0]["title_path"][-1] = "different identity despite copied native ID"
    with pytest.raises(evidence.EvidenceError, match="tester_partition_selection_mismatch"):
        evidence._check_tester_selection({
            "config": "playwright.prod-ram.config.ts", "invocation": "tester-index",
            "project": project, "arguments": ["--workers=1", "--retries=0"],
        }, {"tests": selected}, {"tests": rows})


@pytest.fixture
def verified_tester_union(tmp_path, monkeypatch):
    """Unit control after envelope validation; not a real browser execution."""
    config = tmp_path / "playwright.prod-ram.config.ts"
    config.write_text("// source-bound offline config\n", encoding="utf-8")
    rows = _tester_canonical_rows()
    checked = []
    monkeypatch.setattr(evidence, "validate", lambda *args: checked.append(args))
    directories = {}
    for invocation, project in evidence.TESTER_PARTITIONS.items():
        directory = tmp_path / evidence.EVIDENCE / invocation
        directory.mkdir(parents=True)
        binding = {
            "config": config.name, "config_sha256": evidence._hash(config),
            "invocation": invocation, "project": project,
            "arguments": ["--workers=1", "--retries=0"],
        }
        (directory / "results.json").write_text(json.dumps({
            "binding": binding,
            "tests": evidence._tester_selected_rows({"tests": rows}, invocation),
        }), encoding="utf-8")
        (directory / "canonical-discovery.json").write_text(
            json.dumps({"tests": rows}), encoding="utf-8"
        )
        directories[invocation] = directory
    return SimpleNamespace(root=tmp_path, directories=directories, checked=checked, config=config)


def test_verified_tester_union_requires_all_four_envelopes_before_certification(
    verified_tester_union,
):
    # Historical test identity retained; contractv2 now requires allfive envelopes.
    state = verified_tester_union
    required = list(evidence.TESTER_PARTITIONS)
    assert required == ["tester", "tester-catalog", "tester-index",
                        "test-legal-write-oct13-a", "test-legal-write-oct13-b"]
    evidence.validate_tester_partition_union(state.root, required, BASE)
    assert state.checked == [(state.root, required, BASE)]


@pytest.mark.parametrize("invocation", ["tester", "tester-catalog"])
def test_verified_union_rejects_missing_or_overlapping_core_catalog_envelope(
    verified_tester_union, invocation,
):
    state = verified_tester_union
    other = "tester-catalog" if invocation == "tester" else "tester"
    directory = state.directories[invocation]
    other_result = json.loads(
        (state.directories[other] / "results.json").read_text(encoding="utf-8")
    )
    result_path = directory / "results.json"
    result = json.loads(result_path.read_text(encoding="utf-8"))
    result["tests"][0] = other_result["tests"][0]
    result_path.write_text(json.dumps(result))
    with pytest.raises(evidence.EvidenceError, match="tester_partition_union_mismatch"):
        evidence.validate_tester_partition_union(state.root, list(evidence.TESTER_PARTITIONS), BASE)
    with pytest.raises(evidence.EvidenceError, match="missing_or_duplicate_tester_partition"):
        evidence.validate_tester_partition_union(
            state.root, [name for name in evidence.TESTER_PARTITIONS if name != invocation], BASE,
        )


@pytest.mark.parametrize("damage", [
    "missing_partition", "duplicate_partition", "canonical_disagreement", "source_changed",
    "mandatory_skipped", "mandatory_failed", "mandatory_retry", "mandatory_unended",
    "wrong_project", "overlap", "workers_increased", "metadata_disagreement",
])
def test_verified_tester_union_is_fail_closed(verified_tester_union, damage):
    state = verified_tester_union
    required = list(evidence.TESTER_PARTITIONS)
    directory = state.directories["tester-index"]
    result_path = directory / "results.json"
    result = json.loads(result_path.read_text(encoding="utf-8"))
    if damage == "missing_partition":
        required.pop()
    elif damage == "duplicate_partition":
        required[-1] = required[0]
    elif damage == "source_changed":
        state.config.write_text("// changed\n", encoding="utf-8")
    elif damage in {"canonical_disagreement", "metadata_disagreement"}:
        path = directory / "canonical-discovery.json"
        canonical = json.loads(path.read_text(encoding="utf-8"))
        if damage == "canonical_disagreement":
            canonical["tests"][0]["id"] += "-changed"
        else:
            canonical["tests"][0]["title_path"][-1] += "-changed"
        path.write_text(json.dumps(canonical), encoding="utf-8")
    elif damage == "mandatory_unended":
        result["tests"][0]["results"] = []
    elif damage == "wrong_project":
        result["binding"]["project"] = "unreviewed"
    elif damage == "workers_increased":
        result["binding"]["arguments"][0] = "--workers=2"
    elif damage == "overlap":
        result["tests"].append(copy.deepcopy(result["tests"][0]))
    else:
        result["tests"][0]["results"][0].update({
            "status": (
                "skipped" if damage == "mandatory_skipped"
                else "passed" if damage == "mandatory_retry" else "failed"
            ),
            "retry": 1 if damage == "mandatory_retry" else 0,
        })
    result_path.write_text(json.dumps(result), encoding="utf-8")
    with pytest.raises(evidence.EvidenceError):
        evidence.validate_tester_partition_union(state.root, required, BASE)


def _assert_native_manifest(workflow):
    for job_name in (
        "prod-playwright-shards", "prod-public-pages", "prod-test-legal-readonly",
        "prod-qa-shards", "prod-test-legal-core-a", "prod-test-legal-core-b",
        "prod-test-legal-batches-a", "prod-test-legal-batches-b",
        "prod-test-legal-recent", "prod-nova-dec03-tester",
        "scheduled-statute-verification",
    ):
        job = workflow["jobs"][job_name]
        steps = {step.get("name"): step for step in job["steps"]}
        prepare = steps["Prepare release-owned native Playwright evidence"]
        assert "scripts/prod_playwright_evidence.py" in prepare["run"]
        assert f"git merge-base --is-ancestor HEAD {BASE}" in prepare["run"]
        assert "serving_release_predates_native_capture" in prepare["run"]
        assert "git fetch" not in prepare["run"]
        assert (
            job["env"]["CASEOPS_EXPECTED_RELEASE_SHA"]
            == "${{ needs.resolve-release.outputs.release_sha }}"
        )
        checkout = next(step for step in job["steps"] if step.get("uses") == "actions/checkout@v4")
        assert checkout["with"]["fetch-depth"] == 0
        assert checkout["with"]["ref"] == "main"
        assert checkout["with"]["persist-credentials"] is False
        trust = steps["Validate canonical serving commit before release code"]
        assert trust["env"]["CASEOPS_EXPECTED_RELEASE_SHA"] == (
            job["env"]["CASEOPS_EXPECTED_RELEASE_SHA"]
        )
        assert 'trusted_release_checkout.py --release-sha "$CASEOPS_EXPECTED_RELEASE_SHA"' in (
            trust["run"]
        )
        assert job["steps"].index(trust) < job["steps"].index(prepare)
        upload = steps["Upload native Playwright evidence"]
        assert upload["if"] == "always()"
        assert upload["with"]["path"].strip() == "test-results/prod-native-evidence/"
        assert upload["with"]["if-no-files-found"] == (
            "${{ steps.prod-playwright-prerequisites.outputs.ready == 'true' "
            "&& 'error' || 'warn' }}"
        )
        assert "always()" in steps["Reconcile required native Playwright evidence"]["if"]
        assert (
            "steps.native-evidence.outputs.mode == 'native'"
            in steps["Reconcile required native Playwright evidence"]["if"]
        )
        assert (
            steps["Reconcile required native Playwright evidence"]["if"].find("!cancelled()") == -1
        )


def test_all_production_invocations_have_native_capture_and_success_artifacts():
    workflow = yaml.safe_load(
        (ROOT / ".github/workflows/prod-verify.yml").read_text(encoding="utf-8")
    )
    _assert_native_manifest(workflow)
    shard = workflow["jobs"]["prod-playwright-shards"]
    invocations = []
    for step in shard["steps"]:
        for line in step.get("run", "").splitlines():
            if line.strip().startswith('bash "$RUNNER_TEMP/caseops-prod-playwright" '):
                invocations.append(line.split('caseops-prod-playwright" ', 1)[1].split(" ", 1)[0])
    assert invocations == [
        "tester",
        "tester-catalog",
        "tester-index",
        "test-legal-write-oct13-a",
        "test-legal-write-oct13-b",
        "batch3-clients-desktop",
        "batch3-clients-mobile",
        "batch3-drafts-readonly",
        "batch4-desktop",
        "batch4-mobile",
        "batch4-governance-desktop",
        "batch4-governance-mobile",
        "batch5-desktop",
        "batch5-mobile",
        "uday-nov29-desktop",
        "uday-nov29-mobile",
        *NOV27_REVIEWED_ROLES,
        "ram-dec02-desktop",
        "ram-dec02-mobile",
        "nova-dec03-desktop",
        "nova-dec03-mobile",
        "legacy",
        "test-legal-readonly",
        "ip-a0",
        "ip-renewal",
        "ip-cost",
        "notice",
        "research-answer",
        "patent",
        "statute-sources",
        "public-pages",
        "platform-reports",
    ]


def test_pre_fix_reporting_shape_cannot_satisfy_native_contract():
    old_workflow = {
        "jobs": {
            "prod-playwright-shards": {
                "steps": [
                    *[
                        {"name": name, "run": f"npx playwright test {args}"}
                        for name, args in BASE_COMMANDS.items()
                    ],
                    {
                        "name": "Upload Playwright report on failure",
                        "if": "failure()",
                        "uses": "actions/upload-artifact@v4",
                        "with": {"path": "test-results/"},
                    },
                ]
            }
        }
    }
    with pytest.raises(KeyError):
        _assert_native_manifest(old_workflow)


def test_all_suite_arguments_filters_and_order_are_unchanged_from_release_base():
    new = yaml.safe_load((ROOT / ".github/workflows/prod-verify.yml").read_text(encoding="utf-8"))
    bindings = []
    for job_name in ("prod-playwright-shards", "scheduled-statute-verification"):
        for step in new["jobs"][job_name]["steps"]:
            if step.get("name") not in BASE_COMMANDS:
                continue
            wrapped = [
                line.strip()
                for line in step["run"].splitlines()
                if line.strip().startswith('bash "$RUNNER_TEMP/caseops-prod-playwright" ')
            ]
            assert len(wrapped) == 1
            arguments = wrapped[0][wrapped[0].index("--config=") :]
            assert arguments == BASE_COMMANDS[step["name"]]
            original_env = dict(step.get("env") or {})
            node_keys = (
                "NODE_OPTIONS", "SSL_CERT_FILE", "SSL_CERT_DIR",
                "CASEOPS_HOST_NODE_TRUST_POLICY_FILE", "CASEOPS_HOST_NODE_TRUST_POLICY_SHA256",
                "NPM_CONFIG_USERCONFIG", "NPM_CONFIG_GLOBALCONFIG",
                "NPM_CONFIG_STRICT_SSL", "NPM_CONFIG_REGISTRY",
            )
            node_environment = {key: original_env.pop(key) for key in node_keys}
            assert node_environment == {
                key: "${{ steps.node_trust.outputs." + key + " }}" for key in node_keys
            }
            bindings.append(
                dict(
                    job=job_name,
                    name=step["name"],
                    condition=step.get("if"),
                    timeout=step.get("timeout-minutes"),
                    env=original_env,
                    arguments=arguments,
                )
            )
    assert len(bindings) == 10
    digest = hashlib.sha256(
        json.dumps(bindings, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()
    assert digest == "7f81f4e287bfbf9a60903f48803b10954d6405c02dc3debb15f8c68fa22eb1de"


@pytest.mark.parametrize(
    "mode", ["older", "newer-missing", "newer-half-present", "newer-native", "wrong-sha"]
)
def test_workflow_prepare_uses_only_release_owned_capture_or_proven_older_ancestor(tmp_path, mode):
    # Execute the real workflow shell offline; only substitute its immutable
    # compatibility boundary with this independently created local Git history.
    bash = "C:/Program Files/Git/bin/bash.exe" if os.name == "nt" else shutil.which("bash")
    assert bash and Path(bash).is_file(), "The offline workflow contract requires Bash."

    def git(*args):
        return subprocess.run(
            ["git", *args], cwd=tmp_path, capture_output=True, check=True, encoding="utf-8"
        ).stdout.strip()

    git("init")
    git(
        "-c",
        "user.name=Offline",
        "-c",
        "user.email=offline@example.invalid",
        "commit",
        "--allow-empty",
        "-m",
        "local compatibility boundary",
    )
    boundary = git("rev-parse", "HEAD")
    if mode.startswith("newer"):
        git(
            "-c",
            "user.name=Offline",
            "-c",
            "user.email=offline@example.invalid",
            "commit",
            "--allow-empty",
            "-m",
            "local later release",
        )
    if mode in {"newer-native", "newer-half-present"}:
        script = tmp_path / "scripts/prod_playwright_evidence.py"
        script.parent.mkdir()
        script.write_text("# Release-owned helper is present; preparation never executes it.\n")
        git("add", "scripts/prod_playwright_evidence.py")
        if mode == "newer-native":
            (script.parent / "prod_playwright_reporter.cjs").write_text(
                "// Release-owned reporter.\n"
            )
            git("add", "scripts/prod_playwright_reporter.cjs")
        git(
            "-c",
            "user.name=Offline",
            "-c",
            "user.email=offline@example.invalid",
            "commit",
            "-m",
            "release-owned capture fixture",
        )
    workflow = yaml.safe_load(
        (ROOT / ".github/workflows/prod-verify.yml").read_text(encoding="utf-8")
    )
    scripts = [
        next(s["run"] for s in workflow["jobs"][job]["steps"] if s.get("id") == "native-evidence")
        for job in ("prod-playwright-shards", "scheduled-statute-verification")
    ]
    assert scripts[0] == scripts[1]
    output = tmp_path / "outputs"
    runner = tmp_path / "runner"
    runner.mkdir()
    env = dict(
        os.environ,
        CASEOPS_EXPECTED_RELEASE_SHA=(
            "f" * 40 if mode == "wrong-sha" else git("rev-parse", "HEAD")
        ),
        GITHUB_OUTPUT=str(output),
        RUNNER_TEMP=str(runner),
    )
    env["PATH"] = str(Path(sys.executable).parent) + os.pathsep + env["PATH"]
    script_path = tmp_path / "prepare.sh"
    script_path.write_text(scripts[0].replace(BASE, boundary), encoding="utf-8", newline="\n")
    result = subprocess.run(
        [bash, str(script_path)],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        encoding="utf-8",
        check=False,
    )
    if mode in {"newer-missing", "newer-half-present", "wrong-sha"}:
        assert result.returncode != 0
        assert not (runner / "caseops-prod-playwright").exists()
    else:
        assert result.returncode == 0, result.stdout + result.stderr
        expected = "mode=legacy" if mode == "older" else "mode=native"
        assert output.read_text(encoding="utf-8").strip() == expected
        assert (runner / "caseops-prod-playwright").is_file()
        if mode == "older":
            marker = json.loads(
                (tmp_path / evidence.EVIDENCE / "legacy.json").read_text(encoding="utf-8")
            )
            assert marker["completed"] is False
            assert marker["release_sha"] == boundary


# Independent literals: do not derive the expected split from the production map.
OCT13_EXPECTED_PARTS = {
    "test-legal-write-oct13-a": {
        "ram-2026-10-13-hearings.spec.ts": 2,
        "ram-2026-10-13-ip-portfolio.spec.ts": 4,
        "ram-2026-10-15-ip-controls.spec.ts": 34,
    },
    "test-legal-write-oct13-b": {
        "ram-2026-10-15-ip-renewal-tracker.spec.ts": 2,
        "ram-2026-10-17-calendar-readiness.spec.ts": 2,
        "ram-2026-10-17-ip-reminders.spec.ts": 4,
        "ram-2026-10-17-ip-tracker.spec.ts": 2,
        "ram-2026-10-22-prod.spec.ts": 1,
        "ram-2026-11-14-prod.spec.ts": 4,
    },
}


def test_oct13_preserves_original51_and_four_references_in_independent40_15_groups():
    canonical = {"tests": _tester_canonical_rows()}
    assert evidence.TESTER_PARTITION_CONTRACT == 3
    assert evidence.OCT13_PROJECT == "test-legal-write-prod-chromium"
    assert evidence.OCT13_PARTITION_FILES == {
        part: tuple(files) for part, files in OCT13_EXPECTED_PARTS.items()
    }
    reporting = [row for row in canonical["tests"]
                 if row["project_name"] == "test-legal-write-prod-chromium"]
    old51 = [row for row in reporting if row["file"] != "ram-2026-11-14-prod.spec.ts"]
    assert len(old51) == 51
    assert len(reporting) == 55
    selected = [evidence._tester_selected_rows(canonical, part) for part in OCT13_EXPECTED_PARTS]
    assert [len(rows) for rows in selected] == [40, 15]
    for part, rows in zip(OCT13_EXPECTED_PARTS, selected, strict=True):
        assert Counter(row["file"] for row in rows) == Counter(OCT13_EXPECTED_PARTS[part])
        assert all(row["project_name"] == "test-legal-write-prod-chromium" for row in rows)
    assert [row["id"] for row in selected[0] + selected[1]] == [row["id"] for row in reporting]
    assert not set(row["id"] for row in selected[0]).intersection(row["id"] for row in selected[1])
    assert len(evidence._tester_inventory(canonical)) == 176


@pytest.mark.parametrize("part", ["test-legal-write-oct13-a", "test-legal-write-oct13-b"])
def test_oct13_source_owned_file_filter_matches_only_its_literal_whole_files(part):
    binding = {"config": "playwright.prod-ram.config.ts", "invocation": part,
               "project": "test-legal-write-prod-chromium",
               "arguments": ["--workers=1", "--retries=0"]}
    filters = evidence._tester_file_filters(binding)
    assert len(filters) == 1
    expected_filter = r"(?:^|[/\\])(?:" + "|".join(
        re.escape(file) for file in OCT13_EXPECTED_PARTS[part]) + r")$"
    assert filters == [expected_filter]
    for files in OCT13_EXPECTED_PARTS.values():
        for file in files:
            admitted = file in OCT13_EXPECTED_PARTS[part]
            for path in (file, "tests/e2e/" + file, "C:\\repo\\tests\\e2e\\" + file):
                assert bool(re.search(filters[0], path)) is admitted
            for path in ("prefix-" + file, file + "/other.spec.ts", file + ".bak",
                         file.replace(".spec.ts", "XspecYts")):
                assert re.search(filters[0], path) is None


@pytest.mark.parametrize("part", ["test-legal-write-oct13-a", "test-legal-write-oct13-b"])
@pytest.mark.parametrize("damage", ["missing", "extra", "foreign", "reordered", "metadata"])
def test_each_oct13_part_rejects_noncanonical_or_overlapping_selection(part, damage):
    canonical = {"tests": _tester_canonical_rows()}
    selected = copy.deepcopy(evidence._tester_selected_rows(canonical, part))
    other = copy.deepcopy(evidence._tester_selected_rows(
        canonical,
        "test-legal-write-oct13-b" if part.endswith("-a") else "test-legal-write-oct13-a",
    )[0])
    if damage == "missing":
        selected.pop()
    elif damage == "extra":
        selected.append(other)
    elif damage == "foreign":
        selected[-1] = other
    elif damage == "reordered":
        selected.reverse()
    else:
        selected[0]["title_path"][-1] += " changed"
    with pytest.raises(evidence.EvidenceError, match="tester_partition_selection_mismatch"):
        evidence._check_tester_selection({
            "config": "playwright.prod-ram.config.ts", "invocation": part,
            "project": "test-legal-write-prod-chromium",
            "arguments": ["--workers=1", "--retries=0"],
        }, {"tests": selected}, canonical)


@pytest.mark.parametrize("invocation", [
    "test-legal-write-oct13", "test-legal-write-oct13-c", "test-legal-write-oct13-aa",
    "test-legal-write-oct13-a-canonical", "test-legal-write-oct13-b-extra",
    "test-legal-write-oct13a", "test-legal-write-oct13x", "test-legal-write-oct130",
])
def test_old_unsplit_and_unknown_oct13_namespace_refuse_before_any_capture(capture, invocation):
    with pytest.raises(evidence.EvidenceError, match="unreviewed_oct13_partition_invocation"):
        evidence.run(capture.root, invocation, capture.args, env=capture.env, launch=capture.launch)
    assert capture.calls == []
    assert not (capture.root / evidence.EVIDENCE / invocation).exists()
    with pytest.raises(evidence.EvidenceError, match="unreviewed_oct13_partition_invocation"):
        evidence._tester_partition({"invocation": invocation})


@pytest.mark.parametrize("argument", [
    "--grep=case", "--grep-invert=case", "--shard=1/2", "ram-2026-10-13-hearings.spec.ts",
    "--config=playwright.prod-ram.config.ts", "--workers=1",
    "--project=test-legal-write-prod-chromium",
])
def test_oct13_parts_do_not_admit_caller_filters_or_duplicate_options(capture, argument):
    args = [
        "--config=playwright.prod-ram.config.ts", "--project=test-legal-write-prod-chromium",
        "--workers=1", "--retries=0", "--reporter=list", "--output=test-results/oct13-a", argument,
    ]
    with pytest.raises(
        evidence.EvidenceError,
        match="unreviewed_invocation_argument|duplicate_invocation_option",
    ):
        evidence.run(capture.root, "test-legal-write-oct13-a", args,
                     env=capture.env, launch=capture.launch)
    assert capture.calls == []
    assert not (capture.root / evidence.EVIDENCE / "test-legal-write-oct13-a").exists()


@pytest.mark.parametrize("part", ["test-legal-write-oct13-a", "test-legal-write-oct13-b"])
@pytest.mark.parametrize("field,value,reason", [
    ("config", "playwright.offline.config.ts", "tester_partition_config_mismatch"),
    ("project", "tester-prod-chromium", "tester_partition_project_mismatch"),
    ("arguments", ["--workers=1"], "tester_partition_serial_zero_retry_required"),
])
def test_oct13_part_names_cannot_bypass_project_config_or_zero_retry_binding(
    part, field, value, reason,
):
    binding = {
        "invocation": part, "config": "playwright.prod-ram.config.ts",
        "project": "test-legal-write-prod-chromium", "arguments": ["--workers=1", "--retries=0"],
    }
    binding[field] = value
    with pytest.raises(evidence.EvidenceError, match=reason):
        evidence._tester_partition(binding)


@pytest.mark.parametrize("part", ["test-legal-write-oct13-a", "test-legal-write-oct13-b"])
@pytest.mark.parametrize("damage", ["reordered", "duplicate", "foreign", "missing", "metadata"])
def test_five_envelope_union_independently_rejects_damaged_oct13_parts(
    verified_tester_union, part, damage,
):
    state = verified_tester_union
    path = state.directories[part] / "results.json"
    result = json.loads(path.read_text(encoding="utf-8"))
    other = "test-legal-write-oct13-b" if part.endswith("-a") else "test-legal-write-oct13-a"
    foreign = json.loads(
        (state.directories[other] / "results.json").read_text(encoding="utf-8")
    )["tests"][0]
    if damage == "reordered":
        result["tests"].reverse()
    elif damage == "duplicate":
        result["tests"].append(copy.deepcopy(result["tests"][0]))
    elif damage == "foreign":
        result["tests"][0] = foreign
    elif damage == "missing":
        result["tests"].pop()
    else:
        result["tests"][0]["title_path"][-1] += " changed"
    path.write_text(json.dumps(result))
    with pytest.raises(
        evidence.EvidenceError,
        match="oct13_partition_order_or_union_mismatch|tester_partition_union_mismatch",
    ):
        evidence.validate_tester_partition_union(state.root, list(evidence.TESTER_PARTITIONS), BASE)


@pytest.mark.parametrize("invocation", [
    "offline", "ci-app", "oct13-other", "tester", "tester-index",
])
@pytest.mark.parametrize("config_name", [
    "playwright.offline.config.ts", "playwright.prod-ram.config.ts",
])
def test_oct13_project_cannot_be_claimed_by_generic_or_other_roles(
    capture, invocation, config_name,
):
    config = capture.root / config_name
    config.write_text("// owned offline project-admission control\n", encoding="utf-8")
    args = [
        f"--config={config_name}", "--project=test-legal-write-prod-chromium",
        "--workers=1", "--retries=0", "--reporter=list", "--output=test-results/unreviewed",
    ]
    with pytest.raises(evidence.EvidenceError, match="unreviewed_oct13_partition_invocation"):
        evidence.run(capture.root, invocation, args, env=capture.env, launch=capture.launch)
    assert capture.calls == []
    assert not (capture.root / evidence.EVIDENCE / invocation).exists()
    binding = {"invocation": invocation, "project": "test-legal-write-prod-chromium"}
    with pytest.raises(evidence.EvidenceError, match="unreviewed_oct13_partition_invocation"):
        evidence._tester_partition(binding)
    with pytest.raises(evidence.EvidenceError, match="unreviewed_oct13_partition_invocation"):
        evidence._check_notes22_evidence(binding, {})


@pytest.mark.parametrize("invocation,config_name,project", [
    ("offline", "playwright.offline.config.ts", "offline"),
    ("ci-app", "playwright.app.config.ts", "chromium"),
])
def test_non_oct13_generic_binding_stays_unpartitioned(capture, invocation, config_name, project):
    config = capture.root / config_name
    config.write_text("// owned offline generic-admission control\n", encoding="utf-8")
    args = [
        f"--config={config_name}", f"--project={project}",
        "--workers=1", "--retries=0", "--reporter=list", "--output=test-results/generic",
    ]
    binding = evidence._binding(capture.root, invocation, args, capture.env)
    assert binding["invocation"] == invocation and binding["project"] == project
    assert evidence._tester_partition(binding) is None
    assert evidence._tester_file_filters(binding) == []
    evidence._check_notes22_evidence(binding, {})
    assert capture.calls == []
    assert not (capture.root / evidence.EVIDENCE / invocation).exists()


APP_ROLES = {
    "ci-app-chromium-1": "app-chromium",
    "ci-app-chromium-2": "app-chromium",
    "ci-app-chromium-3": "app-chromium",
    "ci-app-mobile": "app-mobile",
}
APP_COUNTS = {"app-chromium": 933, "app-mobile": 88}
COMPACT_MATTER_CASES = (
    ("app-chromium", "matter-compact-cards.spec.ts", (
        "matter-compact-cards.spec.ts", "BUG-016 compact Matter cards",
        "populated counsel and bench disclosures",
    )),
    ("app-mobile", "matter-compact-cards.spec.ts", (
        "matter-compact-cards.spec.ts", "BUG-016 compact Matter cards",
        "[mobile] populated counsel and bench disclosures",
    )),
)
MOTOR_STATUTE_FILE = "ram-2026-09-07-statute-source-data.spec.ts"
MOTOR_STATUTE_CASES = (
    "BUG-018 Motor Vehicles source records 1-40 of 259",
    "BUG-018 Motor Vehicles source records 41-80 of 259",
    "BUG-018 Motor Vehicles source records 81-120 of 259",
    "BUG-018 Motor Vehicles source records 121-160 of 259",
    "BUG-018 Motor Vehicles source records 161-200 of 259",
    "BUG-018 Motor Vehicles source records 201-240 of 259",
    "BUG-018 Motor Vehicles source records 241-259 of 259",
)
BATCH5_BUGS_FILE = "ram-2026-11-11-bugs.spec.ts"
BATCH5_BUGS_CASES = (
    (
        ("BUG-003 communications resolved preview and missing-value guard desktop",
         "preview-no-paid-guard"),
        ("B5-013/014 assistant factual citation, legal abstention "
         "and research mode navigation desktop",
         "assistant-research-no-paid-guard"),
    ),
    (
        ("[mobile] BUG-003 communications resolved preview and missing-value guard phone",
         "preview-no-paid-guard"),
        ("[mobile] B5-013/014 assistant factual citation, legal abstention "
         "and research mode navigation phone",
         "assistant-research-no-paid-guard"),
    ),
)


def _app_reviewed_counts():
    return {project: count + 4 + (7 if project == "app-chromium" else 0)
            + sum(owner == project for owner, _, _ in COMPACT_MATTER_CASES)
            + sum(pair[index] for pair in evidence.BATCH5_CASE_COUNTS.values())
            for index, (project, count) in enumerate(APP_COUNTS.items())}
NOV24_FILE = "ram-2026-11-24-bugs.spec.ts"
NOV25_STATUTES_FILE = "nova-2026-11-25-statutes.spec.ts"
NOV25_CLIENTS_FILE = "nova-2026-11-25-client-links.spec.ts"
NOV25_ASSISTANT_FILE = "nova-2026-11-25-ask-workspace.spec.ts"
UDAY_FIELDS_FILE = "uday-2026-11-29-api-only-fields.spec.ts"
UDAY_BUGS_FILE = "uday-2026-11-29-bugs.spec.ts"
UDAY_GUIDE_FILE = "uday-2026-11-29-guide.spec.ts"
NOV26_LAYOUT_FILE = "research-answer-layout-2026-11-26.spec.ts"
NOV26_RESEARCH_FILE = "research-answer-2026-11-26.spec.ts"
NOV27_OCR_FILE = "ram-2026-11-27-ocr-images.spec.ts"
NOV27_BENCH_STATUTES_FILE = "bugs7-2026-11-27-bench-statutes.spec.ts"
# November 27 workbook Case Tracking rows 6 and 10 (read-only as test-legal).
NOV27_TRACKING_FILE = "ram-2026-11-27-case-tracking.spec.ts"
NOV27_NOTICE_FILE = "notice-validation-2026-11-27.spec.ts"
# November 27 workbook ENH-001 (branded, verifiable billing PDFs).
NOV27_INVOICE_FILE = "ram-2026-11-27-invoice-branding.spec.ts"
NOV27_MATTER_FILE = "nova-2026-11-27-matter.spec.ts"
# November 27 workbook BUG-003 (test-legal): KYC documents are uploaded files.
NOV27_KYC_FILE = "ram-2026-11-27-kyc-documents.spec.ts"
RAM_DEC02_OCR_FILE = "ram-2026-12-02-ocr-tables.spec.ts"
RAM_DEC02_ASK_FILE = "ram-2026-12-02-ask-workspace-modules.spec.ts"
RAM_DEC02_CAUSE_LIST_FILE = "ram-2026-12-02-cause-list.spec.ts"
RAM_DEC02_INVOICE_FILE = "ram-2026-12-02-invoice-view.spec.ts"
RAM_DEC02_ASSISTANT_FILE = "ram-2026-12-02-assistant-conversations.spec.ts"
NOVA_DEC03_HEARINGS_FILE = "aishwarya-2026-12-03-hearings-past-listing.spec.ts"
NOVA_DEC03_ASSISTANT_FILE = "aishwarya-2026-12-03-assistant-composer.spec.ts"
NOVA_DEC03_TEAMS_FILE = "aishwarya-2026-12-03-team-delete-confirm.spec.ts"
NOVA_DEC03_INDIA_CODE_FILE = "aishwarya-2026-12-03-india-code-link.spec.ts"
NOVA_DEC03_COURT_FILE = "aishwarya-2026-12-03-court-source.spec.ts"
NOVA_DEC03_DOCUMENT_FILE = "aishwarya-2026-12-03-document-delete.spec.ts"
UX_DEC04_FILE = "ux-rework-2026-12-04-hearings.spec.ts"
UX_DEC05_FILE = "ux-rework-2026-12-05-navigation.spec.ts"
UX_DEC05B_FILE = "ux-rework-2026-12-05-matter.spec.ts"
UX_DEC05C_FILE = "ux-rework-2026-12-05-forms.spec.ts"
UX_DEC05D_FILE = "ux-rework-2026-12-05-first-run.spec.ts"
UX_DEC05E_FILE = "ux-rework-2026-12-05-followups.spec.ts"
UX_DEC05F_FILE = "ux-rework-2026-12-05-toast-contrast.spec.ts"
UX_DEC06_FILE = "ux-rework-2026-12-06-closing.spec.ts"
BUGS6_DEC10_CORE_FILE = "bugs6-2026-12-10-core-workflows.spec.ts"
BUGS6_DEC10_MODULES_FILE = "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts"
BUGS6_DEC10_OC_TEAMS_FILE = "bugs6-2026-12-10-oc-and-teams.spec.ts"
BUGS7_DEC13_TRADEMARK_FILE = "bugs7-2026-12-13-trademark-and-portfolio.spec.ts"
BUGS7_DEC13_PATENTS_FILE = "bugs7-2026-12-13-patents.spec.ts"
BUGSRAM_DEC14_FILE = "bugsram-2026-12-14.spec.ts"
BUGS8_DEC14_CORE_FILE = "bugs8-2026-12-14-core-and-dates.spec.ts"
BUGS8_DEC14_DRAFTING_FILE = "bugs8-2026-12-14-drafting-research-and-legacy.spec.ts"
CALENDAR_ENH_DEC15_FILE = "calendar-enhancement-2026-12-15.spec.ts"
AISHWARYA_DEC15_FILE = "aishwarya-2026-12-15-bugs.spec.ts"
AISHWARYA_DEC16_FILE = "aishwarya-2026-12-16-bugs.spec.ts"
AISHWARYA_DEC17_FILE = "aishwarya-2026-12-17-bugs.spec.ts"
AISHWARYA_DEC21_FILE = "aishwarya-2026-12-21-bugs.spec.ts"
AISHWARYA_DEC22_FILE = "aishwarya-2026-12-22-bugs.spec.ts"
AISHWARYA_DEC23_FILE = "aishwarya-2026-12-23-bugs.spec.ts"
AISHWARYA_DEC24_FILE = "aishwarya-2026-12-24-bugs.spec.ts"
ASYNC_AI_JOBS_DEC26_FILE = "async-ai-jobs-timeout-resilience.spec.ts"
DEC28_FILE = "dec28-2026-bugs-and-enhancements.spec.ts"
ALERTS_DEC29_FILE = "alerts-action-links-wallet-2026-12-29.spec.ts"
DEC29_BUGS_FILE = "dec29-2026-bugs-and-enhancements.spec.ts"
DEC30_BUGS_FILE = "dec30-2026-bugs-and-enhancements.spec.ts"
DEC31_BUGS_FILE = "dec31-2026-bugs-and-enhancements.spec.ts"
JAN01_TOUR_FILE = "platform-tour-2027-01-01.spec.ts"
APP_REQUIRED_NATIVE_CASES = (
    ("app-chromium", "control-crawl-contract.spec.ts", (
        "control-crawl-contract.spec.ts",
        "control audit follows fieldset, first-legend and option-group disabled states",
    )),
    ("app-chromium", "watch-acl-query-states.spec.ts", (
        "watch-acl-query-states.spec.ts",
        "Watch removes revoked source evidence from the workspace and report after reload",
    )),
    ("app-chromium", "matter-ethical-walls-admin-2026-11-22.spec.ts", (
        "matter-ethical-walls-admin-2026-11-22.spec.ts",
        "admin walls a colleague off a Matter and lifts the wall at 1280px",
    )),
    ("app-mobile", "matter-ethical-walls-admin-2026-11-22.spec.ts", (
        "matter-ethical-walls-admin-2026-11-22.spec.ts",
        "[mobile] admin walls a colleague off a Matter and lifts the wall at 393px",
    )),
    ("app-chromium", "public-content.spec.ts", (
        "public-content.spec.ts", "Public landing page and user guide",
        "desktop November 22 product claims show their limits",
    )),
    ("app-chromium", "public-content.spec.ts", (
        "public-content.spec.ts", "Public landing page and user guide",
        "mobile November 22 product claims show their limits",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 1 header workspace group is at the right edge at 1920px",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 1 header workspace group is at the right edge at 1536px",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 1 header workspace group is at the right edge at 1365px",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 1 header workspace group is at the right edge at 1024px",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 2 Today and Next action open the exact task and deadline",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 3 sidebar groups expand and collapse",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 4 Next reaches page four without Load more",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 5 search by title finds a matter on an unloaded page",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 5 search by code finds a matter on an unloaded page",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 5 search by client finds a matter on an unloaded page",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 6 Suggested Counsel cards align at 80-150% zoom",
    )),
    ("app-mobile", NOV24_FILE, (
        NOV24_FILE, "[mobile] row 1 header avatar stays at the right edge on a phone",
    )),
    ("app-mobile", NOV24_FILE, (
        NOV24_FILE, "[mobile] row 3 sidebar groups expand and collapse",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 1-40 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 41-80 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 81-120 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 121-160 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 161-200 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 201-240 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 241-280 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 281-320 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 321-360 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 361-400 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 401-440 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 441-480 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 481-519 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 1-40 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 41-80 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 81-120 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 121-160 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 161-200 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 201-240 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 241-280 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 281-320 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 321-360 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 361-400 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 401-440 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 441-480 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 481-520 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 521-560 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 561-600 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 601-640 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 641-680 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 681-720 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 721-760 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 761-800 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 801-840 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 841-880 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 881-920 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 921-960 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 961-966 of 966",
    )),
    ("app-chromium", NOV25_STATUTES_FILE, (
        NOV25_STATUTES_FILE,
        "row 1 Constitution Article 21 is chosen and attached from the Add Reference dialog",
    )),
    ("app-chromium", NOV25_STATUTES_FILE, (
        NOV25_STATUTES_FILE,
        "row 1 Income-tax Act Section 80C is chosen and attached from the Add Reference "
        "dialog",
    )),
    ("app-chromium", NOV25_CLIENTS_FILE, (
        NOV25_CLIENTS_FILE,
        "row 2 links a client from the client page and from the matter overview",
    )),
    ("app-chromium", NOV25_CLIENTS_FILE, (
        NOV25_CLIENTS_FILE, "row 2 new matter links an existing client at creation",
    )),
    ("app-chromium", NOV25_ASSISTANT_FILE, (
        NOV25_ASSISTANT_FILE,
        "row 3 Ask Workspace answers parties, pending actions, documents and Act sections "
        "from the cited Matter record",
    )),
    ("app-mobile", NOV25_STATUTES_FILE, (
        NOV25_STATUTES_FILE,
        "[mobile] row 1 Constitution Article 21 is chosen and attached from the Add Reference "
        "dialog",
    )),
    ("app-mobile", NOV25_STATUTES_FILE, (
        NOV25_STATUTES_FILE,
        "[mobile] row 1 Income-tax Act Section 80C is chosen and attached from the Add "
        "Reference dialog",
    )),
    ("app-mobile", NOV25_CLIENTS_FILE, (
        NOV25_CLIENTS_FILE, "[mobile] row 2 links a client from the matter overview on a phone",
    )),
    ("app-chromium", UDAY_FIELDS_FILE, (
        UDAY_FIELDS_FILE, "client PAN and GSTIN set at create and edit survive a reload",
    )),
    ("app-chromium", UDAY_FIELDS_FILE, (
        UDAY_FIELDS_FILE,
        "contract value and status edited on the detail page show in the contracts list",
    )),
    ("app-chromium", UDAY_FIELDS_FILE, (
        UDAY_FIELDS_FILE,
        "tenant playbook dropdown explains an empty list, and a playbook created in the UI "
        "appears",
    )),
    ("app-chromium", UDAY_BUGS_FILE, (
        UDAY_BUGS_FILE,
        "row 2: a Rejected intake does not offer Promote to matter, other statuses keep it",
    )),
    ("app-chromium", UDAY_BUGS_FILE, (
        UDAY_BUGS_FILE,
        "row 3: tags are created on a matter and filter the Matters list by one or more tags",
    )),
    ("app-chromium", UDAY_BUGS_FILE, (
        UDAY_BUGS_FILE,
        "row 4: a claim is added in Edit Matter and shows in the portfolio, header, overview "
        "and claim filters",
    )),
    ("app-chromium", UDAY_GUIDE_FILE, (
        UDAY_GUIDE_FILE, "sidebar User guide opens the guide inside the workspace on a desktop",
    )),
    ("app-chromium", UDAY_GUIDE_FILE, (
        UDAY_GUIDE_FILE,
        "signed out, /app/guide asks for sign-in and the public /guide keeps its marketing shell",
    )),
    ("app-mobile", UDAY_FIELDS_FILE, (
        UDAY_FIELDS_FILE, "[mobile] identity and commercial editors fit a phone",
    )),
    ("app-mobile", UDAY_BUGS_FILE, (
        UDAY_BUGS_FILE, "[mobile] row 4: the claim and tag controls fit a phone screen",
    )),
    ("app-mobile", UDAY_GUIDE_FILE, (
        UDAY_GUIDE_FILE,
        "[mobile] drawer User guide opens the guide inside the workspace on a phone",
    )),
    ("app-chromium", "public-content.spec.ts", (
        "public-content.spec.ts", "Public landing page and user guide",
        "High Court directory lists all 25 courts with structured data and no overflow at "
        "1440px and 390px",
    )),
    ("app-chromium", "public-content.spec.ts", (
        "public-content.spec.ts", "Public landing page and user guide",
        "/resources/legal-software-indian-high-courts has no dead internal links or fragments",
    )),
    ("app-chromium", NOV26_LAYOUT_FILE, (
        NOV26_LAYOUT_FILE,
        "BUG-001/BUG-002 research answer uses the full width, aligned with the question card, "
        "with even spacing at 1280-1920px and 80-150% zoom",
    )),
    ("app-mobile", NOV26_LAYOUT_FILE, (
        NOV26_LAYOUT_FILE,
        "[mobile] BUG-001/BUG-002 research answer fills a 375px phone with shared edges, a "
        "stacked timeline and no sideways scroll",
    )),
    ("app-chromium", NOV26_RESEARCH_FILE, (
        NOV26_RESEARCH_FILE,
        "BUG-002/003 an unnamed-Act cheque question is researched on Section 138 only, once, "
        "inside the promised time",
    )),
    ("app-mobile", NOV26_RESEARCH_FILE, (
        NOV26_RESEARCH_FILE,
        "[mobile] BUG-002/003 an unnamed-Act cheque question is researched on Section 138 only, "
        "once, inside the promised time",
    )),
    ("app-chromium", NOV26_RESEARCH_FILE, (
        NOV26_RESEARCH_FILE,
        "BUG-004 a vague question asks for detail without a matter and is researched from the "
        "matter record",
    )),
    ("app-chromium", NOV27_OCR_FILE, (
        NOV27_OCR_FILE, "BUG-001 OCR reads an uploaded JPG image instead of page_missing",
    )),
    ("app-chromium", NOV27_OCR_FILE, (
        NOV27_OCR_FILE, "BUG-001 OCR reads an uploaded JPEG image instead of page_missing",
    )),
    ("app-chromium", NOV27_OCR_FILE, (
        NOV27_OCR_FILE, "BUG-001 OCR reads an uploaded PNG image instead of page_missing",
    )),
    ("app-chromium", NOV27_BENCH_STATUTES_FILE, (
        NOV27_BENCH_STATUTES_FILE,
        "row 1 the Canonical bench picker offers the searched court's benches",
    )),
    ("app-chromium", NOV27_BENCH_STATUTES_FILE, (
        NOV27_BENCH_STATUTES_FILE,
        "row 4 a disabled Act says why, and a verified provision still attaches",
    )),
    ("app-mobile", NOV27_BENCH_STATUTES_FILE, (
        NOV27_BENCH_STATUTES_FILE,
        "[mobile] row 1 the Canonical bench picker offers the searched court's benches",
    )),
    ("app-mobile", NOV27_BENCH_STATUTES_FILE, (
        NOV27_BENCH_STATUTES_FILE,
        "[mobile] row 4 a disabled Act says why, and a verified provision still attaches",
    )),
    ("app-chromium", NOV27_TRACKING_FILE, (
        NOV27_TRACKING_FILE, "row 6 bookmark search finds a Matter Code on an unloaded page",
    )),
    ("app-chromium", NOV27_TRACKING_FILE, (
        NOV27_TRACKING_FILE,
        "row 10 delete bookmark icon shows its tooltip on hover and keyboard focus",
    )),
    ("app-chromium", NOV27_TRACKING_FILE, (
        NOV27_TRACKING_FILE, "[local-only] row 10 delete bookmark still deletes the bookmark",
    )),
    ("app-chromium", NOV27_NOTICE_FILE, (
        NOV27_NOTICE_FILE,
        "row 2 Notice Received refuses incomplete details and creates nothing",
    )),
    ("app-chromium", NOV27_NOTICE_FILE, (
        NOV27_NOTICE_FILE,
        "row 3 Notice Sent refuses invalid details and files, and handles duplicates",
    )),
    ("app-chromium", NOV27_INVOICE_FILE, (
        NOV27_INVOICE_FILE,
        "ENH-001 [local-only] admin uploads a logo and signature and the issued invoice carries "
        "both with a verifiable QR code",
    )),
    ("app-chromium", NOV27_INVOICE_FILE, (
        NOV27_INVOICE_FILE,
        "ENH-001 draft invoice PDF carries the letterhead, DRAFT watermark and a QR code that "
        "verifies until voided",
    )),
    ("app-mobile", NOV27_INVOICE_FILE, (
        NOV27_INVOICE_FILE,
        "ENH-001 [mobile] draft invoice QR code verifies and the verification page fits a phone",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 5 court badge opens the official court website in a new tab",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 5 a court without a verified website is plain text, not a dead link",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 7 mock hearing shows its prerequisites, runs affidavit intelligence, then starts",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 8 Microsoft 365 setup shows the redirect URI the flow uses and tenant ID guidance",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 8 [local-only] saving valid values and Test reports a complete setup",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 9 sidebar stays fixed and scrolls independently at 1366x768",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 9 sidebar stays fixed and scrolls independently at 1280x720",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 9 sidebar stays fixed and scrolls independently at 1920x1080",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 9 sidebar stays fixed and scrolls independently at 1366 at 80%",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 9 sidebar stays fixed and scrolls independently at 1366 at 125%",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 9 sidebar stays fixed and scrolls independently at 1366 at 150%",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 9 full-height pages keep the sidebar fixed without horizontal overflow",
    )),
    ("app-mobile", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "[mobile] row 9 the phone navigation drawer still opens and scrolls to its last item",
    )),
    ("app-chromium", NOV27_KYC_FILE, (
        NOV27_KYC_FILE,
        "BUG-003 upload PAN and masked Aadhaar, re-submit, open each document and approve",
    )),
    # December 2: the homepage links the Android app on Google Play with a scannable QR.
    ("app-chromium", "public-content.spec.ts", (
        "public-content.spec.ts", "Public landing page and user guide",
        "homepage links the Android app on Google Play with a scannable QR code",
    )),
    # Ram workbook 2 Dec 2026; its production-only cause-list case is an expected skip.
    ("app-chromium", RAM_DEC02_OCR_FILE, (
        RAM_DEC02_OCR_FILE,
        "BUG-001 OCR tables render as tables in OCR, translation and the translated PDF, "
        "never as tags",
    )),
    ("app-chromium", RAM_DEC02_ASK_FILE, (
        RAM_DEC02_ASK_FILE,
        "BUG-003 Ask Workspace answers the recorded litigation strategy and billing from the "
        "cited Matter tabs",
    )),
    ("app-chromium", RAM_DEC02_CAUSE_LIST_FILE, (
        RAM_DEC02_CAUSE_LIST_FILE,
        "BUG-004 the cause list prints the matter's court number and responsible lawyer, and "
        "edits stay on the list",
    )),
    ("app-chromium", RAM_DEC02_INVOICE_FILE, (
        RAM_DEC02_INVOICE_FILE,
        "Bug-005 View opens the invoice in the app before download, and Download saves the "
        "viewed PDF",
    )),
    ("app-chromium", RAM_DEC02_ASSISTANT_FILE, (
        RAM_DEC02_ASSISTANT_FILE,
        "Bug-006 conversations download as readable PDF/TXT, all are reachable, and delete "
        "removes and resets",
    )),
    ("app-mobile", RAM_DEC02_INVOICE_FILE, (
        RAM_DEC02_INVOICE_FILE,
        "Bug-005 [mobile] View opens the invoice on a phone without sideways scroll",
    )),
    # Aishwarya workbook 3 Dec 2026: every row on desktop and phone.
    ("app-chromium", NOVA_DEC03_ASSISTANT_FILE, (
        NOVA_DEC03_ASSISTANT_FILE,
        "row 1: reopened conversation shows the latest message and a reachable question "
        "box",
    )),
    ("app-chromium", NOVA_DEC03_HEARINGS_FILE, (
        NOVA_DEC03_HEARINGS_FILE,
        "row 2: one Past listing date section, each matter once",
    )),
    ("app-chromium", NOVA_DEC03_TEAMS_FILE, (
        NOVA_DEC03_TEAMS_FILE,
        "row 3: deleting a team with members asks first, Cancel keeps it, Delete removes "
        "it",
    )),
    ("app-chromium", NOVA_DEC03_INDIA_CODE_FILE, (
        NOVA_DEC03_INDIA_CODE_FILE,
        "row 4: the Statutes India Code link opens the migrated Act, and section sources "
        "never use the retired host",
    )),
    ("app-chromium", NOVA_DEC03_COURT_FILE, (
        NOVA_DEC03_COURT_FILE,
        "row 5: a court case's Source document opens that judgment in the viewer, not a "
        "court profile",
    )),
    ("app-chromium", NOVA_DEC03_DOCUMENT_FILE, (
        NOVA_DEC03_DOCUMENT_FILE,
        "row 6: an admin deletes a wrongly uploaded document after reviewing its "
        "dependencies; Roles lists documents:delete",
    )),
    ("app-mobile", NOVA_DEC03_ASSISTANT_FILE, (
        NOVA_DEC03_ASSISTANT_FILE,
        "row 1 [mobile]: reopened conversation shows the latest message and a reachable "
        "question box on a phone",
    )),
    ("app-mobile", NOVA_DEC03_HEARINGS_FILE, (
        NOVA_DEC03_HEARINGS_FILE,
        "row 2 [mobile]: one Past listing date section, each matter once on a phone",
    )),
    ("app-mobile", NOVA_DEC03_TEAMS_FILE, (
        NOVA_DEC03_TEAMS_FILE,
        "row 3 [mobile]: the team delete confirmation works on a phone",
    )),
    ("app-mobile", NOVA_DEC03_INDIA_CODE_FILE, (
        NOVA_DEC03_INDIA_CODE_FILE,
        "row 4 [mobile]: the India Code link and section sources work on a phone",
    )),
    ("app-mobile", NOVA_DEC03_COURT_FILE, (
        NOVA_DEC03_COURT_FILE,
        "row 5 [mobile]: the judgment opens readably on a phone without sideways scroll",
    )),
    ("app-mobile", NOVA_DEC03_DOCUMENT_FILE, (
        NOVA_DEC03_DOCUMENT_FILE,
        "row 6 [mobile]: document delete and the Roles permission work on a phone",
    )),
    ("app-chromium", UX_DEC04_FILE, (
        UX_DEC04_FILE,
        "UX-P1 [local-only] a hearing entered with only a date shows no time of day, "
        "and a recorded time is shown as recorded",
    )),
    ("app-chromium", UX_DEC04_FILE, (
        UX_DEC04_FILE,
        "UX-P1 [local-only] a Google Calendar record shows under Google Calendar in "
        "words, never under Sync to Outlook",
    )),
    ("app-chromium", UX_DEC04_FILE, (
        UX_DEC04_FILE,
        "UX-P1 [local-only] Sync to Outlook works while Outlook is connected and is "
        "replaced by Connect once it is disconnected",
    )),
    ("app-mobile", UX_DEC04_FILE, (
        UX_DEC04_FILE,
        "UX-P1 [mobile] [local-only] the hearing day and the calendar line fit a phone "
        "without sideways scroll",
    )),
    ("app-chromium", UX_DEC05_FILE, (
        UX_DEC05_FILE,
        "[local-only] the sidebar shows the daily links and keeps every other page one group away",
    )),
    ("app-chromium", UX_DEC05_FILE, (
        UX_DEC05_FILE,
        "[local-only] a group opened for the current page closes again on leaving, "
        "unless the person opened it",
    )),
    ("app-chromium", UX_DEC05_FILE, (
        UX_DEC05_FILE,
        "[local-only] the landing page leads with the work waiting and the user menu "
        "holds the personal pages",
    )),
    ("app-chromium", UX_DEC05_FILE, (
        UX_DEC05_FILE,
        "[local-only] the search box finds a page, a matter and a client, and Enter "
        "still opens Research",
    )),
    ("app-chromium", UX_DEC05_FILE, (
        UX_DEC05_FILE,
        "[local-only] the search box never shows a matter the person is walled from",
    )),
    ("app-mobile", UX_DEC05_FILE, (
        UX_DEC05_FILE,
        "[mobile][local-only] the phone drawer shows the daily links, opens a group, and "
        "search fits the screen",
    )),
    ("app-chromium", UX_DEC05B_FILE, (
        UX_DEC05B_FILE,
        "[local-only] a matter shows six tabs and More on one row at 1024 px, and the "
        "rest are one click away",
    )),
    ("app-chromium", UX_DEC05B_FILE, (
        UX_DEC05B_FILE,
        "[local-only] every earlier matter tab address still opens its page and marks its tab",
    )),
    ("app-chromium", UX_DEC05B_FILE, (
        UX_DEC05B_FILE,
        "[local-only] the overview and the Hearings tab put the working cards first",
    )),
    ("app-mobile", UX_DEC05B_FILE, (
        UX_DEC05B_FILE,
        "[mobile][local-only] on a phone the matter facts are one compact card and no "
        "tab is off screen",
    )),
    ("app-chromium", UX_DEC05C_FILE, (
        UX_DEC05C_FILE,
        "[local-only] New matter is created from the short form, and the optional fields "
        "under More details are saved",
    )),
    ("app-chromium", UX_DEC05C_FILE, (
        UX_DEC05C_FILE,
        "[local-only] the Cause list opens with tomorrow's list already shown",
    )),
    ("app-chromium", UX_DEC05C_FILE, (
        UX_DEC05C_FILE,
        "[local-only] Admin matter billing takes tax rates as percentages and stores "
        "them unchanged",
    )),
    ("app-chromium", UX_DEC05C_FILE, (
        UX_DEC05C_FILE,
        "[local-only] Ask Workspace starts over the whole workspace in one click",
    )),
    ("app-mobile", UX_DEC05C_FILE, (
        UX_DEC05C_FILE,
        "[mobile][local-only] New matter on a phone: the short form fits and More "
        "details opens in place",
    )),
    ("app-chromium", UX_DEC05D_FILE, (
        UX_DEC05D_FILE,
        "[local-only] a new workspace lands on three first steps and reaches its first "
        "matter in one click",
    )),
    ("app-chromium", UX_DEC05D_FILE, (
        UX_DEC05D_FILE,
        "[local-only] sign-in asks for the work email first and for a workspace address, "
        "in plain words",
    )),
    ("app-chromium", UX_DEC05D_FILE, (
        UX_DEC05D_FILE,
        "[local-only] the surfaces this rework changed have no serious accessibility "
        "violation, with their menus open",
    )),
    ("app-mobile", UX_DEC05D_FILE, (
        UX_DEC05D_FILE,
        "[mobile][local-only] on a phone the first steps, the drawer and a matter have "
        "no serious accessibility violation",
    )),
    ("app-chromium", UX_DEC05E_FILE, (
        UX_DEC05E_FILE,
        "[local-only] an ethical wall also keeps the client from the walled colleague, "
        "on Clients, in search and by address",
    )),
    ("app-chromium", UX_DEC05E_FILE, (
        UX_DEC05E_FILE,
        "[local-only] Ask Workspace keeps a cleared conversation under Earlier "
        "conversations, and it opens to read only",
    )),
    ("app-chromium", UX_DEC05E_FILE, (
        UX_DEC05E_FILE,
        "[local-only] on a tablet the Matters and Notices filters open from a Filters "
        "button, and a laptop is unchanged",
    )),
    ("app-chromium", UX_DEC05E_FILE, (
        UX_DEC05E_FILE,
        "[local-only] the search box offers New matter and opens the form, also from the "
        "Matters page itself",
    )),
    ("app-chromium", UX_DEC05E_FILE, (
        UX_DEC05E_FILE,
        "[local-only] Dispose matter and Reopen matter are in Matter actions on every "
        "matter page, not on the summary card",
    )),
    ("app-chromium", UX_DEC05E_FILE, (
        UX_DEC05E_FILE,
        "[local-only] Admin opens on people, roles and teams, and audit export, storage "
        "and readiness have pages of their own",
    )),
    ("app-chromium", UX_DEC05E_FILE, (
        UX_DEC05E_FILE,
        "[local-only] a page opened by a link is on screen only once its title has "
        "arrived, and its head is never shown in part",
    )),
    ("app-mobile", UX_DEC05E_FILE, (
        UX_DEC05E_FILE,
        "[mobile][local-only] on a phone the matter list comes first and Filters opens above it",
    )),
    ("app-chromium", UX_DEC05F_FILE, (
        UX_DEC05F_FILE,
        "[local-only] every kind of notice keeps its text at 4.5:1 or better, the "
        "coloured kinds on house colours",
    )),
    ("app-chromium", UX_DEC05F_FILE, (
        UX_DEC05F_FILE,
        "[local-only] a notice, its close button and its action button show the house "
        "focus outline from the keyboard",
    )),
    ("app-chromium", UX_DEC06_FILE, (
        UX_DEC06_FILE,
        "[local-only] the search box finds a notice and opens the Notices page on it, "
        "and offers New notice",
    )),
    ("app-chromium", UX_DEC06_FILE, (
        UX_DEC06_FILE,
        "[local-only] on a tablet the Hearings date filter and the Intake tiles open "
        "from a Filters button",
    )),
    ("app-chromium", UX_DEC06_FILE, (
        UX_DEC06_FILE,
        "[local-only] an empty page says what appears there and gives one button to add "
        "the first one",
    )),
    ("app-chromium", UX_DEC06_FILE, (
        UX_DEC06_FILE,
        "[local-only] the matter Overview shows the three latest documents and opens one",
    )),
    ("app-mobile", UX_DEC06_FILE, (
        UX_DEC06_FILE,
        "[mobile][local-only] on a phone the Hearings and Intake filters are behind "
        "Filters and nothing runs off the screen",
    )),
    ("app-chromium", BUGS6_DEC10_CORE_FILE, (
        BUGS6_DEC10_CORE_FILE,
        "Cause list court filters, merged court-item edit, employee dropdown, and "
        "DD-MM-YYYY preview",
    )),
    ("app-chromium", BUGS6_DEC10_CORE_FILE, (
        BUGS6_DEC10_CORE_FILE,
        "Matters portfolio 47 tags dropdown, removed bulk-tag bar, New matter validation, "
        "multi-select tags, and Edit-only tag management",
    )),
    ("app-chromium", BUGS6_DEC10_CORE_FILE, (
        BUGS6_DEC10_CORE_FILE,
        "Bulk upload and bulk update templates include Tags column and auto-conflict "
        "hold workflow",
    )),
    ("app-chromium", BUGS6_DEC10_CORE_FILE, (
        BUGS6_DEC10_CORE_FILE,
        "Clients KYC Verification required default, unverified client linking, and Add/Edit "
        "Client validation",
    )),
    ("app-chromium", BUGS6_DEC10_CORE_FILE, (
        BUGS6_DEC10_CORE_FILE,
        "Portfolio independent 5-row hidden scrollbars and clickable summary cards with "
        "idle over 30d filter",
    )),
    ("app-chromium", BUGS6_DEC10_CORE_FILE, (
        BUGS6_DEC10_CORE_FILE,
        "Matter overview Last Court Order source, centered Run check, Upcoming/Completed "
        "hearing split, Edit/Complete hearing, Provenance, Reminders, Court order validation, "
        "Proceeding Intelligence, Save Note toast, and Compliance Review sync",
    )),
    ("app-chromium", BUGS6_DEC10_CORE_FILE, (
        BUGS6_DEC10_CORE_FILE,
        "Tasks Edit/Delete/Reassign and Notices parity, 3-row hidden scroll, and Manage "
        "notice and links edit modal",
    )),
    ("app-chromium", BUGS6_DEC10_CORE_FILE, (
        BUGS6_DEC10_CORE_FILE,
        "Documents mandatory upload fields, File Q&A full-width without chunk/score badges, "
        "AI Recommendations active state, Strategy title validation, and Communications "
        "descending order, Edit/Delete, and Compose attachment and email validation",
    )),
    ("app-chromium", BUGS6_DEC10_MODULES_FILE, (
        BUGS6_DEC10_MODULES_FILE,
        "Contracts validation, no internal model names, Playbook rules severity sort, Edit, "
        "and Clause Type select, Obligation priority and Edit, Term Suggestion full Edit, "
        "and Clauses hidden scroll",
    )),
    ("app-chromium", BUGS6_DEC10_MODULES_FILE, (
        BUGS6_DEC10_MODULES_FILE,
        "Courts details performance and judges search, Case Tracking without Court Support "
        "Matrix, Ask Workspace search and hidden scroll without model names, and Global "
        "Search direct module navigation",
    )),
    ("app-chromium", BUGS6_DEC10_MODULES_FILE, (
        BUGS6_DEC10_MODULES_FILE,
        "Billing profile validation, individual rate rules CRUD, Usage Report 7-row hidden "
        "scrollbars, no Public Pricing button, Inbound Email alias management, and Workspace "
        "registration Email OTP step",
    )),
    ("app-chromium", BUGS6_DEC10_MODULES_FILE, (
        BUGS6_DEC10_MODULES_FILE,
        "Drafting dynamic template prefill and validation, Compare Revision internal scroll, "
        "Pre-filing Checklist save persistence, High Court profile filtering and regeneration, "
        "Predictive Intelligence Regenerate and Matter Risk Context, and Knowledge Graph "
        "visual SVG canvas",
    )),
    ("app-chromium", BUGS6_DEC10_OC_TEAMS_FILE, (
        BUGS6_DEC10_OC_TEAMS_FILE,
        "Outside Counsel Enhancement multi-task portal invite, permission guard, OC portal "
        "multi-file upload, single-use replace, Submit for Review, Matter Documents label, "
        "Request Changes v2, Approve, and exact task dashboard counts",
    )),
    ("app-chromium", BUGS6_DEC10_OC_TEAMS_FILE, (
        BUGS6_DEC10_OC_TEAMS_FILE,
        "Outside Counsel Invoice Pending Claims to Issue, Approved Spend, Partial and Final "
        "Payments, Reject/Void/Revise, and Draft Invoice Edit lock after issuance",
    )),
    ("app-chromium", BUGS6_DEC10_OC_TEAMS_FILE, (
        BUGS6_DEC10_OC_TEAMS_FILE,
        "Team Management delegated Team Leader member controls, privilege boundaries, "
        "automatic matter access inheritance, and safe removal preserving direct/other-team "
        "access",
    )),
    ("app-mobile", BUGS6_DEC10_CORE_FILE, (
        BUGS6_DEC10_CORE_FILE,
        "Hearings dashboard hidden scroll, clean labels, and DD-MM-YYYY dates [mobile]",
    )),
    ("app-mobile", BUGS6_DEC10_MODULES_FILE, (
        BUGS6_DEC10_MODULES_FILE,
        "Legal Research Back to matter, full-width Answer layout, clickable Source replacing "
        "Blocked, 18-language selector, Employment termination accuracy, and Shepard citation "
        "colour signals [mobile]",
    )),
    ("app-mobile", BUGS6_DEC10_OC_TEAMS_FILE, (
        BUGS6_DEC10_OC_TEAMS_FILE,
        "Outside Counsel Active Counsel dashboard, profile detail & edit, field validation, "
        "and Active/Archive status toggle [mobile]",
    )),
    ("app-mobile", BUGS6_DEC10_OC_TEAMS_FILE, (
        BUGS6_DEC10_OC_TEAMS_FILE,
        "Team Management Create Team Name/Slug/Duplicate validations, Team Details 6 tabs, "
        "Bulk Assign Matters, MatterTeamPicker immediate update without refresh, and "
        "Employee directory teams view [mobile]",
    )),
    ("app-chromium", BUGS7_DEC13_PATENTS_FILE, (
        BUGS7_DEC13_PATENTS_FILE,
        "Patent disclosure validation and duplicate refusal, empty application source guidance, "
        "document and taxonomy alias validation, and uploaded source version availability",
    )),
    ("app-chromium", BUGS7_DEC13_PATENTS_FILE, (
        BUGS7_DEC13_PATENTS_FILE,
        "Patent application field and duplicate identifier validation, party fact validation, "
        "and lifecycle preview validation",
    )),
    ("app-chromium", BUGS7_DEC13_TRADEMARK_FILE, (
        BUGS7_DEC13_TRADEMARK_FILE,
        "Sidebar brand mark stays in app, Nice class picker scrolls cleanly, trademark "
        "identifier validation and duplicate override work, and portfolio search filters dockets",
    )),
    ("app-chromium", BUGS7_DEC13_TRADEMARK_FILE, (
        BUGS7_DEC13_TRADEMARK_FILE,
        "IP document upload validation, bulk classification preview, filing record document "
        "dropdown and transaction corrections, and lifecycle validation",
    )),
    ("app-chromium", BUGS7_DEC13_TRADEMARK_FILE, (
        BUGS7_DEC13_TRADEMARK_FILE,
        "Matter evidence unlinked rejection, physical hearing link hiding, compact calendar "
        "versions, title obligation and cost validation, incident switching, and access grant "
        "editing",
    )),
    ("app-chromium", BUGS7_DEC13_TRADEMARK_FILE, (
        BUGS7_DEC13_TRADEMARK_FILE,
        "Portfolio renewal date ordering validation, automatic export download, and separate "
        "XLSX and CSV portfolio imports",
    )),
    ("app-chromium", BUGSRAM_DEC14_FILE, (
        BUGSRAM_DEC14_FILE,
        "Draft court profile High Court and Supreme Court filtering and dynamic drafting "
        "auto-population across templates",
    )),
    ("app-chromium", BUGSRAM_DEC14_FILE, (
        BUGSRAM_DEC14_FILE,
        "Client Add and Edit field validation and Create Matter field validation including "
        "international postal codes",
    )),
    ("app-chromium", BUGSRAM_DEC14_FILE, (
        BUGSRAM_DEC14_FILE,
        "Direct Outside Counsel work-product document classification, Court details and "
        "Context Explorer consistency, and Smart Sentence case UI labels",
    )),
    ("app-chromium", BUGS8_DEC14_CORE_FILE, (
        BUGS8_DEC14_CORE_FILE,
        "Recently opened matters reorder on open and global DD-MM-YYYY dates validate and "
        "round-trip without reversal",
    )),
    ("app-chromium", BUGS8_DEC14_CORE_FILE, (
        BUGS8_DEC14_CORE_FILE,
        "Task past due date rejection, automated overdue Admin escalation, and read-only "
        "completed hearings",
    )),
    ("app-chromium", BUGS8_DEC14_CORE_FILE, (
        BUGS8_DEC14_CORE_FILE,
        "Mailbox attachment controls, Drive read-only preview, New workspace validation, "
        "tenant playbook scope, predictive signals, and team creation and deletion",
    )),
    ("app-chromium", BUGS8_DEC14_DRAFTING_FILE, (
        BUGS8_DEC14_DRAFTING_FILE,
        "Drafting prefill and semantic validation for Affidavit and Civil Suit in Solo Mode "
        "and Start Drafting",
    )),
    ("app-chromium", BUGS8_DEC14_DRAFTING_FILE, (
        BUGS8_DEC14_DRAFTING_FILE,
        "Multilingual authority search across modes with DD-MM-YYYY dates, latency bounds, "
        "and Intelligent Review completion",
    )),
    ("app-chromium", BUGS8_DEC14_DRAFTING_FILE, (
        BUGS8_DEC14_DRAFTING_FILE,
        "Ask Workspace sticky composer, single Past listing date section, India Code links, "
        "court authority links, and document deletion RBAC",
    )),
    ("app-chromium", CALENDAR_ENH_DEC15_FILE, (
        CALENDAR_ENH_DEC15_FILE,
        "Calendar Agenda view, time slots, filters, quick views, event side panel updates, "
        "and history",
    )),
    ("app-chromium", CALENDAR_ENH_DEC15_FILE, (
        CALENDAR_ENH_DEC15_FILE,
        "Calendar mobile responsive layout across Agenda, time-slotted Day, filters, "
        "side panel, and Year view",
    )),
    ("app-chromium", AISHWARYA_DEC15_FILE, (
        AISHWARYA_DEC15_FILE,
        "IP terminal docket preservation, read-only lifecycle history, evidence scrollbar, "
        "proceedings validation, import templates, and portfolio exports cleanup",
    )),
    ("app-chromium", AISHWARYA_DEC15_FILE, (
        AISHWARYA_DEC15_FILE,
        "Find Authorities Context validation, Citation, Party, Court title hygiene, "
        "Act and Section mode, deduplication, and OCR artifact notices",
    )),
    ("app-chromium", AISHWARYA_DEC15_FILE, (
        AISHWARYA_DEC15_FILE,
        "Draft body client-name auto-replacement, Matter List compact claims, "
        "Shared Teams layout alignment, Smart Sentence case, and mobile responsiveness",
    )),
    ("app-chromium", AISHWARYA_DEC16_FILE, (
        AISHWARYA_DEC16_FILE,
        "Find Authorities Indic OCR hygiene, back-navigation filter retention, citation accuracy, "
        "party hygiene, court captions, and statute language filters",
    )),
    ("app-chromium", AISHWARYA_DEC16_FILE, (
        AISHWARYA_DEC16_FILE,
        "Matters Active and Disposed tabs, Mailbox newest-first ordering and attachment "
        "preview/download, and case tracking sync",
    )),
    ("app-chromium", AISHWARYA_DEC16_FILE, (
        AISHWARYA_DEC16_FILE,
        "Draft body multi-entity synchronization across templates and revisions with mobile "
        "responsiveness",
    )),
    ("app-chromium", AISHWARYA_DEC17_FILE, (
        AISHWARYA_DEC17_FILE,
        "Find Authorities Indic OCR quality notices, number-only partial case-number "
        "classification, and High Court caption resolution",
    )),
    ("app-chromium", AISHWARYA_DEC17_FILE, (
        AISHWARYA_DEC17_FILE,
        "Employee directory Add, Edit, and CSV/XLSX bulk import field-wise validation with "
        "Custom Roles parity",
    )),
    ("app-chromium", AISHWARYA_DEC17_FILE, (
        AISHWARYA_DEC17_FILE,
        "Trademark Portfolio search clear reset, Matter Conflict Check five-record hidden "
        "scrollbar, and Smart Sentence case consistency on desktop and mobile",
    )),
    ("app-chromium", AISHWARYA_DEC21_FILE, (
        AISHWARYA_DEC21_FILE,
        "Hybrid Legal Mode assistant workspace grounding, automatic client invoice email "
        "history, and manual scratch draft creation",
    )),
    ("app-chromium", AISHWARYA_DEC21_FILE, (
        AISHWARYA_DEC21_FILE,
        "Cause List separate court and item columns with persisted hearing notes PDF, eCourts "
        "matter auto-fetch fields, and hearing video conferencing links",
    )),
    ("app-chromium", AISHWARYA_DEC21_FILE, (
        AISHWARYA_DEC21_FILE,
        "Conflict Check button alignment, Matter Court link same-tab navigation, Custom "
        "Court-Wise Cards, Workspace Active Alerts, and cross-India related matters search on "
        "desktop and mobile",
    )),
    ("app-chromium", AISHWARYA_DEC22_FILE, (
        AISHWARYA_DEC22_FILE,
        "Cause List Action header and dedicated Notes column PDF, Official Cause List sync, "
        "collapsible More sidebar accordions, Bulk Upload Status alignment, and Workflows inline "
        "validation",
    )),
    ("app-chromium", AISHWARYA_DEC22_FILE, (
        AISHWARYA_DEC22_FILE,
        "Related Matters cascading court search and deduplicated import, Active Alerts Centre "
        "filters and actions, courtroom VC link resolution, and Case Tracking bulk order import",
    )),
    ("app-chromium", AISHWARYA_DEC22_FILE, (
        AISHWARYA_DEC22_FILE,
        "Outside Counsel Indian lawyers directory search, Matter Portfolio Report customisable "
        "columns with PDF Excel CSV exports, and mobile responsiveness",
    )),
    ("app-chromium", AISHWARYA_DEC23_FILE, (
        AISHWARYA_DEC23_FILE,
        "Outside Counsel honest directory emails, Cause List court and item persistence with "
        "long note expansion, and Official Cause List clean default court",
    )),
    ("app-chromium", AISHWARYA_DEC23_FILE, (
        AISHWARYA_DEC23_FILE,
        "Workspace Active Alerts pagination and authenticated order source viewer, Related "
        "Matters strict input validation, and Matter Portfolio Report clean PDF header",
    )),
    ("app-chromium", AISHWARYA_DEC23_FILE, (
        AISHWARYA_DEC23_FILE,
        "Scratch Draft and Approved Clause text validation, Notices listing balanced layout, "
        "and Vaults validation duplicate guard RBAC deletion and source verification layout",
    )),
    ("app-chromium", AISHWARYA_DEC24_FILE, (
        AISHWARYA_DEC24_FILE,
        "Cause List dynamic Notes expansion on multi-warning rows, global Title Case table "
        "headers, Title Case sidebar headers, and single User guide navigation",
    )),
    ("app-chromium", AISHWARYA_DEC24_FILE, (
        AISHWARYA_DEC24_FILE,
        "IP Client Portal strict Client Name validation and Madrid Portfolio Intake full "
        "field-level validation",
    )),
    ("app-chromium", ASYNC_AI_JOBS_DEC26_FILE, (
        ASYNC_AI_JOBS_DEC26_FILE,
        "Forum and Strategy async recommendations return 202 immediately, survive page reload, "
        "and accurately classify timeouts without grounding mislabeling",
    )),
    ("app-chromium", ASYNC_AI_JOBS_DEC26_FILE, (
        ASYNC_AI_JOBS_DEC26_FILE,
        "Draft generation and Opposing Brief Analysis async endpoints enqueue immediately and "
        "track durable job status",
    )),
    ("app-chromium", DEC28_FILE, (
        DEC28_FILE,
        "Matter overview hover tooltips, clickable open tasks, and tasks assignee filter",
    )),
    ("app-chromium", DEC28_FILE, (
        DEC28_FILE,
        "Ask Workspace User Guide help mode and persistent session attachments across turns and "
        "reload",
    )),
    ("app-chromium", DEC28_FILE, (
        DEC28_FILE,
        "Research Auto Polish reviews before applying and preserves citations",
    )),
    ("app-chromium", DEC28_FILE, (
        DEC28_FILE,
        "Contracts terminated auto-archive, Archived tab, History tab, and Restore",
    )),
    ("app-chromium", DEC28_FILE, (
        DEC28_FILE,
        "Draft inline title editing and Finalize court-rules confirmation dialog",
    )),
    ("app-chromium", DEC28_FILE, (
        DEC28_FILE,
        "Case Tracking independent search criteria and non-blocking CNR hint",
    )),
    ("app-chromium", DEC28_FILE, (
        DEC28_FILE,
        "Notices delivery mode guidance and audited Send via email preview workflow",
    )),
    ("app-chromium", ALERTS_DEC29_FILE, (
        ALERTS_DEC29_FILE,
        "Notification bell navigates directly to action-linked task alerts, marks read, and "
        "preserves deep links through sign-in",
    )),
    ("app-chromium", ALERTS_DEC29_FILE, (
        ALERTS_DEC29_FILE,
        "Prepaid wallet passbook renders billing ledger cleanly with INR precision",
    )),
    ("app-chromium", DEC29_BUGS_FILE, (
        DEC29_BUGS_FILE,
        "User Guide renders ordered steps without JSX artifacts and syncs "
        "trailing-slash mode query",
    )),
    ("app-chromium", DEC29_BUGS_FILE, (
        DEC29_BUGS_FILE,
        "Court monitoring pin cards page creates displays counts drills down and removes cards",
    )),
    ("app-chromium", DEC29_BUGS_FILE, (
        DEC29_BUGS_FILE,
        "Case Tracking accepts partial court and state search and exposes "
        "Find matching case on incomplete bookmarks",
    )),
    ("app-chromium", DEC29_BUGS_FILE, (
        DEC29_BUGS_FILE,
        "Ask Workspace keeps explicit matter scope across multi-turn "
        "follow-up queries and tracks async insights jobs",
    )),
    ("app-chromium", DEC30_BUGS_FILE, (
        DEC30_BUGS_FILE,
        "Ask Workspace retains matter document grounding across multi-turn "
        "natural follow-ups without unavailable errors",
    )),
    ("app-chromium", DEC30_BUGS_FILE, (
        DEC30_BUGS_FILE,
        "IP docket in-app alerts render newest first with formatted DD-MM-YYYY "
        "dates and unverified source badges",
    )),
    ("app-chromium", DEC30_BUGS_FILE, (
        DEC30_BUGS_FILE,
        "Matters menu exposes Bulk upload, Bulk update, and Litigant lookup flows cleanly",
    )),
    ("app-chromium", DEC31_BUGS_FILE, (
        DEC31_BUGS_FILE,
        "IP top navigation exposes secondary IP modules via More IP dropdown "
        "across desktop and phone viewports",
    )),
    ("app-chromium", DEC31_BUGS_FILE, (
        DEC31_BUGS_FILE,
        "DateInput retains DD-MM-YYYY separators during manual typing and "
        "New Matter eCourts lookup populates blank fields",
    )),
    ("app-chromium", DEC31_BUGS_FILE, (
        DEC31_BUGS_FILE,
        "Cause List preview and PDF export populate matched court, judge, "
        "and item numbers and contracts AI endpoints succeed",
    )),
    ("app-chromium", JAN01_TOUR_FILE, (
        JAN01_TOUR_FILE,
        "pricing Talk to sales and homepage Request a demo scroll cleanly "
        "and hand focus to the form even when the hash is already active",
    )),
    ("app-chromium", JAN01_TOUR_FILE, (
        JAN01_TOUR_FILE,
        "Interactive platform tour pops up on first login, traverses screens, "
        "persists completion, and relaunches from topbar, user menu, and guide",
    )),
)


def _app_specs(document):
    def visit(suites):
        for suite in suites:
            yield from suite.get("specs", [])
            yield from visit(suite.get("suites", []))

    return visit(document["suites"])


RAM_DEC02_APP_SKIP = ("app-chromium", RAM_DEC02_PRODUCTION_ONLY[0], RAM_DEC02_PRODUCTION_ONLY)


def test_app_existing_skip_registry_matches_the_retained_native21_identities():
    # Independent pin of ci-4dea-app-native-review01/SKIPPED_ROWS.json identities,
    # projected as (project, relative file, full title path) in native order.
    # The one reviewed addition since is the Ram Dec02 production-only case.
    assert evidence.APP_EXPECTED_SKIPS.count(RAM_DEC02_APP_SKIP) == 1
    retained = tuple(row for row in evidence.APP_EXPECTED_SKIPS if row != RAM_DEC02_APP_SKIP)
    payload = json.dumps(retained, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    assert (
        hashlib.sha256(payload).hexdigest()
        == "dc0b6429606c655e67dfe82e8f9cae29a1472a73a67405e2f2021a2c83d1e738"
    )
    assert Counter(row[0] for row in retained) == {"app-chromium": 20, "app-mobile": 1}
    assert Counter(row[0] for row in evidence.APP_EXPECTED_SKIPS) == {
        "app-chromium": 21,
        "app-mobile": 1,
    }


def _app_arguments(project):
    return [
        "--config=playwright.app.config.ts",
        f"--project={project}",
        "--workers=1",
        "--retries=0",
        "--reporter=list",
        f"--output=test-results/{project}",
    ]


def test_app_required_cases_keep_their_independent_literal_identities():
    assert evidence.APP_REQUIRED_CASES == APP_REQUIRED_NATIVE_CASES


@pytest.mark.parametrize("damage", ["file", "title"])
@pytest.mark.parametrize(
    "required_case",
    [
        pytest.param(APP_REQUIRED_NATIVE_CASES[0], id="control-crawl-contract.spec.ts"),
        pytest.param(APP_REQUIRED_NATIVE_CASES[1], id="watch-acl-query-states.spec.ts"),
        pytest.param(APP_REQUIRED_NATIVE_CASES[2], id="ethical-walls-admin-desktop"),
        pytest.param(APP_REQUIRED_NATIVE_CASES[3], id="ethical-walls-admin-mobile"),
        pytest.param(APP_REQUIRED_NATIVE_CASES[4], id="public-content-desktop-claims"),
        pytest.param(APP_REQUIRED_NATIVE_CASES[5], id="public-content-mobile-claims"),
        *(
            pytest.param(case, id=f"workbook-{case[1]}-{case[0]}-{number}")
            for number, case in enumerate(APP_REQUIRED_NATIVE_CASES[6:])
        ),
    ],
)
def test_app_inventory_rejects_a_replaced_required_case_at_unchanged_counts(
    app_envelopes, damage, required_case
):
    canonical = evidence._json(
        app_envelopes.root / evidence.EVIDENCE / "ci-app-chromium-1" / "canonical-discovery.json"
    )
    required = [
        row for row in canonical["tests"]
        if evidence._app_skip_identity(row) == required_case
    ]
    assert len(required) == 1
    if damage == "file":
        required[0]["file"] = "replaced-app-case.spec.ts"
    else:
        required[0]["title_path"][-1] = "replaced required App case"
    assert Counter(row["project_name"] for row in canonical["tests"]) == _app_reviewed_counts()
    with pytest.raises(evidence.EvidenceError, match="app_canonical_inventory_mismatch"):
        evidence._app_inventory(canonical)


def test_app_inventory_requires_every_motor_vehicles_range_at_unchanged_counts(app_envelopes):
    canonical = evidence._json(
        app_envelopes.root / evidence.EVIDENCE / "ci-app-chromium-1" / "canonical-discovery.json"
    )
    motor = [
        row for row in canonical["tests"]
        if row["file"] == MOTOR_STATUTE_FILE
        and row["title_path"][-1].startswith(evidence.MOTOR_STATUTE_TITLE_PREFIX)
    ]
    assert [row["title_path"][-1] for row in motor] == list(MOTOR_STATUTE_CASES)
    motor[-1]["title_path"] = list(motor[-2]["title_path"])
    assert Counter(row["project_name"] for row in canonical["tests"]) == _app_reviewed_counts()
    with pytest.raises(evidence.EvidenceError, match="motor_vehicles_statute_inventory_mismatch"):
        evidence._app_inventory(canonical)


@pytest.mark.parametrize("case", COMPACT_MATTER_CASES)
@pytest.mark.parametrize("damage", ["title", "suite", "expected_skip"])
def test_app_inventory_requires_both_compact_matter_disclosures(app_envelopes, case, damage):
    canonical = evidence._json(
        app_envelopes.root / evidence.EVIDENCE / "ci-app-chromium-1" / "canonical-discovery.json"
    )
    (row,) = [row for row in canonical["tests"] if evidence._app_skip_identity(row) == case]
    if damage == "expected_skip":
        row["expected_status"] = "skipped"
    else:
        row["title_path"][-1 if damage == "title" else -2] += " changed"
    assert Counter(row["project_name"] for row in canonical["tests"]) == _app_reviewed_counts()
    with pytest.raises(evidence.EvidenceError, match="compact_matter_inventory_mismatch"):
        evidence._app_inventory(canonical)


@pytest.mark.parametrize("width", [0, 1])
@pytest.mark.parametrize("damage", ["renamed", "duplicate_comms", "duplicate_assistant"])
def test_app_inventory_keeps_both_mixed_b5_semantics_at_unchanged_counts(
    app_envelopes, width, damage,
):
    canonical = evidence._json(
        app_envelopes.root / evidence.EVIDENCE / "ci-app-chromium-1" / "canonical-discovery.json"
    )
    project = tuple(APP_COUNTS)[width]
    rows = [row for row in canonical["tests"]
            if row["file"] == BATCH5_BUGS_FILE and row["project_name"] == project]
    assert len(rows) == 2 and rows[0]["id"] != rows[1]["id"]
    if damage == "renamed":
        rows[1]["title_path"][-1] += " changed identity"
    elif damage == "duplicate_comms":
        rows[1]["title_path"] = list(rows[0]["title_path"])
    else:
        rows[0]["title_path"] = list(rows[1]["title_path"])
    assert Counter(row["project_name"] for row in canonical["tests"]) == _app_reviewed_counts()
    with pytest.raises(evidence.EvidenceError, match="batch5_required_case_identity_mismatch"):
        evidence._app_inventory(canonical)


@pytest.mark.parametrize("role,project", APP_ROLES.items())
@pytest.mark.parametrize(
    "damage", ["config", "project", "missing", "extra", "duplicate", "workers", "retry", "output"]
)
def test_fixed_app_role_rejects_unreviewed_scope_before_native_or_mkdir(
    capture, role, project, damage
):
    state = capture
    (state.root / "playwright.app.config.ts").touch()
    arguments = _app_arguments(project)
    if damage == "missing":
        arguments.pop()
    elif damage in {"extra", "duplicate"}:
        arguments.append("--grep=hidden" if damage == "extra" else "--workers=1")
    else:
        index, replacement = {
            "config": (0, "--config=playwright.offline.config.ts"),
            "project": (1, "--project=offline"),
            "workers": (2, "--workers=2"),
            "retry": (3, "--retries=1"),
            "output": (5, "--output=test-results/other"),
        }[damage]
        arguments[index] = replacement
    with pytest.raises(evidence.EvidenceError):
        evidence.run(state.root, role, arguments, env=state.env, launch=state.launch)
    assert state.calls == []
    assert not (state.root / evidence.EVIDENCE).exists()


@pytest.fixture
def app_capture(capture):
    """Full native channels using an offline delegate; no browser/tenant launch."""
    state = capture
    config = state.root / "playwright.app.config.ts"
    config.write_text("// exact offline App source\n", encoding="utf-8")
    state.app_documents = {}
    (state.root / evidence.APP_TEST_DIR).mkdir(parents=True)
    template = copy.deepcopy(state.discovery)
    template["config"]["configFile"] = str(config)
    all_suites = []
    for width, (project, count) in enumerate(_app_reviewed_counts().items()):
        skips = [item for item in evidence.APP_EXPECTED_SKIPS if item[0] == project]
        pinned = skips + [item for item in APP_REQUIRED_NATIVE_CASES if item[0] == project]
        added = [(file, BATCH5_BUGS_CASES[width][number][0] if file == BATCH5_BUGS_FILE else
                  f"{'[mobile] ' if width else ''}B5 {file} case {number}")
                 for file, pair in evidence.BATCH5_CASE_COUNTS.items()
                 for number in range(pair[width])]
        added += [(file, title) for owner, file, title in NOV14_REVIEWED_CASES if owner == project]
        added += [(file, title) for owner, file, title in NOV15_REVIEWED_CASES if owner == project]
        if project == "app-chromium":
            added += [(MOTOR_STATUTE_FILE, title) for title in MOTOR_STATUTE_CASES]
        added_paths = [(file, (file, title)) for file, title in added]
        added_paths += [
            (file, titles) for owner, file, titles in COMPACT_MATTER_CASES if owner == project
        ]
        entries = []
        for index in range(count):
            if index < len(pinned):
                _, file, titles = pinned[index]
            elif index >= APP_COUNTS[project]:
                file, titles = added_paths[index - APP_COUNTS[project]]
            else:
                file, titles = "offline.spec.ts", ("offline.spec.ts", f"App {project} case {index}")
            entries.append((index, file, titles))
        # Playwright lists one project's files in sorted order.
        entries.sort(key=lambda entry: entry[1])
        for index, file, titles in entries:
            (state.root / file).touch(exist_ok=True)
            (state.root / evidence.APP_TEST_DIR / file).touch(exist_ok=True)
            spec = copy.deepcopy(template["suites"][0]["specs"][0])
            spec.update(id=f"app-{project}-{index}", file=file, title=titles[-1])
            test = spec["tests"][0]
            test.update(projectId=project, projectName=project)
            child = {"title": titles[-2], "specs": [spec]}
            for title in reversed(titles[:-2]):
                child = {"title": title, "suites": [child]}
            all_suites.append(child)

    def document(project=None, runtime=False, role=None):
        doc = copy.deepcopy(template)
        doc["stats"]["startTime"] = "2026-10-09T00:00:00.000Z"
        names = [project] if project else list(APP_COUNTS)
        doc["config"]["projects"] = [
            {**template["config"]["projects"][0], "id": name, "name": name} for name in APP_COUNTS
        ]
        doc["suites"] = copy.deepcopy(all_suites)

        def select(suites):
            retained = []
            for suite in suites:
                suite["specs"] = [
                    spec
                    for spec in suite.get("specs", [])
                    if spec["tests"][0]["projectName"] in names
                    and (role is None or evidence._in_app_range(role, spec["file"]))
                ]
                suite["suites"] = select(suite.get("suites", []))
                if suite["specs"] or suite["suites"]:
                    retained.append(suite)
            return retained

        doc["suites"] = select(doc["suites"])
        rows = evidence._inventory(doc, state.env)
        by_id = {row["native_spec_id"]: row for row in rows}
        allowed = set(evidence.APP_EXPECTED_SKIPS)
        skipped = 0
        if runtime:
            for spec in _app_specs(doc):
                native = spec["tests"][0]
                row = by_id[spec["id"]]
                is_skip = evidence._app_skip_identity(row) in allowed
                skipped += int(is_skip)
                native.update(
                    status="skipped" if is_skip else "expected",
                    expectedStatus="skipped" if is_skip else "passed",
                    # Body-level deadlines can differ from --list unchanged.
                    timeout=90000,
                    results=[
                        {
                            "status": "skipped" if is_skip else "passed",
                            "duration": 1,
                            "retry": 0,
                            "errors": [],
                            "annotations": [],
                        }
                    ],
                )
        doc["stats"].update(
            expected=len(rows) - skipped if runtime else 0,
            skipped=skipped if runtime else len(rows),
        )
        return doc

    state.app_canonical = document()
    for role, project in APP_ROLES.items():
        state.app_documents[role] = (
            document(project, role=role), document(project, runtime=True, role=role),
        )
    base_launch = state.launch

    def launch(command, **kwargs):
        invocation = kwargs["env"]["CASEOPS_PW_EVIDENCE_INVOCATION"]
        canonical = invocation.endswith("-canonical")
        role = invocation.removesuffix("-canonical")
        saved_discovery, saved_runtime = state.discovery, state.runtime
        state.path = state.root / evidence.EVIDENCE / role
        state.discovery, state.runtime = state.app_documents[role]
        state.junit_count = sum(1 for _ in _app_specs(state.runtime))
        if canonical:
            assert "--list" in command
            assert not any(arg.startswith("--project=") for arg in command)
            state.discovery = state.app_canonical
        try:
            return base_launch(command, **kwargs)
        finally:
            state.discovery, state.runtime = saved_discovery, saved_runtime

    state.app_launch = launch
    state.app_run = lambda role: evidence.run(
        state.root,
        role,
        _app_arguments(APP_ROLES[role]),
        env=state.env,
        launch=launch,
    )
    return state


@pytest.fixture
def app_envelopes(app_capture):
    state = app_capture
    codes = [state.app_run(role) for role in APP_ROLES]
    assert codes == [0] * len(APP_ROLES)
    return state


def test_app_capture_and_union_bind_all942_native_json_xml_progress_and_preserved22_skips(
    app_envelopes,
):
    state = app_envelopes
    receipt = evidence.validate_app_project_union(state.root, list(APP_ROLES), BASE)
    counts = _app_reviewed_counts()
    assert sum(APP_COUNTS.values()) == 1021
    assert receipt["completed"] and receipt["test_count"] == sum(counts.values())
    assert receipt["expected_skip_count"] == 22
    shards = {
        role: sum(1 for _ in _app_specs(state.app_documents[role][1])) for role in APP_ROLES
    }
    assert [(r["invocation"], r["project"], r["test_count"]) for r in receipt["roles"]] == [
        (role, project, shards[role]) for role, project in APP_ROLES.items()
    ]
    assert [r["file_range"] for r in receipt["roles"]] == [
        list(evidence.APP_FILE_RANGES.get(role, (None, None))) for role in APP_ROLES
    ]
    assert all(shards.values())
    assert sum(shards[role] for role, project in APP_ROLES.items()
               if project == "app-chromium") == counts["app-chromium"]
    assert shards["ci-app-mobile"] == counts["app-mobile"]
    assert sum(r["outcomes"].get("skipped", 0) for r in receipt["roles"][:3]) == 21
    assert receipt["roles"][3]["outcomes"] == {
        "expected": counts["app-mobile"] - 1, "skipped": 1,
    }
    assert receipt["config_sha256"] == evidence._hash(state.root / "playwright.app.config.ts")
    assert len(receipt["canonical_identity_sha256"]) == 64
    assert len(state.calls) == 3 * len(APP_ROLES)
    # Each Chromium range runs exactly its own checked-in files; mobile runs unfiltered.
    for role in APP_ROLES:
        role_calls = [
            command for command, kwargs in state.calls
            if kwargs["env"]["CASEOPS_PW_EVIDENCE_INVOCATION"] == role
        ]
        assert len(role_calls) == 2
        filters = [arg for arg in role_calls[0] if arg.startswith("(?:^|")]
        assert filters == [arg for arg in role_calls[1] if arg.startswith("(?:^|")]
        if role == "ci-app-mobile":
            assert filters == []
            continue
        [pattern] = filters
        names = sorted(path.name for path in (state.root / evidence.APP_TEST_DIR).iterdir())
        matched = [name for name in names if re.search(pattern, f"/repo/tests/e2e/{name}")]
        assert matched == [name for name in names if evidence._in_app_range(role, name)]
        assert matched and not re.search(pattern, f"/repo/tests/e2e/x{matched[0]}")
    for role in APP_ROLES:
        directory = state.root / evidence.EVIDENCE / role
        completion = evidence._json(directory / "completion.json")
        assert set(completion["sha256"]) == evidence.REPORT_FILES | evidence.TESTER_CANONICAL_FILES
        assert all(
            len(r[key]) == 64
            for r in receipt["roles"]
            for key in ("completion_sha256", "exit_sha256")
        )
        assert not (state.root / evidence.EVIDENCE / f"{role}-canonical").exists()


def test_app_native_known_fields_preserve_sanitized_locations_errors_and_network_metadata(
    app_capture,
):
    document = copy.deepcopy(app_capture.app_documents["ci-app-mobile"][1])
    document.update(
        release_sha=BASE, invocation="ci-app-mobile", phase="execution", status="passed"
    )
    native = next(iter(_app_specs(document)))["tests"][0]
    annotation = {
        "type": "skip",
        "description": "Explicit source prerequisite",
        "location": {"file": "tests/e2e/offline.spec.ts", "line": 5, "column": 1},
    }
    native["annotations"] = [annotation]
    attempt = native["results"][0]
    attempt["annotations"] = [annotation]
    attempt["errors"] = [
        {
            "message": "[redacted native test error; outcome retained]",
            "location": annotation["location"],
        }
    ]
    attempt["networkEvidence"] = {
        "status": "retained",
        "name": "sanitized-network-evidence",
        "contentType": "application/json",
        "snapshot": {
            "schemaVersion": 1,
            "drainTimedOut": False,
            "omitted": 0,
            "records": [
                {
                    "route": "auth/session",
                    "method": "GET",
                    "startedAt": "2026-11-03T00:00:00.000Z",
                    "finishedAt": "2026-11-03T00:00:00.001Z",
                    "outcome": "response_completed",
                    "status": 200,
                    "requestId": None,
                    "problemType": None,
                }
            ],
        },
    }
    before = copy.deepcopy(document)
    evidence._app_native_fields(document)
    assert document == before


@pytest.mark.parametrize("route", ["team/list", "team/record", "team/members", "team/member-lead"])
def test_app_team_network_categories_preserve_metadata_and_reject_private_paths(app_capture, route):
    document = copy.deepcopy(app_capture.app_documents["ci-app-mobile"][1])
    document.update(
        release_sha=BASE, invocation="ci-app-mobile", phase="execution", status="passed"
    )
    attempt = next(iter(_app_specs(document)))["tests"][0]["results"][0]
    row = {
        "route": route,
        "method": "GET",
        "startedAt": "2026-11-03T00:00:00.000Z",
        "finishedAt": "2026-11-03T00:00:00.001Z",
        "outcome": "response_completed",
        "status": 200,
        "requestId": None,
        "problemType": None,
    }
    attempt["networkEvidence"] = {
        "status": "retained",
        "name": "sanitized-network-evidence",
        "contentType": "application/json",
        "snapshot": {"schemaVersion": 1, "drainTimedOut": False, "omitted": 0, "records": [row]},
    }
    before = copy.deepcopy(document)
    evidence._app_native_fields(document)
    assert document == before
    row["route"] += "/PRIVATE-TEAM?token=PRIVATE-TOKEN"
    with pytest.raises(evidence.EvidenceError, match="app_raw_native_value_mismatch"):
        evidence._app_native_fields(document)


@pytest.mark.parametrize(
    "damage", ["missing", "duplicate", "legacy", "unknown", "pre_split", "missing_range"]
)
def test_app_union_requires_every_fixed_role_before_reading_artifacts(tmp_path, damage):
    required = list(APP_ROLES)
    if damage == "missing":
        required.pop()
    elif damage == "pre_split":
        required = ["ci-app-chromium", "ci-app-mobile"]
    elif damage == "missing_range":
        required.remove("ci-app-chromium-2")
    else:
        required[1] = {"duplicate": required[0], "legacy": "ci-app", "unknown": "ci-app-tablet"}[
            damage
        ]
    with pytest.raises(evidence.EvidenceError, match="missing_or_duplicate_app_project"):
        evidence.validate_app_project_union(tmp_path, required, BASE)


def test_app_chromium_ranges_are_contiguous_and_cover_every_file_name():
    ranges = [
        evidence.APP_FILE_RANGES[role] for role in APP_ROLES if role in evidence.APP_FILE_RANGES
    ]
    assert [role for role in APP_ROLES if APP_ROLES[role] == "app-chromium"] == list(
        evidence.APP_FILE_RANGES
    )
    assert ranges[0][0] is None and ranges[-1][1] is None
    assert all(left[1] == right[0] for left, right in zip(ranges, ranges[1:], strict=False))
    for name in ("", "a11y.spec.ts", "public-content.spec.ts", "public-content.spec.tr",
                 "ram-2026-10-15-ip-controls.spec.ts", "ram-2026-10-15-ip-controls.spec.tr",
                 "zzz.spec.ts", "sub/dir.spec.ts"):
        owners = [role for role in evidence.APP_FILE_RANGES if evidence._in_app_range(role, name)]
        assert len(owners) == 1, (name, owners)
    assert evidence._in_app_range("ci-app-chromium-2", "public-content.spec.ts")
    assert evidence._in_app_range("ci-app-chromium-1", "public-content.spec.tr")
    assert evidence._in_app_range("ci-app-chromium-3", "ram-2026-10-15-ip-controls.spec.ts")


@pytest.mark.parametrize("role", ["ci-app-chromium", "ci-app-chromium-4", "ci-app-tablet"])
def test_unreviewed_app_invocation_is_rejected_before_native_or_mkdir(capture, role):
    (capture.root / "playwright.app.config.ts").touch()
    with pytest.raises(evidence.EvidenceError, match="unreviewed_app_project_invocation"):
        evidence.run(
            capture.root, role, _app_arguments("app-chromium"),
            env=capture.env, launch=capture.launch,
        )
    assert capture.calls == []
    assert not (capture.root / evidence.EVIDENCE).exists()


def test_empty_app_chromium_range_is_rejected_before_native_or_mkdir(capture):
    (capture.root / "playwright.app.config.ts").touch()
    (capture.root / evidence.APP_TEST_DIR).mkdir(parents=True)
    (capture.root / evidence.APP_TEST_DIR / "a11y.spec.ts").touch()
    with pytest.raises(evidence.EvidenceError, match="empty_app_file_range"):
        evidence.run(
            capture.root, "ci-app-chromium-3", _app_arguments("app-chromium"),
            env=capture.env, launch=capture.launch,
        )
    assert capture.calls == []
    assert not (capture.root / evidence.EVIDENCE).exists()


@pytest.mark.parametrize("damage", ["foreign_row", "dropped_row", "reordered"])
def test_app_chromium_range_selection_must_equal_its_canonical_files(app_capture, damage):
    state = app_capture
    role = "ci-app-chromium-2"
    foreign = next(iter(_app_specs(state.app_documents["ci-app-chromium-1"][0])))
    for document in state.app_documents[role]:
        suites = document["suites"]
        if damage == "foreign_row":
            suites.insert(0, {"title": foreign["file"], "specs": [copy.deepcopy(foreign)]})
        elif damage == "dropped_row":
            suites.pop(0)
        else:
            suites.reverse()
    assert state.app_run(role) != 0
    executed = [
        command for command, kwargs in state.calls
        if kwargs["env"]["CASEOPS_PW_EVIDENCE_INVOCATION"] == role and "--list" not in command
    ]
    assert executed == []


@pytest.mark.parametrize("damage", ["overlap", "dropped", "moved"])
def test_app_union_rejects_overlapping_or_incomplete_chromium_ranges(app_envelopes, damage):
    state = app_envelopes
    first = evidence._json(state.root / evidence.EVIDENCE / "ci-app-chromium-1/results.json")

    def result(doc):
        rows = doc["tests"]
        if damage == "overlap":
            rows[0] = first["tests"][-1]
        elif damage == "dropped":
            rows.pop(0)
        else:
            rows.append(rows.pop(0))

    _app_rewrite(state, "results.json", result, role="ci-app-chromium-2")
    with pytest.raises(evidence.EvidenceError):
        evidence.validate_app_project_union(state.root, list(APP_ROLES), BASE)


def _app_rewrite(state, name, mutate, role="ci-app-mobile"):
    directory = state.root / evidence.EVIDENCE / role
    path = directory / name
    document = evidence._json(path)
    mutate(document)
    path.write_text(json.dumps(document, ensure_ascii=False) + "\n", encoding="utf-8")
    if name not in {"completion.json", "exit.json"}:
        completion_path = directory / "completion.json"
        completion = evidence._json(completion_path)
        completion["sha256"][name] = evidence._hash(path)
        completion_path.write_text(json.dumps(completion) + "\n", encoding="utf-8")


@pytest.mark.parametrize(
    "channel", ["native-discovery.json", "native-results.json", "canonical-native-discovery.json"]
)
@pytest.mark.parametrize(
    "damage",
    [
        "sha",
        "invocation",
        "phase",
        "config",
        "outside",
        "project",
        "workers",
        "missing",
        "duplicate",
        "title",
        "extra_root",
        "extra_case",
        "extra_attempt",
        "stats_extra",
        "annotation_extra",
        "location_extra",
        "global_error_extra",
        "attempt_error_extra",
        "network_extra",
    ],
)
def test_app_validation_reparses_every_rehashed_raw_native_channel(app_envelopes, channel, damage):
    state = app_envelopes

    def mutate(doc):
        if damage == "stats_extra":
            doc["stats"]["requestBody"] = "private"
        elif damage == "global_error_extra":
            doc["errors"] = [{"message": "redacted", "requestBody": "private"}]
        elif damage in {
            "annotation_extra",
            "location_extra",
            "attempt_error_extra",
            "network_extra",
        }:
            native = next(iter(_app_specs(doc)))["tests"][0]
            if damage in {"annotation_extra", "location_extra"}:
                annotation = {"type": "skip", "requestBody": "private"}
                if damage == "location_extra":
                    annotation = {
                        "type": "skip",
                        "location": {
                            "file": "offline.spec.ts",
                            "line": 1,
                            "column": 1,
                            "requestBody": "private",
                        },
                    }
                native["annotations"] = [annotation]
            else:
                if not native["results"]:
                    native["results"] = [{"status": "passed", "retry": 0}]
                attempt = native["results"][0]
                if damage == "attempt_error_extra":
                    attempt["errors"] = [{"message": "redacted", "requestBody": "private"}]
                else:
                    attempt["networkEvidence"] = {
                        "status": "retained",
                        "name": "sanitized-network-evidence",
                        "contentType": "application/json",
                        "snapshot": {
                            "schemaVersion": 1,
                            "drainTimedOut": False,
                            "omitted": 0,
                            "records": [],
                            "requestBody": "private",
                        },
                    }
        elif damage == "extra_root":
            doc["requestBody"] = "unreviewed private channel"
        elif damage in {"extra_case", "extra_attempt"}:
            native = next(iter(_app_specs(doc)))["tests"][0]
            if damage == "extra_case":
                native["stdout"] = ["unreviewed private channel"]
            else:
                native["results"] = [{"attachments": ["unreviewed private channel"]}]
        elif damage in {"sha", "invocation", "phase"}:
            doc[{"sha": "release_sha", "invocation": "invocation", "phase": "phase"}[damage]] = (
                "wrong"
            )
        elif damage == "config":
            doc["config"]["configFile"] = str(state.root / "different.config.ts")
        elif damage == "outside":
            doc["config"]["rootDir"] = str(state.root.parent)
        elif damage == "workers":
            doc["config"]["workers"] = 2
        else:
            specs = list(_app_specs(doc))
            if damage == "project":
                specs[0]["tests"][0]["projectName"] = "app-tablet"
            elif damage == "missing":
                specs[0]["tests"] = []
            elif damage == "duplicate":
                specs[0]["tests"].append(copy.deepcopy(specs[0]["tests"][0]))
            else:
                specs[0]["title"] += " changed"

    _app_rewrite(state, channel, mutate)
    reason = (
        "app_raw_native_unreviewed_field"
        if damage.startswith("extra_") or damage.endswith("_extra")
        else None
    )
    with pytest.raises(evidence.EvidenceError, match=reason):
        evidence.validate_app_project_union(state.root, list(APP_ROLES), BASE)


@pytest.mark.parametrize(
    "damage",
    [
        "unended",
        "retry",
        "repeat",
        "failed",
        "new_skip",
        "removed_skip",
        "missing",
        "duplicate",
        "order",
        "overlap",
        "source",
        "artifact",
        "incomplete",
        "native_exit",
        "phase",
        "canonical_disagreement",
    ],
)
def test_app_union_preserves_all_native_artifact_case_source_and_terminal_fences(
    app_envelopes, damage
):
    state = app_envelopes
    directory = state.root / evidence.EVIDENCE / "ci-app-mobile"
    if damage == "source":
        (state.root / "playwright.app.config.ts").write_text(
            "// changed source\n", encoding="utf-8"
        )
    elif damage == "artifact":
        (directory / "native-results.xml").unlink()
    elif damage in {"incomplete", "native_exit", "phase"}:

        def envelope(doc):
            key, value = {
                "incomplete": ("completed", False),
                "native_exit": ("execution_exit", 7),
                "phase": ("phase", "executing"),
            }[damage]
            doc[key] = value

        _app_rewrite(state, "completion.json", envelope)
    elif damage == "canonical_disagreement":
        _app_rewrite(
            state, "canonical-discovery.json", lambda doc: doc["tests"][0].update(line=999)
        )
    else:

        def result(doc):
            rows = doc["tests"]
            if damage == "unended":
                rows[-1]["results"] = []
            elif damage == "retry":
                rows[-1]["results"][0]["retry"] = 1
            elif damage == "repeat":
                rows[-1]["repeat_each_index"] = 1
            elif damage == "failed":
                rows[-1]["results"][0]["status"] = "failed"
            elif damage == "new_skip":
                assert rows[-1]["status"] == "expected"
                rows[-1].update(status="skipped")
                rows[-1]["results"][0]["status"] = "skipped"
            elif damage == "removed_skip":
                [skipped] = [row for row in rows if row["status"] == "skipped"]
                skipped.update(status="expected")
                skipped["results"][0]["status"] = "passed"
            elif damage == "missing":
                rows.pop()
            elif damage == "duplicate":
                rows[-1] = copy.deepcopy(rows[0])
            elif damage == "order":
                rows.reverse()
            elif damage == "overlap":
                other = evidence._json(
                    state.root / evidence.EVIDENCE / "ci-app-chromium-1/results.json"
                )
                rows[0] = other["tests"][0]
            else:
                raise AssertionError("unsupported App damage")

        _app_rewrite(state, "results.json", result)
    with pytest.raises((evidence.EvidenceError, FileNotFoundError)):
        evidence.validate_app_project_union(state.root, list(APP_ROLES), BASE)


def test_app_union_cli_emits_a_machine_readable_receipt(app_envelopes, monkeypatch, capsys):
    state = app_envelopes
    monkeypatch.setattr(evidence, "ROOT", state.root)
    monkeypatch.setenv("CASEOPS_EXPECTED_RELEASE_SHA", BASE)
    monkeypatch.setattr(
        sys, "argv", ["evidence", "validate", "--required", *APP_ROLES, "--app-project-union"]
    )
    code = evidence.main()
    assert code == 0
    receipt = json.loads(capsys.readouterr().out)
    assert receipt["app_project_union"] == 1
    assert receipt["test_count"] == sum(_app_reviewed_counts().values())


@pytest.mark.parametrize(
    "damage",
    [
        "timestamp_object",
        "duration_bool",
        "duration_nan",
        "duration_large_int",
        "annotation_object",
        "location_object",
        "error_object",
        "network_outcome_object",
        "network_omitted_large_int",
        "network_status_object",
        "title_object",
    ],
)
def test_app_raw_schema_rejects_opaque_or_nonfinite_leaves_after_coherent_rehash(
    app_envelopes, damage
):
    state = app_envelopes
    role = "ci-app-mobile"
    directory = state.root / evidence.EVIDENCE / role
    native = evidence._json(directory / "native-results.json")
    first = next(iter(_app_specs(native)))
    test = first["tests"][0]
    attempt = test["results"][0]
    if damage == "timestamp_object":
        native["stats"]["startTime"] = {"private": "opaque"}
    elif damage.startswith("duration_"):
        native["stats"]["duration"] = {
            "duration_bool": True,
            "duration_nan": float("nan"),
            "duration_large_int": 10**400,
        }[damage]
    elif damage == "annotation_object":
        test["annotations"] = [{"type": "skip", "description": {"private": "opaque"}}]
    elif damage == "location_object":
        test["annotations"] = [{"type": "skip", "location": {"file": {"private": "opaque"}}}]
    elif damage == "error_object":
        attempt["errors"] = [{"message": {"private": "opaque"}}]
    elif damage in {"network_outcome_object", "network_omitted_large_int", "network_status_object"}:
        row = {
            "route": "auth/session",
            "method": "GET",
            "startedAt": "2026-11-03T00:00:00.000Z",
            "finishedAt": "2026-11-03T00:00:00.001Z",
            "outcome": "response_completed",
            "status": 200,
            "requestId": None,
            "problemType": None,
        }
        snapshot = {"schemaVersion": 1, "omitted": 0, "drainTimedOut": False, "records": [row]}
        if damage == "network_outcome_object":
            row["outcome"] = {"private": "opaque"}
        elif damage == "network_status_object":
            row["status"] = {"private": "opaque"}
        else:
            snapshot["omitted"] = 10**400
        attempt["networkEvidence"] = {
            "status": "retained",
            "name": "sanitized-network-evidence",
            "contentType": "application/json",
            "snapshot": snapshot,
        }
    else:
        first["title"] = {"private": "opaque"}
    _app_rewrite(state, "native-results.json", lambda doc: (doc.clear(), doc.update(native)))
    binding = evidence._json(directory / "results.json")["binding"]
    internal = {**binding, "config_path": str(state.root / binding["config"])}
    # Recreate exactly the normalization that previously admitted the opaque
    # raw leaf, then update its completion hash too. This is not a stale-hash test.
    normalized = evidence._native(directory / "native-results.json", internal, {}, "execution")
    normalized["binding"] = binding
    _app_rewrite(state, "results.json", lambda doc: (doc.clear(), doc.update(normalized)))
    with pytest.raises(evidence.EvidenceError, match="app_raw_native_value_mismatch"):
        evidence.validate_app_project_union(state.root, list(APP_ROLES), BASE)


def test_app_raw_schema_rejects_non_string_tags_before_normalization(app_capture):
    document = copy.deepcopy(app_capture.app_documents["ci-app-mobile"][1])
    document.update(
        release_sha=BASE, invocation="ci-app-mobile", phase="execution", status="passed"
    )
    next(iter(_app_specs(document)))["tags"] = [{"private": "opaque"}]
    with pytest.raises(evidence.EvidenceError, match="app_raw_native_value_mismatch"):
        evidence._app_native_fields(document)


@pytest.mark.parametrize("damage", ["reordered", "missing", "foreign", "duplicate"])
def test_app_selected_case_sequence_cannot_be_repaired_by_the_union_checker(app_envelopes, damage):
    state = app_envelopes
    directory = state.root / evidence.EVIDENCE / "ci-app-mobile"
    canonical = evidence._json(directory / "canonical-discovery.json")
    selected = evidence._json(directory / "discovery.json")
    if damage == "reordered":
        selected["tests"].reverse()
    elif damage == "missing":
        selected["tests"].pop()
    elif damage == "foreign":
        selected["tests"][0] = canonical["tests"][0]
    else:
        selected["tests"][-1] = selected["tests"][0]
    with pytest.raises(evidence.EvidenceError, match="app_project_selection_mismatch"):
        evidence._check_app_selection(selected["binding"], selected, canonical)


@pytest.mark.parametrize(
    ("route", "method"),
    [
        ("matter/recommendations", "POST"),
        ("ip/portfolio-families", "GET"),
    ],
)
def test_network_evidence_validator_accepts_recommendations_and_portfolio_families(
    app_capture, capture, route: str, method: str
) -> None:
    diagnostic = {
        "status": "retained",
        "name": "sanitized-network-evidence",
        "contentType": "application/json",
        "snapshot": {
            "schemaVersion": 1,
            "omitted": 0,
            "drainTimedOut": False,
            "records": [
                {
                    "route": route,
                    "method": method,
                    "startedAt": "2026-12-22T01:04:24.154Z",
                    "finishedAt": "2026-12-22T01:04:43.252Z",
                    "outcome": "response_completed",
                    "status": 422,
                    "requestId": "5a5b40a1d7454dedb456398600bce991",
                    "problemType": None,
                }
            ],
        },
    }
    capture.runtime["suites"][0]["specs"][0]["tests"][0]["results"][0]["networkEvidence"] = (
        diagnostic
    )
    assert capture.run() == 0
    evidence.validate(capture.root, ["offline"], BASE)
    result = json.loads((capture.path / "results.json").read_text(encoding="utf-8"))
    assert result["tests"][0]["results"][0]["network_evidence"] == diagnostic

    document = copy.deepcopy(app_capture.app_documents["ci-app-mobile"][1])
    document.update(
        release_sha=BASE, invocation="ci-app-mobile", phase="execution", status="passed"
    )
    attempt = next(iter(_app_specs(document)))["tests"][0]["results"][0]
    attempt["networkEvidence"] = copy.deepcopy(diagnostic)
    evidence._app_native_fields(document)

    bad_document = copy.deepcopy(document)
    bad_attempt = next(iter(_app_specs(bad_document)))["tests"][0]["results"][0]
    bad_attempt["networkEvidence"]["snapshot"]["records"][0]["route"] = (
        f"{route}/private-id?query=secret"
    )
    with pytest.raises(evidence.EvidenceError, match="app_raw_native_value_mismatch"):
        evidence._app_native_fields(bad_document)
