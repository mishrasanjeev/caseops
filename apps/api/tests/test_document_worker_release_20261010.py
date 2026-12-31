from __future__ import annotations

import copy
import importlib
from datetime import UTC, datetime, timedelta
from functools import partial
from pathlib import Path
from types import SimpleNamespace

import pytest

ROOT = Path(__file__).resolve().parents[3]
PROJECT = "perfect-period-305406"
REGION = "asia-south1"
PRIOR = "caseops-api-00488-5sd"
CURRENT = "caseops-api-00489-test"
OLD_SHA = "a" * 40
SHA = "b" * 40
OLD_IMAGE = "registry.invalid/caseops-api@sha256:" + "a" * 64
IMAGE = "registry.invalid/caseops-api@sha256:" + "b" * 64


@pytest.fixture(params=["document", "court", "ai"])
def harness(monkeypatch, request):
    monkeypatch.syspath_prepend(str(ROOT / "scripts"))
    module = importlib.import_module("document_worker_release")
    executor = module.EXECUTORS[request.param]
    state = {
        "current": PRIOR,
        "exists": False,
        "admission": "true",
        "protocol": "1",
        "image": OLD_IMAGE,
        "legacy": True,
        "deleted": False,
        "fail_enable": None,
        "tag": None,
        "traffic": 100,
        "older_age": 60,
        "older_active": "False",
        "older_legacy": True,
        "contract": "valid",
        "calls": [],
    }

    def revision(name):
        new = name == CURRENT
        mode = "cloud_run_job" if new or not state["legacy"] else "local_background"
        if name == "caseops-api-00487-old":
            mode = "local_background" if state["older_legacy"] else "cloud_run_job"
        return {
            "metadata": {"name": name, "labels": {"serving.knative.dev/service": "caseops-api"}},
            "spec": {
                "containers": [
                    {
                        "image": IMAGE if new else OLD_IMAGE,
                        "env": [
                            {"name": "CASEOPS_RELEASE_SHA", "value": SHA if new else OLD_SHA},
                            {"name": executor.mode_key, "value": mode},
                            {"name": executor.target_key, "value": executor.job},
                            {"name": executor.region_key, "value": REGION},
                            {"name": "CASEOPS_GCP_PROJECT_ID", "value": PROJECT},
                            *(state.get("api_env", []) if new else []),
                        ],
                    }
                ]
            },
        }

    def call(arguments, **kwargs):
        state["calls"].append(arguments)
        if arguments[:3] == ["run", "services", "describe"]:
            current = state["current"]
            return {
                "metadata": {"annotations": state.get("service_annotations", {})},
                "spec": {"traffic": state.get("desired_traffic", [
                    {"latestRevision": True, "percent": 100, "tag": state["tag"]},
                ])},
                "status": {
                    "latestReadyRevisionName": current,
                    "latestCreatedRevisionName": current,
                    "traffic": [
                        {
                            "revisionName": current,
                            "percent": state["traffic"],
                            "latestRevision": True,
                        }
                    ],
                    "conditions": [
                        {"type": key, "status": "True"}
                        for key in ["Ready", "RoutesReady", "ConfigurationsReady"]
                    ],
                },
            }
        if arguments[:3] == ["run", "revisions", "describe"]:
            return revision(arguments[3])
        if arguments[:3] == ["run", "revisions", "list"]:
            if "--filter" in arguments:
                return [] if state["deleted"] else [{"metadata": {"name": PRIOR}}]
            names = [state["current"], "caseops-api-00487-old"]
            if state["current"] != PRIOR and not state["deleted"]:
                names.append(PRIOR)
            retired = state.setdefault(
                "retired_at",
                (datetime.now(UTC) - timedelta(minutes=state["older_age"])).isoformat(),
            )
            return [
                {
                    "metadata": {
                        "name": name,
                        "annotations": state.get("older_annotations", {}),
                    },
                    "spec": {"timeoutSeconds": state.get("older_timeout", 120)},
                    "status": {
                        "conditions": [
                            {
                                "type": "Active",
                                "status": "True"
                                if name == state["current"]
                                else state["older_active"],
                                "reason": "Retired",
                                "lastTransitionTime": retired,
                            }
                        ]
                    },
                }
                for name in names
            ]
        if arguments[:3] == ["run", "revisions", "delete"]:
            assert arguments[3] == PRIOR and PRIOR != state["current"]
            assert state["admission"] == "false"
            state["deleted"] = True
            return ""
        if arguments[:3] == ["run", "jobs", "update"]:
            value = arguments[arguments.index("--update-env-vars") + 1].split("=", 1)[1]
            state["admission"] = value
            if value == "true" and state["fail_enable"] == "transport":
                raise module.inventory.InventoryError("ambiguous update")
            return ""
        if arguments[:3] == ["run", "jobs", "describe"]:
            if state["admission"] == "true" and state["fail_enable"] == "readback":
                raise module.inventory.InventoryError("readback unavailable")
            container = {
                "image": state["image"],
                "command": [executor.command],
                "args": list(executor.args),
                "env": [
                    {"name": executor.protocol, "value": state["protocol"]},
                    {"name": executor.admission, "value": state["admission"]},
                    *state.get("job_env", []),
                ],
            }
            if state["contract"] == "bad_command":
                container["command"] = ["caseops-migrate"]
            return {
                "spec": {"template": {"spec": {"template": {"spec": {"containers": [container]}}}}}
            }
        raise AssertionError(arguments)

    monkeypatch.setattr(module, "_call", call)

    def prove(revisions, **kwargs):
        if not revisions:
            return {}
        if state.get("stop_error") or state["older_age"] < 3:
            raise module.inventory.InventoryError("positive stopped-instance evidence unavailable")
        state["stop_proof"] = list(revisions)
        return {name: {"active": 0, "idle": 0, "retired_at": at} for name, at in revisions.items()}

    monkeypatch.setattr(module, "prove_stopped", prove)
    monkeypatch.setattr(module.inventory, "run_job_exists", lambda *args, **kwargs: state["exists"])
    monkeypatch.setattr(
        module.inventory,
        "scheduler_exists",
        lambda *args, **kwargs: state.get("scheduler_exists", state["exists"]),
    )
    return SimpleNamespace(
        inventory=module.inventory,
        stop_proof=module._stop_proof,
        preflight=module.preflight,
        prepare=partial(module.prepare, executor=executor),
        activate=partial(module.activate, executor=executor),
        executor=executor,
        is_ai=executor is module.AI,
        parity_values=module.AI_PARITY_VALUES,
        parity_secrets=module.AI_PARITY_SECRETS,
    ), state


