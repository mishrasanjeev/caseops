from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

CATALOG_PATH = Path(__file__).resolve().parents[1] / "product_guide" / "catalog.generated.json"
MAX_RESULTS = 10
MAX_QUERY_CHARS = 160
_TOKEN_RE = re.compile(r"[a-z0-9]+")
_SEARCH_STOPWORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "can",
        "do",
        "find",
        "for",
        "go",
        "how",
        "i",
        "in",
        "is",
        "me",
        "my",
        "need",
        "of",
        "on",
        "open",
        "the",
        "to",
        "use",
        "what",
        "where",
        "with",
    }
)


@lru_cache(maxsize=1)
def load_product_guide_catalog() -> dict[str, Any]:
    payload = CATALOG_PATH.read_bytes()
    document = json.loads(payload)
    if document.get("schema_version") != 1:
        raise RuntimeError("Unsupported Product Guide catalog schema")
    document["fingerprint"] = hashlib.sha256(payload).hexdigest()
    return document


def _normalize(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value.casefold())
    ascii_value = decomposed.encode("ascii", "ignore").decode("ascii")
    return " ".join(_TOKEN_RE.findall(ascii_value))


@dataclass(frozen=True, slots=True)
class _SearchText:
    title: str
    phrases: frozenset[str]
    indexed_tokens: frozenset[str]
    summary_tokens: frozenset[str]


@lru_cache(maxsize=512)
def _indexed_text(
    title: str, keywords: tuple[str, ...], aliases: tuple[str, ...], summary: str
) -> _SearchText:
    # Cache only public catalog text by content, never a user's results or grants.
    normalized_title = _normalize(title)
    phrases = frozenset(_normalize(value) for value in (*keywords, *aliases))
    normalized_summary = _normalize(summary)
    indexed = " ".join([normalized_title, *phrases])
    return _SearchText(
        title=normalized_title,
        phrases=phrases,
        indexed_tokens=frozenset(indexed.split()),
        summary_tokens=frozenset(normalized_summary.split()),
    )


def _score(
    normalized_query: str,
    tokens: tuple[str, ...],
    *,
    title: str,
    keywords: list[str],
    aliases: list[str],
    summary: str,
) -> int:
    indexed = _indexed_text(title, tuple(keywords), tuple(aliases), summary)
    if normalized_query == indexed.title:
        return 180
    score = 0
    if tokens and f" {normalized_query} " in f" {indexed.title} ":
        score += 120
    if normalized_query in indexed.phrases:
        score += 110
    if not tokens:
        return score
    indexed_matches = sum(token in indexed.indexed_tokens for token in tokens)
    summary_matches = sum(token in indexed.summary_tokens for token in tokens)
    if indexed_matches == len(tokens):
        score += 80 + indexed_matches
    elif indexed_matches:
        score += 25 * indexed_matches
    if summary_matches == len(tokens):
        score += 35
    elif summary_matches:
        score += 8 * summary_matches
    return score


def _is_ios_billing_excluded(
    *,
    item_id: str = "",
    title: str = "",
    href: str = "",
) -> bool:
    combined = f"{item_id} {title} {href}".casefold()
    return (
        "/billing" in combined
        or "billing" in combined
        or "checkout" in combined
        or "subscription" in combined
        or "wallet" in combined
        or "payment" in combined
        or "pricing" in combined
    )


