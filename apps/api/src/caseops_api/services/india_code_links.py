"""Links to India Code after its move from www.indiacode.nic.in to indiacode.gov.in.

The legacy site now answers deep links with an Akamai error page, and the new
DSpace 9 site did not keep the old handles (``/handle/123456789/1978`` is "No
item found" there). A host swap therefore produces wrong or dead links. Every
legacy URL CaseOps ever stored is resolved through the verified map in
``assets/india_code_migration.json`` (built and evidenced by
``scripts/build_india_code_migration_map.py``):

* a legacy Act page resolves to the Act's current India Code item;
* a legacy page link into a pinned PDF resolves to the current bitstream with
  the same ``#page=N`` only when India Code republished that exact file;
  otherwise it resolves to the Act's item page;
* anything else resolves to the Act of the record it belongs to, or to no link.

A legacy URL is never emitted. This read path fixes rows already stored in
production; the seed manifests carry the current URLs for new writes.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.parse import SplitResult, parse_qsl, unquote, urlencode, urlsplit

INDIA_CODE_ORIGIN = "https://indiacode.gov.in"
INDIA_CODE_HOST = "indiacode.gov.in"
LEGACY_INDIA_CODE_HOSTS = frozenset({"www.indiacode.nic.in", "indiacode.nic.in"})
MAP_PATH = Path(__file__).resolve().parents[1] / "assets" / "india_code_migration.json"
ACT_PAGE_LABEL = "Open Act on India Code"

_PAGE_FRAGMENT = re.compile(r"page=\d{1,5}")
_BITSTREAM_PATH = re.compile(
    r"/server/api/core/bitstreams/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/content"
)
_ITEM_PATH = re.compile(
    r"/(?:handle/\d+/\d+|items/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})"
)
_LEGACY_URL_IN_TEXT = re.compile(
    r"(?:https?://)?(?:www\.)?indiacode\.nic\.in(?:/[^\s<>\"')\]]*)?", re.IGNORECASE
)

IndiaCodeLinkScope = Literal["edition_page", "act_page"]


@dataclass(frozen=True, slots=True)
class IndiaCodeMap:
    # canonical legacy key -> (statute id, "act" | "edition")
    legacy_keys: dict[str, tuple[str, str]]
    act_urls: dict[str, str]
    # statute id -> current bitstream URL of the byte-identical pinned edition
    edition_urls: dict[str, str]
    # Every spelling (handle and item) of the mapped India Code Act pages
    act_pages: frozenset[str]


def legacy_key(url: str | None) -> str | None:
    """Canonical identity of a legacy India Code URL, or ``None`` for any other URL.

    The legacy site served one resource under several spellings: with and
    without ``www.``, over http and https, with and without the ``/indiacode``
    context path, with ``?view_type=browse`` on handle pages and with escaped
    or unescaped file names.
    """

    value = (url or "").strip()
    if "indiacode.nic.in" not in value.lower():
        return None
    try:
        parsed = urlsplit(value if "//" in value else f"https://{value}")
        hostname = parsed.hostname
    except ValueError:
        return None
    if (hostname or "").lower() not in LEGACY_INDIA_CODE_HOSTS:
        return None
    path = unquote(parsed.path).rstrip("/")
    path = path.removeprefix("/indiacode") or "/"
    query = ""
    if path == "/repealedfileopen":
        parameters = [(key, val) for key, val in parse_qsl(parsed.query) if key == "rfilename"]
        query = urlencode(parameters)
    elif not path.startswith("/handle/"):
        query = parsed.query
    return f"{path}?{query}" if query else path


@lru_cache(maxsize=1)
def load_india_code_map() -> IndiaCodeMap:
    payload = json.loads(MAP_PATH.read_text(encoding="utf-8"))
    legacy_keys: dict[str, tuple[str, str]] = {}
    act_urls: dict[str, str] = {}
    edition_urls: dict[str, str] = {}
    act_pages: set[str] = set()
    for statute_id, act in payload["acts"].items():
        act_urls[statute_id] = act["act_url"]
        if act.get("item_uuid"):
            act_pages.update(
                {act["act_url"], f"{INDIA_CODE_ORIGIN}/items/{act['item_uuid']}"}
            )
        for url in act.get("legacy_act_urls", []):
            legacy_keys[legacy_key(url) or url] = (statute_id, "act")
        edition = act.get("edition") or {}
        if edition.get("legacy_url"):
            legacy_keys[legacy_key(edition["legacy_url"]) or edition["legacy_url"]] = (
                statute_id,
                "edition",
            )
        if edition.get("status") == "republished_byte_identical":
            edition_urls[statute_id] = edition["bitstream_url"]
    return IndiaCodeMap(
        legacy_keys=legacy_keys,
        act_urls=act_urls,
        edition_urls=edition_urls,
        act_pages=frozenset(act_pages),
    )


def is_legacy_india_code_url(url: str | None) -> bool:
    return legacy_key(url) is not None


def normalise_india_code_url(url: str | None, *, statute_id: str | None = None) -> str | None:
    """Return the current destination for ``url``.

    Non-legacy URLs are returned unchanged. A legacy URL becomes its verified
    current destination; when the map cannot place it, the record's own Act
    page (``statute_id``) is used, and otherwise ``None`` (no link) is returned.
    """

    key = legacy_key(url)
    if key is None:
        return url
    mapping = load_india_code_map()
    hit = mapping.legacy_keys.get(key)
    if hit is not None and hit[1] == "edition":
        mapped_statute = hit[0]
        edition_url = mapping.edition_urls.get(mapped_statute)
        if edition_url is None:
            return mapping.act_urls[mapped_statute]
        fragment = urlsplit((url or "").strip()).fragment
        return f"{edition_url}#{fragment}" if _PAGE_FRAGMENT.fullmatch(fragment) else edition_url
    # An Act-level or unknown legacy address: the record's own Act wins over a
    # catalogue placeholder handle that may have pointed at another Act.
    if statute_id and statute_id in mapping.act_urls:
        return mapping.act_urls[statute_id]
    if hit is not None:
        return mapping.act_urls[hit[0]]
    return None


def normalise_india_code_act_url(url: str | None, *, statute_id: str) -> str | None:
    """Current destination for an Act's own link (``Statute.source_url``).

    Some retired Act links pointed straight at a PDF (repealed Acts, the Motor
    Vehicles and CrPC editions); the Act link is always the Act's page.
    """

    if legacy_key(url) is None:
        return url
    act_url = load_india_code_map().act_urls.get(statute_id)
    return act_url or normalise_india_code_url(url, statute_id=statute_id)


def normalise_india_code_text(text: str | None) -> str | None:
    """Replace legacy India Code URLs inside free text with their destinations."""

    if not text or "indiacode.nic.in" not in text.lower():
        return text

    def replace(match: re.Match[str]) -> str:
        return normalise_india_code_url(match.group(0)) or INDIA_CODE_ORIGIN

    return _LEGACY_URL_IN_TEXT.sub(replace, text)


def _current_india_code_url(url: str | None) -> SplitResult | None:
    value = (url or "").strip()
    if INDIA_CODE_HOST not in value.lower():
        return None
    try:
        parsed = urlsplit(value)
        hostname = parsed.hostname
    except ValueError:
        return None
    if parsed.scheme != "https" or (hostname or "").lower() != INDIA_CODE_HOST:
        return None
    return parsed


def india_code_link_scope(url: str | None) -> IndiaCodeLinkScope | None:
    """Whether a current India Code URL opens a PDF page or one of the mapped Act pages."""

    parsed = _current_india_code_url(url)
    if parsed is None:
        return None
    if _BITSTREAM_PATH.fullmatch(parsed.path):
        return "edition_page"
    page = f"{INDIA_CODE_ORIGIN}{parsed.path.rstrip('/')}"
    if page in load_india_code_map().act_pages:
        return "act_page"
    return None


def india_code_rest_probe_url(url: str | None) -> str | None:
    """The India Code REST resource that proves ``url`` exists, if it is an India Code URL.

    DSpace 9 refuses HEAD and its single-page app answers 200 for any path, so
    the link is checked through the publisher's REST API instead.
    """

    parsed = _current_india_code_url(url)
    if parsed is None:
        return None
    path = parsed.path.rstrip("/")
    if _BITSTREAM_PATH.fullmatch(path):
        return f"{INDIA_CODE_ORIGIN}{path.removesuffix('/content')}"
    if not _ITEM_PATH.fullmatch(path):
        return None
    if path.startswith("/handle/"):
        return f"{INDIA_CODE_ORIGIN}/server/api/pid/find?id={path.removeprefix('/handle/')}"
    return f"{INDIA_CODE_ORIGIN}/server/api/core{path}"


__all__ = [
    "ACT_PAGE_LABEL",
    "INDIA_CODE_HOST",
    "INDIA_CODE_ORIGIN",
    "LEGACY_INDIA_CODE_HOSTS",
    "MAP_PATH",
    "IndiaCodeMap",
    "india_code_link_scope",
    "india_code_rest_probe_url",
    "is_legacy_india_code_url",
    "legacy_key",
    "load_india_code_map",
    "normalise_india_code_act_url",
    "normalise_india_code_text",
    "normalise_india_code_url",
]