def prepare(module):
    return module.prepare(project=PROJECT, region=REGION, release_sha=SHA)


def activate(module, state, capture):
    state.update(current=CURRENT, image=IMAGE, admission="false", exists=True)
    return module.activate(capture, project=PROJECT, region=REGION, release_sha=SHA, image=IMAGE)


def test_read_only_preflight_never_changes_admission_or_revisions(harness):
    module, state = harness
    state.update(exists=True, legacy=False)
    receipt = module.preflight(project=PROJECT, region=REGION, release_sha=SHA)
    assert receipt["prior_revision"] == PRIOR and state["admission"] == "true"
    assert not any("update" in call or "delete" in call for call in state["calls"])


@pytest.mark.parametrize("change", [
    {"desired_traffic": []},
    {"desired_traffic": [{"latestRevision": True, "percent": 100},
                         {"revisionName": "caseops-api-00487-old", "percent": 0}]},
    {"desired_traffic": [{"revisionName": PRIOR, "percent": 100}]},
    {"desired_traffic": [{"latestRevision": True, "revisionName": PRIOR, "percent": 100}]},
    {"desired_traffic": [{"latestRevision": True, "percent": 99}]},
    {"desired_traffic": "invalid"},
    {"service_annotations": {"run.googleapis.com/scalingMode": "manual"}},
    {"service_annotations": []},
])
def test_desired_routing_or_service_scaling_drift_rejects_before_mutation(harness, change):
    module, state = harness
    state.update(change)
    with pytest.raises(module.inventory.InventoryError):
        prepare(module)
    assert not any("update" in call or "delete" in call for call in state["calls"])


