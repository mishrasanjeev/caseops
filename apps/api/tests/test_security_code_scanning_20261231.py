"""Regression guards for Dec 31, 2026 Code Scanning & Dependabot remediations.

Covers:
- #1181 (py/log-injection): virus_scan.reject_if_infected sanitizes untrusted
  filename and scanner detail before writing warning logs.
- #1170 (py/regex/unmatchable-dollar): authority_captions._INLINE_CAPTION_RE
  uses end-of-string \\Z without an unmatchable $ while matching identically.
- #1340 (py/uninitialized-local-variable): workspace_assistant._private_query_embedding
  never raises UnboundLocalError when an import or call inside try fails.
- #1235-#1241: deploy-mobile-android-play.py ELF32/ELF64 alignment checks and
  secure_delete_file error tolerance.
- All 50 py/cyclic-import remediations: refactored billing, wallet, safety,
  notifications, retrieval, recommendations, and litigation strategy modules
  stay strictly acyclic (zero SCCs containing any watched module).
"""

from __future__ import annotations

import ast
import importlib.util
import logging
import struct
from collections import defaultdict
from pathlib import Path

import pytest
from fastapi import HTTPException

from caseops_api.services import authority_captions, virus_scan, workspace_assistant

API_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = API_ROOT.parents[1]


