"""Fail-closed admission of the release-owned BUG-010 source bundle."""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path
from urllib.parse import urlparse

from caseops_api.schemas.statute_content import StatuteTable
from caseops_api.services.india_code_links import MAP_PATH as INDIA_CODE_MAP_PATH

DATA = Path(__file__).resolve().parent / "seed_data"
DOCUMENT_PATH = DATA / "verified_statute_documents.json"
BUNDLE_PATH = DATA / "verified_india_code_sources.json"
CHECKSUM_PATH = DATA / "verified_india_code_sources.sha256"
EXPECTED_COUNTS = {
    "crpc-1973": 595,
    "ipc-1860": 575,
    "specific-relief-1963": 49,
    "iea-1872": 186,
    "ndps-1985": 130,
    "ni-act-1881": 156,
    "limitation-1963": 33,
    "bsa-2023": 171,
    "arbitration-1996": 115,
    "bns-2023": 358,
    "bnss-2023": 591,
    "companies-2013": 543,
    "cpc-1908": 171,
    "hindu-marriage-1955": 37,
    "prevention-of-corruption-1988": 35,
    "rti-2005": 33,
    "gst-cgst-2017": 193,
    "transfer-of-property-1882": 149,
    "contract-1872": 269,
    "consumer-protection-2019": 107,
    "motor-vehicles-1988": 259,
    "constitution-india": 519,
    "income-tax-1961": 966,
}
ARRANGEMENT_METHOD = "pinned_pdf_arrangement_body_reconciliation_v1"
# Editions printed as concatenated per-provision files have no arrangement;
# their identities are reconciled from the printed section numbers instead.
SECTION_FILE_METHOD = "pinned_pdf_section_inventory_reconciliation_v1"
RELEASE_ASSET_URL = "https://github.com/{repository}/releases/download/{tag}/{name}"
RELEASE_ASSET_REPOSITORY = "mishrasanjeev/caseops"
# A provision whose whole printed body is a bracketed omission or repeal notice
# ("104. [Omitted by ...]", "281A. [Repealed by ...]") is never attachable text.
NOTICE_ONLY_BODY = re.compile(
    r"(?s)\S+?\s?\.(?:\s(?:to|&)\s\S+?\.)?\s*(?:\d+\s?)?"
    r"\[(?:Omitted|Repealed)\b[^\[\]]*\]\.?\s*"
)


def is_omitted_arrangement(label: str) -> bool:
    # Some retained publisher headings omit the opening square bracket.
    return bool(re.search(r"(?:\[|^)(?:Omitted|Repealed)\.?\]", label, re.I))


def _official_document_url(url: str) -> bool:
    parsed = urlparse(url)
    if parsed.scheme != "https" or "#" in url:
        return False
    authority = parsed.netloc.lower()
    if authority == "www.incometaxindia.gov.in":
        # The Income Tax Department (CBDT) publishes its consolidated Income-tax Act.
        return (
            re.fullmatch(r"version=\d+\.\d+", parsed.query) is not None
            and re.fullmatch(
                r"/documents/\d+/\d+/[A-Za-z0-9._-]+\.pdf/"
                r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}",
                parsed.path,
            )
            is not None
        )
    if authority == "www.legislative.gov.in":
        # The Legislative Department publishes the Constitution of India.
        return not parsed.query and (
            re.fullmatch(r"/static/uploads/\d{4}/\d{2}/[0-9a-f]{32}\.pdf", parsed.path) is not None
        )
    if authority == "indiacode.gov.in":
        return (
            not parsed.query
            and re.fullmatch(
                r"/server/api/core/bitstreams/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/content",
                parsed.path,
            ) is not None
        )
    # The retired legacy India Code host is recognised only by the India Code
    # migration map, never as a document address.
    return False


def provision_source_url(document: dict, page: int) -> str:
    """The link a provision of ``document`` carries.

    A page of the pinned PDF while its publisher still serves that exact file;
    the Act's page when India Code no longer publishes the pinned edition
    (``source_url`` is then ``None``).
    """

    if document["source_url"]:
        return f"{document['source_url']}#page={page}"
    return document["act_url"]


def _check_india_code_location(document: dict, india_code: dict) -> None:
    """Bind a document's India Code addresses to the verified migration evidence."""

    act = india_code.get(document["statute_id"])
    source_url = document["source_url"]
    act_url = document.get("act_url") or ""
    on_india_code = (urlparse(act_url).hostname == "indiacode.gov.in") or (
        source_url is None or urlparse(source_url).hostname == "indiacode.gov.in"
    )
    if not on_india_code:
        return
    if act is None or act.get("act_url") != act_url:
        raise ValueError("India Code Act page is not the verified migrated item")
    edition = act.get("edition") or {}
    if source_url is None:
        if (
            edition.get("status") != "not_republished"
            or edition.get("pinned_sha256") != document["sha256"]
        ):
            raise ValueError("A pinned edition without an address must be verified as unpublished")
    elif urlparse(source_url).hostname == "indiacode.gov.in" and (
        edition.get("status") != "republished_byte_identical"
        or edition.get("bitstream_url") != source_url
        or edition.get("pinned_sha256") != document["sha256"]
    ):
        raise ValueError("India Code PDF is not the verified byte-identical edition")


