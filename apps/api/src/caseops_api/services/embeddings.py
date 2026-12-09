"""Embedding provider abstraction for CaseOps.

Design notes:

- One ``EmbeddingProvider`` Protocol. Nothing in the service layer imports a
  specific backend.
- ``MockProvider`` is the default so tests, offline dev, and CI do not need
  network access or a 2 GB model download. Output is a deterministic
  hash-based pseudo-embedding; meaningful only for pipeline tests.
- ``FastEmbedProvider`` (Apache-2.0) is the recommended local backend.
  fastembed bundles ONNX runtime and auto-downloads `BAAI/bge-base-en-v1.5`
  (~250 MB) on first use, producing 768-dim embeddings. We pad to 1024 so
  the vector column accepts either provider without a migration.
- ``VoyageProvider`` targets ``voyage-4-large`` (1024-dim by default, 32K
  context, natively multilingual — handles English case-law plus Hindi /
  Tamil / Bengali pleadings without a provider split). Best-in-class
  quality but requires a paid API key.
- ``GeminiProvider`` targets ``text-embedding-005`` (768-dim), padded to
  1024. Sensible pair with the Gemini LLM provider.

All non-mock providers are imported at call time so the base install stays
light — callers opt in via ``CASEOPS_EMBEDDING_PROVIDER``.
"""

from __future__ import annotations

import hashlib
import json
import math
import time
from collections.abc import Iterable
from dataclasses import dataclass
from threading import Lock
from typing import Any, Protocol

from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
from caseops_api.core.redaction import redact_provider_error
from caseops_api.core.settings import get_settings
from caseops_api.services import voyage_usage as _voyage_usage
from caseops_api.services.llm_types import LLMProviderError


class EmbeddingProviderError(RuntimeError):
    """Raised when an embedding backend cannot produce vectors."""


class EmbeddingMoneyBudgetError(EmbeddingProviderError):
    """Account-level financial denial; callers must stop further submission."""


@dataclass
class EmbeddingResult:
    vectors: list[list[float]]
    provider: str
    model: str
    dimensions: int


class EmbeddingProvider(Protocol):
    name: str
    model: str
    dimensions: int

    def embed(
        self,
        texts: list[str],
        *,
        input_type: str = "document",
    ) -> EmbeddingResult:
        raise NotImplementedError


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _assert_paid_embedding_allowed() -> None:
    if paid_providers_blocked_for_request():
        raise EmbeddingProviderError("Paid embeddings are blocked for this automated request.")


def _reserve_paid_embedding_call(
    *,
    provider: str,
    model: str,
    request_body: dict,
    automatic_prompt_bytes: int = 0,
    retry_count: int = 0,
) -> object | None:
    _assert_paid_embedding_allowed()
    if not get_settings().effective_ai_money_budget_enabled:
        return None

    from caseops_api.services.ai_money_budget import (
        AiMoneyBudgetError,
        assert_paid_ai_dispatch,
        reserve_paid_ai_call,
    )

    try:
        admission = reserve_paid_ai_call(
            provider=provider,
            model=model,
            # Match the SDK's ASCII-escaped JSON framing, plus provider-added prompts.
            # This upper bound is separate from token estimates used only for batching.
            input_bytes=len(json.dumps(request_body).encode("utf-8")) + automatic_prompt_bytes,
            output_tokens=0,
            retry_count=retry_count,
        )
        assert_paid_ai_dispatch(admission)
        return admission
    except AiMoneyBudgetError as exc:
        raise EmbeddingMoneyBudgetError(
            "Paid embeddings are unavailable under the current AI budget. "
            "Check billing reconciliation and available budget before retrying."
        ) from exc
    except LLMProviderError as exc:
        raise EmbeddingProviderError(
            "Paid embeddings are unavailable under the current AI budget. "
            "Check billing reconciliation and available budget before retrying."
        ) from exc


def _pad(vector: list[float], target: int) -> list[float]:
    """Pad a shorter vector with zeros or truncate to ``target`` length.

    We use this so all providers normalize onto the same column width and
    migrations never have to change when the provider swaps.
    """
    if len(vector) >= target:
        return list(vector[:target])
    padded = list(vector)
    padded.extend(0.0 for _ in range(target - len(vector)))
    return padded


def _l2_normalize(vector: list[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in vector))
    if norm == 0.0:
        return vector
    return [v / norm for v in vector]


