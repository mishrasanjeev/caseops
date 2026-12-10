"""Framework-agnostic domain errors mapped to RFC 7807 problem+json.

Services raise subclasses of :class:`DomainError` without importing FastAPI.
``core.problem_details.register_problem_handlers`` translates every
``DomainError`` into an identical ``application/problem+json`` response.
"""
from __future__ import annotations

from typing import Any


class DomainError(Exception):
    """Base framework-agnostic error carrying HTTP status and RFC 7807 metadata."""

    status_code: int = 400

    def __init__(
        self,
        detail: str | dict[str, Any],
        *,
        problem_type: str | None = None,
        code: str | None = None,
        headers: dict[str, str] | None = None,
        extras: dict[str, Any] | None = None,
        status_code: int | None = None,
    ) -> None:
        message = (
            detail
            if isinstance(detail, str)
            else str(detail.get("detail") or detail.get("message") or "")
        )
        super().__init__(message)
        self.detail = detail
        self.code = str(code) if code is not None else None
        self.problem_type = (
            str(problem_type) if problem_type is not None else self.code
        )
        self.headers = dict(headers) if headers else None
        self.extras = dict(extras) if extras else None
        if status_code is not None:
            self.status_code = status_code


class ValidationDomainError(DomainError):
    status_code = 400


class UnauthorizedDomainError(DomainError):
    status_code = 401


class ForbiddenDomainError(DomainError):
    status_code = 403


class NotFoundError(DomainError):
    status_code = 404


class ConflictError(DomainError):
    status_code = 409


class UnprocessableDomainError(DomainError):
    status_code = 422


class RateLimitedDomainError(DomainError):
    status_code = 429


class ServiceUnavailableDomainError(DomainError):
    status_code = 503


# Concise aliases matching the standard domain-error vocabulary.
ValidationError = ValidationDomainError
UnauthorizedError = UnauthorizedDomainError
ForbiddenError = ForbiddenDomainError
RateLimitedError = RateLimitedDomainError
ServiceUnavailableError = ServiceUnavailableDomainError

__all__ = [
    "ConflictError",
    "DomainError",
    "ForbiddenDomainError",
    "ForbiddenError",
    "NotFoundError",
    "RateLimitedDomainError",
    "RateLimitedError",
    "ServiceUnavailableDomainError",
    "ServiceUnavailableError",
    "UnauthorizedDomainError",
    "UnauthorizedError",
    "UnprocessableDomainError",
    "ValidationDomainError",
    "ValidationError",
]
