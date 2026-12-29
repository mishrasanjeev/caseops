#!/usr/bin/env python3
"""Compile and verify the single maintained CaseOps Product Guide catalog.

The API and web images are built from different Docker contexts, so neither can
read ``docs/`` in production. This gate compiles the reviewed catalog into both
contexts and rejects drift, invented routes or capabilities, duplicate IDs, and
an index that no longer matches the existing ``/guide`` section owner. The guide
body has one owner component, rendered by the public ``/guide`` page and by the
signed-in ``/app/guide`` page; neither page may carry its own copy.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]
SOURCE_PATH = REPO_ROOT / "docs" / "ip-implementation" / "PRODUCT_GUIDE_CATALOG.json"
API_PROJECTION_PATH = (
    REPO_ROOT
    / "apps"
    / "api"
    / "src"
    / "caseops_api"
    / "product_guide"
    / "catalog.generated.json"
)
WEB_PROJECTION_PATH = REPO_ROOT / "apps" / "web" / "lib" / "product-guide.generated.json"
GUIDE_CONTENT_PATH = REPO_ROOT / "apps" / "web" / "components" / "guide" / "GuideContent.tsx"
GUIDE_ROUTE_PATHS = (
    REPO_ROOT / "apps" / "web" / "app" / "guide" / "page.tsx",
    REPO_ROOT / "apps" / "web" / "app" / "app" / "guide" / "page.tsx",
)
SIDEBAR_PATH = REPO_ROOT / "apps" / "web" / "components" / "app" / "Sidebar.tsx"
CAPABILITY_CATALOG_PATH = (
    REPO_ROOT
    / "apps"
    / "api"
    / "src"
    / "caseops_api"
    / "services"
    / "capability_catalog.py"
)
PLATFORM_CAPABILITY_PATH = (
    REPO_ROOT
    / "apps"
    / "api"
    / "src"
    / "caseops_api"
    / "services"
    / "platform_admin.py"
)

MAX_SECTIONS = 64
MAX_WORKFLOWS = 64
# UX rework rule R1 (docs/UX_REWORK_PLAN_2026-12-04.md): the sidebar shows the
# primary group as plain links and every other group collapsed, so the primary
# group holds at most eight commands.
PRIMARY_GROUP = "primary"
MAX_PRIMARY_COMMANDS = 8
MAX_COMMANDS = 96
_ID_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
_VERSION_RE = re.compile(r"^20\d{2}\.\d{2}\.\d{2}\.\d+$")
_CAPABILITY_RE = re.compile(r'"([a-z][a-z0-9_]*:[a-z][a-z0-9_]*)"')


def _load(path: Path | None = None) -> dict[str, Any]:
    path = path or SOURCE_PATH
    document = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(document, dict):
        raise ValueError("catalog root must be an object")
    return document


def _canonical_bytes(document: dict[str, Any]) -> bytes:
    return (json.dumps(document, indent=2, ensure_ascii=True) + "\n").encode("utf-8")


def catalog_fingerprint(document: dict[str, Any] | None = None) -> str:
    return hashlib.sha256(_canonical_bytes(document or _load())).hexdigest()


def _known_capabilities() -> set[str]:
    text = CAPABILITY_CATALOG_PATH.read_text(encoding="utf-8")
    text += "\n" + PLATFORM_CAPABILITY_PATH.read_text(encoding="utf-8")
    return set(_CAPABILITY_RE.findall(text))


def _route_file(href: str) -> Path:
    relative = href.strip("/")
    return REPO_ROOT / "apps" / "web" / "app" / relative / "page.tsx"


def _duplicates(values: list[str]) -> list[str]:
    return sorted({value for value in values if values.count(value) > 1})


def _display_path(path: Path) -> str:
    try:
        return str(path.relative_to(REPO_ROOT))
    except ValueError:
        return str(path)


def _validate_terms(value: object, *, field: str, owner: str, errors: list[str]) -> None:
    if not isinstance(value, list) or not value:
        errors.append(f"{owner}.{field} must be a non-empty list")
        return
    if any(not isinstance(term, str) or not term.strip() for term in value):
        errors.append(f"{owner}.{field} contains a blank or non-string term")
    normalized = [str(term).strip().casefold() for term in value]
    duplicates = _duplicates(normalized)
    if duplicates:
        errors.append(f"{owner}.{field} contains duplicates: {duplicates}")


def validate_document(document: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    if document.get("schema_version") != 1:
        errors.append("schema_version must be 1")
    version = document.get("content_version")
    if not isinstance(version, str) or not _VERSION_RE.fullmatch(version):
        errors.append("content_version must use YYYY.MM.DD.revision")
    if document.get("canonical_path") != "/guide":
        errors.append("canonical_path must remain /guide")
    if document.get("language") != "en-IN":
        errors.append("the approved foundation corpus language must remain en-IN")

    groups = document.get("navigation_groups")
    if not isinstance(groups, dict) or not groups:
        errors.append("navigation_groups must be a non-empty object")
        groups = {}

    sections = document.get("sections")
    if not isinstance(sections, list) or not sections:
        errors.append("sections must be a non-empty list")
        sections = []
    if len(sections) > MAX_SECTIONS:
        errors.append(f"sections exceed the bounded maximum of {MAX_SECTIONS}")

    section_ids: list[str] = []
    for index, section in enumerate(sections):
        owner = f"sections[{index}]"
        if not isinstance(section, dict):
            errors.append(f"{owner} must be an object")
            continue
        section_id = section.get("id")
        if not isinstance(section_id, str) or not _ID_RE.fullmatch(section_id):
            errors.append(f"{owner}.id must be a stable kebab-case identifier")
        else:
            section_ids.append(section_id)
        for field in ("title", "summary"):
            if not isinstance(section.get(field), str) or not section[field].strip():
                errors.append(f"{owner}.{field} must be non-empty")
        _validate_terms(section.get("keywords"), field="keywords", owner=owner, errors=errors)
        _validate_terms(section.get("aliases"), field="aliases", owner=owner, errors=errors)
    duplicate_sections = _duplicates(section_ids)
    if duplicate_sections:
        errors.append(f"duplicate section IDs: {duplicate_sections}")

    commands = document.get("commands")
    if not isinstance(commands, list) or not commands:
        errors.append("commands must be a non-empty list")
        commands = []
    if len(commands) > MAX_COMMANDS:
        errors.append(f"commands exceed the bounded maximum of {MAX_COMMANDS}")

    known_capabilities = _known_capabilities()
    command_ids: list[str] = []
    command_hrefs: list[str] = []
    for index, command in enumerate(commands):
        owner = f"commands[{index}]"
        if not isinstance(command, dict):
            errors.append(f"{owner} must be an object")
            continue
        command_id = command.get("id")
        if not isinstance(command_id, str) or not _ID_RE.fullmatch(command_id):
            errors.append(f"{owner}.id must be a stable kebab-case identifier")
        else:
            command_ids.append(command_id)
        for field in ("label", "summary", "icon"):
            if not isinstance(command.get(field), str) or not command[field].strip():
                errors.append(f"{owner}.{field} must be non-empty")
        href = command.get("href")
        if not isinstance(href, str) or not href.startswith("/") or "?" in href or "#" in href:
            errors.append(f"{owner}.href must be a stable internal page route")
        else:
            command_hrefs.append(href)
            if not _route_file(href).is_file():
                errors.append(f"{owner}.href has no page owner: {href}")
        group = command.get("group")
        if not isinstance(group, str) or group not in groups:
            errors.append(f"{owner}.group is not declared in navigation_groups")
        _validate_terms(command.get("keywords"), field="keywords", owner=owner, errors=errors)
        required = command.get("required_capabilities")
        if not isinstance(required, list) or any(not isinstance(item, str) for item in required):
            errors.append(f"{owner}.required_capabilities must be a string list")
        else:
            unknown = sorted(set(required) - known_capabilities)
            if unknown:
                errors.append(f"{owner} names unknown capabilities: {unknown}")

    primary_count = sum(
        1 for command in commands
        if isinstance(command, dict) and command.get("group") == PRIMARY_GROUP
    )
    if PRIMARY_GROUP not in groups:
        errors.append(f"navigation_groups must declare the {PRIMARY_GROUP} group")
    elif not 1 <= primary_count <= MAX_PRIMARY_COMMANDS:
        errors.append(
            f"the {PRIMARY_GROUP} group must hold 1 to {MAX_PRIMARY_COMMANDS} commands, "
            f"found {primary_count}; move the rest to another group"
        )

    duplicate_commands = _duplicates(command_ids)
    if duplicate_commands:
        errors.append(f"duplicate command IDs: {duplicate_commands}")
    duplicate_hrefs = _duplicates(command_hrefs)
    if duplicate_hrefs:
        errors.append(f"duplicate command hrefs: {duplicate_hrefs}")

    workflows = document.get("workflows", [])
    if not isinstance(workflows, list):
        errors.append("workflows must be a list when provided")
        workflows = []
    if len(workflows) > MAX_WORKFLOWS:
        errors.append(f"workflows exceed the bounded maximum of {MAX_WORKFLOWS}")
    section_id_set = set(section_ids)
    workflow_ids: list[str] = []
    for index, workflow in enumerate(workflows):
        owner = f"workflows[{index}]"
        if not isinstance(workflow, dict):
            errors.append(f"{owner} must be an object")
            continue
        workflow_id = workflow.get("id")
        if not isinstance(workflow_id, str) or not _ID_RE.fullmatch(workflow_id):
            errors.append(f"{owner}.id must be a stable kebab-case identifier")
        else:
            workflow_ids.append(workflow_id)
        for field in ("title", "summary"):
            if not isinstance(workflow.get(field), str) or not workflow[field].strip():
                errors.append(f"{owner}.{field} must be non-empty")
        wf_section_id = workflow.get("section_id")
        if not isinstance(wf_section_id, str) or wf_section_id not in section_id_set:
            errors.append(f"{owner}.section_id must reference a declared section")
        _validate_terms(workflow.get("keywords"), field="keywords", owner=owner, errors=errors)
        _validate_terms(workflow.get("aliases"), field="aliases", owner=owner, errors=errors)
        wf_steps = workflow.get("steps")
        if (
            not isinstance(wf_steps, list)
            or not wf_steps
            or any(not isinstance(step, str) or not step.strip() for step in wf_steps)
        ):
            errors.append(f"{owner}.steps must be a non-empty list of strings")
        wf_routes = workflow.get("routes")
        if not isinstance(wf_routes, list) or not wf_routes:
            errors.append(f"{owner}.routes must be a non-empty list")
        else:
            for r_idx, route in enumerate(wf_routes):
                r_owner = f"{owner}.routes[{r_idx}]"
                if not isinstance(route, dict):
                    errors.append(f"{r_owner} must be an object")
                    continue
                if not isinstance(route.get("label"), str) or not route["label"].strip():
                    errors.append(f"{r_owner}.label must be non-empty")
                r_href = route.get("href")
                if not isinstance(r_href, str) or not r_href.startswith("/"):
                    errors.append(f"{r_owner}.href must be an internal route")
                else:
                    base_href = r_href.split("?", 1)[0].split("#", 1)[0]
                    if not _route_file(base_href).is_file():
                        errors.append(f"{r_owner}.href has no page owner: {r_href}")
        wf_required = workflow.get("required_capabilities", [])
        if not isinstance(wf_required, list) or any(
            not isinstance(item, str) for item in wf_required
        ):
            errors.append(f"{owner}.required_capabilities must be a string list")
        else:
            unknown = sorted(set(wf_required) - known_capabilities)
            if unknown:
                errors.append(f"{owner} names unknown capabilities: {unknown}")
    duplicate_workflows = _duplicates(workflow_ids)
    if duplicate_workflows:
        errors.append(f"duplicate workflow IDs: {duplicate_workflows}")

    guide_source = GUIDE_CONTENT_PATH.read_text(encoding="utf-8")
    rendered = re.findall(r'<Section\s+id="([a-z0-9-]+)"', guide_source)
    if rendered != section_ids:
        errors.append("catalog section order does not exactly match /guide rendered sections")
    if "const sections:" in guide_source:
        errors.append("/guide reintroduced a second manually maintained section index")
    for route_path in GUIDE_ROUTE_PATHS:
        route_source = route_path.read_text(encoding="utf-8") if route_path.is_file() else ""
        if "<GuideContent" not in route_source or "<Section" in route_source:
            errors.append(
                f"{_display_path(route_path)} must render the shared GuideContent body only"
            )

    sidebar_source = SIDEBAR_PATH.read_text(encoding="utf-8")
    if "const NAV:" in sidebar_source:
        errors.append("Sidebar reintroduced a second manually maintained command catalog")
    for icon in sorted({str(command.get("icon", "")) for command in commands}):
        if icon and f"{icon}," not in sidebar_source:
            errors.append(f"Sidebar has no icon mapping for catalog icon {icon}")
    return errors


API_GUIDE_BODY_PATH = (
    REPO_ROOT
    / "apps"
    / "api"
    / "src"
    / "caseops_api"
    / "product_guide"
    / "guide_body.generated.json"
)
_SECTION_BLOCK_RE = re.compile(
    r'<Section\s+id="([a-z0-9-]+)"\s+title="([^"]+)">(.*?)</Section>',
    re.DOTALL,
)
_H3_BLOCK_RE = re.compile(r"<h3(?:\s[^>]*)?>(.*?)</h3>", re.DOTALL)
_STEPS_BLOCK_RE = re.compile(r"<Steps\s+items=\{\[(.*?)\]\}\s*/>", re.DOTALL)
_OL_BLOCK_RE = re.compile(r"<ol(?:\s[^>]*)?>(.*?)</ol>", re.DOTALL)
_TAG_TEXT_RE = re.compile(r"<[^>]*>")
_JSX_EXPR_STRING_RE = re.compile(r"\{\s*['\"]([^'\"]*)['\"]\s*\}")
_JSX_BRACE_RE = re.compile(r"\{[^{}]*\}")
_HTML_ENTITY_MAP = {
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": '"',
    "&#39;": "'",
    "&apos;": "'",
    "&mdash;": "—",
    "&ndash;": "–",
    "&rarr;": "→",
    "&hellip;": "…",
    "&nbsp;": " ",
    "&ldquo;": '"',
    "&rdquo;": '"',
    "&lsquo;": "'",
    "&rsquo;": "'",
    "&middot;": "·",
}


def _clean_jsx_text(fragment: str) -> str:
    text = fragment
    text = text.replace("<>", " ").replace("</>", " ")
    text = _JSX_EXPR_STRING_RE.sub(r"\1", text)
    text = text.replace("{siteConfig.name}", "CaseOps")
    text = text.replace("{siteConfig.supportEmail}", "support@caseops.ai")
    text = re.sub(r"<br\s*/?>", " ", text)
    text = _TAG_TEXT_RE.sub(" ", text)
    text = _JSX_BRACE_RE.sub(" ", text)
    for entity, replacement in _HTML_ENTITY_MAP.items():
        text = text.replace(entity, replacement)
    text = " ".join(text.split()).strip()
    text = re.sub(r"\s+([,.;:!?])", r"\1", text)
    return text


def _split_steps_items(raw_items: str) -> list[str]:
    """Split a top-level JSX array passed to `<Steps items={[...]} />`."""
    items: list[str] = []
    depth_angle = 0
    depth_brace = 0
    depth_paren = 0
    in_quote: str | None = None
    buf: list[str] = []
    idx = 0
    length = len(raw_items)
    while idx < length:
        ch = raw_items[idx]
        nxt = raw_items[idx + 1] if idx + 1 < length else ""
        if in_quote:
            buf.append(ch)
            if ch == "\\" and idx + 1 < length:
                idx += 1
                buf.append(raw_items[idx])
            elif ch == in_quote:
                in_quote = None
            idx += 1
            continue
        if ch in ('"', "'", "`") and depth_angle == 0:
            in_quote = ch
            buf.append(ch)
            idx += 1
            continue
        if raw_items[idx : idx + 3] == "</>":
            depth_angle = max(0, depth_angle - 1)
            buf.append("</>")
            idx += 3
            continue
        if raw_items[idx : idx + 2] == "<>":
            depth_angle += 1
            buf.append("<>")
            idx += 2
            continue
        if ch == "<" and nxt == "/":
            depth_angle = max(0, depth_angle - 1)
            buf.append("</")
            idx += 2
            continue
        if ch == "<" and nxt != " " and nxt != "=":
            depth_angle += 1
            buf.append(ch)
            idx += 1
            continue
        if ch == "/" and nxt == ">" and depth_angle > 0:
            depth_angle = max(0, depth_angle - 1)
            buf.append("/>")
            idx += 2
            continue
        if ch == "{":
            depth_brace += 1
        elif ch == "}":
            depth_brace = max(0, depth_brace - 1)
        elif ch == "(":
            depth_paren += 1
        elif ch == ")":
            depth_paren = max(0, depth_paren - 1)
        if ch == "," and depth_angle == 0 and depth_brace == 0 and depth_paren == 0:
            cleaned = _clean_jsx_text("".join(buf)).strip("\"'` ")
            if cleaned:
                items.append(cleaned)
            buf = []
            idx += 1
            continue
        buf.append(ch)
        idx += 1
    tail = _clean_jsx_text("".join(buf)).strip("\"'` ")
    if tail:
        items.append(tail)
    return items


def _extract_block_parts(block_jsx: str) -> dict[str, list[str]]:
    steps: list[str] = []
    for steps_match in _STEPS_BLOCK_RE.finditer(block_jsx):
        steps.extend(_split_steps_items(steps_match.group(1)))
    body_without_steps = _STEPS_BLOCK_RE.sub(" ", block_jsx)
    for ol_match in _OL_BLOCK_RE.finditer(body_without_steps):
        for li_match in re.finditer(r"<li(?:\s[^>]*)?>(.*?)</li>", ol_match.group(1), re.DOTALL):
            cleaned = _clean_jsx_text(li_match.group(1))
            if cleaned and len(cleaned) >= 10:
                steps.append(cleaned)
    body_without_ordered = _OL_BLOCK_RE.sub(" ", body_without_steps)
    paragraphs: list[str] = []
    for p_match in re.finditer(r"<p(?:\s[^>]*)?>(.*?)</p>", body_without_ordered, re.DOTALL):
        cleaned = _clean_jsx_text(p_match.group(1))
        if cleaned and len(cleaned) >= 12:
            paragraphs.append(cleaned)
    bullets: list[str] = []
    for li_match in re.finditer(r"<li(?:\s[^>]*)?>(.*?)</li>", body_without_ordered, re.DOTALL):
        cleaned = _clean_jsx_text(li_match.group(1))
        if cleaned and len(cleaned) >= 10:
            bullets.append(cleaned)
    callouts: list[str] = []
    for c_match in re.finditer(
        r'<Callout[^>]*title="([^"]+)"[^>]*>(.*?)</Callout>',
        body_without_ordered,
        re.DOTALL,
    ):
        c_title = _clean_jsx_text(c_match.group(1))
        c_body = _clean_jsx_text(c_match.group(2))
        if c_body:
            callouts.append(f"{c_title}: {c_body}" if c_title else c_body)
    return {
        "steps": steps,
        "paragraphs": paragraphs,
        "bullets": bullets,
        "callouts": callouts,
    }


def _slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.casefold()).strip("-")
    return slug or "subsection"


def build_guide_body_document(catalog_doc: dict[str, Any]) -> dict[str, Any]:
    guide_source = GUIDE_CONTENT_PATH.read_text(encoding="utf-8")
    sections_out: list[dict[str, Any]] = []
    by_id: dict[str, tuple[str, str]] = {}
    for match in _SECTION_BLOCK_RE.finditer(guide_source):
        by_id[match.group(1)] = (match.group(2), match.group(3))

    for section in catalog_doc["sections"]:
        sec_id = str(section["id"])
        title, body_jsx = by_id.get(sec_id, (str(section["title"]), ""))
        h3_matches = list(_H3_BLOCK_RE.finditer(body_jsx))
        intro_jsx = body_jsx[: h3_matches[0].start()] if h3_matches else body_jsx
        intro_parts = _extract_block_parts(intro_jsx)

        subsections: list[dict[str, Any]] = []
        seen_sub_ids: set[str] = set()
        for idx, h3_match in enumerate(h3_matches):
            heading = _clean_jsx_text(h3_match.group(1))
            if not heading:
                continue
            sub_start = h3_match.end()
            sub_end = h3_matches[idx + 1].start() if idx + 1 < len(h3_matches) else len(body_jsx)
            sub_parts = _extract_block_parts(body_jsx[sub_start:sub_end])
            base_sub_id = f"{sec_id}:{_slugify(heading)}"
            sub_id = base_sub_id
            suffix = 2
            while sub_id in seen_sub_ids:
                sub_id = f"{base_sub_id}-{suffix}"
                suffix += 1
            seen_sub_ids.add(sub_id)
            subsections.append(
                {
                    "id": sub_id,
                    "heading": heading,
                    "steps": sub_parts["steps"][:12],
                    "paragraphs": sub_parts["paragraphs"][:6],
                    "bullets": sub_parts["bullets"][:12],
                    "callouts": sub_parts["callouts"][:4],
                }
            )

        # Keep section-level steps anchored to the section's own intro so
        # unrelated subsections (e.g. trademark opposition steps inside the
        # Documents section) never hijack general section queries.
        section_steps = list(intro_parts["steps"])
        section_paragraphs = list(intro_parts["paragraphs"])
        section_bullets = list(intro_parts["bullets"])
        section_callouts = list(intro_parts["callouts"])
        if not section_paragraphs:
            for sub in subsections:
                section_paragraphs.extend(sub["paragraphs"])
                if len(section_paragraphs) >= 8:
                    break
        if not section_bullets:
            for sub in subsections:
                section_bullets.extend(sub["bullets"])
                if len(section_bullets) >= 12:
                    break
        if not section_callouts:
            for sub in subsections:
                section_callouts.extend(sub["callouts"])
                if len(section_callouts) >= 4:
                    break

        sections_out.append(
            {
                "id": sec_id,
                "title": _clean_jsx_text(title) or str(section["title"]),
                "summary": str(section["summary"]),
                "steps": section_steps[:12],
                "paragraphs": section_paragraphs[:8],
                "bullets": section_bullets[:12],
                "callouts": section_callouts[:4],
                "subsections": subsections,
            }
        )
    return {
        "schema_version": 1,
        "content_version": catalog_doc["content_version"],
        "catalog_fingerprint": catalog_fingerprint(catalog_doc),
        "sections": sections_out,
    }


def validate() -> list[str]:
    try:
        document = _load()
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        return [f"cannot load Product Guide catalog: {exc}"]
    errors = validate_document(document)
    expected = _canonical_bytes(document)
    for path in (API_PROJECTION_PATH, WEB_PROJECTION_PATH):
        if not path.is_file():
            errors.append(f"missing generated projection: {_display_path(path)}")
        elif path.read_bytes().replace(b"\r\n", b"\n") != expected:
            errors.append(
                f"stale or hand-edited projection: {_display_path(path)}; "
                "run `python scripts/product_guide_catalog.py render`"
            )
    expected_body = _canonical_bytes(build_guide_body_document(document))
    if not API_GUIDE_BODY_PATH.is_file():
        errors.append(f"missing generated guide body: {_display_path(API_GUIDE_BODY_PATH)}")
    elif API_GUIDE_BODY_PATH.read_bytes().replace(b"\r\n", b"\n") != expected_body:
        errors.append(
            f"stale or hand-edited guide body: {_display_path(API_GUIDE_BODY_PATH)}; "
            "run `python scripts/product_guide_catalog.py render`"
        )
    return errors


def render() -> None:
    document = _load()
    errors = validate_document(document)
    if errors:
        raise SystemExit("\n".join(f"ERROR: {error}" for error in errors))
    payload = _canonical_bytes(document)
    for path in (API_PROJECTION_PATH, WEB_PROJECTION_PATH):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(payload)
        print(f"rendered {path.relative_to(REPO_ROOT)}")
    body_payload = _canonical_bytes(build_guide_body_document(document))
    API_GUIDE_BODY_PATH.parent.mkdir(parents=True, exist_ok=True)
    API_GUIDE_BODY_PATH.write_bytes(body_payload)
    print(f"rendered {API_GUIDE_BODY_PATH.relative_to(REPO_ROOT)}")
    print(f"catalog fingerprint: {hashlib.sha256(payload).hexdigest()}")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=("render", "validate", "check"))
    args = parser.parse_args()
    if args.command == "render":
        render()
        return 0
    errors = validate()
    if errors:
        for error in errors:
            print(f"ERROR: {error}")
        return 1
    document = _load()
    print(
        "Product Guide catalog valid: "
        f"{len(document['sections'])} sections, {len(document['commands'])} commands, "
        f"{len(document.get('workflows', []))} workflows, "
        f"fingerprint {catalog_fingerprint(document)}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