def test_virus_scan_warning_log_sanitizes_control_and_newline_characters(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    sample = tmp_path / "sample.pdf"
    sample.write_bytes(b"%PDF-1.4\n")

    monkeypatch.setattr(virus_scan, "_config_from_env", lambda: ("127.0.0.1", 3310, 2.0, False))
    monkeypatch.setattr(
        virus_scan,
        "scan_file_for_viruses",
        lambda _path: virus_scan.ScanResult(
            status="error",
            signature=None,
            detail="scanner down\r\nforged-detail\x1b[31m\x00tail",
        ),
    )

    records: list[logging.LogRecord] = []

    class _CaptureHandler(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            records.append(record)

    handler = _CaptureHandler(level=logging.WARNING)
    prev_level = virus_scan.logger.level
    was_disabled = virus_scan.logger.disabled
    virus_scan.logger.disabled = False
    virus_scan.logger.setLevel(logging.WARNING)
    virus_scan.logger.addHandler(handler)
    evil_filename = "petition.pdf\r\nWARNING Forged Admin Login\x00\x1b[2J"
    try:
        result = virus_scan.reject_if_infected(sample, filename=evil_filename)
    finally:
        virus_scan.logger.removeHandler(handler)
        virus_scan.logger.setLevel(prev_level)
        virus_scan.logger.disabled = was_disabled

    assert result.status == "error"
    assert len(records) == 1
    rendered = records[0].getMessage()
    assert "\n" not in rendered
    assert "\r" not in rendered
    assert "\x00" not in rendered
    assert "\x1b" not in rendered
    assert "petition.pdf" in rendered
    assert "scanner down" in rendered


def test_virus_scan_still_rejects_infected_and_required_errors(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    sample = tmp_path / "sample.pdf"
    sample.write_bytes(b"%PDF-1.4\n")

    monkeypatch.setattr(virus_scan, "_config_from_env", lambda: ("127.0.0.1", 3310, 2.0, True))
    monkeypatch.setattr(
        virus_scan,
        "scan_file_for_viruses",
        lambda _path: virus_scan.ScanResult(status="infected", signature="Eicar-Signature"),
    )
    with pytest.raises(HTTPException) as exc_inf:
        virus_scan.reject_if_infected(sample, filename="eicar.pdf")
    assert exc_inf.value.status_code == 400

    monkeypatch.setattr(
        virus_scan,
        "scan_file_for_viruses",
        lambda _path: virus_scan.ScanResult(status="error", signature=None, detail="unreachable"),
    )
    with pytest.raises(HTTPException) as exc_err:
        virus_scan.reject_if_infected(sample, filename="upload.pdf")
    assert exc_err.value.status_code == 503


def test_inline_caption_regex_avoids_unmatchable_dollar_and_preserves_matches() -> None:
    pattern = authority_captions._INLINE_CAPTION_RE.pattern
    assert "$" not in pattern
    assert r"\Z" in pattern

    cases = [
        (
            "State of Maharashtra v. Acme Co. Pvt. Ltd.",
            "State of Maharashtra",
            "Acme Co. Pvt. Ltd.",
        ),
        ("Alpha Corp v. Beta Industries\nNext line", "Alpha Corp", "Beta Industries"),
        ("Alpha Corp v. Beta Industries; trailing note", "Alpha Corp", "Beta Industries"),
        ("Alpha Corp v. Beta Industries... Appellant", "Alpha Corp", "Beta Industries"),
        ("Alpha Corp v. Beta Industries, C.M.A. 123", "Alpha Corp", "Beta Industries"),
        (
            "Acme Co. Ltd. v. Dr. R. K. Sharma. The appeal was heard",
            "Acme Co. Ltd.",
            "Dr. R. K. Sharma",
        ),
    ]
    for sample, expected_left, expected_right in cases:
        match = authority_captions._INLINE_CAPTION_RE.search(sample)
        assert match is not None, f"Failed to match: {sample!r}"
        assert match.group("left").strip() == expected_left
        assert match.group("right").strip() == expected_right


def test_private_query_embedding_fails_open_without_unbound_local_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class _FakeScalarResult:
        def all(self) -> list[str]:
            return ["text-embedding-004"]

    class _FakeSession:
        def scalars(self, _stmt):
            return _FakeScalarResult()

    def _boom(*_args, **_kwargs):
        raise RuntimeError("embedding provider unavailable")

    monkeypatch.setattr(
        "caseops_api.services.embeddings.build_provider",
        _boom,
    )
    result = workspace_assistant._private_query_embedding(
        _FakeSession(),  # type: ignore[arg-type]
        company_id="company-1",
        query="arbitration award limitation",
    )
    assert result is None


def test_refactored_service_modules_have_no_cyclic_imports() -> None:
    src_root = API_ROOT / "src"
    graph: dict[str, set[str]] = defaultdict(set)
    for py_path in sorted(src_root.rglob("*.py")):
        rel = py_path.relative_to(src_root).with_suffix("")
        parts = list(rel.parts)
        if parts[-1] == "__init__":
            parts = parts[:-1]
        mod = ".".join(parts)
        tree = ast.parse(py_path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and (node.module or "").startswith("caseops_api."):
                graph[mod].add(node.module)
            elif isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name.startswith("caseops_api."):
                        graph[mod].add(alias.name)

    index_counter = [0]
    stack: list[str] = []
    lowlink: dict[str, int] = {}
    index: dict[str, int] = {}
    on_stack: set[str] = set()
    sccs: list[list[str]] = []

    def strongconnect(node_name: str) -> None:
        index[node_name] = lowlink[node_name] = index_counter[0]
        index_counter[0] += 1
        stack.append(node_name)
        on_stack.add(node_name)
        for neighbor in sorted(graph.get(node_name, ())):
            if neighbor not in index:
                strongconnect(neighbor)
                lowlink[node_name] = min(lowlink[node_name], lowlink[neighbor])
            elif neighbor in on_stack:
                lowlink[node_name] = min(lowlink[node_name], index[neighbor])
        if lowlink[node_name] == index[node_name]:
            comp: list[str] = []
            while True:
                member = stack.pop()
                on_stack.remove(member)
                comp.append(member)
                if member == node_name:
                    break
            if len(comp) > 1:
                sccs.append(sorted(comp))

    all_nodes = sorted(set(graph) | {target for targets in graph.values() for target in targets})
    for node_name in all_nodes:
        if node_name not in index:
            strongconnect(node_name)

    acyclic_modules = {
        "caseops_api.services.finance_references",
        "caseops_api.services.saas_billing_core",
        "caseops_api.services.saas_wallet_and_invoicing",
        "caseops_api.services.saas_billing",
        "caseops_api.services.production_safety",
        "caseops_api.services.phone_notifications",
        "caseops_api.services.private_retrieval",
        "caseops_api.services.litigation_strategy",
        "caseops_api.services.recommendations",
        "caseops_api.services.notifications_admin",
    }
    cyclic_hits = [mod for comp in sccs for mod in comp if mod in acyclic_modules]
    assert cyclic_hits == [], f"Unexpected import cycle involving: {cyclic_hits}"


def test_deploy_mobile_android_play_elf_alignment_32bit_and_64bit(tmp_path: Path) -> None:
    script_path = REPO_ROOT / "scripts" / "deploy-mobile-android-play.py"
    spec = importlib.util.spec_from_file_location("deploy_mobile_android_play", script_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    # Minimal 32-bit little-endian ELF with one PT_LOAD aligned to 4096 bytes.
    elf32 = bytearray(52 + 32)
    elf32[0:4] = b"\x7fELF"
    elf32[4] = 1  # ELF32
    elf32[5] = 1  # little-endian
    struct.pack_into("<I", elf32, 28, 52)  # e_phoff
    struct.pack_into("<HH", elf32, 42, 32, 1)  # e_phentsize, e_phnum
    struct.pack_into("<I", elf32, 52, 1)  # p_type = PT_LOAD
    struct.pack_into("<I", elf32, 52 + 28, 4096)  # p_align
    assert mod.verify_elf_load_alignments(bytes(elf32), "armeabi-v7a") == [4096]

    # Minimal 64-bit little-endian ELF with one PT_LOAD aligned to 16384 bytes.
    elf64 = bytearray(64 + 56)
    elf64[0:4] = b"\x7fELF"
    elf64[4] = 2  # ELF64
    elf64[5] = 1  # little-endian
    struct.pack_into("<Q", elf64, 32, 64)  # e_phoff
    struct.pack_into("<HH", elf64, 54, 56, 1)  # e_phentsize, e_phnum
    struct.pack_into("<I", elf64, 64, 1)  # p_type = PT_LOAD
    struct.pack_into("<Q", elf64, 64 + 8, 16384)  # p_offset
    struct.pack_into("<Q", elf64, 64 + 16, 16384)  # p_vaddr
    struct.pack_into("<Q", elf64, 64 + 48, 16384)  # p_align
    assert mod.verify_elf_load_alignments(bytes(elf64), "arm64-v8a") == [16384]

    # Offset/vaddr mismatch mod 16384 must be rejected on 64-bit ABI.
    struct.pack_into("<Q", elf64, 64 + 16, 16384 + 4096)
    with pytest.raises(mod.ReleasePipelineError, match="STORE_AAB_16K_ABI_OFFSET_MISMATCH"):
        mod.verify_elf_load_alignments(bytes(elf64), "arm64-v8a")

    # secure_delete_file shreds and removes an existing file cleanly.
    secret_file = tmp_path / "temp-secret.key"
    secret_file.write_bytes(b"super-secret-material")
    mod.secure_delete_file(secret_file)
    assert not secret_file.exists()


def test_refactored_services_have_no_unused_module_globals() -> None:
    """Prevent py/unused-global-variable regressions across refactored service modules."""
    services_dir = API_ROOT / "src" / "caseops_api" / "services"
    watched = [
        "phone_notifications.py",
        "notifications_admin.py",
        "notification_delivery.py",
        "saas_billing.py",
        "saas_billing_core.py",
        "saas_wallet_and_invoicing.py",
        "finance_references.py",
        "production_safety.py",
        "recommendations.py",
        "litigation_strategy.py",
    ]
    unused_by_file: dict[str, list[str]] = {}
    for filename in watched:
        tree = ast.parse((services_dir / filename).read_text(encoding="utf-8"))
        assigned: set[str] = set()
        for node in tree.body:
            if isinstance(node, ast.Assign):
                for target in node.targets:
                    if isinstance(target, ast.Name):
                        assigned.add(target.id)
            elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
                assigned.add(node.target.id)
        used = {
            node.id
            for node in ast.walk(tree)
            if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load)
        }
        leftovers = sorted(name for name in assigned - used if name != "__all__")
        if leftovers:
            unused_by_file[filename] = leftovers
    assert unused_by_file == {}