def test_explicit_service_automatic_scaling_is_valid(harness):
    module, state = harness
    state["service_annotations"] = {"run.googleapis.com/scalingMode": "automatic"}
    assert prepare(module)["prior_revision"] == PRIOR


def test_first_release_preserves_rollback_and_proves_stopped_instances_before_admission(harness):
    module, state = harness
    capture = prepare(module)
    assert capture["rollback_image"] == OLD_IMAGE and capture["legacy_api_executor"] is True
    receipt = activate(module, state, capture)
    writes = [call for call in state["calls"] if "delete" in call or "update" in call]
    assert len(writes) == 1 and writes[0][2] == "update"
    assert PRIOR in state["stop_proof"] and not state["deleted"]
    assert receipt["prior_revision_preserved"] == PRIOR and state["admission"] == "true"


def test_existing_independent_worker_disabled_without_destroying_api_revision(harness):
    module, state = harness
    state.update(exists=True, legacy=False)
    capture = prepare(module)
    assert state["admission"] == "false"
    activate(module, state, capture)
    assert not any("delete" in call for call in state["calls"])


@pytest.mark.parametrize(
    "change", [{"protocol": "0"}, {"contract": "bad_command"}, {"scheduler_exists": False}]
)
def test_unknown_protocol_or_partial_install_fails_before_mutation(harness, change):
    module, state = harness
    state.update(exists=True, **change)
    with pytest.raises(module.inventory.InventoryError):
        prepare(module)
    assert not any("update" in call or "delete" in call for call in state["calls"])


@pytest.mark.parametrize(
    "change", [{"tag": "rollback"}, {"traffic": 99}, {"older_active": "True"}, {"older_age": 1}]
)
def test_unverified_legacy_executor_never_passes_prepare(harness, change):
    module, state = harness
    state.update(change)
    with pytest.raises(module.inventory.InventoryError):
        prepare(module)
    assert not any("update" in call for call in state["calls"])


def test_independent_older_revision_still_requires_positive_instance_stop_proof(harness):
    module, state = harness
    state.update(older_age=1, older_legacy=False)
    with pytest.raises(module.inventory.InventoryError, match="stopped-instance"):
        prepare(module)
    assert not any("update" in call for call in state["calls"])


def test_retired_metadata_with_a_surviving_legacy_process_cannot_enable(harness):
    module, state = harness
    capture = prepare(module)
    state["stop_error"] = True
    with pytest.raises(module.inventory.InventoryError, match="stopped-instance"):
        activate(module, state, capture)
    assert state["admission"] == "false"
    assert not any("update" in call or "delete" in call for call in state["calls"])


@pytest.mark.parametrize(
    "field,value",
    [
        ("release_sha", "c" * 40),
        ("executor", "another-queue"),
        ("project", "other-project"),
        ("admission_disabled", False),
        ("rollback_image", "tagged:image"),
    ],
)
def test_stale_capture_cannot_retire_or_enable(harness, field, value):
    module, state = harness
    capture = copy.deepcopy(prepare(module))
    capture[field] = value
    with pytest.raises(module.inventory.InventoryError):
        activate(module, state, capture)
    assert not any("delete" in call or "update" in call for call in state["calls"])


@pytest.mark.parametrize("failure", ["readback", "transport"])
def test_ambiguous_enable_or_readback_disables_again(harness, failure):
    module, state = harness
    capture = prepare(module)
    state["fail_enable"] = failure
    with pytest.raises(module.inventory.InventoryError):
        activate(module, state, capture)
    assert state["admission"] == "false"


def test_cannot_delete_current_revision(harness):
    module, state = harness
    capture = prepare(module)
    capture["prior_revision"] = CURRENT
    capture["prior_release_sha"] = SHA
    capture["rollback_image"] = IMAGE
    with pytest.raises(module.inventory.InventoryError, match="serving"):
        activate(module, state, capture)
    assert not any("delete" in call or "update" in call for call in state["calls"])


