#!/usr/bin/env python3
"""Classify changed files for job-level CI gating while failing closed.

Branch protection on ``main`` requires every top-level gate check to report
``success`` on every pull request, so ``ci.yml`` must never use top-level
``on.pull_request.paths`` filters.  Instead, a fast ``changes`` job computes
boolean flags for downstream jobs while keeping every required aggregator job
running and failing closed.

Classification rules are deliberately conservative:
- Non-``pull_request`` events (``schedule``, ``workflow_dispatch``, ``push``,
  or unknown events) emit ``docs_only=false`` and every ``run_*=true``.
  (Push-to-main trimming remains controlled by explicit ``github.event_name !=
  'push'`` guards on the heavy jobs.)
- If ``git diff`` fails or yields zero paths on a pull request, fail closed
  with ``docs_only=false`` and every ``run_*=true``.
- Any unrecognized root, workflow, script, lockfile, license, or fixture path
  defaults to running all affected suites.
"""

from __future__ import annotations

import argparse
import os
import subprocess
from collections.abc import Sequence
from pathlib import Path, PurePosixPath

ALL_TRUE_FLAGS: dict[str, bool] = {
    "docs_only": False,
    "run_api": True,
    "run_statute_evidence": True,
    "run_postgres": True,
    "run_web": True,
    "run_windows_web": True,
    "run_e2e": True,
}

# Exact apps/api/ inputs copied into apps/web/Dockerfile or read by colocated
# web licence/attribution units. Changes here must still run Windows web checks.
_WEB_API_SHARED_EXACT = frozenset(
    {
        "apps/api/pyproject.toml",
        "apps/api/uv.lock",
    }
)
_WEB_API_SHARED_PREFIXES = (
    "apps/api/src/caseops_api/assets/pdf_fonts/",
    "apps/api/vendor/",
)

# Exact files that always trigger the pinned official-statute PDF reproduction job.
_STATUTE_EVIDENCE_EXACT = frozenset(
    {
        ".github/workflows/ci.yml",
        "scripts/ci_change_filter.py",
        "scripts/build_verified_statute_bundle.py",
        "scripts/tests/test_statute_bundle_compiler.py",
        "apps/api/pyproject.toml",
        "apps/api/uv.lock",
        "apps/api/src/caseops_api/assets/india_code_migration.json",
    }
)
_STATUTE_EVIDENCE_PREFIXES = (
    "apps/api/src/caseops_api/services/authorities",
    "apps/api/src/caseops_api/scripts/seed_data/",
    "tests/fixtures/",
)
_STATUTE_EVIDENCE_TOKENS = ("statute", "corpus", "official_statute")


def normalize_path(raw: str) -> str:
    """Return a canonical POSIX relative path."""
    cleaned = raw.strip().replace("\\", "/")
    while cleaned.startswith("./"):
        cleaned = cleaned[2:]
    return cleaned


def is_pure_doc(path: str) -> bool:
    """True only for documentation files with no build/contract coupling.

    ``docs/security/`` (copied into the web Docker image and audited by license
    gates) and ``docs/ip-implementation/`` (YAML governance contracts validated
    by API tests) are intentionally excluded so edits there run full checks.
    """
    if path.startswith("docs/"):
        return not (
            path.startswith("docs/security/")
            or path.startswith("docs/ip-implementation/")
        )
    return "/" not in path and path.lower().endswith(".md")


def is_mobile_only(path: str) -> bool:
    """True for mobile app files outside shared vendor tarballs used by web."""
    return path.startswith("apps/mobile/") and not path.startswith("apps/mobile/vendor/")


def is_pure_api_without_web_license_inputs(path: str) -> bool:
    """True for API-only changes that cannot affect Windows web coverage."""
    if not path.startswith("apps/api/"):
        return False
    if path in _WEB_API_SHARED_EXACT:
        return False
    if any(path.startswith(prefix) for prefix in _WEB_API_SHARED_PREFIXES):
        return False
    return True