def _supplement_inventory(document: dict) -> dict[str, dict]:
    entries = document.get("supplements", [])
    by_key = {item["key"]: item for item in entries}
    by_number = {item["section_number"]: item for item in entries}
    if len(entries) != len(by_key) or len(entries) != len(by_number):
        raise ValueError("Duplicate supplemental provision identity")
    positions = {item["key"]: index for index, item in enumerate(entries)}
    children = {}
    for index, item in enumerate(entries):
        if item["kind"] not in {"schedule", "order", "form", "appendix", "division", "preamble"}:
            raise ValueError("Unknown supplemental provision kind")
        last = item.get("span_through_key")
        if last is None:
            continue
        end = positions.get(last, -1)
        if end <= index or any(
            child.get("parent_key") != item["key"] for child in entries[index + 1 : end + 1]
        ):
            raise ValueError("Invalid supplemental container lineage")
        children[item["key"]] = {child["key"] for child in entries[index + 1 : end + 1]}
    for item in entries:
        parent = item.get("parent_key")
        if parent is not None and item["key"] not in children.get(parent, set()):
            raise ValueError("Supplemental child is outside its complete container")
    return by_number


def load_release_bundle() -> tuple[dict[str, dict], dict[tuple[str, str], dict]]:
    raw = BUNDLE_PATH.read_text(encoding="utf-8")
    if hashlib.sha256(raw.encode("utf-8")).hexdigest() != CHECKSUM_PATH.read_text().strip():
        raise ValueError("Official statute release bundle checksum mismatch")
    documents = json.loads(DOCUMENT_PATH.read_text(encoding="utf-8"))["documents"]
    if len(documents) != len(EXPECTED_COUNTS):
        raise ValueError("Official statute document inventory is incomplete")
    by_act = {document["statute_id"]: document for document in documents}
    if set(by_act) != set(EXPECTED_COUNTS):
        raise ValueError("Official statute document inventory identity mismatch")
    india_code = json.loads(INDIA_CODE_MAP_PATH.read_text(encoding="utf-8"))["acts"]
    for act_id, document in by_act.items():
        if document["source_url"] is not None and not _official_document_url(
            document["source_url"]
        ):
            raise ValueError("Official document URL is outside the reviewed publisher contract")
        if not document.get("act_url"):
            raise ValueError("Official document requires its retained Act URL")
        _check_india_code_location(document, india_code)
        asset = document.get("release_asset")
        if asset is not None and (
            document.get("layout") != "section_files"
            or asset["repository"] != RELEASE_ASSET_REPOSITORY
            or asset["name"] != document["file"]
            or asset["url"] != RELEASE_ASSET_URL.format(**asset)
            or not isinstance(asset["size"], int)
            or asset["size"] <= 0
        ):
            raise ValueError("Release-asset evidence contract mismatch")
        supplement_keys = {item["key"] for item in document.get("supplements", [])}
        if not set(document.get("blocked_supplements", {})) <= supplement_keys:
            raise ValueError("Blocked supplement is outside the official inventory")
        # A printed run of omitted identities ("379-391") is one arrangement
        # entry but one provision row per identity.
        range_rows = sum(
            len(members) - 1 for members in document.get("identity_ranges", {}).values()
        )
        if (
            document["section_count"] + range_rows + len(document.get("supplements", []))
            != EXPECTED_COUNTS[act_id]
        ):
            raise ValueError("Official numbered/supplement inventory count mismatch")
    sources = {}
    counts = dict.fromkeys(EXPECTED_COUNTS, 0)
    inventories = {act_id: _supplement_inventory(document) for act_id, document in by_act.items()}
    relationships = {}
    for act_id, inventory in inventories.items():
        by_key = {item["key"]: item for item in inventory.values()}
        children = {}
        for item in inventory.values():
            if parent_key := item.get("parent_key"):
                children.setdefault(parent_key, []).append(item["section_number"])
        for number, item in inventory.items():
            parent = by_key.get(item.get("parent_key"))
            relationships[act_id, number] = (
                parent["section_number"] if parent else None,
                children.get(item["key"]),
            )
    for source in json.loads(raw):
        act_id = source["statute_id"]
        document = by_act.get(act_id)
        if document is None:
            raise ValueError("Official provision references an unknown document")
        key = act_id, source["section_number"]
        supplements = inventories[act_id]
        prefix = document.get("provision_prefix", "Section")
        # Two suffix groups ("115V-I") occur only in the section-file edition.
        suffixes = "{0,2}" if document.get("layout") == "section_files" else "?"
        if key in sources or not (
            re.fullmatch(re.escape(prefix) + r" \d+(?:-?[A-Z]+)" + suffixes, key[1])
            or key[1] in supplements
        ):
            raise ValueError("Invalid or duplicate official provision identity")
        policy = source["source_policy"]
        expected_historical = (
            document.get("legal_status") == "repealed"
            and source["verification_status"] != "retired"
        )
        if policy.get("edition_scope") != (
            "historical_repealed_law" if expected_historical else None
        ):
            raise ValueError("Historical source edition treatment mismatch")
        table_specs = document.get("structured_tables", {}).get(
            next(
                (item["key"] for item in supplements.values() if item["section_number"] == key[1]),
                "",
            ),
            [],
        )
        tables = policy.get("structured_tables", [])
        if len(tables) != len(table_specs):
            raise ValueError("Structured statutory table inventory mismatch")
        for table, table_spec in zip(tables, table_specs, strict=True):
            StatuteTable.model_validate(table)
            if (
                hashlib.sha256(
                    json.dumps(table, ensure_ascii=False, sort_keys=True).encode()
                ).hexdigest()
                != table_spec["sha256"]
            ):
                raise ValueError("Structured statutory table source digest mismatch")
        page = policy["official_pdf_page"]
        end_page = policy["official_pdf_end_page"]
        # The document URL has already passed the publisher check. Requiring its
        # exact page link binds the scheme, host, path and query to that edition.
        if (
            source["source_url"] != provision_source_url(document, page)
            or not re.fullmatch(r"[0-9a-f]{64}", document["sha256"])
            or source["source_document_sha256"] != document["sha256"]
            or source["source_retrieved_at"] != document["retrieved_at"]
            or policy["source_document_sha256"] != document["sha256"]
            or not document["body_pages"][0] <= page <= end_page <= document["body_pages"][1]
            or source["source_sha256"]
            != hashlib.sha256(source["section_text"].encode("utf-8")).hexdigest()
            or source["exact_source_version"]
            != f"{document['source_version']}; SHA-256 {document['sha256']}"
            or source["source_locator_type"] != "section_deep_link"
            or source["link_health_status"] != "available"
            or source["source_status"] != "official"
            or source["source_category"] != "consolidated_statute"
            or source["section_text_source"] != "official_release_manifest"
            or policy["verification_method"]
            != (
                SECTION_FILE_METHOD
                if document.get("layout") == "section_files"
                else ARRANGEMENT_METHOD
            )
            or not policy["release_manifest_verified"]
            or not source["source_publisher"]
            or source["issuing_body"] != document["issuing_body"]
            or len(source["exact_source_version"]) > 160
        ):
            raise ValueError(f"Official provision provenance mismatch: {key}")
        number = key[1].removeprefix(f"{prefix} ")
        if key[1] in supplements:
            supplement = supplements[key[1]]
            if (
                policy.get("provision_kind") != supplement["kind"]
                or page != supplement["page"]
                or source["section_label"] != supplement["label"].rstrip(".")
                or not source["section_text"].startswith(supplement["heading"] + "\n")
            ):
                raise ValueError("Supplemental provision provenance mismatch")
            if (policy.get("parent_provision"), policy.get("contains_provisions")) != relationships[
                key
            ]:
                raise ValueError("Supplemental provision relationship mismatch")
        supplement_key = supplements[key[1]]["key"] if key[1] in supplements else None
        reason = document.get("blocked_sections", {}).get(number) or document.get(
            "blocked_supplements", {}
        ).get(supplement_key)
        if document.get("layout") == "section_files":
            # No arrangement exists; omission is the declared, compiler-checked inventory.
            omitted = (
                (supplement_key or policy.get("arrangement_identity", number))
                in document.get("omitted_provisions", [])
                or number in document.get("omission_evidence", {})
            )
        else:
            omitted = is_omitted_arrangement(policy["arrangement_label"])
        expected_state = "quarantined" if reason else "retired" if omitted else "verified_official"
        if source["verification_status"] != expected_state or source["quarantine_reason"] != reason:
            raise ValueError(f"Official provision availability mismatch: {key}")
        if source["legal_status"] != (
            "repealed" if omitted else document.get("legal_status", "enacted")
        ):
            raise ValueError(f"Official provision legal status mismatch: {key}")
        if source["verification_status"] == "verified_official" and NOTICE_ONLY_BODY.fullmatch(
            source["section_text"]
        ):
            raise ValueError(f"Omission or repeal notice admitted as provision text: {key}")
        omission = document.get("omission_evidence", {}).get(number)
        if omission is not None and (
            not omitted
            or source["section_text"] != omission["text"]
            or policy.get("omission_evidence") != omission
        ):
            raise ValueError("Publisher omission evidence mismatch")
        counts[act_id] += 1
        sources[key] = source
    if counts != EXPECTED_COUNTS:
        raise ValueError("Official provision inventory is incomplete")
    for key, source in sources.items():
        for child_number in source["source_policy"].get("contains_provisions", []):
            child = sources[key[0], child_number]
            if child["section_text"] not in source["section_text"]:
                raise ValueError("Supplemental container is missing complete child text")
    return by_act, sources