def search_product_guide(
    query: str,
    *,
    capabilities: set[str],
    limit: int = 8,
    client_version: str | None = None,
    client_platform: str | None = None,
) -> dict[str, Any]:
    catalog = load_product_guide_catalog()
    is_ios = (client_platform or "").strip().lower() == "ios"
    suggested_defaults = (
        ["matters", "trademark deadlines", "research"]
        if is_ios
        else ["matters", "trademark deadlines", "research", "billing"]
    )
    bounded_limit = max(1, min(limit, MAX_RESULTS))
    query = query.strip()[:MAX_QUERY_CHARS]
    normalized_query = _normalize(query)
    if not normalized_query:
        return {
            "status": "no_match",
            "version_status": (
                "stale"
                if client_version is not None and client_version != catalog["content_version"]
                else "current"
            ),
            "content_version": catalog["content_version"],
            "catalog_fingerprint": catalog["fingerprint"],
            "query": query,
            "results": [],
            "permission": None,
            "suggested_queries": suggested_defaults,
        }
    matches: list[tuple[int, int, dict[str, Any]]] = []
    denied: list[tuple[int, tuple[str, ...]]] = []
    tokens = tuple(
        token
        for token in dict.fromkeys(normalized_query.split())
        if len(token) >= 2 and token not in _SEARCH_STOPWORDS
    )

    for section in catalog["sections"]:
        if is_ios and _is_ios_billing_excluded(
            item_id=str(section.get("id") or ""),
            title=str(section.get("title") or ""),
            href=f"/guide#{section.get('id', '')}",
        ):
            continue
        score = _score(
            normalized_query,
            tokens,
            title=section["title"],
            keywords=section["keywords"],
            aliases=section["aliases"],
            summary=section["summary"],
        )
        if score:
            matches.append(
                (
                    score,
                    1,
                    {
                        "kind": "guide",
                        "id": section["id"],
                        "title": section["title"],
                        "summary": section["summary"],
                        "href": f"/guide#{section['id']}",
                        "required_capabilities": [],
                    },
                )
            )

    for command in catalog["commands"]:
        if is_ios and _is_ios_billing_excluded(
            item_id=str(command.get("id") or ""),
            title=str(command.get("label") or ""),
            href=str(command.get("href") or ""),
        ):
            continue
        score = _score(
            normalized_query,
            tokens,
            title=command["label"],
            keywords=command["keywords"],
            aliases=[],
            summary=command["summary"],
        )
        if not score:
            continue
        required = set(command["required_capabilities"])
        missing = tuple(sorted(required - capabilities))
        if missing:
            denied.append((score, missing))
            continue
        matches.append(
            (
                score,
                0,
                {
                    "kind": "command",
                    "id": command["id"],
                    "title": command["label"],
                    "summary": command["summary"],
                    "href": command["href"],
                    "required_capabilities": sorted(required),
                },
            )
        )

    matches.sort(key=lambda item: (-item[0], item[1], item[2]["title"].casefold()))
    results = [item[2] for item in matches[:bounded_limit]]
    permission: dict[str, Any] | None = None
    if denied:
        best_denied_score = max(item[0] for item in denied)
        # Only report capabilities from equally relevant denied commands. This
        # avoids turning a broad keyword into an inventory of unrelated access.
        missing = sorted(
            {
                capability
                for score, capabilities_for_match in denied
                if score == best_denied_score
                for capability in capabilities_for_match
            }
        )
        permission = {
            "required_capabilities": missing,
            "message": "This task needs additional workspace access.",
        }

    status: Literal["matched", "permission_required", "no_match"]
    if results:
        status = "matched"
    elif permission:
        status = "permission_required"
    else:
        status = "no_match"
    return {
        "status": status,
        "version_status": (
            "stale"
            if client_version is not None and client_version != catalog["content_version"]
            else "current"
        ),
        "content_version": catalog["content_version"],
        "catalog_fingerprint": catalog["fingerprint"],
        "query": query,
        "results": results,
        "permission": permission,
        "suggested_queries": [] if status != "no_match" else suggested_defaults,
    }


GUIDE_BODY_PATH = (
    Path(__file__).resolve().parents[1] / "product_guide" / "guide_body.generated.json"
)
MAX_ASK_CHARS = 400
_LEGAL_ADVICE_MARKERS = (
    "section ",
    "article ",
    "cpc",
    "crpc",
    "bns",
    "bnss",
    "ipc",
    "arbitration and conciliation act",
    "indian contract act",
    "negotiable instruments act",
    "limitation act",
    "supreme court",
    "high court judgment",
    "case law",
    "precedent",
    "statute",
    "legal advice",
    "is this clause enforceable",
    "analyze the arbitration clause",
)


@lru_cache(maxsize=1)
def load_product_guide_body() -> dict[str, Any]:
    if not GUIDE_BODY_PATH.is_file():
        return {"schema_version": 1, "sections": []}
    document = json.loads(GUIDE_BODY_PATH.read_bytes())
    if document.get("schema_version") != 1:
        raise RuntimeError("Unsupported Product Guide body schema")
    return document


def _looks_like_legal_advice_question(question: str) -> bool:
    folded = " ".join(question.casefold().split())
    if not any(marker in folded for marker in _LEGAL_ADVICE_MARKERS):
        return False
    has_product_how_to = any(
        marker in folded
        for marker in ("how do i", "how to", "where do i", "caseops", "user guide", "in the app")
    )
    return not has_product_how_to


