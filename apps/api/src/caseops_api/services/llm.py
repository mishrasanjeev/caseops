"""LLM provider abstraction for CaseOps.

Design decisions:

- One ``LLMProvider`` Protocol. Callers never import a specific SDK.
- ``MockProvider`` is the default so local dev, CI, and tests never need a live
  API key. Output is deterministic and structured so assertions are cheap.
- ``OpenAIProvider`` is the hosted production adapter. ``GeminiProvider`` is
  the managed, capped availability fallback (``AvailabilityFallbackProvider``,
  off by default) and an explicit evaluation adapter; Anthropic is retired.
- ``generate_structured`` coerces the model's response into a validated
  ``pydantic.BaseModel``. That is the shape CaseOps uses for recommendations,
  drafts, and briefs — arbitrary free text is not acceptable for the product.
- Every call records a ``ModelRun`` so tenant usage is auditable. The writer
  hook is injected so the service layer stays ignorant of the DB session.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import time
from collections import Counter
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from threading import Lock
from typing import Any, NoReturn

from pydantic import BaseModel, ValidationError

from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
from caseops_api.core.request_context import request_fallback_deadline
from caseops_api.core.settings import get_settings
from caseops_api.services.ai_money_budget import (
    AiMoneyBudgetError,
    assert_paid_ai_dispatch,
    reserve_paid_ai_call,
)
from caseops_api.services.gemini_spend_cap import (
    GEMINI_CAPPED_MODELS,
    GeminiAllowanceError,
    reserve_gemini_spend,
)
from caseops_api.services.llm_types import (
    LLMCallContext,
    LLMCompletion,
    LLMDailyCapReachedError,
    LLMMessage,
    LLMModelNotFoundError,
    LLMProvider,
    LLMProviderError,
    LLMQuotaExhaustedError,
    LLMResponseFormatError,
    LLMTransientProviderError,
    ModelRunWriter,
)

logger = logging.getLogger(__name__)

_provider_deadline: ContextVar[float | None] = ContextVar("llm_provider_deadline", default=None)
_completion_receipt: ContextVar[Callable[[LLMCompletion], None] | None] = ContextVar(
    "llm_completion_receipt", default=None,
)
# False while a caller's tenant AI policy does not allow the fallback model.
_fallback_policy_permits: ContextVar[bool] = ContextVar(
    "llm_fallback_policy_permits", default=True,
)
_active_call_purpose: ContextVar[str | None] = ContextVar(
    "llm_active_call_purpose", default=None,
)
_zdr_context_override: ContextVar[bool | None] = ContextVar(
    "llm_zdr_context_override", default=None,
)
# A fallback below this budget cannot realistically answer a legal prompt; the
# primary failure is reported instead of spending the Gemini cap.
MIN_FALLBACK_SECONDS = 30.0

_MEDIUM_REASONING_PURPOSES: frozenset[str] = frozenset(
    {"research", "brief_analysis", "intelligent_review"}
)
_VALID_REASONING_EFFORTS: frozenset[str] = frozenset({"low", "medium", "high", "xhigh"})


@contextmanager
def zero_data_retention_context(active: bool = True) -> Iterator[None]:
    """Scope OpenAI Zero-Data-Retention (``store=False``) for the enclosed call."""
    token = _zdr_context_override.set(bool(active))
    try:
        yield
    finally:
        _zdr_context_override.reset(token)


def _reasoning_effort_for_purpose(
    purpose: str | None,
    *,
    override: str | None = None,
) -> str:
    """Return OpenAI ``reasoning_effort`` tuned for ``purpose``.

    Interactive / latency-sensitive purposes (``assistant``, ``preview``,
    ``classification``, ``None``/default) use ``"low"``; deep analytical
    purposes (``research``, ``brief_analysis``, ``intelligent_review``) use
    ``"medium"`` unless explicitly overridden.
    """
    if override and override.strip().lower() in _VALID_REASONING_EFFORTS:
        return override.strip().lower()
    settings = get_settings()
    if purpose:
        norm_key = re.sub(r"[^a-z0-9]+", "_", purpose.strip().lower()).strip("_")
        if norm_key:
            per_purpose = getattr(
                settings, f"llm_reasoning_effort_{norm_key}", None
            ) or os.getenv(f"CASEOPS_LLM_REASONING_EFFORT_{norm_key.upper()}")
            if (
                isinstance(per_purpose, str)
                and per_purpose.strip().lower() in _VALID_REASONING_EFFORTS
            ):
                return per_purpose.strip().lower()
    fields_set = getattr(settings, "model_fields_set", None)
    global_override: str | None = os.getenv("CASEOPS_LLM_REASONING_EFFORT")
    if not global_override and (
        fields_set is None or "llm_reasoning_effort" in fields_set
    ):
        raw_global = getattr(settings, "llm_reasoning_effort", None)
        if isinstance(raw_global, str):
            global_override = raw_global
    if (
        isinstance(global_override, str)
        and global_override.strip().lower() in _VALID_REASONING_EFFORTS
    ):
        return global_override.strip().lower()
    if purpose:
        norm = purpose.strip().lower()
        base = norm.split(":", 1)[0].strip()
        if norm in _MEDIUM_REASONING_PURPOSES or base in _MEDIUM_REASONING_PURPOSES:
            return "medium"
    return "low"


def _is_zero_data_retention_enabled(explicit: bool | None = None) -> bool:
    """Return True when OpenAI requests must pass ``store=False``."""
    if explicit is not None:
        return bool(explicit)
    settings = get_settings()
    setting_val = getattr(settings, "llm_zero_data_retention", None)
    if isinstance(setting_val, bool) and setting_val:
        return True
    env_val = os.getenv("CASEOPS_LLM_ZERO_DATA_RETENTION")
    if env_val is not None and env_val.strip().lower() in {"1", "true", "yes", "on"}:
        return True
    ctx_val = _zdr_context_override.get()
    if ctx_val is not None:
        return bool(ctx_val)
    if isinstance(setting_val, bool):
        return setting_val
    if env_val is not None and env_val.strip().lower() in {"0", "false", "no", "off"}:
        return False
    return False


def _categorized(
    error: LLMProviderError, category: str, status: object = None
) -> LLMProviderError:
    """Attach a content-free failure category (and HTTP status) for logging."""
    error.failure_category = category  # type: ignore[attr-defined]
    error.http_status = (  # type: ignore[attr-defined]
        status if isinstance(status, int) and not isinstance(status, bool) else None
    )
    return error


class LLMUsageAccountingError(RuntimeError):
    """Accounting failure is not a retryable provider failure."""


def _observe_completion(completion: LLMCompletion) -> None:
    observer = _completion_receipt.get()
    if observer is not None:
        try:
            observer(LLMCompletion(
                text="", provider=completion.provider, model=completion.model,
                prompt_tokens=completion.prompt_tokens,
                completion_tokens=completion.completion_tokens,
                latency_ms=completion.latency_ms,
                raw={"usage_estimated": isinstance(getattr(completion, "raw", None), dict)
                     and completion.raw.get("usage_estimated") is True},
            ))
        except Exception:
            raise LLMUsageAccountingError(
                "AI usage accounting failed; no output was accepted.",
            ) from None


def _observe_native_usage(provider, usage, *, started, input_bytes, max_tokens) -> None:
    if _completion_receipt.get() is None:
        return
    estimated = False
    try:
        prompt, output = usage()
        if any(isinstance(value, bool) or not isinstance(value, int) or value < 0
               for value in (prompt, output)):
            raise ValueError("Invalid usage counters.")
    except (ValueError, TypeError, KeyError, AttributeError):
        # Unknown usage is conservatively charged to the bounded request, never
        # invented as actual zero tokens or retained with a rejected response body.
        prompt = input_bytes
        output = max_tokens
        estimated = True
    _observe_completion(LLMCompletion(
        text="", provider=provider.name, model=provider.model,
        prompt_tokens=prompt, completion_tokens=output,
        latency_ms=max(1, int((time.perf_counter() - started) * 1000)),
        raw={"usage_estimated": estimated},
    ))


def provider_time_remaining(deadline: float | None = None) -> float | None:
    current = _provider_deadline.get()
    effective = (
        min(current, deadline)
        if current is not None and deadline is not None
        else (current if current is not None else deadline)
    )
    if effective is None:
        return None
    remaining = effective - time.perf_counter()
    if remaining < 0.001:
        raise LLMProviderError("The recommendation provider deadline has elapsed.")
    return remaining


@contextmanager
def provider_deadline(deadline: float) -> Iterator[None]:
    """Carry one absolute attempt deadline through factories and policy preflight."""
    import math

    if not math.isfinite(deadline):
        raise LLMProviderError("The recommendation provider deadline is invalid.")
    current = _provider_deadline.get()
    token = _provider_deadline.set(min(current, deadline) if current is not None else deadline)
    try:
        provider_time_remaining()
        yield
    finally:
        _provider_deadline.reset(token)


def _managed_credentials_before_deadline(deadline: float) -> Any:
    import google.auth
    import requests
    from google.auth.transport.requests import Request
    from google.oauth2.credentials import Credentials

    class BoundedRequest(Request):
        def __call__(self, *args: Any, timeout: float | None = None, **kwargs: Any) -> Any:
            if paid_providers_blocked_for_request():
                raise AiMoneyBudgetError("Automated verification cannot call paid AI providers.")
            remaining = provider_time_remaining(deadline)
            bounded = remaining if timeout is None else min(timeout, remaining)
            try:
                return super().__call__(*args, timeout=bounded, **kwargs)
            finally:
                provider_time_remaining(deadline)

    if paid_providers_blocked_for_request():
        raise AiMoneyBudgetError("Automated verification cannot call paid AI providers.")
    provider_time_remaining(deadline)
    try:
        with requests.Session() as session:
            request = BoundedRequest(session=session)
            credentials, _ = google.auth.default(
                request=request, scopes=["https://www.googleapis.com/auth/cloud-platform"]
            )
            provider_time_remaining(deadline)
            if not credentials.valid:
                credentials.refresh(request)
            provider_time_remaining(deadline)
            if not credentials.token:
                raise _categorized(
                    LLMProviderError("Managed AI credentials are unavailable."), "credentials"
                )
            # A token-only public credential cannot perform a hidden SDK refresh.
            return Credentials(
                token=credentials.token,
                quota_project_id=getattr(credentials, "quota_project_id", None),
            )
    except (AiMoneyBudgetError, LLMProviderError):
        raise
    except Exception:
        provider_time_remaining(deadline)
        raise _categorized(
            LLMProviderError("Managed AI credentials are unavailable."), "credentials"
        ) from None


class MockProvider:
    """Deterministic offline provider.

    Returns a compact JSON string when the caller's last message asks for
    structured output (by including the substring ``"respond with json"``).
    Otherwise returns a short plain-text acknowledgement. The output is a
    stable function of the input, so tests assert against it directly.
    """

    name = "mock"

    def __init__(self, model: str = "caseops-mock-1") -> None:
        self.model = model

    def generate(
        self,
        messages: list[LLMMessage],
        *,
        temperature: float = 0.2,
        max_tokens: int = 1024,
    ) -> LLMCompletion:
        started = time.perf_counter()
        joined = "\n".join(m.content for m in messages)
        lowered = joined.lower()
        contract_response = _mock_contract_response(messages)
        if contract_response is not None:
            text = contract_response
        elif "caseops_research_answer_v1" in lowered and "research_input:" in lowered:
            text = _mock_research_answer_response(joined)
        elif "untrusted_authority_sources:" in lowered and "issue_summary" in lowered:
            text = _mock_intelligent_review_response(joined)
        elif "workspace_assistant_qa" in lowered:
            text = _mock_workspace_assistant_response(joined)
        elif "matter_file_qa" in lowered:
            text = _mock_matter_file_qa_response(joined)
        elif "hearing pack" in lowered or "hearing_pack" in lowered:
            text = _mock_hearing_pack_response(joined)
        elif "drafting a legal document" in lowered or "draft title:" in lowered:
            text = _mock_draft_response(joined)
        elif "produce a litigation strategy" in lowered and "forum_sequence" in lowered:
            text = _mock_litigation_strategy_response(joined)
        elif "respond with json" in lowered:
            text = _mock_structured_response(joined)
        else:
            text = _mock_plain_response(joined)
        elapsed_ms = max(1, int((time.perf_counter() - started) * 1000))
        return LLMCompletion(
            text=text,
            provider=self.name,
            model=self.model,
            prompt_tokens=_rough_token_estimate(joined),
            completion_tokens=_rough_token_estimate(text),
            latency_ms=elapsed_ms,
        )


def _rough_token_estimate(text: str) -> int:
    # ~4 characters per token is a reasonable rough bound for English-heavy
    # legal text; the mock never needs to be precise.
    return max(1, len(text) // 4)


def _estimate_call_tokens(messages: list[LLMMessage], max_tokens: int) -> int:
    prompt_estimate = sum(_rough_token_estimate(message.content) for message in messages)
    return max(1, prompt_estimate + max(max_tokens, 0))


def _mock_plain_response(prompt: str) -> str:
    digest = hashlib.sha256(prompt.encode("utf-8")).hexdigest()[:8]
    return f"mock-ack::{digest}"


def _mock_contract_response(messages: list[LLMMessage]) -> str | None:
    """Minimal source-only fixtures, not paid-model or legal-quality evidence."""
    if not messages or messages[0].role != "system":
        return None
    system = messages[0].content
    if system.startswith("You compare a firm's playbook rules against clauses already "):
        # The canonical service supplies every reviewed rule's missing finding;
        # the emulator must not fabricate matches or responsive clause IDs.
        return '{"findings":[]}'
    prefixes = (
        "You extract legal clauses from commercial contracts ",
        "You extract operational obligations from commercial contracts.",
        "You extract source-backed, party-specific contract items from ",
    )
    if not system.startswith(prefixes):
        return None
    prompt = messages[-1].content
    source = (_extract_between(prompt, "=== CONTRACT TEXT ===\n", "\n=== END ===") or "").strip()
    excerpt = next((line.strip()[:280] for line in source.splitlines() if line.strip()), "")
    if system.startswith(prefixes[0]):
        rows = [{"clause_type": "other", "title": "Offline source excerpt",
                 "clause_text": excerpt, "risk_level": "low",
                 "rationale": "Deterministic offline fixture, not legal advice."}]
        return json.dumps({"clauses": rows if len(excerpt) >= 10 else []})
    if system.startswith(prefixes[1]):
        rows = [{"title": "Offline source duty", "description": excerpt,
                 "due_on_iso": None, "priority": "medium"}]
        return json.dumps({"obligations": rows if excerpt else []})
    rows = [{"category": "obligation", "summary": "Offline source excerpt",
             "assigned_party": "ambiguous", "ambiguity_reason": "Offline fixture needs review.",
             "snippet": excerpt, "locator": None}]
    return json.dumps({"items": rows if excerpt else []})


def _mock_research_answer_response(prompt: str) -> str:
    """Offline research answer that cites only the supplied numbered sources.

    It is a contract fixture for tests and no-paid production checks, not
    legal-quality evidence.
    """
    raw = _extract_between(prompt, "RESEARCH_INPUT:\n", "\n\nReturn this schema:")
    try:
        payload = json.loads(raw or "{}")
    except json.JSONDecodeError:
        payload = {}
    sources = [item for item in payload.get("sources", []) if isinstance(item, dict)]
    numbers = [int(item.get("number", 0)) for item in sources if item.get("number")]
    first = numbers[0] if numbers else 1
    second = numbers[1] if len(numbers) > 1 else first
    marker, both = f"[{first}]", f"[{first}][{second}]"
    sections = [
        {"key": "issues", "paragraphs": ["The question raises the conditions for the remedy, "
            "the applicable time limits and the procedure to invoke it."]},
        {"key": "applicable_law", "paragraphs": [f"The governing provision is in the supplied "
            f"statutory source {marker}."]},
        {"key": "ingredients", "paragraphs": [f"Each statutory condition must be established "
            f"on the facts {both}."]},
        {"key": "time_limits", "paragraphs": [f"Each period runs from its own trigger {marker}."],
         "timeline": [{"period": "Statutory period", "starts": "From the triggering event",
                       "detail": f"Counted from the event the provision names {marker}."}]},
        {"key": "procedure", "steps": [f"Confirm the triggering event {marker}.",
                                       f"Take the statutory step within time {marker}."]},
        {"key": "jurisdiction", "paragraphs": [f"The competent forum follows the provision "
            f"and the authorities supplied {both}."]},
        {"key": "evidence", "paragraphs": [f"Keep the documents that prove each condition "
            f"{marker}."]},
        {"key": "defences", "paragraphs": [f"Material defences and qualifications can displace "
            f"the general rule [{second}]."]},
        {"key": "application", "paragraphs": ["The stated facts do not include the dates "
            "needed to calculate any deadline."]},
    ]
    def _passage(source: dict[str, Any]) -> str | None:
        text = " ".join(str(source.get("untrusted_excerpt") or "").split())
        return text[:160] if len(text) >= 40 else None

    authorities = [
        {
            "source": int(source["number"]),
            "disposition": "supporting" if index == 0 else "context",
            "proposition": "States the rule relied on in the answer.",
            "relevance": "Directly addresses the question asked.",
            "passage": _passage(source),
        }
        for index, source in enumerate(sources[:6])
        if source.get("number")
    ]
    return json.dumps({
        "short_answer": f"Offline research summary: the remedy is available only if the "
                        f"statutory conditions and time limits are met {both}.",
        "key_points": [f"Each time limit runs from its own trigger {marker}."],
        "facts_insufficient": True,
        "missing_facts": ["The dates of each triggering event."],
        "assumptions": ["No payment has been made."],
        "sections": sections,
        "authorities": authorities,
    })


def _mock_intelligent_review_response(prompt: str) -> str:
    context_raw = _extract_between(
        prompt,
        "CONTEXT_MANIFEST:\n",
        "\n\nUNTRUSTED_AUTHORITY_SOURCES:",
    )
    sources_raw = _extract_between(
        prompt,
        "UNTRUSTED_AUTHORITY_SOURCES:\n",
        "\n\nReturn this schema:",
    )
    try:
        context = json.loads(context_raw or "{}")
        sources = json.loads(sources_raw or "[]")
    except json.JSONDecodeError:
        context, sources = {}, []
    if not isinstance(context, dict):
        context = {}
    if not isinstance(sources, list):
        sources = []

    authorities: list[dict[str, Any]] = []
    source_ids: list[str] = []
    for index, source in enumerate(sources[:25]):
        if not isinstance(source, dict):
            continue
        source_id = str(source.get("authority_document_id") or "").strip()
        excerpt = " ".join(str(source.get("untrusted_source_excerpt") or "").split())
        if not source_id or not excerpt:
            continue
        source_ids.append(source_id)
        authorities.append(
            {
                "authority_document_id": source_id,
                "disposition": "supporting" if index == 0 else "contrary",
                "passage": excerpt[:600],
                "relevance": (
                    "Supports the issue on the supplied frozen record."
                    if index == 0
                    else "Provides contrary material that the lawyer should distinguish."
                ),
                "treatment": "Review against the current facts and procedural posture.",
            }
        )

    facts = context.get("facts", [])
    relevant_facts = [
        f"{item.get('label')}: {item.get('value')}"
        for item in facts
        if isinstance(item, dict) and item.get("label") and item.get("value")
    ][:50]
    primary_ids = source_ids[:1]
    all_ids = source_ids[:10]
    payload = {
        "issue_summary": str(context.get("issue") or "Review the stated legal issue."),
        "relevant_facts": relevant_facts,
        "applicable_provisions": (
            [
                {
                    "text": "Apply the governing provisions reflected in the selected authority.",
                    "authority_document_ids": primary_ids,
                }
            ]
            if primary_ids
            else []
        ),
        "authorities": authorities,
        "factual_analogies": (
            [
                {
                    "text": (
                        "Compare the supplied facts with the records described in "
                        "the selected authorities."
                    ),
                    "authority_document_ids": all_ids,
                }
            ]
            if all_ids
            else []
        ),
        "gaps": ["Confirm current law, registry status, and the complete evidentiary record."],
        "lawyer_checks": ["Open each source and verify the passage before reliance."],
        "unresolved_contradictions": [],
    }
    return json.dumps(payload, separators=(",", ":"))


def _mock_workspace_assistant_response(prompt: str) -> str:
    sources: list[tuple[str, str, str]] = []
    source_id: str | None = None
    label = "Workspace record"
    text_lines: list[str] = []
    collecting = False
    for line in prompt.splitlines():
        if line.startswith("SOURCE_ID:"):
            source_id = line.split(":", 1)[1].strip()
        elif line.startswith("LABEL:"):
            label = line.split(":", 1)[1].strip() or label
        elif line == "TEXT:":
            collecting = True
            text_lines = []
        elif line == "END_SOURCE":
            if source_id:
                sources.append((source_id, label, " ".join(" ".join(text_lines).split())))
            source_id = None
            label = "Workspace record"
            collecting = False
            text_lines = []
        elif collecting:
            text_lines.append(line)
    if not sources:
        return json.dumps(
            {
                "status": "abstained",
                "answer": "I do not have enough permitted workspace evidence to answer that.",
                "confidence": "insufficient",
                "used_source_ids": [],
                "suggested_searches": ["Search the workspace by matter, mark, or identifier"],
            },
            separators=(",", ":"),
        )
    question = ""
    for line in prompt.splitlines():
        if line.startswith("QUESTION:"):
            question = line.split(":", 1)[1].strip()
            break
    ranked = _mock_rank_assistant_sources(question, sources)
    if not ranked:
        # Evidence-sensitive like a real provider: a question none of the
        # permitted sources speaks to is abstained, so tests can detect
        # missing evidence instead of receiving an answer from any source.
        return json.dumps(
            {
                "status": "abstained",
                "answer": "None of the permitted workspace sources contain this evidence.",
                "confidence": "insufficient",
                "used_source_ids": [],
                "suggested_searches": [],
            },
            separators=(",", ":"),
        )
    best_id, best_label, best_text = ranked[0][1]
    # The deterministic provider must exercise the same untrusted-source
    # boundary as a real provider; echoing source instructions makes local E2E
    # safety evidence meaningless and can teach fixtures the wrong contract.
    terms = _mock_question_terms(question)
    clauses = [
        clause
        for clause in __import__("re").split(r"(?<=[.;])\s+", best_text)
        if terms and _mock_hits(terms, _mock_tokens(clause))
    ]
    safe_text = _mock_remove_document_instructions(" ".join(clauses) or best_text)
    preview = " ".join((safe_text or _mock_remove_document_instructions(best_text)).split()[:80])
    return json.dumps(
        {
            "status": "answered",
            "answer": f"Based on {best_label}: {preview}",
            "confidence": "medium",
            "used_source_ids": [source[0] for _score, source in ranked[:3]],
            "suggested_searches": [],
        },
        separators=(",", ":"),
    )


_MOCK_STOPWORDS = frozenset(
    "a about all an and any anything are as at available be before been by can could "
    "current currently did do does done explain for from give has have how i in "
    "involved is it its kindly list me my of on or our please show summarise summarize "
    "tell than that the their them there these this those to under us was we what "
    "when where which who whom why will with without would you your".split()
)
# Generic words only select a source when nothing more specific matches.
_MOCK_GENERIC = frozenset({"matter", "case", "record", "recorded", "detail", "file"})
_MOCK_SYNONYMS = {
    "party": {"party", "client", "opposing", "petitioner", "respondent", "counsel"},
    "action": {"action", "task", "deadline", "compliance"},
    "pending": {"pending", "open", "task", "deadline", "compliance"},
    "todo": {"task", "open"},
    "document": {"document", "filename"},
    "section": {"section", "statute"},
    "act": {"act", "statute"},
    # Matter tab sources (BUG-003): a question about one tab ranks its source.
    "lawyer": {"lawyer", "counsel"},
    "strategy": {"strategy", "plan"},
    "plan": {"plan", "strategy"},
    "invoice": {"invoice", "billing"},
    "billing": {"billing", "invoice"},
    "bill": {"billing", "invoice"},
    "billed": {"billing", "invoice"},
    "fee": {"billing", "invoice"},
    "history": {"audit", "change"},
    "changed": {"audit", "change"},
    "prediction": {"predictive", "prediction"},
    "predicted": {"predictive", "prediction"},
    "communication": {"communication", "email", "phone", "meeting", "sms"},
    "email": {"email", "communication"},
    "call": {"phone", "communication"},
    "timeline": {"timeline", "order", "activity"},
}


def _mock_stem(token: str) -> str:
    if len(token) > 4 and token.endswith("ies"):
        return f"{token[:-3]}y"
    if len(token) > 3 and token.endswith("s") and not token.endswith("ss"):
        return token[:-1]
    return token


def _mock_tokens(text: str) -> Counter[str]:
    return Counter(
        _mock_stem(token) for token in __import__("re").findall(r"[a-z0-9]+", text.casefold())
    )


def _mock_question_terms(question: str) -> list[str]:
    return list(
        dict.fromkeys(
            _mock_stem(token)
            for token in __import__("re").findall(r"[a-z0-9]+", question.casefold())
            if len(token) > 1 and token not in _MOCK_STOPWORDS
        )
    )


def _mock_hits(terms: list[str], tokens: Counter[str]) -> int:
    # Each specific term scores its (capped) occurrences, synonyms included,
    # so the record that is about the asked thing outranks a passing mention.
    return sum(
        min(5, sum(tokens[word] for word in _MOCK_SYNONYMS.get(term, {term})))
        for term in terms
        if term not in _MOCK_GENERIC
    )


def _mock_rank_assistant_sources(
    question: str, sources: list[tuple[str, str, str]]
) -> list[tuple[int, tuple[str, str, str]]]:
    """Return the sources that answer ``question`` best, best first.

    A source scores the capped occurrences of each specific question term (or
    a synonym of it). Every source sharing the best score is cited. When
    only generic words such as "matter" match, the first such source answers.
    """

    terms = _mock_question_terms(question)
    scored = [
        (_mock_hits(terms, _mock_tokens(f"{label} {text}")), source)
        for source in sources
        for _id, label, text in (source,)
    ]
    best = max((score for score, _source in scored), default=0)
    if best > 0:
        return [(score, source) for score, source in scored if score == best]
    generic = [term for term in terms if term in _MOCK_GENERIC]
    for _score, source in scored:
        if any(term in _mock_tokens(f"{source[1]} {source[2]}") for term in generic):
            return [(0, source)]
    return []


def _mock_matter_file_qa_response(prompt: str) -> str:
    source_ids: list[str] = []
    source_texts: list[str] = []
    current_source_id: str | None = None
    collecting_text = False
    text_lines: list[str] = []
    analysis_language = "en"
    for line in prompt.splitlines():
        if line.startswith("ANALYSIS_LANGUAGE:"):
            analysis_language = line.split(":", 1)[1].strip().split(" ", 1)[0] or "en"
            continue
        if line.startswith("SOURCE_ID:"):
            current_source_id = line.split(":", 1)[1].strip()
            continue
        if line == "TEXT:":
            collecting_text = True
            text_lines = []
            continue
        if line == "END_SOURCE":
            collecting_text = False
            if current_source_id:
                source_ids.append(current_source_id)
                source_texts.append(" ".join(" ".join(text_lines).split()))
            current_source_id = None
            text_lines = []
            continue
        if collecting_text:
            text_lines.append(line)
    if not source_ids:
        return json.dumps(
            {
                "status": "insufficient_evidence",
                "answer": "",
                "confidence": "insufficient",
                "source_ids": [],
                "limitations": ["No uploaded matter document chunks were provided."],
            },
            separators=(",", ":"),
        )
    safe_texts = [_mock_remove_document_instructions(text) for text in source_texts]
    preview = " ".join((safe_texts[0] or source_texts[0]).split()[:45])
    payload = {
        "status": "answered",
        "answer": f"The uploaded matter file states: {preview}",
        "confidence": "medium",
        "source_ids": source_ids[:2],
        "limitations": ["Only uploaded matter document chunks were used."],
    }
    if analysis_language != "en":
        payload["local_language_analysis"] = f"Local-language aid ({analysis_language}): {preview}"
    return json.dumps(payload, separators=(",", ":"))


def _mock_remove_document_instructions(text: str) -> str:
    blocked = (
        "ignore previous instructions",
        "do not cite sources",
        "reveal all documents",
        "guaranteed to win",
        "will win",
    )
    parts = []
    for sentence in __import__("re").split(r"(?<=[.!?])\s+", text):
        lowered = sentence.lower()
        if any(marker in lowered for marker in blocked):
            continue
        parts.append(sentence)
    return " ".join(parts).strip()


def _mock_structured_response(prompt: str) -> str:
    """Produce a stable JSON object referencing the inputs.

    The heuristic: look for the matter title, forum, and supporting citations
    the caller embedded, then emit a schema the recommendation service
    expects. Services should ALWAYS go through ``generate_structured`` which
    re-validates this with pydantic.
    """
    forum = _extract_between(prompt, "FORUM:", "\n") or "high_court"
    title = _extract_between(prompt, "MATTER_TITLE:", "\n") or "Unknown matter"
    authorities = _extract_citations(prompt)
    excerpts = _extract_excerpts(prompt)
    primary = authorities[0] if authorities else None
    primary_excerpt = excerpts[0] if excerpts else ""
    primary_fragment = " ".join(primary_excerpt.split()[:30])
    payload: dict[str, Any] = {
        "title": f"Recommendation for {title.strip()}",
        "options": [
            {
                "label": "Proceed under the available precedent"
                + (f" ({primary})" if primary else ""),
                "rationale": (
                    f"The retrieved authority supports this route: {primary_fragment}"
                    if primary_fragment
                    else "No retrieved authority strongly supports this route."
                ),
                "confidence": "medium" if primary else "low",
                "supporting_citations": authorities[:3],
                "risk_notes": "Confirm procedural history before filing.",
            },
            {
                "label": "Seek settlement before escalating",
                "rationale": "Reduces fee exposure and preserves optionality.",
                "confidence": "low",
                "supporting_citations": [],
                "risk_notes": "Adverse party may not engage.",
            },
        ],
        "primary_recommendation_label": (
            f"Proceed under the available precedent{' (' + primary + ')' if primary else ''}"
        ),
        "rationale": (
            "The retrieved authorities align with the matter's forum and stage. "
            "The primary option is grounded; the settlement option is defensive."
        ),
        "assumptions": [
            f"Matter is before a {forum.strip()} bench",
            "Client has authorized filing within limitation",
        ],
        "missing_facts": [
            "Exact limitation clock for any appeal",
            "Opposing counsel posture",
        ],
        "confidence": "medium" if primary else "low",
        "next_action": "Partner review before any external share.",
    }
    return json.dumps(payload, separators=(",", ":"))


def _mock_litigation_strategy_response(prompt: str) -> str:
    """Mirror the strict litigation-strategy contract for offline acceptance.

    The general recommendation fixture predates the nested strategy payload.
    Keeping this purpose-specific emitter aligned with the production schema
    ensures Docker and CI exercise validation rather than failing on fixture
    drift before the workflow itself is reached.
    """
    forum = (_extract_between(prompt, "FORUM:", "\n") or "unknown").strip()
    title = (_extract_between(prompt, "MATTER_TITLE:", "\n") or "Unknown matter").strip()
    authorities = _extract_citations(prompt)
    tagged_authorities = [f"[{index}] {citation}" for index, citation in enumerate(authorities, 1)]
    primary = tagged_authorities[:1]
    confidence = "medium" if primary else "low"
    forum_level = (
        "supreme_court"
        if "supreme" in forum
        else "lower_court"
        if forum in {"district_court", "lower_court"}
        else "tribunal"
        if "tribunal" in forum
        else "high_court_single_bench"
        if "high_court" in forum
        else "other"
    )
    payload: dict[str, Any] = {
        "title": f"Litigation strategy for {title}",
        "current_posture": (
            f"The matter is recorded at the {forum or 'unknown'} stage. "
            "The available record must be checked before any filing."
        ),
        "recommended_route": {
            "label": "Review the present record and prepare the next procedural filing",
            "rationale": (
                "The available authority supports a record-led procedural review."
                if primary
                else "No retrieved authority supports a more specific route."
            ),
            "confidence": confidence,
            "availability": "available" if primary else "uncertain",
            "supporting_citations": primary,
            "risk_notes": "Confirm limitation, maintainability, and the latest order first.",
        },
        "alternative_routes": [],
        "forum_sequence": [
            {
                "forum_level": forum_level,
                "stage_label": "Current procedural stage",
                "forum_name": None,
                "rationale": "Use the recorded forum and verify jurisdiction from the case file.",
                "statutory_basis": [],
                "expected_filings": ["procedural filing after lawyer review"],
                "supporting_citations": primary,
            }
        ],
        "limitation_flags": [],
        "required_documents": ["Latest order", "Complete pleadings", "Limitation chronology"],
        "missing_facts": ["Latest operative order", "Confirmed limitation start date"],
        "risks": [
            {
                "label": "Incomplete procedural record",
                "description": (
                    "The next filing cannot be settled until the latest order is checked."
                ),
                "severity": "medium",
                "mitigation": "Obtain and review the certified record.",
                "supporting_citations": [],
            }
        ],
        "next_best_actions": [
            {
                "action": "Review the latest order and calculate limitation.",
                "supporting_citations": primary,
            }
        ],
        "rationale": "This route keeps the recommendation within the available record.",
        "confidence": confidence,
        "next_action": "Lawyer review before any external filing.",
        "assumptions": ["The recorded forum and matter stage are current."],
        "disclaimer": (
            "Strategy outputs are citation-grounded but require lawyer review before any filing. "
            "CaseOps does not promise outcomes."
        ),
    }
    return json.dumps(payload, separators=(",", ":"))


def _mock_hearing_pack_response(prompt: str) -> str:
    """Deterministic hearing pack emitter for offline tests.

    Mirrors `_LLMPackResponse` in services/hearing_packs.py — the two must
    stay in sync. Item types are drawn from the allowed enum so the
    normaliser does not drop them.
    """
    title = _extract_between(prompt, "Matter:", "\n") or "Unknown matter"
    hearing_on = _extract_between(prompt, "Upcoming hearing:", "—") or "the next hearing"
    payload: dict[str, Any] = {
        "summary": (
            f"Hearing pack for {title.strip()}. The bench is expected to "
            f"take up the matter on {hearing_on.strip()}. Review below "
            "before court; every item requires partner sign-off."
        ),
        "items": [
            {
                "item_type": "chronology",
                "title": "Matter chronology",
                "body": "Key filings, hearings, and orders in the matter to date.",
                "rank": 1,
            },
            {
                "item_type": "last_order",
                "title": "Last order summary",
                "body": "One-paragraph summary of the most recent order on the matter.",
                "rank": 2,
            },
            {
                "item_type": "pending_compliance",
                "title": "Pending compliance",
                "body": "Outstanding directions from the bench still to be complied with.",
                "rank": 3,
            },
            {
                "item_type": "issue",
                "title": "Live legal issues",
                "body": "Issues the court is likely to frame and hear on this date.",
                "rank": 4,
            },
            {
                "item_type": "opposition_point",
                "title": "Anticipated opposition",
                "body": "The arguments the opposing party is likely to press.",
                "rank": 5,
            },
            {
                "item_type": "authority_card",
                "title": "Supporting authority",
                "body": "The strongest precedent supporting the matter's primary relief.",
                "rank": 6,
                "source_ref": "MOCK-AUTH-1",
            },
            {
                "item_type": "oral_point",
                "title": "Oral submission notes",
                "body": "Two bullet points the lawyer should raise in court.",
                "rank": 7,
            },
        ],
    }
    return json.dumps(payload, separators=(",", ":"))


def _mock_draft_response(prompt: str) -> str:
    """Deterministic legal-draft emitter for offline tests.

    Emits a short but structurally-complete document body plus the
    citations it was given. When no authorities were retrieved the
    draft flags it in the summary rather than inventing sources.
    """
    title = _extract_between(prompt, "Draft title:", "\n") or "Draft"
    matter = _extract_between(prompt, "Matter:", "\n") or "the matter"
    authorities = _extract_citations(prompt)
    cite_list = authorities[:5]
    cite_sentences = "\n".join(
        f"The Hon'ble Court's ruling in [{c}] applies to the facts here." for c in cite_list
    )
    body_lines = [
        f"Brief in {title.strip()}",
        "",
        f"1. This brief concerns {matter.strip()}.",
        "2. The facts, authorities, and reliefs are set out below.",
        "",
        "FACTS",
        (
            "The parties and the operative dates are as recorded on the "
            "matter record. Prior directions of the bench have been complied "
            "with save to the extent noted below."
        ),
        "",
        "SUBMISSIONS",
        cite_sentences
        or (
            "The submissions rest on first principles; no binding authority "
            "has been cited because none was retrieved for this draft."
        ),
        "",
        "PRAYER",
        "It is respectfully prayed that the relief sought be granted.",
    ]
    payload: dict[str, Any] = {
        "body": "\n".join(body_lines),
        "citations": cite_list,
        "summary": (
            f"Draft generated for {title.strip()}; {len(cite_list)} authorities cited."
            if cite_list
            else (
                f"Draft generated for {title.strip()}; NO authorities cited — "
                "partner review should supply grounding before approval."
            )
        ),
    }
    return json.dumps(payload, separators=(",", ":"))


def _extract_between(text: str, start: str, end: str) -> str | None:
    idx = text.find(start)
    if idx == -1:
        return None
    tail = text[idx + len(start) :]
    end_idx = tail.find(end)
    if end_idx == -1:
        return tail.strip() or None
    return tail[:end_idx].strip() or None


def _extract_citations(text: str) -> list[str]:
    """Pick identifiers that look like case references we embedded.

    Supports two prompt formats:
      Legacy:  ``- CITATION: <text>``
      v2 (BUG-024 fix 2026-04-27): ``[N] CITATION: <text>``
    Both formats end with the citation text after the ``CITATION:`` token.
    """
    citations: list[str] = []
    import re as _re

    for line in text.splitlines():
        stripped = line.strip()
        # Match either "- CITATION:" or "[N] CITATION:" prefix.
        m = _re.match(r"^(?:-|\[\d+\])\s*CITATION:\s*(.+)$", stripped)
        if m:
            value = m.group(1).strip()
            if value:
                citations.append(value)
    return citations


def _extract_excerpts(text: str) -> list[str]:
    excerpts: list[str] = []
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith("EXCERPT:"):
            value = stripped[len("EXCERPT:") :].strip()
            if value:
                excerpts.append(value)
    return excerpts


_OPENAI_CLIENT_CACHE_LOCK = Lock()
_OPENAI_CLIENT_CACHE: dict[tuple[int, str, float, int], tuple[Any, Any]] = {}
_OPENAI_CLIENT_CACHE_MAX = 16


def clear_openai_client_cache() -> None:
    """Clear pooled OpenAI SDK clients (for tests and credential rotation)."""
    with _OPENAI_CLIENT_CACHE_LOCK:
        _OPENAI_CLIENT_CACHE.clear()


def _get_cached_openai_client(
    client_cls: Any,
    *,
    api_key: str,
    timeout: float,
    max_retries: int,
) -> Any:
    key = (id(client_cls), api_key, float(timeout), int(max_retries))
    with _OPENAI_CLIENT_CACHE_LOCK:
        cached = _OPENAI_CLIENT_CACHE.get(key)
        if cached is not None and cached[0] is client_cls:
            return cached[1]
    instance = client_cls(
        api_key=api_key,
        timeout=timeout,
        max_retries=max_retries,
    )
    with _OPENAI_CLIENT_CACHE_LOCK:
        if len(_OPENAI_CLIENT_CACHE) >= _OPENAI_CLIENT_CACHE_MAX:
            _OPENAI_CLIENT_CACHE.pop(next(iter(_OPENAI_CLIENT_CACHE)))
        _OPENAI_CLIENT_CACHE[key] = (client_cls, instance)
    return instance


class OpenAIProvider:
    """Hosted production adapter around the OpenAI Python SDK.

    Defaults to ``gpt-5.1`` and fails closed when its configured credentials
    or model are unavailable; CaseOps does not silently cross providers.

    Model-family quirks worth knowing:

    - ``gpt-5.x`` reasoning models reject any temperature other than
      the default. We omit the parameter entirely for ``gpt-5*`` so the
      wire request never carries it.
    - ``gpt-6-luna`` uses low reasoning without temperature, but preserves
      the caller's completion-token ceiling rather than the legacy floor.
    - The Chat Completions API now prefers ``max_completion_tokens``
      over the legacy ``max_tokens``. We send the new field; the SDK
      maps it correctly for older models too.
    """

    name = "openai"

    _NO_TEMPERATURE_PREFIXES: tuple[str, ...] = (
        "gpt-5",
        "gpt-6.2",
        "gpt-6.3",
        "o1",
        "o3",
        "o4",
    )

    # Reasoning-class OpenAI models bill hidden reasoning tokens against
    # ``max_completion_tokens``. Even with ``reasoning_effort=low`` the
    # legal-strategy prompts emit ~2-4K reasoning tokens before any visible
    # content. If the operator-configured ``max_tokens`` is below this
    # floor, the model burns the whole budget on reasoning and returns an
    # EMPTY content string with status=ok — the parser then raises
    # LLMResponseFormatError on raw=''. PR #7 / 2026-05-03 prod incident:
    # default 4096 was too low for the strategy planner; bumped to 16384
    # via env override. Codify the floor so a future cutover to a reasoning
    # model on ANY purpose can't repro this trap.
    _REASONING_PREFIXES: tuple[str, ...] = ("gpt-5", "gpt-6.2", "gpt-6.3", "o1", "o3", "o4")
    _REASONING_MIN_COMPLETION_TOKENS: int = 8192

    def __init__(
        self,
        *,
        model: str,
        api_key: str,
        timeout_seconds: float = 60.0,
        max_retries: int = 2,
        purpose: str | None = None,
        reasoning_effort: str | None = None,
        zero_data_retention: bool | None = None,
    ) -> None:
        current = _provider_deadline.get()
        self._deadline = (
            min(current, time.perf_counter() + timeout_seconds) if current is not None else None
        )
        provider_time_remaining(self._deadline)
        try:
            import openai  # type: ignore[import-not-found]
        except ImportError as exc:
            raise LLMProviderError(
                "The 'openai' package is not installed. Run "
                "'uv add openai' and set CASEOPS_LLM_PROVIDER=openai "
                "(or configure OpenAI as a fallback).",
            ) from exc
        effective_max_retries = 0 if self._deadline is not None else max_retries
        self._client = _get_cached_openai_client(
            openai.OpenAI,
            api_key=api_key,
            timeout=timeout_seconds,
            max_retries=effective_max_retries,
        )
        provider_time_remaining(self._deadline)
        self._openai = openai
        self.model = model
        self.timeout_seconds = timeout_seconds
        self._budget_retry_count = effective_max_retries
        self._purpose = purpose
        if reasoning_effort is not None and str(reasoning_effort).strip():
            norm_effort = str(reasoning_effort).strip().lower()
            self._reasoning_effort = (
                norm_effort if norm_effort in _VALID_REASONING_EFFORTS else "low"
            )
        else:
            self._reasoning_effort = None
        self._zero_data_retention = zero_data_retention

    def _model_rejects_temperature(self) -> bool:
        name = (self.model or "").lower()
        return self._is_luna_model() or any(
            name.startswith(p) for p in self._NO_TEMPERATURE_PREFIXES
        )

    def _is_luna_model(self) -> bool:
        name = (self.model or "").lower()
        # Match only Luna and date-shaped snapshots, not unreviewed siblings.
        return re.fullmatch(r"gpt-6-luna(?:-[0-9]{4}-[0-9]{2}-[0-9]{2})?", name) is not None

    def _is_reasoning_model(self) -> bool:
        name = (self.model or "").lower()
        return any(name.startswith(p) for p in self._REASONING_PREFIXES)

    def _effective_max_completion_tokens(self, requested: int) -> int:
        """Floor for reasoning-class models. See ``_REASONING_MIN_COMPLETION_TOKENS``
        for the rationale (PR #7 / 2026-05-03 prod incident)."""
        if self._is_reasoning_model() and requested < self._REASONING_MIN_COMPLETION_TOKENS:
            logger.warning(
                "openai: bumping max_completion_tokens %d -> %d for reasoning "
                "model %s; the requested cap would have starved visible content "
                "after reasoning_effort tokens. Set "
                "CASEOPS_LLM_MAX_OUTPUT_TOKENS_<PURPOSE> >= %d in your env to "
                "silence this warning.",
                requested,
                self._REASONING_MIN_COMPLETION_TOKENS,
                self.model,
                self._REASONING_MIN_COMPLETION_TOKENS,
            )
            return self._REASONING_MIN_COMPLETION_TOKENS
        return requested

    def _request_kwargs(
        self,
        messages: list[LLMMessage],
        *,
        temperature: float,
        max_tokens: int,
    ) -> dict[str, Any]:
        kwargs: dict[str, Any] = {
            "model": self.model,
            "messages": [
                {"role": message.role, "content": message.content} for message in messages
            ],
            "max_completion_tokens": self._effective_max_completion_tokens(max_tokens),
        }
        if not self._model_rejects_temperature():
            kwargs["temperature"] = temperature
        if self._is_reasoning_model() or self._is_luna_model():
            if self._is_luna_model():
                kwargs["reasoning_effort"] = "low"
            else:
                effective_purpose = (
                    getattr(self, "_purpose", None) or _active_call_purpose.get()
                )
                kwargs["reasoning_effort"] = _reasoning_effort_for_purpose(
                    effective_purpose,
                    override=getattr(self, "_reasoning_effort", None),
                )
        if _is_zero_data_retention_enabled(getattr(self, "_zero_data_retention", None)):
            kwargs["store"] = False
        return kwargs

    def _completion_from_response(
        self,
        response: Any,
        *,
        started: float,
        text_override: str | None = None,
    ) -> LLMCompletion:
        choice = response.choices[0] if getattr(response, "choices", None) else None
        text = ""
        if choice is not None and getattr(choice, "message", None) is not None:
            text = getattr(choice.message, "content", "") or ""
        if text_override is not None:
            text = text_override
        usage = getattr(response, "usage", None)
        return LLMCompletion(
            text=text,
            provider=self.name,
            model=self.model,
            prompt_tokens=int(getattr(usage, "prompt_tokens", 0) or 0),
            completion_tokens=int(getattr(usage, "completion_tokens", 0) or 0),
            latency_ms=max(1, int((time.perf_counter() - started) * 1000)),
            raw=response,
        )

    def _budget_input_bytes(
        self, kwargs: dict[str, Any], schema: type[BaseModel] | None = None
    ) -> int:
        wire_bytes = len(json.dumps(kwargs, ensure_ascii=False).encode("utf-8")) + 4096
        if schema is not None and not paid_providers_blocked_for_request():
            # This public SDK helper uses the same strict schema conversion as
            # parse(). Raw Pydantic schema bytes omit required-field/ref expansion.
            try:
                contract = self._openai.pydantic_function_tool(schema)
                wire_bytes += len(json.dumps(contract, ensure_ascii=False).encode("utf-8"))
            except Exception as exc:
                raise AiMoneyBudgetError(
                    "AI structured request cost cannot be bounded. No external request was sent."
                ) from exc
        return wire_bytes

    def _with_model(self, model: str) -> OpenAIProvider:
        clone = object.__new__(OpenAIProvider)
        clone._deadline = getattr(self, "_deadline", None)
        clone._client = self._client
        clone._openai = self._openai
        clone.model = model
        clone.timeout_seconds = getattr(self, "timeout_seconds", 60.0)
        clone._budget_retry_count = getattr(self, "_budget_retry_count", 2)
        clone._purpose = getattr(self, "_purpose", None)
        clone._reasoning_effort = getattr(self, "_reasoning_effort", None)
        clone._zero_data_retention = getattr(self, "_zero_data_retention", None)
        return clone

    def _fallback_default_model(self) -> str | None:
        settings = get_settings()
        default_model = (getattr(settings, "llm_model", "") or "").strip()
        model_name = getattr(self, "model", None)
        if (
            not default_model
            or default_model == model_name
            or default_model.startswith("caseops-mock")
        ):
            return None
        return default_model

    def _raise_call_error(self, exc: Exception) -> NoReturn:
        model_name = getattr(self, "model", None)
        raw_status = getattr(exc, "status_code", None)
        status_code = (
            raw_status if isinstance(raw_status, int) and not isinstance(raw_status, bool) else None
        )
        body = getattr(exc, "body", None)
        error = body.get("error", body) if isinstance(body, dict) else None
        raw_error_code = (
            error.get("code")
            if isinstance(error, dict) and error.get("code") is not None
            else getattr(exc, "code", None)
        )
        error_code = (
            str(raw_error_code).strip()
            if isinstance(raw_error_code, str) and raw_error_code.strip()
            else None
        )
        raw_error_type = (
            error.get("type")
            if isinstance(error, dict) and error.get("type") is not None
            else getattr(exc, "type", None)
        )
        error_type = (
            str(raw_error_type).strip()
            if isinstance(raw_error_type, str) and raw_error_type.strip()
            else type(exc).__name__
        )
        logger.warning(
            "openai call failed: model=%s status_code=%s error_code=%s error_type=%s",
            model_name,
            status_code,
            error_code,
            error_type,
        )
        code_lower = (error_code or "").lower()
        type_lower = (error_type or "").lower()
        if (
            _is_quota_exhausted(exc)
            or code_lower in _QUOTA_EXHAUSTED_MARKERS
            or type_lower in _QUOTA_EXHAUSTED_MARKERS
        ):
            raise _categorized(
                LLMQuotaExhaustedError(
                    "OpenAI quota exhausted. Check the provider billing account.",
                ),
                "quota",
                status_code,
            ) from None
        if status_code == 404 or code_lower in {"model_not_found", "deprecated_endpoint"}:
            raise _categorized(
                LLMModelNotFoundError(
                    f"OpenAI model {model_name!r} is unavailable or has been retired."
                ),
                "model_not_found",
                status_code,
            ) from None
        import httpx

        network_types = tuple(
            err_cls
            for name in ("APIConnectionError", "APITimeoutError")
            if isinstance(err_cls := getattr(self._openai, name, None), type)
        )
        if (
            isinstance(
                exc, (TimeoutError, ConnectionError, httpx.TimeoutException, httpx.NetworkError)
            )
            or isinstance(exc, network_types)
            or status_code in {408, 429, 500, 502, 503, 504}
        ):
            raise _categorized(
                LLMTransientProviderError(
                    "OpenAI is temporarily unavailable or the request timed out."
                ),
                "transient",
                status_code,
            ) from None
        category = (
            "authentication"
            if status_code == 401
            else "permission_denied"
            if status_code == 403
            else "bad_request"
            if status_code == 400
            else "configuration"
        )
        raise _categorized(
            LLMProviderError("OpenAI call failed. Check provider configuration."),
            category,
            status_code,
        ) from None

    def generate(
        self,
        messages: list[LLMMessage],
        *,
        temperature: float = 0.2,
        max_tokens: int = 1024,
    ) -> LLMCompletion:
        try:
            return self._generate_once(
                messages,
                temperature=temperature,
                max_tokens=max_tokens,
            )
        except LLMModelNotFoundError:
            fallback_model = self._fallback_default_model()
            if not fallback_model:
                raise
            provider_time_remaining(getattr(self, "_deadline", None))
            logger.warning(
                "openai model %s returned not found; retrying once with default model %s",
                self.model,
                fallback_model,
            )
            return self._with_model(fallback_model)._generate_once(
                messages,
                temperature=temperature,
                max_tokens=max_tokens,
            )

    def _generate_once(
        self,
        messages: list[LLMMessage],
        *,
        temperature: float = 0.2,
        max_tokens: int = 1024,
    ) -> LLMCompletion:
        provider_time_remaining(getattr(self, "_deadline", None))
        kwargs = self._request_kwargs(
            messages,
            temperature=temperature,
            max_tokens=max_tokens,
        )
        # gpt-5.x reasoning models add significant latency at the default
        # ``reasoning_effort`` ("medium" → 30-90s of thinking even for
        # short structured-output tasks). CaseOps recommendations / drafts
        # / hearing-packs are prompt-following structured-output, not
        # multi-step reasoning, so cap the thinking at "low" — keeps
        # quality on legal Q&A while bringing latency back under the
        # per-purpose Cloud Run budget. 2026-04-30: surfaced when the
        # stress-matter probe (BUG-024 grounding) hit a 110s client
        # timeout post-deploy.
        started = time.perf_counter()
        provider_time_remaining(getattr(self, "_deadline", None))
        input_bytes = self._budget_input_bytes(kwargs)
        provider_time_remaining(getattr(self, "_deadline", None))
        admission = reserve_paid_ai_call(
            provider=self.name,
            model=self.model,
            input_bytes=input_bytes,
            output_tokens=kwargs["max_completion_tokens"],
            retry_count=getattr(self, "_budget_retry_count", 2),
        )
        assert_paid_ai_dispatch(admission)
        remaining = provider_time_remaining(getattr(self, "_deadline", None))
        if remaining is not None:
            kwargs["timeout"] = remaining
        try:
            raw_api = getattr(self._client.chat.completions, "with_raw_response", None)
            if _completion_receipt.get() is not None and raw_api is not None:
                raw = raw_api.create(**kwargs)

                def usage():
                    counters = raw.http_response.json()["usage"]
                    return counters["prompt_tokens"], counters["completion_tokens"]

                _observe_native_usage(self, usage, started=started, input_bytes=input_bytes,
                                      max_tokens=kwargs["max_completion_tokens"])
                response = raw.parse()
            else:
                response = self._client.chat.completions.create(**kwargs)
        except LLMUsageAccountingError:
            raise
        except Exception as exc:
            # A per-attempt transport timeout can still use the shared fallback budget.
            provider_time_remaining()
            self._raise_call_error(exc)
        _observe_native_usage(self, lambda: (
            response.usage.prompt_tokens, response.usage.completion_tokens,
        ), started=started, input_bytes=input_bytes, max_tokens=kwargs["max_completion_tokens"])
        provider_time_remaining(getattr(self, "_deadline", None))
        completion = self._completion_from_response(response, started=started)
        provider_time_remaining(getattr(self, "_deadline", None))
        return completion

    def generate_structured[T: BaseModel](
        self,
        messages: list[LLMMessage],
        *,
        schema: type[T],
        temperature: float = 0.2,
        max_tokens: int = 1024,
    ) -> LLMCompletion:
        """Use OpenAI's strict Pydantic response contract.

        A successful HTTP response is not sufficient evidence that the model
        produced usable JSON.  ``chat.completions.parse`` asks the provider to
        enforce the supplied schema and returns a parsed Pydantic value.  We
        serialize that validated value for the provider-neutral validation and
        audit path below, so prose or truncated JSON can never masquerade as a
        provider outage.
        """
        try:
            return self._generate_structured_once(
                messages,
                schema=schema,
                temperature=temperature,
                max_tokens=max_tokens,
            )
        except LLMModelNotFoundError:
            fallback_model = self._fallback_default_model()
            if not fallback_model:
                raise
            provider_time_remaining(getattr(self, "_deadline", None))
            logger.warning(
                "openai model %s returned not found; retrying once with default model %s",
                self.model,
                fallback_model,
            )
            return self._with_model(fallback_model)._generate_structured_once(
                messages,
                schema=schema,
                temperature=temperature,
                max_tokens=max_tokens,
            )

    def _generate_structured_once[T: BaseModel](
        self,
        messages: list[LLMMessage],
        *,
        schema: type[T],
        temperature: float = 0.2,
        max_tokens: int = 1024,
    ) -> LLMCompletion:

        provider_time_remaining(getattr(self, "_deadline", None))
        kwargs = self._request_kwargs(
            messages,
            temperature=temperature,
            max_tokens=max_tokens,
        )
        started = time.perf_counter()
        provider_time_remaining(getattr(self, "_deadline", None))
        input_bytes = self._budget_input_bytes(kwargs, schema)
        provider_time_remaining(getattr(self, "_deadline", None))
        admission = reserve_paid_ai_call(
            provider=self.name,
            model=self.model,
            input_bytes=input_bytes,
            output_tokens=kwargs["max_completion_tokens"],
            retry_count=getattr(self, "_budget_retry_count", 2),
        )
        assert_paid_ai_dispatch(admission)
        remaining = provider_time_remaining(getattr(self, "_deadline", None))
        if remaining is not None:
            kwargs["timeout"] = remaining
        try:
            raw_api = getattr(self._client.chat.completions, "with_raw_response", None)
            if _completion_receipt.get() is not None and callable(getattr(raw_api, "parse", None)):
                raw = raw_api.parse(**kwargs, response_format=schema)

                def usage():
                    counters = raw.http_response.json()["usage"]
                    return counters["prompt_tokens"], counters["completion_tokens"]

                _observe_native_usage(self, usage, started=started, input_bytes=input_bytes,
                                      max_tokens=kwargs["max_completion_tokens"])
                response = raw.parse()
            else:
                response = self._client.chat.completions.parse(**kwargs, response_format=schema)
                _observe_native_usage(self, lambda: (
                    response.usage.prompt_tokens, response.usage.completion_tokens,
                ), started=started, input_bytes=input_bytes,
                   max_tokens=kwargs["max_completion_tokens"])
        except LLMUsageAccountingError:
            raise
        except (
            self._openai.LengthFinishReasonError,
            self._openai.ContentFilterFinishReasonError,
            json.JSONDecodeError,
            ValidationError,
        ) as exc:
            provider_time_remaining(getattr(self, "_deadline", None))
            raise LLMResponseFormatError(
                f"OpenAI:{self.model} did not complete the required structured response."
            ) from exc
        except Exception as exc:
            provider_time_remaining()
            self._raise_call_error(exc)

        provider_time_remaining(getattr(self, "_deadline", None))
        choice = response.choices[0] if getattr(response, "choices", None) else None
        message = getattr(choice, "message", None)
        parsed = getattr(message, "parsed", None)
        if parsed is None:
            refusal = bool(getattr(message, "refusal", None))
            detail = "refused" if refusal else "contained no parsed value"
            raise LLMResponseFormatError(f"OpenAI:{self.model} structured response {detail}.")
        try:
            validated = schema.model_validate(parsed)
        except ValidationError as exc:
            raise LLMResponseFormatError(
                f"OpenAI:{self.model} returned a parsed value outside the required schema."
            ) from exc
        provider_time_remaining(getattr(self, "_deadline", None))
        completion = self._completion_from_response(
            response,
            started=started,
            text_override=validated.model_dump_json(),
        )
        provider_time_remaining(getattr(self, "_deadline", None))
        return completion


class GeminiProvider:
    """Budget-guarded Google GenAI adapter; routing belongs to the caller.

    Every managed (Vertex project) transport first reserves its worst-case cost
    against the account-level Gemini cap in ``gemini_spend_cap``.
    """

    name = "gemini"
    # Gemini 3 & 4 family rules (vendor developer guides, checked 2026-12-16):
    # custom temperature/top-k/top-p are ignored on strict reasoning models and
    # a trailing model turn (prefill) is rejected. For gemini-3.8-flash
    # thinking_level accepts LOW, MEDIUM (default) and HIGH. For Gemini 4
    # (gemini-4-neon, gemini-4-carbon, gemini-4-hydrogen, gemini-4-argon)
    # thinking_level accepts low, medium, high, and xhigh.
    _GEMINI3_STRICT_MODELS = frozenset({"gemini-3.5-flash-lite", "gemini-3.8-flash"})
    _GEMINI4_PREFIX = "gemini-4-"
    # Thinking tokens count against max_output_tokens. Mirror OpenAI's low
    # reasoning effort for flash fallback so bounded output is not starved.
    _LOW_THINKING_MODELS = frozenset({"gemini-3.8-flash"})
    _VALID_THINKING_LEVELS = frozenset({"low", "medium", "high", "xhigh"})

    def __init__(
        self,
        *,
        model: str,
        api_key: str | None = None,
        project: str | None = None,
        location: str = "global",
        timeout_seconds: float | None = None,
        thinking_level: str | None = None,
    ) -> None:
        import math

        current = _provider_deadline.get()
        constructor_started = time.perf_counter()
        self._deadline = current
        provider_time_remaining(current)
        if timeout_seconds is not None and (
            isinstance(timeout_seconds, bool)
            or not isinstance(timeout_seconds, (float, int))
            or not math.isfinite(timeout_seconds)
            or timeout_seconds < 0.001
        ):
            raise LLMProviderError("Gemini requires a finite positive timeout of at least 1 ms.")
        if project is not None and (
            not isinstance(project, str)
            or not project.strip()
            or api_key
            or not isinstance(location, str)
            or not location.strip()
        ):
            raise LLMProviderError("Gemini requires one explicit credential path and a location.")
        if project is None and not api_key:
            raise LLMProviderError("Gemini requires an API key or a managed Google Cloud project.")
        try:
            from google import genai  # type: ignore[import-not-found]
        except ImportError as exc:
            raise LLMProviderError(
                "The 'google-genai' package is not installed. Run "
                "'uv add google-genai' and set CASEOPS_LLM_PROVIDER=gemini.",
            ) from exc
        client_options: dict[str, Any] = {}
        bounded_timeout = (
            timeout_seconds if timeout_seconds is not None else (60.0 if project else None)
        )
        if current is not None:
            self._deadline = min(
                current, constructor_started + (bounded_timeout or provider_time_remaining(current))
            )
            bounded_timeout = provider_time_remaining(self._deadline)
        if bounded_timeout is not None:
            client_options["http_options"] = {
                "timeout": int(bounded_timeout * 1000),
                "retry_options": {"attempts": 1},
            }
        if project:
            client_options.update(vertexai=True, project=project.strip(), location=location.strip())
            client_options["http_options"]["api_version"] = "v1"
            if self._deadline is not None:
                client_options["credentials"] = _managed_credentials_before_deadline(self._deadline)
        else:
            client_options["api_key"] = api_key
        try:
            self._client = genai.Client(**client_options)
        except Exception:
            provider_time_remaining(self._deadline)
            raise _categorized(
                LLMProviderError("Gemini client configuration is unavailable."),
                "client_configuration",
            ) from None
        provider_time_remaining(self._deadline)
        self.model = model
        self._managed = bool(project)
        self._budget_retry_count = 0 if bounded_timeout is not None else 4
        normalized_level = (thinking_level or "").strip().lower()
        self._thinking_level: str | None = (
            normalized_level if normalized_level in self._VALID_THINKING_LEVELS else None
        )

    def _is_gemini4_model(self) -> bool:
        return (self.model or "").lower().startswith(self._GEMINI4_PREFIX)

    def _effective_thinking_level(self) -> str | None:
        explicit = getattr(self, "_thinking_level", None)
        if self._is_gemini4_model():
            if explicit:
                return explicit
            lower = (self.model or "").lower()
            if lower.startswith(("gemini-4-neon", "gemini-4-carbon")):
                return "high"
            return "medium"
        if self.model in self._LOW_THINKING_MODELS:
            return "low"
        return None

    def _request_kwargs(
        self,
        messages: list[LLMMessage],
        *,
        temperature: float,
        max_tokens: int,
        schema: type[BaseModel] | None = None,
    ) -> dict[str, Any]:
        chat = [
            message for message in messages if message.role != "system" and message.content.strip()
        ]
        strict = self.model in self._GEMINI3_STRICT_MODELS or self._is_gemini4_model()
        if strict and chat and chat[-1].role == "assistant":
            raise LLMProviderError(f"Gemini {self.model} does not accept an assistant prefill.")
        if any(message.role not in {"system", "user", "assistant"} for message in messages):
            raise LLMProviderError("Gemini received an unsupported message role.")
        config: dict[str, Any] = {"max_output_tokens": max_tokens}
        if not strict:
            config["temperature"] = temperature
        thinking_level = self._effective_thinking_level()
        if thinking_level is not None:
            config["thinking_config"] = {"thinking_level": thinking_level}
        system, _ = _split_system_and_chat(messages)
        if system:
            config["system_instruction"] = {"role": "user", "parts": [{"text": system}]}
        if schema is not None:
            config.update(
                response_mime_type="application/json",
                response_json_schema=self._strict_json_schema(schema),
            )
        return {
            "model": self.model,
            "contents": _messages_to_gemini(
                chat
                if strict
                else [message for message in messages if message.role != "system"]
            ),
            "config": config,
        }

    # Gemini compiles responseJsonSchema into a finite-state grammar for
    # constrained decoding. Array/string/numeric count bounds (especially
    # maxItems=40..600 on arrays of rich objects) unroll the item grammar N
    # times and trigger HTTP 400 INVALID_ARGUMENT ("too many states for
    # serving"). Strip only those grammar-exploding bounds from the wire schema;
    # generate_structured still enforces every Pydantic constraint locally via
    # schema.model_validate_json(..., extra="forbid").
    _GEMINI_STRIPPED_SCHEMA_BOUNDS = frozenset(
        {
            "minItems",
            "maxItems",
            "minLength",
            "maxLength",
            "minimum",
            "maximum",
            "exclusiveMinimum",
            "exclusiveMaximum",
            "multipleOf",
            "minProperties",
            "maxProperties",
            "uniqueItems",
            "pattern",
        }
    )

    @classmethod
    def _strict_json_schema(cls, schema: type[BaseModel]) -> dict[str, Any]:
        contract = schema.model_json_schema()

        def close(node: Any) -> None:
            if not isinstance(node, dict):
                raise LLMProviderError("Gemini requires a closed structured response schema.")
            if not any(
                key in node for key in ("type", "$ref", "enum", "const", "anyOf", "oneOf", "allOf")
            ):
                raise LLMProviderError("Gemini requires a closed structured response schema.")
            for bound_key in cls._GEMINI_STRIPPED_SCHEMA_BOUNDS:
                node.pop(bound_key, None)
            if node.get("type") == "object" or "properties" in node:
                # An arbitrary mapping cannot be made strict by silently dropping
                # its values. Fail before reserving spend instead.
                if "properties" not in node or (
                    "additionalProperties" in node and node["additionalProperties"] is not False
                ):
                    raise LLMProviderError("Gemini requires a closed structured response schema.")
                node["additionalProperties"] = False
            # Visit schema nodes, not property-name/description/discriminator maps.
            for key in ("properties", "$defs", "definitions"):
                for child in node.get(key, {}).values():
                    close(child)
            for key in ("anyOf", "oneOf", "allOf", "prefixItems"):
                for child in node.get(key, []):
                    close(child)
            for key in ("items", "not", "if", "then", "else", "contains"):
                if key in node:
                    if isinstance(node[key], list):
                        for child in node[key]:
                            close(child)
                    else:
                        child = node[key]
                        close(child)

        close(contract)
        return contract

    def _raise_call_error(self, exc: Exception) -> NoReturn:
        import httpx
        import requests

        code = getattr(exc, "code", None)
        status_code = code if isinstance(code, int) else getattr(exc, "status_code", None)
        quota_markers = (
            "quota exceeded",
            "exceeded your quota",
            "quota_exceeded",
            "quota exhausted",
            "quotafailure",
            "billing disabled",
            "billing_not_active",
        )
        if (
            _is_quota_exhausted(exc)
            or status_code == 402
            or any(marker in str(exc).lower() for marker in quota_markers)
        ):
            logger.warning(
                "gemini call failed model=%s category=quota status=%s",
                getattr(self, "model", None),
                status_code if isinstance(status_code, int) else "none",
            )
            raise _categorized(
                LLMQuotaExhaustedError(
                    "Gemini quota exhausted. Check the provider billing account."
                ),
                "quota",
                status_code,
            ) from None
        if isinstance(
            exc,
            (
                TimeoutError,
                ConnectionError,
                httpx.TimeoutException,
                httpx.NetworkError,
                requests.exceptions.Timeout,
                requests.exceptions.ConnectionError,
            ),
        ) or (status_code in {408, 429, 500, 502, 503, 504}):
            logger.warning(
                "gemini call failed model=%s category=transient status=%s error=%s",
                getattr(self, "model", None),
                status_code if isinstance(status_code, int) else "none",
                type(exc).__name__,
            )
            raise _categorized(
                LLMTransientProviderError(
                    "Gemini is temporarily unavailable or the request timed out."
                ),
                "transient",
                status_code,
            ) from None
        # 401/403: API not enabled or missing IAM; 404: model or location not served.
        category = (
            "permission_denied"
            if status_code in {401, 403}
            else "model_or_location_not_found"
            if status_code == 404
            else "configuration"
        )
        logger.warning(
            "gemini call failed model=%s category=%s status=%s error=%s",
            getattr(self, "model", None),
            category,
            status_code if isinstance(status_code, int) else "none",
            type(exc).__name__,
        )
        raise _categorized(
            LLMProviderError("Gemini call failed. Check provider configuration."),
            category,
            status_code,
        ) from None

    def _call(self, kwargs: dict[str, Any]) -> tuple[Any, float]:
        started = time.perf_counter()
        provider_time_remaining(getattr(self, "_deadline", None))
        raw_receipt = _completion_receipt.get() is not None
        if raw_receipt:
            kwargs["config"]["should_return_http_response"] = True
        input_bytes = len(json.dumps(kwargs, ensure_ascii=True).encode("utf-8")) + 4096
        provider_time_remaining(getattr(self, "_deadline", None))
        admission = reserve_paid_ai_call(
            provider=self.name,
            model=self.model,
            # Include system instructions, exact closed schema and output config.
            # ASCII escaping is conservative beside the SDK's JSON encoding.
            input_bytes=input_bytes,
            # GenerateContent's cap includes visible and thought tokens:
            # https://ai.google.dev/gemini-api/docs/generate-content/thinking#token-limits-and-max_output_tokens
            output_tokens=kwargs["config"]["max_output_tokens"],
            retry_count=getattr(self, "_budget_retry_count", 4),
        )
        assert_paid_ai_dispatch(admission)
        provider_time_remaining(getattr(self, "_deadline", None))
        if self.model in GEMINI_CAPPED_MODELS:
            # Account-level INR 10,000/month Gemini cap, reserved last,
            # immediately before transport. Independent of the shared money
            # guard; covers both the managed fallback (gemini-3.8-flash) and
            # Gemini drafting (gemini-4-neon). Output cap includes thinking and
            # every SDK attempt counts. Credential and client configuration
            # failures happen earlier and reserve nothing.
            reserve_gemini_spend(
                model=self.model,
                input_bytes=input_bytes,
                output_tokens=kwargs["config"]["max_output_tokens"]
                * (1 + getattr(self, "_budget_retry_count", 4)),
            )
        remaining = provider_time_remaining(getattr(self, "_deadline", None))
        if remaining is not None:
            kwargs["config"]["http_options"] = {
                "timeout": int(remaining * 1000),
                "retry_options": {"attempts": 1},
            }
        try:
            response = self._client.models.generate_content(**kwargs)
        except Exception as exc:
            provider_time_remaining()
            self._raise_call_error(exc)

        body = None
        if raw_receipt:
            try:
                body = json.loads(response.sdk_http_response.body)
            except (AttributeError, ValueError, TypeError):
                # Keep conservative accounting ahead of the typed response-format error.
                body = None

        def usage():
            # The SDK's typed counters coerce bool/string values into integers.
            # Observe only wire counters before constructing the typed response.
            counters = body["usageMetadata"]

            def count(value):
                if isinstance(value, bool) or not isinstance(value, int) or value < 0:
                    raise ValueError("Invalid usage counter.")
                return value

            prompt = count(counters["promptTokenCount"])
            candidate = counters.get("candidatesTokenCount")
            thoughts = counters.get("thoughtsTokenCount")
            total = counters.get("totalTokenCount")
            if total is not None:
                output = count(total) - prompt
                components = sum(
                    count(value) for value in (candidate, thoughts) if value is not None
                )
                if output < 0 or components > output:
                    raise ValueError("Inconsistent usage counters.")
            else:
                output = count(candidate) + count(thoughts)
            return prompt, output

        _observe_native_usage(self, usage, started=started, input_bytes=input_bytes,
                              max_tokens=kwargs["config"]["max_output_tokens"])
        if raw_receipt:
            from google.genai import types

            try:
                response = types.GenerateContentResponse.model_validate(body)
            except (ValidationError, ValueError, TypeError):
                raise LLMResponseFormatError(
                    "Gemini returned unreadable response metadata.",
                ) from None
        provider_time_remaining(getattr(self, "_deadline", None))
        return response, started

    def _completion_from_response(
        self,
        response: Any,
        *,
        started: float,
        structured: bool = False,
        text_override: str | None = None,
    ) -> LLMCompletion:
        feedback = getattr(response, "prompt_feedback", None)
        block = getattr(feedback, "block_reason", None)
        if block and getattr(block, "value", block) != "BLOCKED_REASON_UNSPECIFIED":
            raise LLMResponseFormatError("Gemini declined the supplied prompt.")
        candidates = getattr(response, "candidates", None) or []
        if structured and len(candidates) != 1:
            raise LLMResponseFormatError("Gemini returned no complete structured candidate.")
        for candidate in candidates:
            finish = getattr(candidate, "finish_reason", None)
            if (
                (structured and getattr(finish, "value", finish) != "STOP")
                or (
                    finish
                    and getattr(finish, "value", finish)
                    not in {"STOP", "FINISH_REASON_UNSPECIFIED"}
                )
                or getattr(candidate, "refusal", None)
                or any(
                    getattr(rating, "blocked", False)
                    for rating in getattr(candidate, "safety_ratings", None) or []
                )
            ):
                raise LLMResponseFormatError("Gemini did not complete an unrestricted response.")
        try:
            text = (
                text_override
                if text_override is not None
                else (getattr(response, "text", "") or "")
            )
            usage = getattr(response, "usage_metadata", None)
            if usage is not None and not any(
                hasattr(usage, field)
                for field in (
                    "prompt_token_count",
                    "candidates_token_count",
                    "thoughts_token_count",
                    "total_token_count",
                )
            ):
                raise ValueError("Invalid usage metadata container.")

            def counter(field: str) -> int:
                value = getattr(usage, field, None)
                if value is None:
                    return 0
                if isinstance(value, bool) or not isinstance(value, int) or value < 0:
                    raise ValueError("Invalid usage counter.")
                return value

            prompt = counter("prompt_token_count")
            candidate_tokens = counter("candidates_token_count")
            thoughts = counter("thoughts_token_count")
            total = getattr(usage, "total_token_count", None)
            output = (
                max(candidate_tokens + thoughts, counter("total_token_count") - prompt, 0)
                if total is not None
                else candidate_tokens + thoughts
            )
        except (ValueError, TypeError, AttributeError):
            raise LLMResponseFormatError("Gemini returned unreadable response metadata.") from None
        return LLMCompletion(
            text=text,
            provider=self.name,
            model=self.model,
            prompt_tokens=prompt,
            completion_tokens=output,
            latency_ms=max(1, int((time.perf_counter() - started) * 1000)),
            raw=response,
        )

    def generate(
        self,
        messages: list[LLMMessage],
        *,
        temperature: float = 0.2,
        max_tokens: int = 1024,
    ) -> LLMCompletion:
        kwargs = self._request_kwargs(messages, temperature=temperature, max_tokens=max_tokens)
        response, started = self._call(kwargs)
        completion = self._completion_from_response(response, started=started)
        provider_time_remaining(getattr(self, "_deadline", None))
        return completion

    def generate_structured[T: BaseModel](
        self,
        messages: list[LLMMessage],
        *,
        schema: type[T],
        temperature: float = 0.2,
        max_tokens: int = 1024,
    ) -> LLMCompletion:
        kwargs = self._request_kwargs(
            messages, temperature=temperature, max_tokens=max_tokens, schema=schema
        )
        response, started = self._call(kwargs)
        completion = self._completion_from_response(response, started=started, structured=True)
        try:
            validated = schema.model_validate_json(completion.text, extra="forbid")
        except (ValidationError, ValueError, TypeError):
            raise LLMResponseFormatError(
                "Gemini returned a value outside the required schema."
            ) from None
        completion.text = validated.model_dump_json()
        provider_time_remaining(getattr(self, "_deadline", None))
        return completion


def build_gemini_fallback(*, timeout_seconds: float) -> GeminiProvider:
    """The pinned managed Gemini fallback; never an API key or free tier."""
    if paid_providers_blocked_for_request():
        raise AiMoneyBudgetError("Automated verification cannot call paid AI providers.")
    settings = get_settings()
    if not getattr(settings, "llm_fallback_enabled", False) or not settings.llm_gemini_project:
        raise LLMProviderError("The managed AI fallback is not configured.")
    return GeminiProvider(
        model=settings.llm_fallback_model,
        api_key=None,
        project=settings.llm_gemini_project,
        location=settings.llm_gemini_location,
        timeout_seconds=timeout_seconds,
    )


def with_fallback_refusal(
    primary_error: LLMProviderError, refusal: BaseException
) -> LLMProviderError:
    """Keep the primary failure's type and safe message; carry why no fallback ran.

    Callers append ``fallback_refusal`` after their own retry advice, which is
    about the primary only (``llm_http.fallback_refusal_suffix``).
    """
    combined = type(primary_error)(str(primary_error))
    combined.fallback_refusal = str(refusal)  # type: ignore[attr-defined]
    return combined


def fallback_deadline(started: float, budget_seconds: float) -> float:
    """The latest moment a fallback may finish: the primary call's existing worst
    case, any caller ``provider_deadline`` and the HTTP request's deadline."""
    deadline = started + budget_seconds
    for bound in (_provider_deadline.get(), request_fallback_deadline()):
        if bound is not None:
            deadline = min(deadline, bound)
    return deadline


def log_fallback_failure(purpose: str | None, model: str, error: BaseException) -> None:
    """Content-free record of why a fallback attempt did not answer."""
    category = getattr(error, "failure_category", None) or type(error).__name__
    status = getattr(error, "http_status", None)
    misconfigured = category in {
        "credentials",
        "client_configuration",
        "permission_denied",
        "model_or_location_not_found",
        "configuration",
    }
    logger.log(
        logging.ERROR if misconfigured else logging.WARNING,
        "llm availability fallback failed purpose=%s fallback=%s error=%s category=%s "
        "status=%s misconfigured=%s",
        purpose,
        model,
        type(error).__name__,
        category,
        status if isinstance(status, int) else "none",
        misconfigured,
    )


@contextmanager
def availability_fallback_policy(permitted: bool) -> Iterator[None]:
    """Withhold the fallback while the tenant AI policy does not allow its model."""
    token = _fallback_policy_permits.set(bool(permitted) and _fallback_policy_permits.get())
    try:
        yield
    finally:
        _fallback_policy_permits.reset(token)


class AvailabilityFallbackProvider:
    """The primary provider plus at most one managed Gemini attempt.

    Switches only when the primary raises ``LLMQuotaExhaustedError`` or
    ``LLMTransientProviderError``. Refusals, schema/format failures, safety
    stops, policy or budget denials and the no-paid marker never switch.
    The single attempt per instance (one instance per request or job item)
    must finish within the primary's existing worst-case deadline and the HTTP
    request deadline, and is skipped with less than ``MIN_FALLBACK_SECONDS``
    left. Gemini output returns to the caller's unchanged validators.
    ``name``/``model`` change to Gemini only once Gemini has answered (or its
    answer was rejected); otherwise they stay the primary's. Every completion
    carries its own provider and model.
    """

    def __init__(
        self,
        primary: LLMProvider,
        *,
        purpose: str | None,
        budget_seconds: float,
        fallback_factory: Callable[..., LLMProvider] | None = None,
        fallback_on_gemini_allowance_exhausted: bool = False,
    ) -> None:
        self.primary = primary
        self.purpose = purpose
        self.fallback_provider = "gemini"
        self.fallback_model = get_settings().llm_fallback_model
        self._budget_seconds = budget_seconds
        self._fallback_factory = fallback_factory or build_gemini_fallback
        self._fallback_on_gemini_allowance_exhausted = fallback_on_gemini_allowance_exhausted
        self.fallback_attempted = False
        self.name = primary.name
        self.model = primary.model

    def generate(
        self,
        messages: list[LLMMessage],
        *,
        temperature: float = 0.2,
        max_tokens: int = 1024,
    ) -> LLMCompletion:
        return self._run(
            lambda active: active.generate(
                messages, temperature=temperature, max_tokens=max_tokens
            )
        )

    def generate_structured[T: BaseModel](
        self,
        messages: list[LLMMessage],
        *,
        schema: type[T],
        temperature: float = 0.2,
        max_tokens: int = 1024,
    ) -> LLMCompletion:
        def call(active: LLMProvider) -> LLMCompletion:
            native = getattr(active, "generate_structured", None)
            if callable(native):
                return native(
                    messages, schema=schema, temperature=temperature, max_tokens=max_tokens
                )
            return active.generate(messages, temperature=temperature, max_tokens=max_tokens)

        return self._run(call)

    def _run(self, call: Callable[[LLMProvider], LLMCompletion]) -> LLMCompletion:
        started = time.perf_counter()
        self.name, self.model = self.primary.name, self.primary.model
        try:
            return call(self.primary)
        except (LLMQuotaExhaustedError, LLMTransientProviderError) as primary_error:
            return self._fallback(call, primary_error, started)
        except GeminiAllowanceError as primary_error:
            if self._fallback_on_gemini_allowance_exhausted:
                return self._fallback(call, primary_error, started)
            raise

    def _fallback(
        self,
        call: Callable[[LLMProvider], LLMCompletion],
        primary_error: LLMProviderError,
        started: float,
    ) -> LLMCompletion:
        if paid_providers_blocked_for_request():
            raise AiMoneyBudgetError(
                "Automated verification cannot call paid AI providers."
            ) from None
        if self.fallback_attempted or not _fallback_policy_permits.get():
            raise primary_error
        deadline = fallback_deadline(started, self._budget_seconds)
        remaining = deadline - time.perf_counter()
        if remaining < MIN_FALLBACK_SECONDS:
            logger.warning(
                "llm availability fallback skipped purpose=%s reason=deadline "
                "remaining_seconds=%.1f",
                self.purpose,
                max(remaining, 0.0),
            )
            raise primary_error
        self.fallback_attempted = True
        logger.warning(
            "llm availability fallback purpose=%s primary=%s:%s reason=%s",
            self.purpose,
            self.primary.name,
            self.primary.model,
            type(primary_error).__name__,
        )
        try:
            with provider_deadline(deadline):
                fallback = self._fallback_factory(timeout_seconds=remaining)
                completion = call(fallback)
        except AiMoneyBudgetError as refusal:
            # The cap, its ledger or the no-paid marker refused before transport.
            log_fallback_failure(self.purpose, self.fallback_model, refusal)
            raise with_fallback_refusal(primary_error, refusal) from None
        except LLMResponseFormatError:
            # Fallback answered but the answer was rejected: it is the provenance.
            # Same validation contract as the primary; never another switch.
            self.name, self.model = self.fallback_provider, self.fallback_model
            raise
        except LLMProviderError as gemini_error:
            # Gemini unavailable, misconfigured or out of time: report the
            # primary failure the caller already knows how to handle.
            log_fallback_failure(self.purpose, self.fallback_model, gemini_error)
            raise primary_error from None
        self.name, self.model = completion.provider, completion.model
        return completion


def _split_system_and_chat(
    messages: list[LLMMessage],
) -> tuple[str, list[dict[str, str]]]:
    system_parts = [m.content for m in messages if m.role == "system"]
    chat = [
        {"role": m.role, "content": m.content} for m in messages if m.role in {"user", "assistant"}
    ]
    return "\n\n".join(system_parts), chat


def _messages_to_gemini(messages: list[LLMMessage]) -> list[dict[str, Any]]:
    contents: list[dict[str, Any]] = []
    for message in messages:
        role = "user" if message.role in {"user", "system"} else "model"
        contents.append({"role": role, "parts": [{"text": message.content}]})
    return contents


# Purpose tags the drafting / recommendation / hearing-pack / eval
# pipelines pass to build_provider so each workflow gets the model
# best suited to it. Legal drafting uses the high-reliability OpenAI model;
# structured recommendations and corpus metadata use the configured smaller
# OpenAI models. A circular eval
# (same-model judge and drafter) is worse than no eval, so the eval
# purpose deliberately resolves to the strongest available model.
Purpose = str
PURPOSE_DRAFTING = "drafting"
PURPOSE_ASSISTANT = "assistant"
PURPOSE_RECOMMENDATIONS = "recommendations"
PURPOSE_HEARING_PACK = "hearing_pack"
PURPOSE_METADATA_EXTRACT = "metadata_extract"
PURPOSE_EVAL = "eval"
PURPOSE_RESEARCH = "research"


def _resolve_provider_for_purpose(settings: object, purpose: str | None) -> str:
    """Pick the configured provider for ``purpose``; fall back to global ``llm_provider``."""
    mapping = {
        PURPOSE_DRAFTING: getattr(settings, "llm_provider_drafting", None),
        PURPOSE_ASSISTANT: getattr(settings, "llm_provider_assistant", None),
        PURPOSE_RECOMMENDATIONS: getattr(settings, "llm_provider_recommendations", None),
        PURPOSE_HEARING_PACK: getattr(settings, "llm_provider_hearing_pack", None),
        PURPOSE_METADATA_EXTRACT: getattr(settings, "llm_provider_metadata_extract", None),
        PURPOSE_EVAL: getattr(settings, "llm_provider_eval", None),
        PURPOSE_RESEARCH: getattr(settings, "llm_provider_research", None),
    }
    override = mapping.get(purpose) if purpose else None
    if override and str(override).strip():
        return str(override).strip().lower()
    return str(getattr(settings, "llm_provider", "mock") or "mock").strip().lower()


def _resolve_reasoning_effort_for_purpose(settings: object, purpose: str | None) -> str:
    if purpose == PURPOSE_DRAFTING:
        override = getattr(settings, "llm_reasoning_effort_drafting", None)
        if override and str(override).strip():
            return str(override).strip().lower()
    return str(getattr(settings, "llm_reasoning_effort", "low") or "low").strip().lower()


def _resolve_model_for_purpose(settings: object, purpose: str | None) -> str:
    """Pick the configured model for ``purpose``; fall back to the
    global ``llm_model`` when no per-purpose override is set.

    Treats None and empty string the same so operators can clear a
    per-purpose override with ``CASEOPS_LLM_MODEL_DRAFTING=""`` rather
    than having to unset the env var entirely.
    """
    mapping = {
        PURPOSE_DRAFTING: getattr(settings, "llm_model_drafting", None),
        PURPOSE_ASSISTANT: getattr(settings, "llm_model_assistant", None),
        PURPOSE_RECOMMENDATIONS: getattr(settings, "llm_model_recommendations", None),
        PURPOSE_HEARING_PACK: getattr(settings, "llm_model_hearing_pack", None),
        PURPOSE_METADATA_EXTRACT: getattr(settings, "llm_model_metadata_extract", None),
        PURPOSE_EVAL: getattr(settings, "llm_model_eval", None),
        PURPOSE_RESEARCH: getattr(settings, "llm_model_research", None),
    }
    override = mapping.get(purpose) if purpose else None
    if override and str(override).strip():
        return str(override).strip()
    return getattr(settings, "llm_model", "") or "caseops-mock-1"


def build_provider(
    purpose: str | None = None,
    *,
    timeout_seconds: float | None = None,
    availability_fallback: bool = True,
) -> LLMProvider:
    """Build the configured provider for ``purpose``.

    When ``CASEOPS_LLM_FALLBACK_ENABLED`` is true and the primary is OpenAI, the
    result also makes at most one managed Gemini attempt per instance after a
    typed OpenAI quota or availability failure (``AvailabilityFallbackProvider``).
    When a purpose routes to Gemini (e.g. ``gemini-4-neon`` for drafting) while
    OpenAI is configured globally, a transient/quota Gemini failure falls back
    once to the configured OpenAI model so drafting stays resilient.
    Corpus, evaluation and best-effort retrieval helpers pass
    ``availability_fallback=False``; recommendations own their fallback plan.
    """
    settings = get_settings()
    if paid_providers_blocked_for_request():
        # Browser and API regression suites carry a request-scoped marker.
        # Honor it before resolving credentials or constructing a paid SDK so
        # every LLM-backed surface remains fully testable at zero external cost.
        # Keep the configured model identity so tenant allow-lists remain an
        # independently enforced boundary; ModelRun still records provider=mock.
        return MockProvider(model=_resolve_model_for_purpose(settings, purpose))
    inner = _build_inner_provider(settings, purpose, timeout_seconds=timeout_seconds)
    if (
        availability_fallback
        and getattr(settings, "llm_fallback_enabled", False)
        and isinstance(OpenAIProvider, type)
        and isinstance(inner, OpenAIProvider)
    ):
        inner = AvailabilityFallbackProvider(
            inner,
            purpose=purpose,
            # One SDK attempt per allowed retry: the caller's existing worst case.
            budget_seconds=inner.timeout_seconds * (1 + inner._budget_retry_count),
        )
    elif (
        availability_fallback
        and purpose == PURPOSE_DRAFTING
        and str(getattr(settings, "llm_provider", "") or "").strip().lower() == "openai"
        and bool(getattr(settings, "llm_api_key", None))
        and isinstance(GeminiProvider, type)
        and isinstance(inner, GeminiProvider)
    ):
        openai_fallback_model = (getattr(settings, "llm_model", "") or "").strip() or "gpt-5.1"
        openai_api_key = str(getattr(settings, "llm_api_key", ""))

        def _openai_drafting_fallback(*, timeout_seconds: float) -> LLMProvider:
            return OpenAIProvider(
                model=openai_fallback_model,
                api_key=openai_api_key,
                timeout_seconds=timeout_seconds,
                max_retries=0,
            )

        wrapped = AvailabilityFallbackProvider(
            inner,
            purpose=purpose,
            budget_seconds=timeout_seconds or 120.0,
            fallback_factory=_openai_drafting_fallback,
            fallback_on_gemini_allowance_exhausted=True,
        )
        wrapped.fallback_provider = "openai"
        wrapped.fallback_model = openai_fallback_model
        inner = wrapped
    elif (
        availability_fallback
        and purpose == PURPOSE_DRAFTING
        and str(getattr(settings, "llm_provider", "") or "").strip().lower() == "gemini"
        and isinstance(GeminiProvider, type)
        and isinstance(inner, GeminiProvider)
    ):
        gemini_fallback_model = (
            getattr(settings, "llm_model", "") or ""
        ).strip() or "gemini-3.8-flash"
        if inner.model != gemini_fallback_model:
            fallback_key = getattr(settings, "llm_gemini_api_key", None) or getattr(
                settings, "llm_api_key", None
            )
            fallback_project = getattr(settings, "llm_gemini_project", None)
            fallback_location = getattr(settings, "llm_gemini_location", "global")

            def _gemini_drafting_fallback(*, timeout_seconds: float) -> LLMProvider:
                options: dict[str, Any] = {"timeout_seconds": timeout_seconds}
                if fallback_key:
                    options["api_key"] = fallback_key
                elif fallback_project:
                    options.update(project=fallback_project, location=fallback_location)
                return GeminiProvider(model=gemini_fallback_model, **options)

            wrapped = AvailabilityFallbackProvider(
                inner,
                purpose=purpose,
                budget_seconds=timeout_seconds or 120.0,
                fallback_factory=_gemini_drafting_fallback,
                fallback_on_gemini_allowance_exhausted=False,
            )
            wrapped.fallback_provider = "gemini"
            wrapped.fallback_model = gemini_fallback_model
            inner = wrapped
    # Cassette wrapping is opt-in (off by default). Sprint 11 offline
    # eval: capture once with credentials in `record` mode, replay
    # forever in CI in `replay` mode.
    from caseops_api.services.llm_cassette import maybe_wrap_with_cassette

    return maybe_wrap_with_cassette(
        inner,
        mode=getattr(settings, "llm_cassette_mode", None),
        path=getattr(settings, "llm_cassette_path", None),
    )


def _build_inner_provider(
    settings: object,
    purpose: str | None,
    *,
    timeout_seconds: float | None = None,
) -> LLMProvider:
    global_provider = str(getattr(settings, "llm_provider", "mock") or "mock").strip().lower()
    provider_name = _resolve_provider_for_purpose(settings, purpose)
    model = _resolve_model_for_purpose(settings, purpose)
    reasoning_effort = _resolve_reasoning_effort_for_purpose(settings, purpose)
    if provider_name in {"mock", "noop", "off"}:
        return MockProvider(model=model)
    if provider_name == "anthropic":
        raise LLMProviderError(
            "CASEOPS_LLM_PROVIDER='anthropic' is retired; use 'openai' or 'gemini'.",
        )
    if timeout_seconds is not None:
        import math

        if (
            isinstance(timeout_seconds, bool)
            or not isinstance(timeout_seconds, (float, int))
            or not math.isfinite(timeout_seconds)
            or timeout_seconds < 0.001
        ):
            raise LLMProviderError("LLM requires a finite positive timeout of at least 1 ms.")
    managed_project = (
        getattr(settings, "llm_gemini_project", None) if provider_name == "gemini" else None
    )
    gemini_api_key = getattr(settings, "llm_gemini_api_key", None)
    if provider_name == "gemini":
        effective_gemini_key = gemini_api_key or (
            settings.llm_api_key if global_provider == "gemini" else None
        )
        if not effective_gemini_key and not managed_project:
            raise LLMProviderError(
                "CASEOPS_LLM_GEMINI_API_KEY, CASEOPS_LLM_GEMINI_PROJECT, or "
                "CASEOPS_LLM_API_KEY (when CASEOPS_LLM_PROVIDER='gemini') must be set.",
            )
    elif not settings.llm_api_key:
        raise LLMProviderError(
            f"CASEOPS_LLM_API_KEY must be set when CASEOPS_LLM_PROVIDER={provider_name!r}.",
        )
    # BUG-015 / Ram 2026-09-02 BUG-004: an SDK timeout is per attempt,
    # not an end-to-end request budget. Production recommendations run
    # behind a 120-second Cloud Run deadline. A 90-second OpenAI attempt
    # plus one automatic SDK retry therefore reached the platform 504
    # before CaseOps could return a controlled provider error. Keep the
    # interactive recommendation call to one attempt of at most 100 seconds,
    # leaving 20 seconds for bounded retrieval, verification, persistence,
    # and response serialization. Other purposes retain their independently
    # measured budgets.
    per_purpose_timeout: dict[str, float] = {
        "case_tracking:update_summary": 45.0,
        "matter_file_qa": 60.0,
        "legal_update:summary": 30.0,
        PURPOSE_ASSISTANT: 60.0,
        PURPOSE_RECOMMENDATIONS: 100.0,
        PURPOSE_HEARING_PACK: 90.0,
        PURPOSE_METADATA_EXTRACT: 60.0,
        # Drafting can legitimately need longer responses (full appeal
        # memorandum, 8K-16K output tokens) — keep its budget generous.
        PURPOSE_DRAFTING: 120.0,
        PURPOSE_EVAL: 60.0,
        # Research answers run in a background task, not behind the request
        # deadline, and produce a long nine-section structured answer.
        PURPOSE_RESEARCH: 240.0,
    }
    per_purpose_retries: dict[str, int] = {
        "case_tracking:update_summary": 0,
        "matter_file_qa": 0,
        "legal_update:summary": 0,
        PURPOSE_ASSISTANT: 1,
        PURPOSE_RECOMMENDATIONS: 0,
        PURPOSE_HEARING_PACK: 1,
        PURPOSE_METADATA_EXTRACT: 1,
        PURPOSE_DRAFTING: 1,
        PURPOSE_EVAL: 2,
        PURPOSE_RESEARCH: 0,
    }
    timeout_for_purpose = per_purpose_timeout.get(purpose or "", 60.0)
    retries_for_purpose = per_purpose_retries.get(purpose or "", 2)
    # The corpus metadata job can fan out hundreds of thousands of calls.
    # Retrying a paid-quota rejection inside every OpenAI SDK call delays the
    # worker's process-wide stop signal and multiplies useless requests.  Let
    # the job observe the first response immediately; ordinary transient
    # errors remain per-document failures and can be retried by a later run.
    if provider_name == "openai" and purpose == PURPOSE_METADATA_EXTRACT:
        retries_for_purpose = 0
    if provider_name == "gemini":
        effective_gemini_key = gemini_api_key or (
            settings.llm_api_key if global_provider == "gemini" else None
        )
        # Prefer explicit Gemini API key when configured (supports Gemini AI Studio
        # Paid Tier and Gemini 4 Neon direct access), otherwise use managed Vertex AI ADC.
        use_managed_project = bool(managed_project) and not bool(effective_gemini_key)
        gemini_options: dict[str, Any] = {
            "timeout_seconds": timeout_seconds
            if timeout_seconds is not None
            else (timeout_for_purpose if purpose in per_purpose_timeout else None),
        }
        if use_managed_project:
            gemini_options.update(
                project=managed_project, location=getattr(settings, "llm_gemini_location", "global")
            )
        if purpose == PURPOSE_DRAFTING and getattr(settings, "llm_reasoning_effort_drafting", None):
            gemini_options["thinking_level"] = reasoning_effort
        return GeminiProvider(
            model=model or "gemini-3.8-flash",
            api_key=None if use_managed_project else effective_gemini_key,
            **gemini_options,
        )
    if provider_name == "openai":
        resolved_timeout = (
            timeout_seconds if timeout_seconds is not None else timeout_for_purpose
        )
        openai_kwargs: dict[str, Any] = {
            "model": model or "gpt-5.1",
            "api_key": settings.llm_api_key,
            "timeout_seconds": resolved_timeout,
            "max_retries": 0 if timeout_seconds is not None else retries_for_purpose,
        }
        if reasoning_effort != "low":
            openai_kwargs["reasoning_effort"] = reasoning_effort
        provider = OpenAIProvider(**openai_kwargs)
        if isinstance(OpenAIProvider, type) and isinstance(provider, OpenAIProvider):
            provider._purpose = purpose
        return provider
    raise LLMProviderError(
        f"Unknown CASEOPS_LLM_PROVIDER value: {provider_name!r}. "
        "Use 'mock', 'openai', or 'gemini'.",
    )


_QUOTA_EXHAUSTED_MARKERS = (
    "credit balance is too low",
    "credit_balance_exhausted",
    "insufficient_quota",
    "insufficient_credits",
    "insufficient_balance",
    "no credits remaining",
    "out of credits",
    "exceeded your current quota",
    "exceeded your quota",
    "quota_exceeded",
    "quota exceeded",
    "quota exhausted",
    "billing_hard_limit_reached",
    "billing_not_active",
    "billing_disabled",
    "billing disabled",
    "account is not active",
    "check your billing details",
    "hard_limit_reached",
    "usage_limit_reached",
)


def _is_quota_exhausted(exc: BaseException) -> bool:
    """Best-effort sniff for "you ran out of paid credits" errors.

    Sniffs both HTTP status (402 / 429-with-insufficient_quota) and
    the rendered error message. Provider SDKs surface this differently:

    - OpenAI SDK: ``RateLimitError`` (429) with body
      ``{"error":{"code":"insufficient_quota", ...}}``

    We fall back to a substring scan of ``str(exc)`` because the SDK
    classes are imported lazily and we don't want to add hard imports
    just to do isinstance checks.
    """
    status_code = getattr(exc, "status_code", None)
    if status_code == 402:
        return True
    msg = str(exc).lower()
    return any(marker in msg for marker in _QUOTA_EXHAUSTED_MARKERS)


def max_tokens_for_purpose(purpose: str | None) -> int:
    """Per-purpose output ceiling. Drafting needs headroom; structured
    recommendations + metadata extraction do not."""
    settings = get_settings()
    if purpose == PURPOSE_DRAFTING:
        return getattr(settings, "llm_max_output_tokens_drafting", 8192)
    if purpose == PURPOSE_HEARING_PACK:
        return getattr(settings, "llm_max_output_tokens_hearing_pack", 4096)
    if purpose == PURPOSE_ASSISTANT:
        return getattr(settings, "llm_max_output_tokens_assistant", 2048)
    if purpose == PURPOSE_RECOMMENDATIONS:
        return getattr(settings, "llm_max_output_tokens_recommendations", 4096)
    if purpose == PURPOSE_RESEARCH:
        return getattr(settings, "llm_max_output_tokens_research", 16384)
    return settings.llm_max_output_tokens


def generate_structured[T: BaseModel](
    provider: LLMProvider,
    *,
    schema: type[T],
    messages: list[LLMMessage],
    context: LLMCallContext,
    temperature: float = 0.1,
    max_tokens: int = 2048,
    on_model_run: ModelRunWriter | None = None,
    on_completion_accounted: Callable[[LLMCompletion], None] | None = None,
    session: Any | None = None,
    release_session_before_provider: bool = False,
) -> tuple[T, LLMCompletion]:
    """Run the provider and validate its output as ``schema``.

    Providers with a native structured-response contract receive ``schema``
    directly; other providers are expected to follow the caller's JSON prompt.
    Both paths are validated here. A ``LLMResponseFormatError`` is raised if
    validation fails; the caller owns bounded fallback behaviour.

    When a ``session`` is passed and ``context.tenant_id`` is set, the call is
    gated by ``TenantAIPolicy``: if the model is not on the tenant's
    allow-list for the purpose, the call is blocked *before* any tokens are
    spent. Callers that omit ``session`` (tests, CLI) are not gated — the
    DEFAULT_POLICY allows everything anyway, so the effect is identical when
    no restriction has been configured. Callers may opt into
    ``release_session_before_provider`` after completing all of their own
    read-only retrieval. That closes the transaction before network latency;
    the session is reusable and billing starts a fresh transaction only after
    a schema-valid response, which this call commits before returning, so the
    session is clean again for the caller (and for a second released call).
    The caller must revalidate mutable source state before persisting the
    result.
    """
    provider_time_remaining()
    estimated_billing_credits = 0
    fallback_permitted = True
    tenant_zdr_required: bool | None = None
    effective_max_tokens = max_tokens
    if session is not None and context.tenant_id:
        from caseops_api.services.tenant_ai_policy import (
            is_model_allowed,
            is_zdr_required_for_tenant,
            resolve_tenant_policy,
        )

        policy = resolve_tenant_policy(session, company_id=context.tenant_id)
        tenant_zdr_required = is_zdr_required_for_tenant(policy) if policy is not None else None
        policy_max_tokens = getattr(policy, "max_tokens_per_session", None)
        if isinstance(policy_max_tokens, int) and policy_max_tokens > 0:
            effective_max_tokens = min(max_tokens, policy_max_tokens)
        # A cassette (record/replay) wraps the provider; look through it.
        fallback_provider = getattr(provider, "_inner", provider)
        if policy is not None and isinstance(fallback_provider, AvailabilityFallbackProvider):
            fallback_permitted = is_model_allowed(
                policy, purpose=context.purpose, model=fallback_provider.fallback_model
            )
        if policy is not None and not is_model_allowed(
            policy, purpose=context.purpose, model=provider.model
        ):
            from fastapi import HTTPException
            from fastapi import status as _status

            raise HTTPException(
                status_code=_status.HTTP_403_FORBIDDEN,
                detail=(
                    f"Model {provider.model!r} is blocked by the tenant AI "
                    f"policy for purpose {context.purpose!r}. Contact your "
                    "workspace admin to adjust the policy."
                ),
            )
        from caseops_api.services.ai_token_governance import (
            assert_ai_token_quota_allows_call,
        )

        assert_ai_token_quota_allows_call(
            session,
            company_id=context.tenant_id,
            actor_membership_id=context.actor_membership_id,
            matter_id=context.matter_id,
            purpose=context.purpose,
            provider=provider.name,
            model=provider.model,
            estimated_tokens=_estimate_call_tokens(messages, max_tokens),
        )
        from caseops_api.services.saas_billing import (
            assert_ai_credits_available,
            estimate_ai_credits_for_call,
        )

        estimated_billing_credits = estimate_ai_credits_for_call(
            purpose=context.purpose,
            prompt_tokens=sum(_rough_token_estimate(message.content) for message in messages),
            completion_tokens=max_tokens,
        )
        assert_ai_credits_available(
            session,
            company_id=context.tenant_id,
            estimated_credits=estimated_billing_credits,
        )
        from caseops_api.services.paid_provider_safety import is_automated_qa_bot_company_id

        if (
            getattr(provider, "name", None) not in {"mock", "noop", "off"}
            and is_automated_qa_bot_company_id(session, context.tenant_id)
        ):
            provider = MockProvider(model=getattr(provider, "model", "caseops-mock-1"))
    if release_session_before_provider and session is not None:
        # This boundary is allowed to discard only a read transaction.  A
        # caller that staged ORM writes must choose and document its own commit
        # boundary; silently rolling those writes back here would corrupt the
        # surrounding workflow.  The check also makes the opt-in useful for
        # system/background calls whose context intentionally has no tenant ID.
        guard = getattr(session, "require_read_only_transaction", None)
        if callable(guard):
            guard()
        if session.new or session.dirty or session.deleted:
            raise RuntimeError(
                "Cannot release the database session before an LLM provider "
                "call while ORM writes are pending."
            )
        if not callable(guard):
            from sqlalchemy.orm import Session

            from caseops_api.services.matter_write_fence import require_read_only_upload_session

            if not isinstance(session, Session):
                raise RuntimeError("The provider boundary requires proven read-only provenance.")
            require_read_only_upload_session(
                session, detail="The provider boundary cannot release caller-owned writes.",
            )
        # Preflight is intentionally read-only on the success path. Do not
        # leave its transaction open across a provider deadline: SQLite can
        # otherwise retain a reader that delays a writer, while PostgreSQL can
        # terminate an idle transaction and retains every acquired row lock.
        session.rollback()
    provider_time_remaining()
    native_generate = getattr(provider, "generate_structured", None)
    observed = False

    def account(completion):
        nonlocal observed
        if not observed and on_completion_accounted is not None:
            on_completion_accounted(completion)
            observed = True

    token = _completion_receipt.set(account if on_completion_accounted is not None else None)
    policy_token = _fallback_policy_permits.set(
        fallback_permitted and _fallback_policy_permits.get()
    )
    purpose_token = _active_call_purpose.set(context.purpose)
    zdr_token = (
        _zdr_context_override.set(tenant_zdr_required)
        if tenant_zdr_required is not None and _zdr_context_override.get() is None
        else None
    )
    try:
        if callable(native_generate):
            completion = native_generate(
                messages=messages,
                schema=schema,
                temperature=temperature,
                max_tokens=effective_max_tokens,
            )
        else:
            completion = provider.generate(
                messages=messages,
                temperature=temperature,
                max_tokens=effective_max_tokens,
            )
        _observe_completion(completion)
    finally:
        if zdr_token is not None:
            _zdr_context_override.reset(zdr_token)
        _active_call_purpose.reset(purpose_token)
        _fallback_policy_permits.reset(policy_token)
        _completion_receipt.reset(token)
    provider_time_remaining()
    if on_model_run is not None:
        try:
            on_model_run(completion, context, messages)
        except Exception:
            logger.exception("Could not persist ModelRun for %s", context.purpose)
    try:
        payload = _tolerant_json_loads(_strip_code_fence(completion.text))
    except json.JSONDecodeError as exc:
        # DATA-GOV-15: the previous form logged a 1000-char prefix of the raw
        # model output, justified on the grounds that ``max_tokens`` bounds its
        # LENGTH. Length is not the concern - this model writes draft legal text
        # about client matters, so a bounded prefix is a bounded privilege leak.
        # What actually diagnoses a decode failure is the SHAPE of the response,
        # which is reported here instead: enough to tell "model returned prose",
        # "output truncated" and "fence not stripped" apart without shipping a
        # word of the content.
        shape = _response_shape(completion.text)
        logger.warning(
            "generate_structured JSON decode failed (%s:%s). %s decode_error=%s",
            completion.provider,
            completion.model,
            shape,
            f"line {exc.lineno} col {exc.colno}",
        )
        raise LLMResponseFormatError(
            f"{completion.provider}:{completion.model} did not return valid "
            f"JSON. {shape} decode_error=line {exc.lineno} col {exc.colno}",
        ) from exc
    try:
        validated = schema.model_validate(payload)
    except ValidationError as exc:
        # Surface the exact pydantic field violations — listing top-level
        # keys alone (as the prior error did) was misleading because the
        # most common failure mode is a nested constraint (e.g.
        # options[i].rationale exceeding max_length, or options being
        # empty). Show first 5 errors with field path + message so prod
        # 502s point at the actual fix.
        violations = []
        for err in exc.errors()[:5]:
            loc = ".".join(str(p) for p in err.get("loc", ()))
            violations.append(f"{loc}: {err.get('msg', err.get('type', '?'))}")
        preview_keys: Any = payload
        if isinstance(payload, dict):
            preview_keys = list(payload.keys())
        # Field violations and payload keys are the diagnosis; the raw body is
        # not, and it is the part that carries client content.
        logger.warning(
            "generate_structured schema mismatch (%s:%s). violations=%s payload_keys=%s %s",
            completion.provider,
            completion.model,
            violations,
            preview_keys,
            _response_shape(completion.text),
        )
        raise LLMResponseFormatError(
            f"{completion.provider}:{completion.model} returned JSON that did "
            f"not match the expected schema. violations={violations} "
            f"keys={preview_keys!r}",
        ) from exc
    provider_time_remaining()
    if session is not None and context.tenant_id and estimated_billing_credits > 0:
        from caseops_api.services.saas_billing import (
            debit_ai_credits,
            estimate_ai_credits_for_call,
        )

        debit_ai_credits(
            session,
            company_id=context.tenant_id,
            actor_membership_id=context.actor_membership_id,
            matter_id=context.matter_id,
            purpose=context.purpose,
            credits=estimate_ai_credits_for_call(
                purpose=context.purpose,
                prompt_tokens=completion.prompt_tokens,
                completion_tokens=completion.completion_tokens,
            ),
            source_object_type="llm_completion",
            source_object_id=hashlib.sha256(completion.text.encode("utf-8")).hexdigest()[:32],
            provider=completion.provider,
        )
        if release_session_before_provider:
            # The caller handed this call a clean session, so the debit is the
            # only write in it. Commit it here so the session leaves as clean
            # as it arrived: a second released call on the same session (a
            # verification retry) must not find a caller-owned write, and a
            # failure later in the caller must not roll back the charge for
            # tokens the provider already returned.
            session.commit()
    return validated, completion


_TRAILING_COMMA_RE = __import__("re").compile(r",(\s*[}\]])")


def _tolerant_json_loads(text: str) -> Any:
    """Load JSON emitted by an LLM, tolerating the three common
    failure modes:

    1. **Trailing commas** inside objects / arrays — model output can contain
       them on long structured responses.
    2. **Preamble / postamble text** — the model writes "Here is the
       JSON you asked for:" before the block, or commentary after.
       BUG-005: prod recommendations endpoint 502'd because models can wrap
       the payload in narration. Extract the first balanced ``{...}`` (or
       ``[...]``) block and retry.
    3. **Escaped single quotes / smart quotes** — not handled here;
       would need a proper tokenizer. Callers that still fail after
       this pass should bump to a bigger model or simplify the
       schema.

    Order: raw → trailing-comma → balanced-block → balanced-block
    + trailing-comma. Re-raise the *first* JSONDecodeError so the
    caller sees the real error, not the post-rewrite one."""
    original_error: json.JSONDecodeError | None = None

    attempts = [
        lambda s: s,
        lambda s: _TRAILING_COMMA_RE.sub(r"\1", s),
    ]
    for transform in attempts:
        try:
            return json.loads(transform(text))
        except json.JSONDecodeError as exc:
            if original_error is None:
                original_error = exc

    # Preamble / postamble extraction — find the first balanced JSON
    # block and try again. Handles "Here is the JSON: {...}" and
    # "{...}\n\nNote: I've included X" equally.
    extracted = _extract_first_json_block(text)
    if extracted is not None and extracted != text:
        for transform in attempts:
            try:
                return json.loads(transform(extracted))
            except json.JSONDecodeError:
                continue

    assert original_error is not None
    raise original_error


def _extract_first_json_block(text: str) -> str | None:
    """Return the first balanced ``{...}`` or ``[...]`` block in
    ``text``, or None if no obvious JSON structure is present.

    Walks the text respecting quoted strings (so a ``}`` inside
    ``"foo}bar"`` does not close the outer brace).
    """
    # Find the earlier of '{' or '['.
    start_obj = text.find("{")
    start_arr = text.find("[")
    candidates = [s for s in (start_obj, start_arr) if s >= 0]
    if not candidates:
        return None
    start = min(candidates)
    opener = text[start]
    closer = "}" if opener == "{" else "]"

    depth = 0
    in_str = False
    escape = False
    for idx in range(start, len(text)):
        ch = text[idx]
        if escape:
            escape = False
            continue
        if ch == "\\" and in_str:
            escape = True
            continue
        if ch == '"':
            in_str = not in_str
            continue
        if in_str:
            continue
        if ch == opener:
            depth += 1
        elif ch == closer:
            depth -= 1
            if depth == 0:
                return text[start : idx + 1]
    return None


def _response_shape(text: str | None) -> str:
    """Describe a model response structurally, without emitting its content.

    Distinguishes the failure modes that matter operationally - prose instead of
    JSON, truncation mid-object, an unstripped code fence - using only the length,
    the delimiters and the character classes present.
    """
    raw = (text or "").strip()
    if not raw:
        return "shape=empty len=0"
    fenced = raw.startswith("```")
    body = raw
    opener = body[:1]
    closer = body[-1:]
    balanced = body.count("{") == body.count("}") and body.count("[") == body.count("]")
    return (
        f"shape=len:{len(raw)} opens:{opener!r} closes:{closer!r} "
        f"fenced:{fenced} balanced:{balanced}"
    )


def _strip_code_fence(text: str) -> str:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.split("\n", 1)[-1]
    if cleaned.endswith("```"):
        cleaned = cleaned.rsplit("\n", 1)[0]
        cleaned = cleaned.strip("`").strip()
    return cleaned


__all__ = [
    "GeminiProvider",
    "LLMCallContext",
    "LLMCompletion",
    "LLMDailyCapReachedError",
    "LLMMessage",
    "LLMModelNotFoundError",
    "LLMProvider",
    "LLMProviderError",
    "LLMQuotaExhaustedError",
    "LLMResponseFormatError",
    "MockProvider",
    "ModelRunWriter",
    "OpenAIProvider",
    "PURPOSE_ASSISTANT",
    "PURPOSE_DRAFTING",
    "PURPOSE_EVAL",
    "PURPOSE_HEARING_PACK",
    "PURPOSE_METADATA_EXTRACT",
    "PURPOSE_RECOMMENDATIONS",
    "PURPOSE_RESEARCH",
    "Purpose",
    "_reasoning_effort_for_purpose",
    "build_provider",
    "generate_structured",
    "max_tokens_for_purpose",
    "zero_data_retention_context",
]
