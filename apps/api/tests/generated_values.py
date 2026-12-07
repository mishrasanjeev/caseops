"""Scope whole-body absence checks away from server-generated random values.

A check such as "the phone fragment 98765 never appears in this response"
scans every byte of the body, including values the server generates at random:
UUIDs, microsecond timestamps and hashed ``id:`` references are runs of hex
digits, so a short digit needle sometimes appears inside one by chance (about
one run in 6,500 for the provider-operations body). The helper replaces only
complete JSON string values of those exact shapes. Free text, numbers and every
other value are untouched, so a value that really leaks is still caught.
"""

from __future__ import annotations

import re

_UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
_TIMESTAMP = r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})?"
# durable_workflows.redact_identifier: "id:" plus 12 hex of a SHA-256.
_HASHED_REFERENCE = r"id:[0-9a-f]{12}"
GENERATED_JSON_VALUE = re.compile(
    rf'"(?:(?:[a-z_]+:)?{_UUID}|{_TIMESTAMP}|{_HASHED_REFERENCE})"'
)
GENERATED_PLACEHOLDER = '"<generated>"'


def without_generated_json_values(text: str) -> str:
    """JSON text with each generated identifier or timestamp value replaced."""

    return GENERATED_JSON_VALUE.sub(GENERATED_PLACEHOLDER, text)