def cosine_similarity(a: list[float], b: list[float]) -> float:
    if not a or not b:
        return 0.0
    size = min(len(a), len(b))
    dot = 0.0
    norm_a = 0.0
    norm_b = 0.0
    for i in range(size):
        dot += a[i] * b[i]
        norm_a += a[i] * a[i]
        norm_b += b[i] * b[i]
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (math.sqrt(norm_a) * math.sqrt(norm_b))


# ---------------------------------------------------------------------------
# Providers
# ---------------------------------------------------------------------------


class MockProvider:
    """Deterministic hash-based provider for tests and offline dev.

    Produces vectors that cluster on shared n-grams, so simple retrieval
    tests ("does a paragraph about patent illegality score higher than one
    about shipping taxation for a query about Section 34?") come out right.
    Not a substitute for a real embedding model.
    """

    name = "mock"

    def __init__(self, *, model: str = "caseops-mock-embed", dimensions: int = 1024) -> None:
        self.model = model
        self.dimensions = dimensions

    def embed(
        self,
        texts: list[str],
        *,
        input_type: str = "document",  # noqa: ARG002 — kept for Protocol parity
    ) -> EmbeddingResult:
        vectors: list[list[float]] = []
        for text in texts:
            vectors.append(_l2_normalize(_mock_vector(text, self.dimensions)))
        return EmbeddingResult(
            vectors=vectors,
            provider=self.name,
            model=self.model,
            dimensions=self.dimensions,
        )


def _mock_vector(text: str, dimensions: int) -> list[float]:
    # Build a stable dimensional vector by hashing token n-grams and
    # accumulating counts into bucketed dimensions. No semantics, but
    # identical/near-identical inputs stay near each other, and long
    # strings on the same topic overlap meaningfully.
    vector = [0.0] * dimensions
    tokens = [t for t in _tokenize(text) if len(t) >= 2]
    if not tokens:
        return vector
    for n in (1, 2):
        for i in range(len(tokens) - n + 1):
            ngram = " ".join(tokens[i : i + n])
            digest = hashlib.blake2b(ngram.encode("utf-8"), digest_size=8).digest()
            idx = int.from_bytes(digest[:4], "little") % dimensions
            sign = -1.0 if digest[4] & 1 else 1.0
            vector[idx] += sign
    return vector


def _tokenize(text: str) -> list[str]:
    out: list[str] = []
    current: list[str] = []
    for ch in text.lower():
        if ch.isalnum():
            current.append(ch)
        else:
            if current:
                out.append("".join(current))
                current = []
    if current:
        out.append("".join(current))
    return out


class FastEmbedProvider:
    """Lightweight local provider via `fastembed` (Apache-2.0).

    Imports at construction time so the base install stays small. Falls
    back to a clear error if the package is missing.
    """

    name = "fastembed"

    def __init__(
        self,
        *,
        model: str = "BAAI/bge-base-en-v1.5",
        dimensions: int = 1024,
    ) -> None:
        try:
            from fastembed import TextEmbedding  # type: ignore[import-not-found]
        except ImportError as exc:
            raise EmbeddingProviderError(
                "The 'fastembed' package is not installed. Add the 'embeddings' "
                "extra: `uv sync --extra embeddings` and set "
                "CASEOPS_EMBEDDING_PROVIDER=fastembed.",
            ) from exc
        self._model = TextEmbedding(model_name=model)
        self.model = model
        self.dimensions = dimensions

    def embed(
        self,
        texts: list[str],
        *,
        input_type: str = "document",  # noqa: ARG002 — kept for Protocol parity
    ) -> EmbeddingResult:
        if not texts:
            return EmbeddingResult(
                vectors=[], provider=self.name, model=self.model, dimensions=self.dimensions
            )
        raw = list(self._model.embed(texts))
        vectors = [_pad([float(x) for x in vec], self.dimensions) for vec in raw]
        vectors = [_l2_normalize(v) for v in vectors]
        return EmbeddingResult(
            vectors=vectors,
            provider=self.name,
            model=self.model,
            dimensions=self.dimensions,
        )


_VOYAGE_CLIENT_CACHE_LOCK = Lock()
_VOYAGE_CLIENT_CACHE: dict[tuple[int, str, int, float | None], tuple[Any, Any]] = {}
_VOYAGE_CLIENT_CACHE_MAX = 16


def clear_voyage_client_cache() -> None:
    """Clear pooled Voyage AI SDK clients (for tests and credential rotation)."""
    with _VOYAGE_CLIENT_CACHE_LOCK:
        _VOYAGE_CLIENT_CACHE.clear()


