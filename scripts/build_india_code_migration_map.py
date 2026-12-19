"""Build the verified legacy -> current India Code link map.

India Code moved from www.indiacode.nic.in (DSpace 6, retired: deep links now
end in an Akamai error) to indiacode.gov.in (DSpace 9). Handles were not
carried over, so a host swap produces wrong or dead links. This tool resolves
every Act CaseOps pins to its current India Code item from the publisher's own
REST metadata and records the evidence:

* Act identity: one CENTRAL item in the publisher's Acts collection with the
  exact Act number and year and the same title (or the one Repeal Acts /
  Constitution item with that exact title). Zero or several candidates are
  refused, never guessed.
* Edition identity: a pinned PDF is mapped to a current bitstream only when the
  publisher's stored checksum (MD5) and size equal the pinned file, whose
  SHA-256 must equal the manifest's, AND the delivered rendition (India Code
  stamps "India Code" on every page) has the same page count and the same text
  on every page once that stamp is removed, so ``#page=N`` still lands on the
  compiled page. Otherwise the edition is recorded as not republished and its
  provisions link to the Act page.

Network tool, run by hand; CI validates the committed map offline. Requires the
API environment (pdfminer.six, pypdfium2). Polite: one request per 0.6 s,
generic User-Agent, public endpoints only.

    python scripts/build_india_code_migration_map.py [--output PATH]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "apps/api/src/caseops_api/scripts/seed_data"
PDF_ROOT = ROOT / "tests/fixtures/statutes/official"
OUTPUT = ROOT / "apps/api/src/caseops_api/assets/india_code_migration.json"
ORIGIN = "https://indiacode.gov.in"
API = f"{ORIGIN}/server/api"
LEGACY_HOSTS = ("www.indiacode.nic.in", "indiacode.nic.in")
USER_AGENT = "Mozilla/5.0 (compatible; source-link-check/1.0)"
CENTRAL_COMMUNITY_HANDLE = "123456789/1"
STAMP = "IndiaCode"

# Curated identity inputs: (kind, Act number, Act year). The year is the year
# of the Act number (the CrPC, 1973 is Act 2 of 1974).
ACTS: dict[str, tuple[str, str | None, str]] = {
    "arbitration-1996": ("act", "26", "1996"),
    "bns-2023": ("act", "45", "2023"),
    "bnss-2023": ("act", "46", "2023"),
    "bsa-2023": ("act", "47", "2023"),
    "companies-2013": ("act", "18", "2013"),
    "consumer-protection-2019": ("act", "35", "2019"),
    "contract-1872": ("act", "9", "1872"),
    "cpc-1908": ("act", "5", "1908"),
    "gst-cgst-2017": ("act", "12", "2017"),
    "hindu-marriage-1955": ("act", "25", "1955"),
    "limitation-1963": ("act", "36", "1963"),
    "motor-vehicles-1988": ("act", "59", "1988"),
    "ndps-1985": ("act", "61", "1985"),
    "ni-act-1881": ("act", "26", "1881"),
    "prevention-of-corruption-1988": ("act", "49", "1988"),
    "rti-2005": ("act", "22", "2005"),
    "specific-relief-1963": ("act", "47", "1963"),
    "transfer-of-property-1882": ("act", "4", "1882"),
    "patents-1970": ("act", "39", "1970"),
    "designs-2000": ("act", "16", "2000"),
    "copyright-1957": ("act", "14", "1957"),
    "crpc-1973": ("repealed", "2", "1974"),
    "iea-1872": ("repealed", "1", "1872"),
    "ipc-1860": ("repealed", "45", "1860"),
    "constitution-india": ("constitution", None, "1950"),
    # The Income-tax Act, 1961 is pinned to the CBDT's own publication; its
    # catalogue row still carried a legacy India Code handle.
    "income-tax-1961": ("not_india_code", "43", "1961"),
}
IP_TITLES = {
    "patents-1970": "The Patents Act, 1970",
    "designs-2000": "The Designs Act, 2000",
    "copyright-1957": "The Copyright Act, 1957",
}
CONSTITUTION_TITLE = "The Constitution of India in English 2026"

_last_request = [0.0]


def _wait() -> None:
    delay = 0.6 - (time.monotonic() - _last_request[0])
    if delay > 0:
        time.sleep(delay)
    _last_request[0] = time.monotonic()


def _open(url: str, *, accept: str = "application/json", redirect: bool = True):
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme not in {"https", "http"} or not parsed.netloc:
        raise ValueError(f"Unsupported URL scheme for India Code fetch: {url!r}")
    _wait()
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": accept})
    if redirect:
        return urllib.request.urlopen(request, timeout=90)  # noqa: S310 - scheme validated above
    opener = urllib.request.build_opener(_NoRedirect)
    return opener.open(request, timeout=90)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):  # noqa: ANN002, ANN003
        return None


def get_json(url: str) -> dict:
    with _open(url) as response:
        return json.loads(response.read().decode("utf-8"))


def search(*, pages: int = 1, **params: str) -> tuple[int, list[dict]]:
    """Discover items; ``pages`` > 1 reads further result pages (bounded)."""

    items: list[dict] = []
    total = 0
    for page in range(pages):
        query = urllib.parse.urlencode(
            {**params, "dsoType": "ITEM", "size": "100", "page": str(page)}
        )
        found = get_json(f"{API}/discover/search/objects?{query}")["_embedded"]["searchResult"]
        total = found["page"]["totalElements"]
        items += [entry["_embedded"]["indexableObject"] for entry in found["_embedded"]["objects"]]
        if len(items) >= total:
            break
    return total, items


def metadata(item: dict, key: str) -> list[str]:
    return [value["value"] for value in item["metadata"].get(key, [])]


def normalise_title(value: str) -> str:
    value = value.lower().replace("&", " and ")
    value = re.sub(r"[^a-z0-9]+", " ", value)
    return " ".join(word for word in value.split() if word != "the")


def central_collection(name: str) -> dict:
    community = get_json(f"{API}/pid/find?id={CENTRAL_COMMUNITY_HANDLE}")
    collections = get_json(f"{community['_links']['self']['href']}/collections?size=100")
    matches = [
        item for item in collections["_embedded"]["collections"] if item["name"] == name
    ]
    if len(matches) != 1:
        raise SystemExit(f"Expected one CENTRAL collection named {name!r}")
    return matches[0]


def resolve_act(statute_id: str, title: str, collections: dict[str, dict]) -> dict:
    kind, number, year = ACTS[statute_id]
    if kind == "act":
        query = {
            "f.identifier_collection": "ACT,equals",
            "f.identifier_act_number": f"{number},equals",
            "f.date_act_year": f"{year},equals",
        }
        _total, items = search(**query)
        candidates = [
            item
            for item in items
            if metadata(item, "dc.identifier.state_name") == ["CENTRAL"]
        ]
        expected = normalise_title(title)
        accepted = [item for item in candidates if normalise_title(item["name"]) == expected]
        evidence = {
            "query": query,
            "central_candidates": [[item["handle"], item["name"]] for item in candidates],
            "rule": "one CENTRAL ACT item with this Act number, year and title",
        }
    elif kind == "repealed":
        collection = collections["Repeal Acts"]
        query = {"scope": collection["uuid"], "query": re.sub(r",? \d{4}$", "", title)}
        total, items = search(pages=10, **query)
        if len(items) < total:
            raise SystemExit(f"{statute_id}: {total} Repeal Acts hits exceed the read bound")
        base = normalise_title(re.sub(r",? \d{4}$", "", title))
        pattern = re.compile(rf"^{re.escape(base)}(?: \d{{4}})? 0*{number} of {year} rep\b")
        candidates = items
        accepted = [item for item in items if pattern.match(normalise_title(item["name"]))]
        evidence = {
            "query": {**query, "collection": f"Repeal Acts ({collection['handle']})"},
            "rule": f"one Repeal Acts item titled '{base}, {number} of {year} (Rep., ...)'",
        }
    else:
        collection = collections["Constitution of India"]
        query = {"scope": collection["uuid"]}
        _total, items = search(**query)
        candidates = items
        accepted = [item for item in items if item["name"] == CONSTITUTION_TITLE]
        evidence = {
            "query": {**query, "collection": f"Constitution of India ({collection['handle']})"},
            "rule": f"one item titled {CONSTITUTION_TITLE!r}",
        }
    if len(accepted) != 1:
        raise SystemExit(
            f"{statute_id}: expected one India Code item, found "
            f"{[(item['handle'], item['name']) for item in accepted]} "
            f"from {[(item['handle'], item['name']) for item in candidates][:10]}"
        )
    item = accepted[0]
    handle = item["handle"]
    try:
        with _open(f"{API}/pid/find?id={urllib.parse.quote(handle)}", redirect=False) as found:
            resolved = found.headers.get("Location")
    except urllib.error.HTTPError as exc:
        resolved = exc.headers.get("Location") if exc.code in {301, 302, 303, 307} else None
    if resolved is None or not resolved.endswith(f"/items/{item['uuid']}"):
        raise SystemExit(f"{statute_id}: handle {handle} does not resolve to {item['uuid']}")
    return {
        "title": item["name"],
        "act_number": number,
        "act_year": year,
        "jurisdiction": (metadata(item, "dc.identifier.state_name") or ["CENTRAL"])[0],
        "item_uuid": item["uuid"],
        "item_handle": handle,
        "act_url": f"{ORIGIN}/handle/{handle}",
        "identity_evidence": {
            **evidence,
            "accepted_title": item["name"],
            "handle_resolves_to_item": True,
        },
    }


def original_bitstreams(item_uuid: str) -> list[dict]:
    item = get_json(f"{API}/core/items/{item_uuid}?embed=bundles/bitstreams")
    result = []
    for bundle in item["_embedded"]["bundles"]["_embedded"]["bundles"]:
        if bundle["name"] != "ORIGINAL":
            continue
        for bitstream in bundle["_embedded"]["bitstreams"]["_embedded"]["bitstreams"]:
            result.append(
                {
                    "uuid": bitstream["uuid"],
                    "name": bitstream["name"],
                    "size": bitstream["sizeBytes"],
                    "checksum": bitstream["checkSum"]["value"],
                    "checksum_algorithm": bitstream["checkSum"]["checkSumAlgorithm"],
                }
            )
    return result


def page_texts(path: Path) -> list[str]:
    from pdfminer.high_level import extract_pages
    from pdfminer.layout import LTTextContainer

    pages = []
    for page in extract_pages(str(path)):
        text = "".join(
            element.get_text() for element in page if isinstance(element, LTTextContainer)
        )
        pages.append(re.sub(r"\s+", "", text).replace(STAMP, ""))
    return pages


def check_delivered(bitstream: dict, pinned: Path) -> dict:
    url = f"{API}/core/bitstreams/{bitstream['uuid']}/content"
    with _open(url, accept="application/pdf") as response:
        body = response.read()
        disposition = response.headers.get("Content-Disposition", "")
        content_type = response.headers.get("Content-Type", "")
    with tempfile.TemporaryDirectory() as directory:
        delivered = Path(directory) / "delivered.pdf"
        delivered.write_bytes(body)
        expected_pages = page_texts(pinned)
        delivered_pages = page_texts(delivered)
    equal = sum(
        Counter(left) == Counter(right)
        for left, right in zip(expected_pages, delivered_pages, strict=False)
    )
    return {
        "url": url,
        "sha256": hashlib.sha256(body).hexdigest(),
        "size": len(body),
        "content_type": content_type,
        "content_disposition": disposition,
        "page_count": len(delivered_pages),
        "pinned_page_count": len(expected_pages),
        "pages_with_equal_text": equal,
        "comparison": (
            "per-page character multiset after removing the publisher's 'India Code' stamp"
        ),
    }


def resolve_edition(document: dict, act: dict) -> dict:
    pinned = PDF_ROOT / document["file"]
    raw = pinned.read_bytes()
    sha256 = hashlib.sha256(raw).hexdigest()
    if sha256 != document["sha256"]:
        raise SystemExit(f"{document['statute_id']}: pinned file differs from the manifest")
    md5 = hashlib.md5(raw).hexdigest()  # noqa: S324 - matches the publisher's checksum
    edition = {
        "legacy_url": document["source_url"],
        "pinned_file": document["file"],
        "pinned_sha256": sha256,
        "pinned_md5": md5,
        "pinned_size": len(raw),
    }
    bitstreams = original_bitstreams(act["item_uuid"])
    edition["item_bitstreams"] = bitstreams
    matches = [
        bitstream
        for bitstream in bitstreams
        if bitstream["checksum_algorithm"] == "MD5"
        and bitstream["checksum"] == md5
        and bitstream["size"] == len(raw)
    ]
    if not matches:
        # The pinned file may survive on another item (an older version record):
        # look for items whose original file names contain the pinned file stem.
        stem = Path(urllib.parse.unquote(urllib.parse.urlsplit(document["source_url"]).path))
        stem_name = stem.stem
        if "rfilename=" in document["source_url"]:
            stem_name = Path(document["source_url"].split("rfilename=", 1)[1]).stem
        _total, others = search(**{"f.original_bundle_filenames": f"{stem_name},contains"})
        searched = []
        for other in others[:10]:
            if other["uuid"] == act["item_uuid"]:
                continue
            searched.append(other["handle"])
            for bitstream in original_bitstreams(other["uuid"]):
                if bitstream["checksum"] == md5 and bitstream["size"] == len(raw):
                    matches.append({**bitstream, "item_handle": other["handle"]})
        edition["other_items_searched"] = {"file_stem": stem_name, "handles": searched}
    if len(matches) != 1:
        edition["status"] = "not_republished"
        edition["reason"] = (
            "No original bitstream on India Code has the pinned file's checksum and size."
        )
        return edition
    delivered = check_delivered(matches[0], pinned)
    edition["bitstream_uuid"] = matches[0]["uuid"]
    edition["bitstream_name"] = matches[0]["name"]
    edition["bitstream_url"] = delivered["url"]
    edition["delivered"] = delivered
    complete = (
        delivered["page_count"] == delivered["pinned_page_count"]
        and delivered["pages_with_equal_text"] == delivered["page_count"]
        and delivered["content_disposition"].lower().startswith("inline")
        and delivered["content_type"].lower().startswith("application/pdf")
    )
    edition["status"] = "republished_byte_identical" if complete else "not_republished"
    if not complete:
        edition["reason"] = "The delivered rendition does not preserve every page."
    return edition


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()

    catalog = {
        act["id"]: act
        for act in json.loads((DATA / "statutes.json").read_text(encoding="utf-8"))
    }
    documents = {}
    for name in ("verified_statute_documents.json", "verified_ip_statute_documents.json"):
        for document in json.loads((DATA / name).read_text(encoding="utf-8"))["documents"]:
            documents[document["statute_id"]] = document
    collections = {
        name: central_collection(name) for name in ("Repeal Acts", "Constitution of India")
    }
    acts = {}
    for statute_id, (kind, _number, _year) in ACTS.items():
        document = documents.get(statute_id, {})
        legacy = sorted(
            {
                url
                for url in (document.get("act_url"), catalog.get(statute_id, {}).get("source_url"))
                if url and urllib.parse.urlsplit(url).hostname in LEGACY_HOSTS
            }
        )
        if kind == "not_india_code":
            acts[statute_id] = {
                "status": "not_india_code",
                "act_url": document["act_url"],
                "legacy_catalog_urls": legacy,
                "reason": "Pinned to the issuing department's own publication.",
            }
            continue
        title = catalog.get(statute_id, {}).get("long_name") or IP_TITLES[statute_id]
        act = resolve_act(statute_id, title, collections)
        act["legacy_act_urls"] = [url for url in legacy if url == document.get("act_url")]
        # Catalogue-era handles were placeholders (one handle was reused for
        # three Acts); they resolve only together with the statute id.
        act["legacy_catalog_urls"] = [url for url in legacy if url != document.get("act_url")]
        if document and urllib.parse.urlsplit(document["source_url"]).hostname in LEGACY_HOSTS:
            act["edition"] = resolve_edition(document, act)
        elif document:
            act["edition"] = {
                "status": "not_india_code",
                "source_url": document["source_url"],
                "pinned_sha256": document["sha256"],
            }
        acts[statute_id] = act
        print(statute_id, act["item_handle"], act.get("edition", {}).get("status"), flush=True)
    legacy_keys: dict[str, str] = {}
    for statute_id, act in acts.items():
        for url in [*act.get("legacy_act_urls", []), act.get("edition", {}).get("legacy_url")]:
            if not url:
                continue
            if url in legacy_keys and legacy_keys[url] != statute_id:
                raise SystemExit(f"Legacy URL {url} belongs to two Acts")
            legacy_keys[url] = statute_id
    payload = {
        "schema_version": 1,
        "verified_at": datetime.now(UTC).replace(microsecond=0).isoformat(),
        "publisher": "India Code, Legislative Department, Government of India",
        "current_origin": ORIGIN,
        "legacy_hosts": list(LEGACY_HOSTS),
        "method": __doc__.split("\n\n", 1)[1].split("\n\nNetwork tool", 1)[0],
        "acts": acts,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n"
    )
    print(f"wrote {args.output}")


if __name__ == "__main__":
    try:
        main()
    except urllib.error.HTTPError as exc:
        raise SystemExit(f"India Code request failed: {exc.code} {exc.url}") from exc