def is_statute_evidence_path(path: str) -> bool:
    """True if changing *path* could affect pinned official statute compilation."""
    if path in _STATUTE_EVIDENCE_EXACT:
        return True
    if any(path.startswith(prefix) for prefix in _STATUTE_EVIDENCE_PREFIXES):
        return True
    if path.startswith(("apps/api/src/", "apps/api/tests/")):
        lowered = PurePosixPath(path).as_posix().lower()
        if any(token in lowered for token in _STATUTE_EVIDENCE_TOKENS):
            return True
    return False


def classify_changes(
    event_name: str,
    changed_files: Sequence[str] | None,
) -> dict[str, bool]:
    """Compute CI job flags from GitHub event metadata and changed repo paths."""
    if event_name != "pull_request":
        return dict(ALL_TRUE_FLAGS)

    if not changed_files:
        return dict(ALL_TRUE_FLAGS)

    normalized = [normalize_path(item) for item in changed_files]
    if any(not item for item in normalized):
        return dict(ALL_TRUE_FLAGS)

    docs_only = all(is_pure_doc(path) for path in normalized)
    docs_or_mobile_only = all(
        is_pure_doc(path) or is_mobile_only(path) for path in normalized
    )
    skip_windows_web = all(
        is_pure_doc(path)
        or is_mobile_only(path)
        or is_pure_api_without_web_license_inputs(path)
        for path in normalized
    )

    return {
        "docs_only": docs_only,
        "run_api": not docs_or_mobile_only,
        "run_statute_evidence": any(is_statute_evidence_path(path) for path in normalized),
        "run_postgres": not docs_or_mobile_only,
        "run_web": not docs_or_mobile_only,
        "run_windows_web": not skip_windows_web,
        "run_e2e": not docs_or_mobile_only,
    }


def detect_changed_files(
    *,
    base_sha: str | None,
    head_sha: str | None,
    base_ref: str | None = None,
    cwd: Path | None = None,
) -> list[str] | None:
    """Return changed POSIX file paths for a pull request, or None to fail closed."""
    candidates: list[list[str]] = []
    head = (head_sha or "HEAD").strip() or "HEAD"
    if base_sha and base_sha.strip():
        base = base_sha.strip()
        candidates.append(["git", "diff", "--name-only", "-z", f"{base}...{head}"])
        candidates.append(["git", "diff", "--name-only", "-z", base, head])
    if base_ref and base_ref.strip():
        candidates.append(
            ["git", "diff", "--name-only", "-z", f"origin/{base_ref.strip()}...{head}"]
        )

    for command in candidates:
        result = subprocess.run(
            command,
            cwd=cwd,
            capture_output=True,
            text=False,
            timeout=30,
            check=False,
        )
        if result.returncode == 0:
            raw_entries = result.stdout.decode("utf-8", errors="strict").split("\0")
            files = [entry for entry in raw_entries if entry]
            if files:
                return files
    return None


def write_github_outputs(flags: dict[str, bool], github_output: Path) -> None:
    """Append lowercase boolean outputs to GITHUB_OUTPUT."""
    with github_output.open("a", encoding="utf-8", newline="\n") as handle:
        for key in ALL_TRUE_FLAGS:
            handle.write(f"{key}={str(bool(flags[key])).lower()}\n")


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--event-name",
        default=os.environ.get("GITHUB_EVENT_NAME", ""),
        help="GitHub Actions event name (e.g. pull_request, push, schedule, workflow_dispatch)",
    )
    parser.add_argument("--base-sha", default=None)
    parser.add_argument("--head-sha", default="HEAD")
    parser.add_argument("--base-ref", default=None)
    parser.add_argument("--github-output", type=Path, default=None)
    args = parser.parse_args(argv)

    changed: list[str] | None = None
    if args.event_name == "pull_request":
        changed = detect_changed_files(
            base_sha=args.base_sha,
            head_sha=args.head_sha,
            base_ref=args.base_ref,
        )

    flags = classify_changes(args.event_name, changed)
    if args.github_output is not None:
        write_github_outputs(flags, args.github_output)

    count = 0 if changed is None else len(changed)
    print(f"event={args.event_name or 'unknown'} changed_files={count}")
    for key in ALL_TRUE_FLAGS:
        print(f"  {key}={str(bool(flags[key])).lower()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