def test_expired_history_uses_operational_autoscale_inference_not_stop_deadline(harness):
    module, state = harness
    state["older_age"] = 60 * 24 * 60
    state["older_annotations"] = {"autoscaling.knative.dev/minScale": "1"}
    state["stop_error"] = True
    # No native series is required for the expired history. The prior serving
    # revision is not historical; activation below must still measure it.
    receipt = prepare(module)
    historical = receipt["older_instance_stop_proof"]["caseops-api-00487-old"]
    assert historical["minimum_allocation"] == 0
    assert historical["basis"] == "historical_autoscale_inference"
    assert historical["verdict"] == "operational_retirement_inference_not_physical_stop_proof"
    assert historical["limits"] == [
        "not_native_instance_measurement_or_physical_termination_proof",
        "does_not_release_prior_locks_or_cancel_already_issued_provider_work",
    ]
    assert "drain_bound_seconds" not in historical
    assert "active" not in historical and "zero_samples" not in historical
    with pytest.raises(module.inventory.InventoryError, match="stopped-instance"):
        activate(module, state, receipt)
    assert state["admission"] == "false"


@pytest.mark.parametrize(
    "change", [
        {"older_timeout": None}, {"older_timeout": True}, {"older_timeout": 0},
        {"older_timeout": 3601}, {"older_annotations": []},
        {"older_annotations": {"run.googleapis.com/cpu-throttling": "false"}},
        {"older_annotations": {"run.googleapis.com/scalingMode": "manual"}},
    ],
)
def test_expired_history_requires_actual_request_based_runtime_bounds(harness, change):
    module, state = harness
    state.update(older_age=60 * 24 * 60, **change)
    with pytest.raises(module.inventory.InventoryError, match="runtime bounds"):
        prepare(module)
    assert not any("update" in call or "delete" in call for call in state["calls"])


# Production values of 31 Dec 2026 (read from caseops-api); the secret rows carry
# only a reference.
RETRIEVAL_ENV = {
    "CASEOPS_RERANK_ENABLED": "true",
    "CASEOPS_RERANK_BACKEND": "fastembed",
    "CASEOPS_EMBEDDING_PROVIDER": "voyage",
    "CASEOPS_EMBEDDING_MODEL": "voyage-4-large",
    "CASEOPS_EMBEDDING_DIMENSIONS": "1024",
    "CASEOPS_LLM_PROVIDER": "gemini",
    "CASEOPS_LLM_MODEL": "gemini-3.8-flash",
    "CASEOPS_LLM_MODEL_RECOMMENDATIONS": "gemini-3.8-flash",
    "CASEOPS_LLM_MAX_OUTPUT_TOKENS_RECOMMENDATIONS": "16384",
    "CASEOPS_LLM_GEMINI_PROJECT": "perfect-period-305406",
    "CASEOPS_LLM_GEMINI_LOCATION": "global",
    "CASEOPS_DB_STATEMENT_TIMEOUT_MS": "60000",
    "CASEOPS_DB_LOCK_TIMEOUT_MS": "5000",
    "CASEOPS_DB_IDLE_TRANSACTION_TIMEOUT_MS": "60000",
    "CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS": "caseops-qa;caseops-ip-qa;test-legal",
}


def _rows(
    values: dict,
    secrets=("CASEOPS_EMBEDDING_API_KEY", "CASEOPS_LLM_GEMINI_API_KEY"),
) -> list:
    rows = [{"name": key, "value": value} for key, value in values.items()]
    return rows + [
        {"name": key, "valueFrom": {"secretKeyRef": {"name": "s", "key": "latest"}}}
        for key in secrets
    ]


def test_ai_admission_requires_the_api_research_settings_on_the_job(harness):
    module, state = harness
    assert set(RETRIEVAL_ENV) < set(module.parity_values)
    state.update(api_env=_rows(RETRIEVAL_ENV), job_env=_rows(RETRIEVAL_ENV))
    receipt = activate(module, state, prepare(module))
    assert state["admission"] == "true" and receipt["worker_image"] == IMAGE