def _get_cached_voyage_client(
    client_cls: Any,
    *,
    api_key: str,
    max_retries: int,
    timeout: float | None = None,
) -> Any:
    normalized_timeout = float(timeout) if timeout is not None else None
    key = (id(client_cls), api_key, int(max_retries), normalized_timeout)
    with _VOYAGE_CLIENT_CACHE_LOCK:
        cached = _VOYAGE_CLIENT_CACHE.get(key)
        if cached is not None and cached[0] is client_cls:
            return cached[1]
    if timeout is None:
        instance = client_cls(api_key=api_key, max_retries=max_retries)
    else:
        instance = client_cls(api_key=api_key, max_retries=max_retries, timeout=timeout)
    with _VOYAGE_CLIENT_CACHE_LOCK:
        if len(_VOYAGE_CLIENT_CACHE) >= _VOYAGE_CLIENT_CACHE_MAX:
            _VOYAGE_CLIENT_CACHE.pop(next(iter(_VOYAGE_CLIENT_CACHE)))
        _VOYAGE_CLIENT_CACHE[key] = (client_cls, instance)
    return instance


class VoyageProvider:
    """Voyage AI provider (paid, ``voyage-4-large`` is our default).

    ``voyage-4-large`` is a 32K-context, natively multilingual retrieval
    model that outperforms domain-tuned legacy models (``voyage-law-2``)
    on English legal corpora while also handling Hindi / Tamil / Bengali
    pleadings without a split-provider setup. Flexible output dims
    (256 / 512 / 1024 / 2048) are supported via Voyage's MRL; we default
    to 1024 to match the pgvector column width.
    """

    name = "voyage"

    def __init__(
        self,
        *,
        model: str = "voyage-4-large",
        api_key: str,
        dimensions: int = 1024,
        query_timeout_seconds: float = 8.0,
    ) -> None:
        try:
            import voyageai  # type: ignore[import-not-found]
        except ImportError as exc:
            raise EmbeddingProviderError(
                "The 'voyageai' package is not installed. Run "
                "`uv add voyageai` and set CASEOPS_EMBEDDING_PROVIDER=voyage.",
            ) from exc
        self._client = _get_cached_voyage_client(
            voyageai.Client,
            api_key=api_key,
            max_retries=0,
        )
        self._query_client = _get_cached_voyage_client(
            voyageai.Client,
            api_key=api_key,
            max_retries=0,
            timeout=query_timeout_seconds,
        )
        self.model = model
        self.dimensions = dimensions

    # Voyage caps each /embed request at 120K tokens and 128 items.
    # We pack greedily below the server ceiling so callers can pass any
    # length list (a full judgment's 60 chunks × 8K tokens easily blows
    # the limit) without the ingest pipeline caring.
    _MAX_BATCH_TOKENS = 100_000
    _MAX_BATCH_ITEMS = 128
    # https://docs.voyageai.com/reference/embeddings-api documents these prefixes.
    _INPUT_PROMPTS = {
        "query": "Represent the query for retrieving supporting documents: ",
        "document": "Represent the document for retrieval: ",
    }

    def embed(
        self,
        texts: list[str],
        *,
        input_type: str = "document",
        purpose: str = "ingest",
    ) -> EmbeddingResult:
        """Embed a batch of texts.

        ``input_type`` controls the Voyage asymmetric-retrieval signal:
        pass ``"query"`` when embedding a search query and ``"document"``
        (default) for corpus chunks. Using the wrong type costs a
        noticeable chunk of top-k recall on voyage-4 / voyage-law-2.

        ``purpose`` (default ``"ingest"``) is recorded on the
        ``VoyageUsage`` ledger row so the operator can see which code
        path is burning tokens.

        Each call is gated by ``voyage_usage.assert_under_daily_cap()``
        and recorded in the ``voyage_usage`` table — the spend leg
        analogue of ``ModelRun``.

        Automatically splits the input into sub-batches that fit under
        Voyage's per-request ceilings (120K tokens / 128 items). Large
        judgments that chunk into 60+ pieces are transparently handled.
        Global monetary admission applies from the configured start month;
        a provider error does not refund its durable reservation.
        """
        if not texts:
            return EmbeddingResult(
                vectors=[], provider=self.name, model=self.model, dimensions=self.dimensions
            )
        _assert_paid_embedding_allowed()
        # Cap check happens once at the top of every embed() call. The
        # batches below all run under the same cap; if we'd race past
        # it mid-call we'd at most overshoot by one batch.
        _voyage_usage.assert_under_daily_cap()

        # Exact tokenizer accounting is needed for large ingestion batches,
        # but never for interactive queries: the API caps each query at 600
        # characters and query variants stay far below Voyage's 100K-token
        # batch budget. Calling the SDK tokenizer for that tiny path performs
        # a Hugging Face cache/network resolution on every cold instance and
        # previously consumed most of the browser's 20-second deadline.
        per_text_tokens: list[int] | None = None
        if input_type != "query":
            try:
                tokenised = self._client.tokenize(texts, model=self.model)
                # SDK returns a list of per-text token lists; be defensive
                # about future shape changes by falling back if it isn't.
                if isinstance(tokenised, list) and all(
                    hasattr(item, "__len__") for item in tokenised
                ):
                    per_text_tokens = [len(item) for item in tokenised]
            except Exception:
                per_text_tokens = None

        groups: list[list[int]] = []
        current: list[int] = []
        current_tokens = 0
        for idx, t in enumerate(texts):
            if per_text_tokens is not None:
                t_tokens = per_text_tokens[idx]
            else:
                # Char-count heuristic: ~4 chars/token for English legal
                # text, conservative so we err on the side of smaller
                # batches rather than hitting the server ceiling.
                t_tokens = max(1, len(t) // 4)
            # If a single text somehow still exceeds the ceiling (voyage-4
            # has a 32K context anyway; the SDK truncates), place it alone.
            if t_tokens >= self._MAX_BATCH_TOKENS:
                if current:
                    groups.append(current)
                groups.append([idx])
                current = []
                current_tokens = 0
                continue
            would_exceed = (
                current_tokens + t_tokens > self._MAX_BATCH_TOKENS
                or len(current) >= self._MAX_BATCH_ITEMS
            )
            if would_exceed and current:
                groups.append(current)
                current = []
                current_tokens = 0
            current.append(idx)
            current_tokens += t_tokens
        if current:
            groups.append(current)

        all_vectors: list[list[float]] = [None] * len(texts)  # type: ignore[list-item]
        for group in groups:
            batch_texts = [texts[i] for i in group]
            batch_tokens = (
                sum(per_text_tokens[i] for i in group)
                if per_text_tokens is not None
                else sum(max(1, len(texts[i]) // 4) for i in group)
            )
            _reserve_paid_embedding_call(
                provider=self.name,
                model=self.model,
                request_body={
                    "input": batch_texts,
                    "model": self.model,
                    "input_type": input_type,
                    "truncation": True,
                    "output_dtype": None,
                    "output_dimension": self.dimensions,
                    "encoding_format": "base64",
                },
                automatic_prompt_bytes=(
                    len(self._INPUT_PROMPTS.get(input_type, "").encode("utf-8")) * len(batch_texts)
                ),
            )
            request_client = self._query_client if input_type == "query" else self._client
            t0 = time.perf_counter()
            try:
                result = request_client.embed(
                    batch_texts,
                    model=self.model,
                    input_type=input_type,
                    output_dimension=self.dimensions,
                )
            except Exception as exc:
                _voyage_usage.record_call(
                    purpose=purpose,
                    model=self.model,
                    input_type=input_type,
                    texts_count=len(group),
                    tokens=batch_tokens,
                    dimensions=self.dimensions,
                    latency_ms=int((time.perf_counter() - t0) * 1000),
                    status="error",
                    error=redact_provider_error(exc),
                )
                raise EmbeddingProviderError(f"Voyage embed failed: {exc}") from exc
            _voyage_usage.record_call(
                purpose=purpose,
                model=self.model,
                input_type=input_type,
                texts_count=len(group),
                tokens=batch_tokens,
                dimensions=self.dimensions,
                latency_ms=int((time.perf_counter() - t0) * 1000),
                status="ok",
            )
            for pos, raw in zip(group, result.embeddings, strict=False):
                padded = _pad([float(x) for x in raw], self.dimensions)
                all_vectors[pos] = _l2_normalize(padded)

        return EmbeddingResult(
            vectors=all_vectors,
            provider=self.name,
            model=self.model,
            dimensions=self.dimensions,
        )


class GeminiProvider:
    """Google Gemini embedding provider (``text-embedding-005`` by default)."""

    name = "gemini"

    def __init__(
        self,
        *,
        model: str = "text-embedding-005",
        api_key: str,
        dimensions: int = 1024,
    ) -> None:
        try:
            from google import genai  # type: ignore[import-not-found]
        except ImportError as exc:
            raise EmbeddingProviderError(
                "The 'google-genai' package is not installed. Run "
                "`uv add google-genai` and set CASEOPS_EMBEDDING_PROVIDER=gemini.",
            ) from exc
        self._client = genai.Client(api_key=api_key)
        self.model = model
        self.dimensions = dimensions

    def embed(
        self,
        texts: list[str],
        *,
        input_type: str = "document",  # noqa: ARG002 — kept for Protocol parity
    ) -> EmbeddingResult:
        if not texts:
            return EmbeddingResult(
                vectors=[], provider=self.name, model=self.model, dimensions=self.dimensions
            )
        _reserve_paid_embedding_call(
            provider=self.name,
            model=self.model,
            # The Developer API repeats model/content framing for each request.
            # This also bounds the smaller text-only Vertex instances envelope.
            request_body={
                "model": self.model,
                "requests": [
                    {
                        "model": self.model
                        if self.model.startswith("models/")
                        else f"models/{self.model}",
                        "content": {"role": "user", "parts": [{"text": text}]},
                    }
                    for text in texts
                ],
            },
            # Reserve the native five-attempt ceiling without changing October's
            # constructor/retry options. Shorter SDK policies remain over-reserved.
            retry_count=4,
        )
        try:
            response = self._client.models.embed_content(
                model=self.model,
                contents=texts,
            )
        except Exception as exc:
            raise EmbeddingProviderError(f"Gemini embed failed: {exc}") from exc
        raw = [list(e.values) for e in response.embeddings]
        vectors = [_pad([float(x) for x in v], self.dimensions) for v in raw]
        vectors = [_l2_normalize(v) for v in vectors]
        return EmbeddingResult(
            vectors=vectors,
            provider=self.name,
            model=self.model,
            dimensions=self.dimensions,
        )


def build_provider() -> EmbeddingProvider:
    settings = get_settings()
    if paid_providers_blocked_for_request():
        # Never construct Voyage/Gemini clients for marked Playwright or API
        # regression traffic. The deterministic vectors exercise the complete
        # persistence and retrieval path without consuming provider credits.
        return MockProvider(
            model="caseops-automated-test-embed",
            dimensions=settings.embedding_dimensions,
        )
    provider_name = settings.embedding_provider.lower()
    if provider_name in {"mock", "noop", "off"}:
        return MockProvider(
            model=settings.embedding_model or "caseops-mock-embed",
            dimensions=settings.embedding_dimensions,
        )
    if provider_name == "fastembed":
        return FastEmbedProvider(
            model=settings.embedding_model or "BAAI/bge-base-en-v1.5",
            dimensions=settings.embedding_dimensions,
        )
    if not settings.embedding_api_key:
        raise EmbeddingProviderError(
            f"CASEOPS_EMBEDDING_API_KEY must be set when "
            f"CASEOPS_EMBEDDING_PROVIDER={provider_name!r}.",
        )
    if provider_name == "voyage":
        return VoyageProvider(
            model=settings.embedding_model or "voyage-4-large",
            api_key=settings.embedding_api_key,
            dimensions=settings.embedding_dimensions,
            query_timeout_seconds=settings.embedding_query_timeout_seconds,
        )
    if provider_name == "gemini":
        return GeminiProvider(
            model=settings.embedding_model or "text-embedding-005",
            api_key=settings.embedding_api_key,
            dimensions=settings.embedding_dimensions,
        )
    raise EmbeddingProviderError(
        f"Unknown CASEOPS_EMBEDDING_PROVIDER: {provider_name!r}. "
        "Use 'mock', 'fastembed', 'voyage', or 'gemini'.",
    )


def embed_many(provider: EmbeddingProvider, texts: Iterable[str]) -> EmbeddingResult:
    """Convenience wrapper with an explicit list conversion for iterables."""
    return provider.embed(list(texts))


__all__ = [
    "EmbeddingMoneyBudgetError",
    "EmbeddingProvider",
    "EmbeddingProviderError",
    "EmbeddingResult",
    "FastEmbedProvider",
    "GeminiProvider",
    "MockProvider",
    "VoyageProvider",
    "build_provider",
    "cosine_similarity",
    "embed_many",
]
