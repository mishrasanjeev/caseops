"""Architectural ratchet: API read/response schemas must not run write-time text-hygiene validators.

Strict input-hygiene helpers in ``caseops_api.services.field_validation`` (such as
``validate_meaningful_text``, ``validate_address_text``, ``validate_person_or_org_name``,
``validate_evidence_reference``, ``validate_ip_identifier``, ``validate_postal_code``, and
``validate_jurisdiction_code``) belong strictly on write/create/update request schemas.
Applying them to response-reachable Pydantic models causes HTTP 500 ``ResponseValidationError``
whenever an older persisted database record predates stricter input-hygiene rules.
"""

from __future__ import annotations

import ast
from pathlib import Path

API_SRC = Path(__file__).resolve().parents[1] / "src" / "caseops_api"

WRITE_HYGIENE_HELPERS = (
    "validate_meaningful_text",
    "validate_address_text",
    "validate_person_or_org_name",
    "validate_evidence_reference",
    "validate_evidence_reference_list",
    "validate_ip_identifier",
    "validate_postal_code",
    "validate_jurisdiction_code",
)


def _response_reachable_classes() -> tuple[set[str], dict[str, tuple[Path, int, bool, set[str]]]]:
    resp_roots: set[str] = set()
    for path in (API_SRC / "api").rglob("*.py"):
        text = path.read_text(encoding="utf-8", errors="ignore")
        if "@router." not in text and "@app." not in text:
            continue
        tree = ast.parse(text)
        for node in ast.walk(tree):
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            if not any(
                "router." in ast.unparse(dec) or "app." in ast.unparse(dec)
                for dec in node.decorator_list
            ):
                continue
            for dec in node.decorator_list:
                if isinstance(dec, ast.Call):
                    for kw in dec.keywords:
                        if kw.arg == "response_model":
                            for sub in ast.walk(kw.value):
                                if isinstance(sub, ast.Name) and sub.id[:1].isupper():
                                    resp_roots.add(sub.id)
            if node.returns is not None:
                for sub in ast.walk(node.returns):
                    if isinstance(sub, ast.Name) and sub.id[:1].isupper():
                        resp_roots.add(sub.id)

    all_classes: dict[str, tuple[Path, int, bool, set[str]]] = {}
    for path in sorted(API_SRC.rglob("*.py")):
        text = path.read_text(encoding="utf-8", errors="ignore")
        if "BaseModel" not in text and "field_validation" not in text:
            continue
        tree = ast.parse(text)
        for node in tree.body:
            if not isinstance(node, ast.ClassDef):
                continue
            src = ast.unparse(node)
            uses_hygiene = any(helper in src for helper in WRITE_HYGIENE_HELPERS)
            refs = {
                sub.id
                for sub in ast.walk(node)
                if isinstance(sub, ast.Name) and sub.id[:1].isupper()
            }
            all_classes[node.name] = (path, node.lineno, uses_hygiene, refs)

    reachable = set(resp_roots)
    queue = list(resp_roots)
    while queue:
        current = queue.pop()
        entry = all_classes.get(current)
        if entry is None:
            continue
        for ref in entry[3]:
            if ref not in reachable and ref in all_classes:
                reachable.add(ref)
                queue.append(ref)
    return reachable, all_classes


def test_no_response_reachable_pydantic_schema_runs_write_hygiene_validators() -> None:
    reachable, all_classes = _response_reachable_classes()
    assert len(reachable) >= 100, "Expected to inspect at least 100 response-reachable models."

    offenders: list[str] = []
    for name in sorted(reachable):
        entry = all_classes.get(name)
        if entry is None:
            continue
        path, lineno, uses_hygiene, _ = entry
        if uses_hygiene:
            offenders.append(f"{path.relative_to(API_SRC)}:{lineno} class {name}")

    assert not offenders, (
        "Response-reachable Pydantic models must not invoke write-time field_validation "
        "text-hygiene helpers (split a *Record base schema for reads instead): "
        + ", ".join(offenders)
    )