@pytest.mark.parametrize(
    ("label", "job"),
    [
        (
            "rerank missing",
            {k: v for k, v in RETRIEVAL_ENV.items() if k != "CASEOPS_RERANK_ENABLED"},
        ),
        ("other embedding model", {**RETRIEVAL_ENV, "CASEOPS_EMBEDDING_MODEL": "voyage-3"}),
        ("other model", {**RETRIEVAL_ENV, "CASEOPS_LLM_MODEL": "gemini-4-neon"}),
        ("other gemini project", {**RETRIEVAL_ENV, "CASEOPS_LLM_GEMINI_PROJECT": "other-project"}),
        ("semantic statutes on one side", {**RETRIEVAL_ENV,
         "CASEOPS_STATUTE_SEMANTIC_RETRIEVAL_ENABLED": "true"}),
    ],
)
def test_ai_admission_refuses_a_job_whose_research_settings_differ(harness, label, job):
    module, state = harness
    if not module.is_ai:
        pytest.skip("parity applies to the AI job only")
    state.update(api_env=_rows(RETRIEVAL_ENV), job_env=_rows(job))
    capture = prepare(module)
    with pytest.raises(module.inventory.InventoryError, match="research settings differ"):
        activate(module, state, capture)
    assert state["admission"] == "false", label
    assert not [call for call in state["calls"] if call[:3] == ["run", "jobs", "update"]
                and "=true" in call[call.index("--update-env-vars") + 1]], label


def test_ai_admission_refuses_a_job_without_the_model_key(harness):
    module, state = harness
    if not module.is_ai:
        pytest.skip("parity applies to the AI job only")
    state.update(
        api_env=_rows(RETRIEVAL_ENV),
        job_env=_rows(RETRIEVAL_ENV, secrets=("CASEOPS_EMBEDDING_API_KEY",)),
    )
    capture = prepare(module)
    with pytest.raises(module.inventory.InventoryError, match="CASEOPS_LLM_GEMINI_API_KEY"):
        activate(module, state, capture)
    assert state["admission"] == "false"


