"""OpenAI quota-exhaustion handling.

These tests cover:

1. ``LLMQuotaExhaustedError`` remains a provider-error subtype.
2. ``OpenAIProvider`` raises it on
   ``insufficient_quota`` for symmetry.
3. ``_is_quota_exhausted`` distinguishes quota errors from generic
   503 / timeout / overload errors.
"""
from __future__ import annotations

import pytest

from caseops_api.services.llm import (
    LLMProviderError,
    LLMQuotaExhaustedError,
    _is_quota_exhausted,
)


class _StatusErr(Exception):
    """Mimic an SDK exception that exposes ``status_code``."""

    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code


def test_quota_error_is_subclass_of_provider_error() -> None:
    """The cutover branches catch ``LLMQuotaExhaustedError`` *before*
    the broader ``LLMProviderError`` block. The subclass relationship
    keeps the existing fallback paths working when callers only care
    about the parent."""
    assert issubclass(LLMQuotaExhaustedError, LLMProviderError)


@pytest.mark.parametrize(
    "detail",
    [
        "The shared monthly AI budget is exhausted. No external request was sent.",
        "AI monthly spending is awaiting reconciliation. No external request was sent.",
        "AI pricing for this workflow is not reconciled. No external request was sent.",
    ],
)
def test_money_denial_http_copy_is_not_a_transient_provider_retry(detail: str) -> None:
    from caseops_api.services.ai_money_budget import AiMoneyBudgetError
    from caseops_api.services.llm_http import provider_failure_http_exception

    response = provider_failure_http_exception(
        noun="recommendation", exc=AiMoneyBudgetError(detail)
    )
    assert response.status_code == 503
    assert response.detail == detail
    assert "retry in a minute" not in response.detail


@pytest.mark.parametrize(
    "exc",
    [
        _StatusErr(402, "Payment Required"),
        Exception("credit_balance_exhausted"),
        Exception("insufficient_quota: please add credits"),
        Exception("No credits remaining for this organization"),
        Exception("You exceeded your current quota, please check your plan."),
        Exception("billing_hard_limit_reached"),
    ],
)
def test_is_quota_exhausted_detects_provider_billing_errors(exc: Exception) -> None:
    """Sniffer picks up the marker phrases each provider uses for
    "you ran out of paid credits"."""
    assert _is_quota_exhausted(exc) is True


@pytest.mark.parametrize(
    "exc",
    [
        _StatusErr(503, "provider overloaded — please retry"),
        _StatusErr(429, "rate_limit_exceeded: too many requests"),
        Exception("connection timeout after 60s"),
        Exception("invalid model name"),
    ],
)
def test_is_quota_exhausted_does_not_misfire_on_transient_errors(
    exc: Exception,
) -> None:
    """Transient or retryable errors must not be treated as quota exhausted."""
    assert _is_quota_exhausted(exc) is False


@pytest.mark.parametrize(
    "message",
    [
        "Error code: 429 - {'error': {'code': 'insufficient_quota'}}",
        "Error code: 429 - {'error': {'code': 'credit_balance_exhausted'}}",
        "Error code: 429 - No credits remaining for this organization",
    ],
)
def test_openai_provider_wraps_exhausted_credit_as_quota_exhausted(
    monkeypatch: pytest.MonkeyPatch,
    message: str,
) -> None:
    """OpenAI's ``insufficient_quota`` is surfaced as a typed error."""
    from caseops_api.services.llm import LLMMessage, OpenAIProvider

    provider = OpenAIProvider(model="gpt-5.1", api_key="sk-fake")

    class _FakeChat:
        class completions:
            @staticmethod
            def create(**_kwargs):
                raise Exception(message)

    monkeypatch.setattr(provider._client, "chat", _FakeChat())

    with pytest.raises(LLMQuotaExhaustedError):
        provider.generate([LLMMessage(role="user", content="hi")])


@pytest.mark.parametrize(
    ("status_code", "error_code", "error_type", "message"),
    [
        (
            400,
            "billing_not_active",
            "invalid_request_error",
            "Your account is not active, please check your billing details on our website.",
        ),
        (
            403,
            "billing_not_active",
            "invalid_request_error",
            "Your account is not active, please check your billing details on our website.",
        ),
        (400, "billing_disabled", "invalid_request_error", "Billing disabled for project."),
        (403, "quota_exceeded", "invalid_request_error", "Organization quota exceeded."),
        (400, "hard_limit_reached", "invalid_request_error", "Hard limit reached."),
        (400, "usage_limit_reached", "invalid_request_error", "Monthly usage limit reached."),
        (400, None, "insufficient_quota", "Generic upstream error body"),
    ],
)
def test_openai_billing_not_active_and_quota_codes_map_to_quota_exhausted(
    monkeypatch: pytest.MonkeyPatch,
    status_code: int,
    error_code: str | None,
    error_type: str,
    message: str,
) -> None:
    """OpenAI billing_not_active / inactive-billing errors must raise
    LLMQuotaExhaustedError (not generic LLMProviderError) so availability
    fallback to Vertex AI Gemini triggers cleanly."""
    from caseops_api.services.llm import LLMMessage, OpenAIProvider

    provider = OpenAIProvider(model="gpt-5.1", api_key="sk-fake")

    class _FakeOpenAIError(Exception):
        def __init__(self) -> None:
            super().__init__(message)
            self.status_code = status_code
            self.body = {
                "error": {
                    "message": message,
                    "type": error_type,
                    "code": error_code,
                }
            }

    class _FakeChat:
        class completions:
            @staticmethod
            def create(**_kwargs):
                raise _FakeOpenAIError()

    monkeypatch.setattr(provider._client, "chat", _FakeChat())

    with pytest.raises(LLMQuotaExhaustedError) as caught:
        provider.generate([LLMMessage(role="user", content="hi")])
    assert getattr(caught.value, "failure_category", None) == "quota"
    assert getattr(caught.value, "http_status", None) == status_code


@pytest.mark.parametrize(
    ("status_code", "error_code", "expected_category"),
    [
        (401, "invalid_api_key", "authentication"),
        (403, "permission_denied", "permission_denied"),
        (400, "invalid_request_error", "bad_request"),
        (422, "unprocessable_entity", "configuration"),
    ],
)
def test_openai_non_quota_config_errors_stay_provider_error_with_safe_category(
    monkeypatch: pytest.MonkeyPatch,
    status_code: int,
    error_code: str,
    expected_category: str,
) -> None:
    """Non-billing 400/401/403/422 failures must remain LLMProviderError
    (never triggering paid fallback) while recording content-free category and
    HTTP status for safe operator diagnosis."""
    from caseops_api.services.llm import LLMMessage, OpenAIProvider

    provider = OpenAIProvider(model="gpt-5.1", api_key="sk-fake")

    class _FakeOpenAIError(Exception):
        def __init__(self) -> None:
            super().__init__("sensitive upstream detail must not leak")
            self.status_code = status_code
            self.body = {"error": {"code": error_code, "type": "invalid_request_error"}}

    class _FakeChat:
        class completions:
            @staticmethod
            def create(**_kwargs):
                raise _FakeOpenAIError()

    monkeypatch.setattr(provider._client, "chat", _FakeChat())

    with pytest.raises(LLMProviderError) as caught:
        provider.generate([LLMMessage(role="user", content="hi")])
    assert type(caught.value) is LLMProviderError
    assert getattr(caught.value, "failure_category", None) == expected_category
    assert getattr(caught.value, "http_status", None) == status_code
    assert "sensitive upstream detail" not in str(caught.value)