def ask_product_guide(
    question: str,
    *,
    capabilities: set[str],
    client_version: str | None = None,
    client_platform: str | None = None,
) -> dict[str, Any]:
    """Answer 'how to use CaseOps' questions strictly from the compiled User Guide."""
    catalog = load_product_guide_catalog()
    body_doc = load_product_guide_body()
    is_ios = (client_platform or "").strip().lower() == "ios"
    body_by_id = {
        str(section["id"]): section
        for section in body_doc.get("sections", [])
        if section.get("id")
    }
    clean_question = " ".join(question.split()).strip()[:MAX_ASK_CHARS]
    version_status: Literal["current", "stale"] = (
        "stale"
        if client_version is not None and client_version != catalog["content_version"]
        else "current"
    )
    suggested_questions = [
        "How do I create a new matter?",
        "How do I upload documents to a matter?",
        "How do I create and finalize a draft?",
        "How do I manage hearings and reminders?",
    ]
    if not is_ios:
        suggested_questions.append("How do I generate billing invoices and receipts?")

    if _looks_like_legal_advice_question(clean_question):
        return {
            "status": "out_of_scope_legal",
            "version_status": version_status,
            "content_version": catalog["content_version"],
            "catalog_fingerprint": catalog["fingerprint"],
            "question": clean_question,
            "answer": (
                "The User Guide helper only answers questions about using CaseOps features "
                "and workflows. For legal analysis, statutes, or questions about your matters "
                "and uploaded documents, switch back to Ask Workspace (with Case Law & Statutes "
                "enabled if needed) or use Research."
            ),
            "steps": [],
            "sources": [],
            "quick_actions": [],
            "permission": None,
            "suggested_questions": suggested_questions,
        }

    normalized_query = _normalize(clean_question)
    tokens = tuple(
        token
        for token in dict.fromkeys(normalized_query.split())
        if len(token) >= 2 and token not in _SEARCH_STOPWORDS
    )
    search_result = search_product_guide(
        clean_question[:MAX_QUERY_CHARS],
        capabilities=capabilities,
        limit=6,
        client_version=client_version,
        client_platform=client_platform,
    )

    section_scores: list[tuple[int, int, dict[str, Any], dict[str, Any]]] = []
    for idx, section in enumerate(catalog["sections"]):
        sec_id = str(section["id"])
        if is_ios and _is_ios_billing_excluded(
            item_id=sec_id,
            title=str(section.get("title") or ""),
            href=f"/guide#{sec_id}",
        ):
            continue
        body_sec = body_by_id.get(sec_id, {})
        base = _score(
            normalized_query,
            tokens,
            title=section["title"],
            keywords=section["keywords"],
            aliases=section["aliases"],
            summary=section["summary"],
        )
        body_text = " ".join(
            [
                *body_sec.get("steps", []),
                *body_sec.get("paragraphs", []),
                *body_sec.get("bullets", []),
            ]
        )
        body_tokens = frozenset(_normalize(body_text).split())
        body_hits = sum(token in body_tokens for token in tokens) if tokens else 0
        total = base + (body_hits * 12)
        if total > 0:
            section_scores.append((total, idx, section, body_sec))

    section_scores.sort(key=lambda item: (-item[0], item[1]))

    if search_result["status"] == "permission_required" and not section_scores:
        return {
            "status": "permission_required",
            "version_status": version_status,
            "content_version": catalog["content_version"],
            "catalog_fingerprint": catalog["fingerprint"],
            "question": clean_question,
            "answer": (
                search_result["permission"]["message"]
                if search_result.get("permission")
                else "Your current workspace role does not have permission for this feature."
            ),
            "steps": [],
            "sources": [],
            "quick_actions": [],
            "permission": search_result.get("permission"),
            "suggested_questions": suggested_questions,
        }

    if not section_scores:
        no_match_topics = (
            "creating matters, uploading documents, drafting, hearings, notices, contracts, "
            "or research"
            if is_ios
            else "creating matters, uploading documents, drafting, hearings, notices, contracts, "
            "research, or billing"
        )
        return {
            "status": "no_match",
            "version_status": version_status,
            "content_version": catalog["content_version"],
            "catalog_fingerprint": catalog["fingerprint"],
            "question": clean_question,
            "answer": (
                "I could not find a matching CaseOps User Guide section for that question. "
                f"Try asking about {no_match_topics}, or open the full User Guide."
            ),
            "steps": [],
            "sources": [
                {
                    "id": "overview",
                    "title": "CaseOps User Guide",
                    "summary": "Browse every workflow and role guide end to end.",
                    "href": "/app/guide",
                }
            ],
            "quick_actions": [],
            "permission": search_result.get("permission"),
            "suggested_questions": suggested_questions,
        }

    top_score, _top_idx, primary_sec, primary_body = section_scores[0]
    related = [
        item for item in section_scores[:3] if item[0] >= max(24, int(top_score * 0.45))
    ]
    raw_steps: list[str] = list(primary_body.get("steps", []))
    if not raw_steps:
        raw_steps = list(primary_body.get("bullets", []))[:6]
    if not raw_steps:
        raw_steps = list(primary_body.get("paragraphs", []))[:4]
    steps = [step[:280] for step in raw_steps[:8]]

    lines: list[str] = [f"{primary_sec['title']}: {primary_sec['summary']}"]
    if steps:
        lines.append("")
        lines.append("Step-by-step:")
        for step_num, step_text in enumerate(steps, start=1):
            lines.append(f"{step_num}. {step_text}")
    elif primary_body.get("paragraphs"):
        lines.append("")
        lines.append(primary_body["paragraphs"][0][:400])

    if primary_body.get("callouts"):
        lines.append("")
        lines.append(f"Note: {primary_body['callouts'][0][:300]}")

    sources = [
        {
            "id": str(sec["id"]),
            "title": str(sec["title"]),
            "summary": str(sec["summary"]),
            "href": f"/app/guide#{sec['id']}",
        }
        for _score, _idx, sec, _body in related
    ]
    quick_actions = [
        item for item in search_result.get("results", []) if item.get("kind") == "command"
    ][:4]

    return {
        "status": "answered",
        "version_status": version_status,
        "content_version": catalog["content_version"],
        "catalog_fingerprint": catalog["fingerprint"],
        "question": clean_question,
        "answer": "\n".join(lines),
        "steps": steps,
        "sources": sources,
        "quick_actions": quick_actions,
        "permission": search_result.get("permission"),
        "suggested_questions": suggested_questions,
    }