def _batch_harness(monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "scripts"))
    module = importlib.import_module("document_worker_release")
    by_job = {ex.job: name for name, ex in module.EXECUTORS.items()}
    state = {
        "current": PRIOR,
        "exists": {"document": True, "court": True, "ai": True},
        "scheduler_exists": {"document": True, "court": True, "ai": True},
        "admission": {"document": "true", "court": "true", "ai": "true"},
        "protocol": {"document": "1", "court": "1", "ai": "1"},
        "image": {"document": OLD_IMAGE, "court": OLD_IMAGE, "ai": OLD_IMAGE},
        "legacy": {"document": False, "court": False, "ai": False},
        "api_env": _rows(RETRIEVAL_ENV),
        "ai_job_env": _rows(RETRIEVAL_ENV),
        "fail_enable_worker": None,
        "fail_enable_mode": None,
        "calls": [],
        "prove_calls": 0,
    }

    def revision(name):
        new = name == CURRENT
        env = [
            {"name": "CASEOPS_RELEASE_SHA", "value": SHA if new else OLD_SHA},
            {"name": "CASEOPS_GCP_PROJECT_ID", "value": PROJECT},
        ]
        for wname, ex in module.EXECUTORS.items():
            mode = "cloud_run_job" if new or not state["legacy"][wname] else "local_background"
            env.extend([
                {"name": ex.mode_key, "value": mode},
                {"name": ex.target_key, "value": ex.job},
                {"name": ex.region_key, "value": REGION},
            ])
        if new:
            env.extend(state["api_env"])
        return {
            "metadata": {"name": name, "labels": {"serving.knative.dev/service": "caseops-api"}},
            "spec": {"containers": [{"image": IMAGE if new else OLD_IMAGE, "env": env}]},
        }

    def call(arguments, **kwargs):
        state["calls"].append(arguments)
        if arguments[:3] == ["run", "services", "describe"]:
            current = state["current"]
            return {
                "metadata": {"annotations": {}},
                "spec": {"traffic": [{"latestRevision": True, "percent": 100}]},
                "status": {
                    "latestReadyRevisionName": current,
                    "latestCreatedRevisionName": current,
                    "traffic": [
                        {"revisionName": current, "percent": 100, "latestRevision": True}
                    ],
                    "conditions": [
                        {"type": key, "status": "True"}
                        for key in ["Ready", "RoutesReady", "ConfigurationsReady"]
                    ],
                },
            }
        if arguments[:3] == ["run", "revisions", "describe"]:
            return revision(arguments[3])
        if arguments[:3] == ["run", "revisions", "list"]:
            names = [state["current"], "caseops-api-00487-old"]
            if state["current"] != PRIOR:
                names.append(PRIOR)
            retired = state.setdefault(
                "retired_at",
                (datetime.now(UTC) - timedelta(minutes=60)).isoformat(),
            )
            return [
                {
                    "metadata": {"name": name, "annotations": {}},
                    "spec": {"timeoutSeconds": 120},
                    "status": {
                        "conditions": [
                            {
                                "type": "Active",
                                "status": "True" if name == state["current"] else "False",
                                "reason": "Retired",
                                "lastTransitionTime": retired,
                            }
                        ]
                    },
                }
                for name in names
            ]
        if arguments[:3] == ["run", "jobs", "update"]:
            wname = by_job[arguments[3]]
            value = arguments[arguments.index("--update-env-vars") + 1].split("=", 1)[1]
            state["admission"][wname] = value
            if (
                value == "true"
                and state["fail_enable_worker"] == wname
                and state["fail_enable_mode"] == "transport"
            ):
                raise module.inventory.InventoryError(f"ambiguous update on {wname}")
            return ""
        if arguments[:3] == ["run", "jobs", "describe"]:
            wname = by_job[arguments[3]]
            ex = module.EXECUTORS[wname]
            if (
                state["admission"][wname] == "true"
                and state["fail_enable_worker"] == wname
                and state["fail_enable_mode"] == "readback"
            ):
                raise module.inventory.InventoryError(f"readback failed on {wname}")
            env = [
                {"name": ex.protocol, "value": state["protocol"][wname]},
                {"name": ex.admission, "value": state["admission"][wname]},
            ]
            if wname == "ai":
                env.extend(state["ai_job_env"])
            container = {
                "image": state["image"][wname],
                "command": [ex.command],
                "args": list(ex.args),
                "env": env,
            }
            return {
                "spec": {"template": {"spec": {"template": {"spec": {"containers": [container]}}}}}
            }
        raise AssertionError(arguments)

    def prove(revisions, **kwargs):
        state["prove_calls"] += 1
        return {name: {"active": 0, "idle": 0, "retired_at": at} for name, at in revisions.items()}

    monkeypatch.setattr(module, "_call", call)
    monkeypatch.setattr(module, "prove_stopped", prove)
    monkeypatch.setattr(
        module.inventory,
        "run_job_exists",
        lambda job, **_: state["exists"][by_job[job]],
    )
    monkeypatch.setattr(
        module.inventory,
        "scheduler_exists",
        lambda sched, **_: state["scheduler_exists"][
            next(name for name, ex in module.EXECUTORS.items() if ex.scheduler == sched)
        ],
    )
    return module, state


