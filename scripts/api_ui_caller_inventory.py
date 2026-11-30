"""Find mutating API routes that no web or mobile screen calls.

A route that changes data but has no caller in apps/web or apps/mobile is an
"API-only" feature: the screen may display or filter on what it writes, but
no user can write it. The Uday workbook of 2026-11-29 found two such features
(Matter tags and claim amounts) that had been marked implemented for months.

`python scripts/api_ui_caller_inventory.py` prints the uncalled routes.
`python scripts/api_ui_caller_inventory.py --check` fails when the result
differs from docs/quality/API_ROUTES_WITHOUT_UI_CALLER.json: a new uncalled
route needs a reviewed waiver entry (or a screen), and an entry whose route
gained a caller or disappeared must be removed so the list only shrinks.

The matcher is static. It reads string and template literals that start with
/api/, resolves simple path-helper constants in the same file, treats any
${...} segment as a wildcard and reads `method:` from the following lines.
A literal whose method cannot be read counts only for a path with no GET
route; where a GET exists it is assumed to be that GET.

This is a route-level check. It cannot see a field that a called route
accepts but no form sends (the claim amount was such a field); field parity
stays a review duty, recorded in AGENTS.md.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
WAIVER_PATH = REPO_ROOT / "docs" / "quality" / "API_ROUTES_WITHOUT_UI_CALLER.json"
CLIENT_DIRS = (
    "apps/web/lib",
    "apps/web/app",
    "apps/web/components",
    "apps/web/hooks",
    "apps/mobile/src",
    "apps/mobile/app",
)
MUTATING = {"POST", "PUT", "PATCH", "DELETE"}
_BACKSLASH = "\\"


def mutating_routes() -> list[tuple[str, str]]:
    sys.path.insert(0, str(REPO_ROOT / "apps" / "api" / "src"))
    from fastapi.routing import APIRoute

    from caseops_api.main import app

    found: set[tuple[str, str]] = set()
    for route in app.routes:
        if isinstance(route, APIRoute):
            for method in route.methods & MUTATING:
                found.add((method, route.path))
    return sorted(found, key=lambda item: (item[1], item[0]))


def _client_files() -> list[Path]:
    files: list[Path] = []
    for relative in CLIENT_DIRS:
        base = REPO_ROOT / relative
        if not base.exists():
            continue
        for path in base.rglob("*"):
            if path.suffix not in {".ts", ".tsx"} or "node_modules" in path.parts:
                continue
            name = path.name
            if ".test." in name or ".spec." in name or name == "openapi-types.ts":
                continue
            if "__tests__" in path.parts:
                continue
            files.append(path)
    return sorted(files)


def _scan_template(text: str, start: int) -> tuple[int, str]:
    index = start + 1
    parts: list[str] = []
    while index < len(text):
        char = text[index]
        if char == _BACKSLASH:
            parts.append(text[index : index + 2])
            index += 2
            continue
        if char == "`":
            return index, "".join(parts)
        if char == "$" and index + 1 < len(text) and text[index + 1] == "{":
            depth = 1
            cursor = index + 2
            while cursor < len(text) and depth:
                if text[cursor] == "{":
                    depth += 1
                elif text[cursor] == "}":
                    depth -= 1
                elif text[cursor] == "`":
                    cursor, _ = _scan_template(text, cursor)
                cursor += 1
            parts.append(text[index:cursor])
            index = cursor
            continue
        parts.append(char)
        index += 1
    return index, "".join(parts)


_PLACEHOLDER = re.compile(r"\$\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}")
_METHOD = re.compile(r"method\s*:\s*[`\"'](\w+)[`\"']")
_MUTATING_WRAPPER = re.compile(
    r"\b\w*(?:[Mm]utate|[Mm]utation|[Pp]ost|[Pp]ut|[Pp]atch|[Dd]elete|[Ss]ubmit|[Uu]pload)\w*(?:<[^>]*>)?\(\s*$"
)
_DECLARATION = re.compile(r"\n(?:export\s+)?(?:async\s+)?function\s|\nexport\s+const\s")
# A fetch to an absolute URL, e.g. `${API_BASE_URL}/api/portal/...`: one
# leading base constant before /api/ is the origin, not part of the path.
_BASE_PREFIX = re.compile(r"^\$\{\s*\w+\s*\}(?=/api/)")


def _strip_base(body: str) -> str:
    return _BASE_PREFIX.sub("", body, count=1)


def client_calls() -> list[tuple[str | None, str]]:
    """(method or None, normalised path with {} wildcards) for each literal."""

    calls: list[tuple[str | None, str]] = []
    for path in _client_files():
        text = path.read_text(encoding="utf-8", errors="ignore")
        text = re.sub(r'"([^"\n`$]*/[^"\n`$]*)"', lambda m: "`" + m.group(1) + "`", text)
        text = re.sub(r"'([^'\n`$]*/[^'\n`$]*)'", lambda m: "`" + m.group(1) + "`", text)
        text = re.sub(r"`\s*\+\s*`", "", text)
        literals: list[tuple[int, str]] = []
        cursor = 0
        while True:
            cursor = text.find("`", cursor)
            if cursor < 0:
                break
            end, body = _scan_template(text, cursor)
            literals.append((cursor, body))
            cursor = end + 1
        helpers: dict[str, str] = {}
        for position, body in literals:
            before = text[max(0, position - 200) : position]
            match = re.search(
                r"(?:const|let)\s+(\w+)\s*(?::\s*[\w<>\[\]| ]+)?=\s*"
                r"(?:\([^)]*\)\s*(?::\s*\w+\s*)?=>\s*)?$",
                before,
            ) or re.search(r"function\s+(\w+)\s*\([^)]*\)\s*(?::\s*\w+\s*)?\{\s*return\s*$", before)
            if match and (body.startswith("/api") or body.startswith("${")):
                helpers.setdefault(match.group(1), body)

        def resolve(body: str, depth: int = 0, helpers: dict[str, str] = helpers) -> str:
            if depth > 3:
                return body

            def substitute(found: re.Match[str]) -> str:
                name = found.group(1)
                if name in helpers and helpers[name] != body:
                    return resolve(helpers[name], depth + 1, helpers)
                return found.group(0)

            return re.sub(r"\$\{\s*(\w+)\s*(?:\([^{}]*\))?\s*\}", substitute, body)

        # A client module may prefix every relative path with one base constant
        # (lib/platform/client.ts: const PREFIX = "/api/platform-console").
        prefixes = [
            body
            for position, body in literals
            if re.fullmatch(r"/api/[\w/-]+", body)
            and re.search(r"const\s+\w+\s*=\s*$", text[max(0, position - 80) : position])
        ]
        # A path constant passed as a bare argument, e.g. apiRequest(BASE, {...}),
        # is a call site of its own: read it there, with that call's method.
        # So is a path helper invoked as a function, e.g. renditionsPath(a, b).
        for name, body in list(helpers.items()):
            pattern = r"\(\s*" + re.escape(name) + r"\s*[,)]|\b" + re.escape(name) + r"\("
            for hit in re.finditer(pattern, text):
                before = text[max(0, hit.start() - 12) : hit.start()]
                # Skip the declaration itself and calls inside a ${...} template
                # (the template literal is the call site there).
                if not re.search(r"function\s+$|const\s+$|\$\{\s*$", before):
                    literals.append((hit.start(), body))
        literals.sort()
        api_starts = [
            position for position, body in literals if _strip_base(body).startswith("/api")
        ]
        for position, literal in literals:
            literal = _strip_base(resolve(literal))
            if literal.startswith("/api/"):
                candidates = [literal]
            elif prefixes and literal.startswith("/"):
                candidates = [prefix + literal for prefix in prefixes]
            else:
                continue
            # Read `method:` only from this call: stop at the next API literal or
            # the next top-level declaration, so a later function's method is
            # never borrowed.
            following = [start for start in api_starts if start > position]
            end = min(position + 700, following[0] if following else len(text))
            window = _DECLARATION.split(text[position:end], maxsplit=1)[0]
            method = _METHOD.search(window)
            call_method = method.group(1).upper() if method else None
            # A wrapper named for a write (portalMutate(path, {body})) sets the
            # method itself: it calls some mutating method on this path.
            preceding = text[max(0, position - 60) : position]
            if call_method is None and _MUTATING_WRAPPER.search(preceding):
                call_method = "MUTATING"
            for candidate in candidates:
                normalised = _PLACEHOLDER.sub("{}", candidate).split("?")[0].split("#")[0]
                calls.append((call_method, normalised))
    return calls


def _segments(path: str) -> list[str]:
    return path.strip("/").split("/")


def _path_matches(route_path: str, literal: str) -> bool:
    route = _segments(route_path)
    for variant in {literal, re.sub(r"/?\{\}$", "", literal)}:
        segments = _segments(variant)
        if len(route) != len(segments):
            continue
        # A route parameter may take a literal segment, and a ${...} segment may
        # stand for a fixed route segment, but one match may not need both:
        # /api/contracts/tenant-playbooks/{} is not /api/contracts/{id}/clauses.
        param_took_literal = wildcard_took_fixed = False
        for expected, actual in zip(route, segments, strict=True):
            if expected.startswith("{"):
                if not actual:
                    break
                param_took_literal |= actual != "{}"
            elif actual == "{}":
                wildcard_took_fixed = True
            elif "{}" in actual:
                if not re.fullmatch(re.escape(actual).replace(r"\{\}", ".*"), expected):
                    break
                wildcard_took_fixed = True
            elif expected != actual:
                break
        else:
            if not (param_took_literal and wildcard_took_fixed):
                return True
    return False


def _get_route_paths() -> set[str]:
    from fastapi.routing import APIRoute

    from caseops_api.main import app

    return {r.path for r in app.routes if isinstance(r, APIRoute) and "GET" in r.methods}


def uncalled_routes() -> list[str]:
    calls = client_calls()
    readable = _get_route_paths()
    missing: list[str] = []
    for method, route_path in mutating_routes():
        # A literal whose method is not visible (a client that derives POST from
        # a body, for example) counts only where the path has no GET route;
        # otherwise it is most likely that GET.
        called = any(
            (
                call_method in (method, "MUTATING")
                or (call_method is None and route_path not in readable)
            )
            and _path_matches(route_path, literal)
            for call_method, literal in calls
        )
        if not called:
            missing.append(f"{method} {route_path}")
    return missing


def check() -> list[str]:
    waivers = json.loads(WAIVER_PATH.read_text(encoding="utf-8"))["routes"]
    actual = set(uncalled_routes())
    waived = set(waivers)
    problems = [
        f"{key}: mutating route with no web or mobile caller and no reviewed waiver"
        for key in sorted(actual - waived)
    ]
    problems += [
        f"{key}: waiver is stale (the route now has a caller or no longer exists); remove it"
        for key in sorted(waived - actual)
    ]
    for key, entry in sorted(waivers.items()):
        if not isinstance(entry, dict) or not entry.get("class") or not entry.get("reason"):
            problems.append(f"{key}: waiver needs a class and a reason")
    return problems


def main(argv: list[str]) -> int:
    if "--check" in argv:
        problems = check()
        for problem in problems:
            print(problem)
        return 1 if problems else 0
    for key in uncalled_routes():
        print(key)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
