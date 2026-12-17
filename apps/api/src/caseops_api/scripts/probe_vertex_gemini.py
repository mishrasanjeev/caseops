"""Read-only, zero-token-cost Vertex AI Gemini readiness probe.

Invoked inside a Cloud Run Job running as the production runtime service
account (``caseops-runtime``) to verify before flipping ``caseops-api`` drafting
traffic onto Vertex AI managed auth:

1. ``aiplatform.googleapis.com`` is enabled on the target GCP project.
2. ``caseops-runtime`` ADC credentials hold ``aiplatform.endpoints.predict``
   (typically granted by ``roles/aiplatform.user``).
3. The requested model (default ``gemini-4-neon``) is addressable in the target
   location (default ``global``) via Vertex AI ``v1`` ``count_tokens``.

``count_tokens`` incurs zero token charges and transmits only a static ASCII
probe phrase (no tenant, client, or secret content). Exit code ``0`` means the
target model is admitted; exit code ``1`` means deployment must keep drafting on
its existing OpenAI provider.
"""

from __future__ import annotations

import argparse
import json
import sys
from typing import Any

PROBE_TEXT = "CaseOps Vertex AI managed Gemini readiness probe."
DEFAULT_FALLBACK_PROBE_MODEL = "gemini-3.8-flash"


def _status_code_from_exc(exc: BaseException) -> int | None:
    for attr in ("code", "status_code"):
        val = getattr(exc, attr, None)
        if isinstance(val, int) and not isinstance(val, bool):
            return val
    return None


def _classify_error(exc: BaseException) -> tuple[str, int | None]:
    code = _status_code_from_exc(exc)
    text = str(exc).lower()
    if code in {401, 403} or "permission_denied" in text or "permission denied" in text:
        return "denied", code
    if code == 404 or "not_found" in text or "not found" in text:
        return "not_found", code
    if code == 429 or "quota" in text or "resource_exhausted" in text:
        return "quota", code
    return "error", code


def probe_vertex_model(
    *,
    project: str,
    location: str,
    model: str,
    fallback_probe_model: str | None = DEFAULT_FALLBACK_PROBE_MODEL,
    timeout_ms: int = 20_000,
    client_factory: Any | None = None,
) -> dict[str, Any]:
    """Run a free Vertex AI ``count_tokens`` probe and return a safe status dict."""
    if client_factory is None:
        from google import genai  # type: ignore[import-not-found]

        client_factory = genai.Client

    try:
        client = client_factory(
            vertexai=True,
            project=project,
            location=location,
            http_options={
                "api_version": "v1",
                "timeout": int(timeout_ms),
                "retry_options": {"attempts": 1},
            },
        )
    except Exception as exc:
        status, code = _classify_error(exc)
        return {
            "status": "credentials_error" if status == "error" else status,
            "project": project,
            "location": location,
            "model": model,
            "http_status": code,
            "error_type": type(exc).__name__,
            "total_tokens": None,
        }

    try:
        resp = client.models.count_tokens(model=model, contents=PROBE_TEXT)
        total_tokens = getattr(resp, "total_tokens", None)
        if (
            isinstance(total_tokens, int)
            and not isinstance(total_tokens, bool)
            and total_tokens > 0
        ):
            return {
                "status": "ok",
                "project": project,
                "location": location,
                "model": model,
                "http_status": 200,
                "error_type": None,
                "total_tokens": total_tokens,
            }
        return {
            "status": "unexpected_response",
            "project": project,
            "location": location,
            "model": model,
            "http_status": 200,
            "error_type": "InvalidTokenCount",
            "total_tokens": total_tokens,
        }
    except Exception as exc:
        status, code = _classify_error(exc)
        result: dict[str, Any] = {
            "status": status,
            "project": project,
            "location": location,
            "model": model,
            "http_status": code,
            "error_type": type(exc).__name__,
            "total_tokens": None,
        }
        if fallback_probe_model and fallback_probe_model != model:
            try:
                fb_resp = client.models.count_tokens(
                    model=fallback_probe_model,
                    contents=PROBE_TEXT,
                )
                fb_tokens = getattr(fb_resp, "total_tokens", None)
                result["fallback_probe_model"] = fallback_probe_model
                result["fallback_probe_status"] = (
                    "ok"
                    if isinstance(fb_tokens, int)
                    and not isinstance(fb_tokens, bool)
                    and fb_tokens > 0
                    else "unexpected_response"
                )
                result["fallback_probe_http_status"] = 200
            except Exception as fb_exc:
                fb_status, fb_code = _classify_error(fb_exc)
                result["fallback_probe_model"] = fallback_probe_model
                result["fallback_probe_status"] = fb_status
                result["fallback_probe_http_status"] = fb_code
        return result


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="caseops-probe-vertex-gemini")
    parser.add_argument("--project", required=True, help="GCP project ID for Vertex AI.")
    parser.add_argument("--location", default="global", help="Vertex AI location (default global).")
    parser.add_argument("--model", default="gemini-4-neon", help="Target Gemini model ID.")
    parser.add_argument(
        "--fallback-probe-model",
        default=DEFAULT_FALLBACK_PROBE_MODEL,
        help="Secondary diagnostic model probed only when primary fails.",
    )
    parser.add_argument("--timeout-ms", type=int, default=20_000)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _build_parser().parse_args(argv)
    result = probe_vertex_model(
        project=args.project,
        location=args.location,
        model=args.model,
        fallback_probe_model=args.fallback_probe_model or None,
        timeout_ms=args.timeout_ms,
    )
    print(json.dumps(result, sort_keys=True))
    return 0 if result["status"] == "ok" else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