def test_batch_prepare_and_activate_share_single_revision_and_stop_proof_sweep(monkeypatch):
    module, state = _batch_harness(monkeypatch)
    capture = module.prepare_batch(
        project=PROJECT, region=REGION, release_sha=SHA, worker_names=("document", "court", "ai"),
    )
    assert state["prove_calls"] == 1
    list_calls = [c for c in state["calls"] if c[:3] == ["run", "revisions", "list"]]
    assert len(list_calls) == 2
    assert all(v == "false" for v in state["admission"].values())
    assert set(capture["workers"]) == {"document", "court", "ai"}

    state["calls"].clear()
    state["prove_calls"] = 0
    state["current"] = CURRENT
    state["image"] = {"document": IMAGE, "court": IMAGE, "ai": IMAGE}
    receipt = module.activate_batch(
        capture,
        project=PROJECT,
        region=REGION,
        release_sha=SHA,
        image=IMAGE,
        worker_names=("document", "court", "ai"),
    )
    assert state["prove_calls"] == 1
    list_calls = [c for c in state["calls"] if c[:3] == ["run", "revisions", "list"]]
    assert len(list_calls) == 2
    assert all(v == "true" for v in state["admission"].values())
    assert receipt["admission_enabled"] is True
    assert all(row["admission_enabled"] is True for row in receipt["workers"].values())


def test_batch_prepare_validates_all_workers_before_mutating_any(monkeypatch):
    module, state = _batch_harness(monkeypatch)
    state["protocol"]["ai"] = "0"
    with pytest.raises(module.inventory.InventoryError, match="protocol 1"):
        module.prepare_batch(
            project=PROJECT, region=REGION, release_sha=SHA,
            worker_names=("document", "court", "ai"),
        )
    assert not any(c[:3] == ["run", "jobs", "update"] for c in state["calls"])
    assert all(v == "true" for v in state["admission"].values())


def test_batch_activate_enforces_ai_parity_before_mutating_any_worker(monkeypatch):
    module, state = _batch_harness(monkeypatch)
    capture = module.prepare_batch(
        project=PROJECT, region=REGION, release_sha=SHA, worker_names=("document", "court", "ai"),
    )
    state["calls"].clear()
    state["current"] = CURRENT
    state["image"] = {"document": IMAGE, "court": IMAGE, "ai": IMAGE}
    state["ai_job_env"] = _rows({**RETRIEVAL_ENV, "CASEOPS_LLM_MODEL": "wrong-model"})
    with pytest.raises(module.inventory.InventoryError, match="research settings differ"):
        module.activate_batch(
            capture, project=PROJECT, region=REGION, release_sha=SHA, image=IMAGE,
            worker_names=("document", "court", "ai"),
        )
    assert not any(c[:3] == ["run", "jobs", "update"] for c in state["calls"])
    assert all(v == "false" for v in state["admission"].values())


@pytest.mark.parametrize("mode", ["transport", "readback"])
def test_batch_activate_rolls_back_all_attempted_workers_on_partial_failure(monkeypatch, mode):
    module, state = _batch_harness(monkeypatch)
    capture = module.prepare_batch(
        project=PROJECT, region=REGION, release_sha=SHA, worker_names=("document", "court", "ai"),
    )
    state["current"] = CURRENT
    state["image"] = {"document": IMAGE, "court": IMAGE, "ai": IMAGE}
    state["fail_enable_worker"] = "ai"
    state["fail_enable_mode"] = mode
    with pytest.raises(module.inventory.InventoryError):
        module.activate_batch(
            capture, project=PROJECT, region=REGION, release_sha=SHA, image=IMAGE,
            worker_names=("document", "court", "ai"),
        )
    assert state["admission"] == {"document": "false", "court": "false", "ai": "false"}


def test_batch_cli_supports_workers_flag_and_rejects_conflicts(monkeypatch, tmp_path, capsys):
    import json

    module, state = _batch_harness(monkeypatch)
    # Conflict between --worker and --workers fails closed.
    assert module.main([
        "prepare", "--project", PROJECT, "--region", REGION, "--release-sha", SHA,
        "--worker", "document", "--workers", "document,court,ai",
    ]) == 1
    # quiesce-qa rejects --workers.
    assert module.main([
        "quiesce-qa", "--project", PROJECT, "--region", REGION, "--release-sha", SHA,
        "--image", IMAGE, "--workers", "document,court",
    ]) == 1

    # Batch prepare + activate via CLI.
    capsys.readouterr()
    assert module.main([
        "prepare", "--project", PROJECT, "--region", REGION, "--release-sha", SHA,
        "--workers", "document,court,ai",
    ]) == 0
    capture_json = capsys.readouterr().out
    state_file = tmp_path / "workers-state.json"
    state_file.write_text(capture_json, encoding="utf-8")

    state["current"] = CURRENT
    state["image"] = {"document": IMAGE, "court": IMAGE, "ai": IMAGE}
    assert module.main([
        "activate", "--project", PROJECT, "--region", REGION, "--release-sha", SHA,
        "--workers", "document,court,ai", "--state", str(state_file), "--image", IMAGE,
    ]) == 0
    receipt = json.loads(capsys.readouterr().out)
    assert receipt["admission_enabled"] is True
    assert set(receipt["workers"]) == {"document", "court", "ai"}


def test_call_uses_cloud_run_v1_rest_and_paginates_revisions_fail_closed(monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "scripts"))
    module = importlib.import_module("document_worker_release")
    module.inventory.clear_access_token_cache()

    rest_urls: list[str] = []
    gcloud_calls: list[list[str]] = []

    def fake_rest(method, url, *, access_token, **kwargs):
        assert method == "GET" and access_token == "rest-token"
        rest_urls.append(url)
        if "/services/caseops-api" in url:
            return {"kind": "Service"}
        if "/revisions/caseops-api-00488-5sd" in url:
            return {"kind": "Revision"}
        if "/revisions?" in url:
            if "continue=page-2" in url:
                return {"items": [{"metadata": {"name": "caseops-api-00487-old"}}]}
            return {
                "metadata": {"continue": "page-2"},
                "items": [{"metadata": {"name": "caseops-api-00488-5sd"}}],
            }
        if "/jobs/caseops-document-processing" in url:
            return {"kind": "Job"}
        if "/executions/caseops-document-processing-abc12" in url:
            return {"kind": "Execution"}
        raise AssertionError(url)

    def fake_gcloud(args, **kwargs):
        if args == ["auth", "print-access-token"]:
            return "rest-token"
        gcloud_calls.append(args)
        return ""

    monkeypatch.setattr(module.inventory, "_gcp_rest_request", fake_rest)
    monkeypatch.setattr(module.inventory, "run_gcloud", fake_gcloud)

    assert module._call(
        ["run", "services", "describe", "caseops-api", "--format=json"],
        project=PROJECT, region=REGION,
    ) == {"kind": "Service"}
    assert module._call(
        ["run", "revisions", "describe", "caseops-api-00488-5sd", "--format=json"],
        project=PROJECT, region=REGION,
    ) == {"kind": "Revision"}
    listed = module._call(
        [
            "run", "revisions", "list", "--service", "caseops-api",
            "--limit=1001", "--format=json(metadata.name)",
        ],
        project=PROJECT, region=REGION,
    )
    assert [row["metadata"]["name"] for row in listed] == [
        "caseops-api-00488-5sd", "caseops-api-00487-old",
    ]
    assert module._call(
        ["run", "jobs", "describe", "caseops-document-processing", "--format=json"],
        project=PROJECT, region=REGION,
    ) == {"kind": "Job"}
    assert module._call(
        [
            "run", "jobs", "executions", "describe", "caseops-document-processing-abc12",
            "--format=json",
        ],
        project=PROJECT, region=REGION,
    ) == {"kind": "Execution"}
    assert gcloud_calls == []
    assert len(rest_urls) == 6

    # Mutations still go through run_gcloud.
    module._call(
        ["run", "jobs", "update", "caseops-document-processing", "--update-env-vars", "X=1"],
        project=PROJECT, region=REGION, json_result=False,
    )
    assert len(gcloud_calls) == 1

    # Duplicate continue token fails closed.
    monkeypatch.setattr(
        module.inventory,
        "_gcp_rest_request",
        lambda *_, **__: {"metadata": {"continue": "loop"}, "items": [{"metadata": {"name": "a"}}]},
    )
    with pytest.raises(module.inventory.InventoryError, match="pagination token is invalid"):
        module._call(
            ["run", "revisions", "list", "--service", "caseops-api", "--format=json"],
            project=PROJECT, region=REGION,
        )
