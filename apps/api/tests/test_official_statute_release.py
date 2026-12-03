"""BUG-010 / RAM05-STATUTES / FT-S1..S4: real edition completeness, not a sample seed."""

from __future__ import annotations

import hashlib
import json
import re
from collections import Counter
from copy import deepcopy
from pathlib import Path
from urllib.parse import quote

import pytest
from sqlalchemy import func, select

from caseops_api.api.routes.statutes import StatuteSectionRecord, _is_selectable_statute_section
from caseops_api.db.models import Statute, StatuteSection, StatuteSourceVersion
from caseops_api.db.session import get_session_factory
from caseops_api.scripts import official_statute_release as release
from caseops_api.scripts.seed_statutes import _seed
from tests.test_auth_company import auth_headers, bootstrap_company

VERIFIED = {
    "crpc-1973": 594,
    "ni-act-1881": 154,
    "limitation-1963": 31,
    "bsa-2023": 171,
    "arbitration-1996": 112,
    "bns-2023": 358,
    "bnss-2023": 591,
    "companies-2013": 480,
    "cpc-1908": 158,
    "hindu-marriage-1955": 35,
    "prevention-of-corruption-1988": 33,
    "rti-2005": 33,
    "gst-cgst-2017": 190,
    "transfer-of-property-1882": 136,
    "contract-1872": 192,
    "consumer-protection-2019": 107,
    "ndps-1985": 129,
    "iea-1872": 184,
    "specific-relief-1963": 47,
    "ipc-1860": 554,
    "motor-vehicles-1988": 250,
    "constitution-india": 481,
    "income-tax-1961": 820,
}
INCOME_TAX_URL = (
    "https://www.incometaxindia.gov.in/documents/20117/43006/"
    "Income-tax-Act-1961_2026_2026-06-18_02-47-37_b9326c_en.pdf/"
    "f596386d-b8fa-4fdf-2618-77d628ee2200?version=2.0"
)


@pytest.mark.parametrize(
    "label",
    ["[Repealed.]", "Repealed.]", "[Omitted.].", "[Repealed].", "[Repealed.] Enactments repealed"],
)
def test_publisher_omission_punctuation_cannot_enable_retired_text(label):
    assert release.is_omitted_arrangement(label)


@pytest.mark.parametrize(
    "label", ["Repeal and savings.", "Power to repeal rules.", "Enactments repealed."]
)
def test_repeal_power_is_not_itself_a_repealed_provision(label):
    assert not release.is_omitted_arrangement(label)


MIGRATED_MOTOR_VEHICLES_URL = (
    "https://indiacode.gov.in/server/api/core/bitstreams/031fe0a8-b3a6-4da2-b130-ec2e870fe4f2/content"
)


@pytest.mark.parametrize(
    "url",
    [
        MIGRATED_MOTOR_VEHICLES_URL,
        INCOME_TAX_URL,
    ],
)
def test_reviewed_official_download_contract_accepts_live_and_retained_editions(url):
    assert release._official_document_url(url)


@pytest.mark.parametrize(
    "url",
    [
        # India Code moved to indiacode.gov.in (bugs5 row 4); the retired host
        # is recognised only through the verified migration map.
        "https://www.indiacode.nic.in/indiacode/repealedfileopen?rfilename=A1872-1.pdf",
        "https://www.indiacode.nic.in/indiacode/bitstream/123456789/2065/1/aa2005.pdf",
    ],
)
def test_retired_india_code_host_is_no_longer_a_document_address(url):
    assert not release._official_document_url(url)


@pytest.mark.parametrize(
    "url",
    [
        "http://www.indiacode.nic.in/indiacode/repealedfileopen?rfilename=A1872-1.pdf",
        "https://example.com/indiacode/repealedfileopen?rfilename=A1872-1.pdf",
        "https://user:secret@www.indiacode.nic.in/indiacode/repealedfileopen?rfilename=A1872-1.pdf",
        "https://www.indiacode.nic.in/indiacode/repealedfileopen?rfilename=../A1872-1.pdf",
        "https://www.indiacode.nic.in/indiacode/repealedfileopen?rfilename=A1872-1.pdf&redirect=evil",
        "https://www.indiacode.nic.in/indiacode/repealedfileopen?rfilename=A1872-1.pdf&rfilename=A1860-45.pdf",
        "https://www.indiacode.nic.in/indiacode/bitstream/123456789/2065/1/aa2005.pdf?redirect=evil",
        MIGRATED_MOTOR_VEHICLES_URL.replace("https://", "http://"),
        MIGRATED_MOTOR_VEHICLES_URL.replace("indiacode.gov.in", "indiacode.gov.in.example.com"),
        MIGRATED_MOTOR_VEHICLES_URL.replace("indiacode.gov.in", "@indiacode.gov.in"),
        MIGRATED_MOTOR_VEHICLES_URL.replace("indiacode.gov.in", "user:secret@indiacode.gov.in"),
        MIGRATED_MOTOR_VEHICLES_URL.replace("indiacode.gov.in", "indiacode.gov.in:443"),
        MIGRATED_MOTOR_VEHICLES_URL.replace("bitstreams", "items"),
        MIGRATED_MOTOR_VEHICLES_URL.replace("031fe0a8-", "wrong-"),
        MIGRATED_MOTOR_VEHICLES_URL + "?download=true",
        MIGRATED_MOTOR_VEHICLES_URL + "#",
        MIGRATED_MOTOR_VEHICLES_URL + "#page=8",
        INCOME_TAX_URL.replace("https://", "http://"),
        INCOME_TAX_URL.replace("www.incometaxindia.gov.in", "incometaxindia.gov.in.example.com"),
        INCOME_TAX_URL.replace("?version=2.0", ""),
        INCOME_TAX_URL + "&redirect=evil",
        INCOME_TAX_URL.replace("/documents/20117/43006/", "/documents/../43006/"),
        INCOME_TAX_URL.replace("f596386d-", "wrong-"),
        INCOME_TAX_URL + "#page=8",
    ],
)
def test_download_contract_does_not_allow_arbitrary_query_or_publisher(url):
    assert not release._official_document_url(url)


@pytest.mark.parametrize("variant", ["exact", "different_bitstream", "unverified_edition"])
def test_migrated_edition_locators_keep_the_exact_document_and_page(
    tmp_path, monkeypatch, variant,
):
    # BNS was republished on indiacode.gov.in byte for byte; every provision
    # link binds to that bitstream and its compiled page.
    documents = json.loads(release.DOCUMENT_PATH.read_text(encoding="utf-8"))
    act = "bns-2023"
    document = next(item for item in documents["documents"] if item["statute_id"] == act)
    bitstream = document["source_url"]
    assert bitstream.startswith("https://indiacode.gov.in/server/api/core/bitstreams/")
    rows = json.loads(release.BUNDLE_PATH.read_text(encoding="utf-8"))
    edition_rows = [row for row in rows if row["statute_id"] == act]
    for row in edition_rows:
        assert row["source_url"] == f"{bitstream}#page={row['source_policy']['official_pdf_page']}"
    if variant == "different_bitstream":
        edition_rows[0]["source_url"] = edition_rows[0]["source_url"].replace(
            bitstream, MIGRATED_MOTOR_VEHICLES_URL,
        )
    if variant == "unverified_edition":
        # A diagnostic later edition is not the pinned file the pages came from.
        mv = next(
            item for item in documents["documents"] if item["statute_id"] == "motor-vehicles-1988"
        )
        mv["source_url"] = MIGRATED_MOTOR_VEHICLES_URL
    raw = json.dumps(rows)
    doc_file = tmp_path / "docs.json"
    bundle = tmp_path / "bundle.json"
    checksum = tmp_path / "bundle.sha256"
    doc_file.write_text(json.dumps(documents), encoding="utf-8")
    bundle.write_text(raw, encoding="utf-8")
    checksum.write_text(hashlib.sha256(raw.encode()).hexdigest(), encoding="utf-8")
    monkeypatch.setattr(release, "DOCUMENT_PATH", doc_file)
    monkeypatch.setattr(release, "BUNDLE_PATH", bundle)
    monkeypatch.setattr(release, "CHECKSUM_PATH", checksum)
    if variant == "different_bitstream":
        with pytest.raises(ValueError, match="Official provision provenance mismatch"):
            release.load_release_bundle()
    elif variant == "unverified_edition":
        with pytest.raises(ValueError, match="not the verified byte-identical edition"):
            release.load_release_bundle()
    else:
        loaded_documents, loaded_sources = release.load_release_bundle()
        assert loaded_documents[act] == document
        loaded_vehicle_rows = {
            number: row for (act_id, number), row in loaded_sources.items() if act_id == act
        }
        assert loaded_vehicle_rows == {row["section_number"]: row for row in edition_rows}


@pytest.mark.parametrize(
    "defect", ["outside", "unknown_parent", "missing_child", "self", "kind", "duplicate"]
)
def test_supplement_inventory_rejects_incomplete_or_foreign_lineage(defect):
    entries = [
        {
            "key": "schedule",
            "kind": "schedule",
            "section_number": "Schedule",
            "span_through_key": "form_1",
        },
        {"key": "form_1", "kind": "form", "section_number": "Form 1", "parent_key": "schedule"},
        {"key": "appendix", "kind": "appendix", "section_number": "Appendix"},
    ]
    if defect == "outside":
        entries[-1]["parent_key"] = "schedule"
    elif defect == "unknown_parent":
        entries[1]["parent_key"] = "different_schedule"
    elif defect == "missing_child":
        entries[0]["span_through_key"] = "missing_form"
    elif defect == "self":
        entries[0]["span_through_key"] = "schedule"
    elif defect == "kind":
        entries[1]["kind"] = "invented"
    else:
        entries.append(deepcopy(entries[1]))
    with pytest.raises(ValueError):
        release._supplement_inventory({"supplements": entries})


def test_official_documents_and_every_provision_have_complete_pinned_evidence():
    documents, sources = release.load_release_bundle()
    root = Path(__file__).resolve().parents[3] / "tests/fixtures/statutes/official"
    for act_id, document in documents.items():
        asset = document.get("release_asset")
        if asset:
            # Oversize editions are pinned release assets, never repository files;
            # CI's statute compiler step verifies their bytes against this digest.
            assert not (root / document["file"]).exists()
            assert asset["name"] == document["file"] and asset["size"] > 10_000_000
            assert asset["url"].startswith("https://github.com/mishrasanjeev/caseops/releases/")
        else:
            assert (
                hashlib.sha256((root / document["file"]).read_bytes()).hexdigest()
                == document["sha256"]
            )
        for evidence in document.get("treatment_evidence", {}).values():
            assert (
                hashlib.sha256((root / evidence["file"]).read_bytes()).hexdigest()
                == evidence["sha256"]
            )
        rows = [row for (act, _), row in sources.items() if act == act_id]
        prefix = document.get("provision_prefix", "Section")
        assert len(rows) == release.EXPECTED_COUNTS[act_id]
        assert (
            sum(row["verification_status"] == "verified_official" for row in rows)
            == VERIFIED[act_id]
        )
        numbers = {row["section_number"] for row in rows}
        last = {
            "crpc-1973": 484,
            "ni-act-1881": 148,
            "limitation-1963": 32,
            "bsa-2023": 170,
            "arbitration-1996": 87,
            "bns-2023": 358,
            "bnss-2023": 531,
            "companies-2013": 470,
            "cpc-1908": 158,
            "hindu-marriage-1955": 30,
            "prevention-of-corruption-1988": 31,
            "rti-2005": 31,
            "gst-cgst-2017": 174,
            "transfer-of-property-1882": 137,
            "contract-1872": 266,
            "consumer-protection-2019": 107,
            "ndps-1985": 83,
            "iea-1872": 167,
            "specific-relief-1963": 44,
            "ipc-1860": 511,
            "motor-vehicles-1988": 217,
            "constitution-india": 395,
            "income-tax-1961": 298,
        }[act_id]
        assert {f"{prefix} {number}" for number in range(1, last + 1)} - set(
            document.get("retained_legacy_placeholders", [])
        ) <= numbers
        if document.get("layout") == "section_files":
            # Per-provision files are printed out of order: prove each body is a
            # disjoint page region instead of requiring page order.
            spans = set()
            for row in rows:
                policy = row["source_policy"]
                fragments = policy["body_fragments"]
                parts = row["section_text"].split("\n\n")
                assert len(parts) == len(fragments)
                assert fragments[0]["page"] == policy["official_pdf_page"]
                assert fragments[-1]["page"] == policy["official_pdf_end_page"]
                assert row["source_url"] == release.provision_source_url(
                    document, fragments[0]["page"]
                )
                for fragment, part in zip(fragments, parts, strict=True):
                    assert hashlib.sha256(part.encode()).hexdigest() == fragment["text_sha256"]
                    if fragment.get("region") == "publisher_notes":
                        evidence = document["omission_evidence"][
                            row["section_number"].removeprefix(f"{prefix} ")
                        ]
                        assert row["verification_status"] == "retired"
                        assert part == evidence["text"]
                        continue
                    assert fragment["first_line"] < fragment["end_line"]
                    spans.add((fragment["page"], fragment["first_line"], fragment["end_line"]))
                assert row["effective_from"] is None
            ordered = sorted(spans)
            for before, after in zip(ordered, ordered[1:], strict=False):
                assert before[0] < after[0] or before[2] <= after[1]
            continue
        previous = None
        prior_row = None
        for row in rows:
            policy = row["source_policy"]
            fragments = policy["body_fragments"]
            shared_identity = policy.get("arrangement_identity")
            if shared_identity and shared_identity == (prior_row or {}).get(
                "source_policy", {}
            ).get("arrangement_identity"):
                # One printed omitted run ("379-391") backs each member row.
                assert row["section_text"] == prior_row["section_text"]
                assert fragments == prior_row["source_policy"]["body_fragments"]
                assert row["verification_status"] == "retired"
                continue
            prior_row = row
            parent_number = policy.get("parent_provision")
            local_previous = None
            if parent_number:
                parent = sources[act_id, parent_number]
                parent_fragments = parent["source_policy"]["body_fragments"]
                assert row["section_text"] in parent["section_text"]
                assert (fragments[0]["page"], fragments[0]["first_line"]) >= (
                    parent_fragments[0]["page"],
                    parent_fragments[0]["first_line"],
                )
                assert (fragments[-1]["page"], fragments[-1]["end_line"]) <= (
                    parent_fragments[-1]["page"],
                    parent_fragments[-1]["end_line"],
                )
            assert fragments[0]["page"] == policy["official_pdf_page"]
            assert fragments[-1]["page"] == policy["official_pdf_end_page"]
            parts = row["section_text"].split("\n\n")
            assert len(parts) == len(fragments)
            for fragment, part in zip(fragments, parts, strict=True):
                assert hashlib.sha256(part.encode()).hexdigest() == fragment["text_sha256"]
                if fragment.get("region") == "publisher_notes":
                    evidence = document["omission_evidence"][
                        row["section_number"].removeprefix(f"{prefix} ")
                    ]
                    assert row["verification_status"] == "retired"
                    assert part == evidence["text"]
                    assert fragment["page"] == evidence["page"]
                    assert fragment["first_line"] == evidence["first_line"]
                    assert fragment["end_line"] == evidence["end_line"]
                    continue
                start = fragment["page"], fragment["first_line"]
                end = fragment["page"], fragment["end_line"]
                assert start < end
                prior = local_previous if parent_number else previous
                if prior:
                    assert start >= prior
                    if start[0] == prior[0]:
                        assert start == prior
                local_previous = end
                if not parent_number:
                    previous = end
            # A page of the pinned PDF, or the Act page when India Code no
            # longer publishes the pinned edition (the page stays in the policy).
            assert row["source_url"] == release.provision_source_url(
                document, fragments[0]["page"]
            )
            assert len(row["section_text"]) > 20 or (
                # An omitted entry may print only its identity and an elision mark.
                row["verification_status"] == "retired"
                and re.fullmatch(r"\S+\.\s*(?:\d+\s*)?\[\s*(?:\*\s*)+\]\.?", row["section_text"])
            )
            assert row["effective_from"] is None  # No invented blanket commencement.
    bns_106 = sources["bns-2023", "Section 106"]
    assert "excludes section 106(2)" in bns_106["editorial_notes"]
    assert "#page=16" in bns_106["editorial_notes"]
    last_bns = sources["bns-2023", "Section 358"]
    assert last_bns["source_policy"]["official_pdf_end_page"] == 111
    assert "(4) The mention of particular matters" in last_bns["section_text"]
    assert "STATEMENT OF OBJECTS AND REASONS" not in last_bns["section_text"]


def test_constitution_edition_admits_every_article_from_the_pinned_official_pdf():
    documents, sources = release.load_release_bundle()
    act = "constitution-india"
    document = documents[act]
    rows = {number: row for (key, number), row in sources.items() if key == act}
    assert document["source_url"] == (
        "https://www.legislative.gov.in/static/uploads/2025/08/7af1daa22d65f9d04c00ae9b9aa5a799.pdf"
    )
    assert document["sha256"] == (
        "d001a5b4a1546f6dcf4c6f9c136b63504289627b4e560046fdbc10ee5e59d4d5"
    )
    states = Counter(row["verification_status"] for row in rows.values())
    assert states == {"verified_official": 481, "retired": 35, "quarantined": 3}
    article_14 = rows["Article 14"]
    assert article_14["source_url"].endswith("#page=62")
    assert article_14["section_text"].startswith("14. Equality before law.")
    for number in ("19", "20", "21", "21A", "22", "32", "136", "141", "142", "226", "227",
                   "243-I", "243ZD", "300A", "371-I", "394A"):
        row = rows[f"Article {number}"]
        assert row["verification_status"] == "verified_official", number
        assert row["legal_status"] == "enacted", number
        assert row["source_publisher"] == "Legislative Department, Ministry of Law and Justice"
        # English body pages only: the Malayalam translation is on odd pages.
        assert all(f["page"] % 2 == 0 for f in row["source_policy"]["body_fragments"])
    article_21 = rows["Article 21"]["section_text"]
    assert article_21.startswith("21. Protection of life and personal liberty.")
    assert "Eighty-sixth Amendment" not in article_21  # Publisher notes stay separate.
    assert "Eighty-sixth Amendment" in rows["Article 21"]["editorial_notes"]
    assert "Article 21A" not in article_21 and "21A. Right to education" not in article_21
    retired = {
        number for number, row in rows.items() if row["verification_status"] == "retired"
    }
    assert {f"Article {number}" for number in range(379, 392)} <= retired
    for number in ("2A", "31", "31D", "32A", "232", "268A", "362"):
        assert f"Article {number}" in retired
    assert rows["Article 232"]["source_policy"]["omission_evidence"]["page"] == 252
    assert rows["Article 385"]["source_policy"]["arrangement_identity"] == "379-391"
    quarantined = {
        number: row["quarantine_reason"]
        for number, row in rows.items()
        if row["verification_status"] == "quarantined"
    }
    assert set(quarantined) == {"First Schedule", "Third Schedule", "Fourth Schedule"}
    assert all(reason.startswith("Retained transcription;") for reason in quarantined.values())
    assert rows["Preamble"]["section_text"].startswith("PREAMBLE\nWE, THE PEOPLE OF INDIA")
    assert rows["Seventh Schedule"]["verification_status"] == "verified_official"
    assert "LIST I-UNION LIST" in rows["Seventh Schedule"]["section_text"]
    assert "APPENDIX I" not in rows["Twelfth Schedule"]["section_text"]


def test_income_tax_edition_is_a_labelled_repealed_edition_from_the_pinned_release_asset():
    documents, sources = release.load_release_bundle()
    act = "income-tax-1961"
    document = documents[act]
    rows = {number: row for (key, number), row in sources.items() if key == act}
    assert document["source_url"] == INCOME_TAX_URL
    assert document["sha256"] == (
        "73d264fd05bc3b19ee003f399aeb50faf7ea36a42f345fa94ebb9b3a2ad0cb93"
    )
    assert document["release_asset"]["size"] == 179_141_656
    assert document["release_asset"]["tag"] == "statute-evidence-income-tax-1961-fa2026"
    states = Counter(row["verification_status"] for row in rows.values())
    assert states == {"verified_official": 820, "retired": 133, "quarantined": 13}
    # Out-of-order source files still yield the Act's own numbering order.
    order = list(rows)
    assert order[:4] == ["Section 1", "Section 2", "Section 3", "Section 4"]
    for earlier, later in [
        ("Section 10", "Section 10A"), ("Section 10A", "Section 10AA"),
        ("Section 80HHF", "Section 80-I"), ("Section 80-I", "Section 80-IA"),
        ("Section 80-IA", "Section 80J"), ("Section 298", "First Schedule"),
    ]:
        assert order.index(earlier) < order.index(later)
    for number, start, page in [
        ("80C", "80C. (1) In computing the total income of an assessee", 283),
        ("148A", "148A. (1) Where the Assessing Officer has information", 626),
        ("194-I", "194-I. Any person, not being an individual or a Hindu undivided", 728),
        ("292A", "292A. Nothing contained in section 360 of the Code of Criminal", 1068),
        ("115V-I", "115V-I. (1) For the purposes of this Chapter", 518),
    ]:
        row = rows[f"Section {number}"]
        assert row["verification_status"] == "verified_official", number
        assert row["section_text"].startswith(start), number
        assert row["source_url"] == f"{INCOME_TAX_URL}#page={page}"
        # Never current law: repealed, historical scope and the repeal note. No
        # blanket end date: saved law keeps applying to earlier assessment years.
        assert row["legal_status"] == "repealed"
        assert row["source_policy"]["edition_scope"] == "historical_repealed_law"
        assert "effective_to" not in row
        assert "Income-tax Act, 2025" in row["editorial_notes"]
        assert row["exact_source_version"].startswith("ITD edition as amended by Finance Act, 2026")
    rent = rows["Section 194-I"]
    assert rent["section_label"] == "Rent"
    assert "Sub. by Act No. 7 of 2025" not in rent["section_text"]
    assert "Sub. by Act No. 7 of 2025" in rent["editorial_notes"]
    returns = rows["Section 139"]
    assert returns["verification_status"] == "quarantined"
    assert returns["section_text"].startswith("139. (1) Every person,")
    assert returns["source_policy"]["official_pdf_end_page"] == 5
    assert "multi-column table" in returns["quarantine_reason"]
    assert rows["Section 282B"]["quarantine_reason"].startswith("Retained transcription;")
    for number in ("18", "19", "20", "21"):
        assert rows[f"Section {number}"]["verification_status"] == "retired"
        assert rows[f"Section {number}"]["source_policy"]["arrangement_identity"] == "18-21"
    # Omission and repeal notices are never attachable, however they are printed:
    # 80VV is followed by an omitted chapter's heading, 281A was repealed.
    for number in ("80VV", "281A"):
        assert rows[f"Section {number}"]["verification_status"] == "retired", number
        assert rows[f"Section {number}"]["legal_status"] == "repealed", number
    assert rows["Section 80VV"]["section_text"].startswith(
        "80VV. [Omitted by the Finance Act, 1985"
    )
    assert "CHAPTER VI-B" not in rows["Section 80VV"]["section_text"]
    assert rows["Section 281A"]["section_text"].startswith("281A. [Repealed by the Benami")
    assert rows["Section 80VVA"]["verification_status"] == "retired"
    assert rows["Section 80VVA"]["source_policy"]["omission_evidence"]["page"] == 374
    assert document["chapter_blocks"] == [[374, 2], [375, 0]]
    # A stacked fraction formula loses its layout in line extraction.
    assert rows["Section 44DB"]["verification_status"] == "quarantined"
    assert "stacked fraction" in rows["Section 44DB"]["quarantine_reason"]
    assert rows["Section 103"]["source_policy"]["omission_evidence"]["page"] == 419
    assert "95 to 103" in rows["Section 103"]["section_text"]
    assert rows["Section 280E"]["verification_status"] == "retired"
    # The 2016 Special Courts provisions reuse 280A-280D; they are not the old chapter.
    assert rows["Section 280A"]["verification_status"] == "verified_official"
    assert "Section 186" not in rows
    assert document["retained_legacy_placeholders"] == ["Section 186"]
    schedules = [number for number in rows if number.endswith("Schedule")]
    assert len(schedules) == 14 and "Eleventh Schedule" in schedules
    assert {number for number in schedules if rows[number]["verification_status"] == "retired"} == {
        "Sixth Schedule", "Ninth Schedule", "Tenth Schedule",
    }
    assert {
        number for number in schedules if rows[number]["verification_status"] == "quarantined"
    } == {"Thirteenth Schedule", "Fourteenth Schedule"}
    assert rows["Fifth Schedule"]["section_text"].startswith("THE FIFTH SCHEDULE\n")


def test_motor_vehicles_edition_withholds_illustrated_and_omitted_schedules():
    documents, sources = release.load_release_bundle()
    act = "motor-vehicles-1988"
    document = documents[act]
    # India Code does not republish this pinned edition: provisions open the Act.
    assert document["source_url"] is None
    assert document["act_url"] == "https://indiacode.gov.in/handle/123456789/619305"
    assert document["source_version"] == "India Code consolidation as on 21 May 2025"
    assert document["non_provision_pages"][-1]["pages"] == [174, 175]

    section = sources[act, "Section 147"]
    assert section["section_text"].startswith(
        "147. Requirement of policies and limits of liability."
    )
    assert section["source_url"] == document["act_url"]
    assert section["source_policy"]["official_pdf_page"] == 86
    assert section["verification_status"] == "verified_official"

    schedule = sources[act, "First Schedule"]
    assert schedule["verification_status"] == "quarantined"
    assert schedule["source_url"] == document["act_url"]
    assert schedule["source_policy"]["official_pdf_page"] == 120
    assert "image-based" in schedule["quarantine_reason"]
    retired = {
        number for (key, number), row in sources.items()
        if key == act and row["verification_status"] == "retired"
    }
    assert retired == {
        "Section 140", "Section 141", "Section 142", "Section 143", "Section 144",
        "Section 191", "Section 195", "Second Schedule",
    }


def test_bsa_complete_schedule_and_final_section_are_separate_source_units():
    documents, sources = release.load_release_bundle()
    section = sources["bsa-2023", "Section 170"]
    schedule = sources["bsa-2023", "Schedule"]
    assert "THE SCHEDULE" not in section["section_text"]
    assert schedule["section_text"].startswith("THE SCHEDULE\n")
    assert "PART A" in schedule["section_text"] and "PART B" in schedule["section_text"]
    assert "STATEMENT OF OBJECTS AND REASONS" not in schedule["section_text"]
    assert schedule["source_policy"]["provision_kind"] == "schedule"
    assert schedule["source_policy"]["official_pdf_page"] == 52
    assert schedule["source_policy"]["official_pdf_end_page"] == 53
    assert schedule["verification_status"] == "verified_official"
    assert documents["bsa-2023"]["act_url"] == "https://indiacode.gov.in/handle/123456789/496549"


def test_crpc_inherited_admission_retains_forms_and_withholds_unreconciled_tables():
    documents, sources = release.load_release_bundle()
    assert documents["crpc-1973"]["source_url"] is None
    assert documents["crpc-1973"]["act_url"] == "https://indiacode.gov.in/handle/123456789/620185"
    parent = sources["crpc-1973", "Second Schedule"]
    assert len(parent["source_policy"]["contains_provisions"]) == 57
    assert parent["source_policy"]["official_pdf_end_page"] == 260
    assert "APPENDIX" not in parent["section_text"]
    final = sources["crpc-1973", "Second Schedule Form 56"]
    assert final["section_text"] in parent["section_text"]
    assert sources["crpc-1973", "Section 482"]["verification_status"] == "verified_official"
    assert sources["crpc-1973", "First Schedule"]["verification_status"] == "quarantined"
    for document in documents.values():
        for item in document.get("supplements", []):
            reason = document.get("blocked_supplements", {}).get(item["key"])
            if reason:
                row = sources[document["statute_id"], item["section_number"]]
                assert row["verification_status"] == "quarantined"
                assert row["quarantine_reason"] == reason
                assert row["section_text"]


def test_additional_editions_reconcile_schedules_and_inserted_provisions():
    _documents, sources = release.load_release_bundle()
    schedule = sources["limitation-1963", "Schedule"]
    assert schedule["source_policy"]["official_pdf_page"] == 12
    assert schedule["source_policy"]["official_pdf_end_page"] == 24
    assert "Description of suit" in schedule["section_text"]
    assert "Period of limitation" in schedule["section_text"]
    assert "137. Any other application" in schedule["section_text"]
    assert "THE SCHEDULE" not in sources["limitation-1963", "Section 32"]["section_text"]
    for number in ("138", "142A", "143A", "148"):
        row = sources["ni-act-1881", f"Section {number}"]
        assert row["verification_status"] == "verified_official"
    retired_schedule = sources["ni-act-1881", "Schedule"]
    assert retired_schedule["verification_status"] == "retired"
    assert retired_schedule["legal_status"] == "repealed"
    assert "1891" in retired_schedule["section_text"]
    assert "SCHEDULE" not in sources["ni-act-1881", "Section 148"]["section_text"]


def test_bnss_every_form_is_complete_and_retained_in_the_complete_second_schedule():
    documents, sources = release.load_release_bundle()
    parent = sources["bnss-2023", "Second Schedule"]
    forms = parent["source_policy"]["contains_provisions"]
    assert forms == [f"Second Schedule - Form {number}" for number in range(1, 59)]
    assert parent["source_policy"]["official_pdf_page"] == 222
    assert parent["source_policy"]["official_pdf_end_page"] == 281
    for number in forms:
        form = sources["bnss-2023", number]
        assert form["section_text"] in parent["section_text"]
        assert form["source_policy"]["parent_provision"] == "Second Schedule"
        assert form["source_policy"]["provision_kind"] == "form"
        assert form["verification_status"] == "verified_official"
    first = sources["bnss-2023", "First Schedule"]
    assert "CLASSIFICATION OF OFFENCES" in first["section_text"]
    assert first["source_policy"]["official_pdf_end_page"] == 221
    assert "FORM No. 1" not in sources["bnss-2023", "Section 1"]["section_text"]
    assert "STATEMENT OF OBJECTS AND REASONS" not in parent["section_text"]
    assert documents["bnss-2023"]["non_provision_pages"][-1]["pages"] == [282, 282]


def test_contract_malformed_repeal_marker_and_complete_label_are_preserved():
    _, sources = release.load_release_bundle()
    retired = sources["contract-1872", "Section 90"]
    assert retired["source_policy"]["arrangement_label"] == "Repealed.]."
    assert retired["verification_status"] == "retired"
    assert retired["legal_status"] == "repealed"
    assert "[Delivery how made.]" in retired["section_text"]
    section = sources["contract-1872", "Section 1"]
    assert "Extent." in section["section_label"]
    assert "Commencement." in section["section_label"]
    assert "Saving" in section["section_label"]
    assert "This Act may be called the Indian Contract Act, 1872" in section["section_text"]


def test_arbitration_all_schedules_and_appendix_are_distinct_complete_sources():
    _, sources = release.load_release_bundle()
    names = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth"]
    for name in names:
        row = sources["arbitration-1996", f"{name} Schedule"]
        assert row["source_policy"]["provision_kind"] == "schedule"
        assert "STATEMENT OF OBJECTS AND REASONS" not in row["section_text"]
    assert sources["arbitration-1996", "Eighth Schedule"]["verification_status"] == "retired"
    assert sources["arbitration-1996", "Appendix"]["source_policy"]["official_pdf_end_page"] == 53


@pytest.mark.parametrize(
    "defect",
    [
        "checksum",
        "missing",
        "duplicate",
        "wrong_act_url",
        "wrong_document",
        "text",
        "unsafe_enabled",
        "repealed_enabled",
        "retrieved_at",
        "wrong_version",
        "wrong_page",
        "schedule_kind",
        "schedule_heading",
        "schedule_page",
        "historical_scope",
        "table_cell",
        "table_missing",
        "section_file_omission_enabled",
        "section_file_notice_only_text",
    ],
)
def test_release_admission_rejects_tampered_or_incomplete_evidence(tmp_path, monkeypatch, defect):
    rows = json.loads(release.BUNDLE_PATH.read_text(encoding="utf-8"))
    if defect == "missing":
        rows.pop()
    elif defect == "duplicate":
        rows[-1] = deepcopy(rows[0])
    elif defect == "wrong_act_url":
        # A provision bound to another page of its republished PDF.
        pages = [row for row in rows if row["statute_id"] == "bns-2023"]
        pages[0]["source_url"] = next(
            row["source_url"] for row in pages if row["source_url"] != pages[0]["source_url"]
        )
    elif defect == "wrong_document":
        rows[0]["source_document_sha256"] = "0" * 64
    elif defect == "text":
        rows[0]["section_text"] = "An invented legal rule."
    elif defect == "unsafe_enabled":
        next(row for row in rows if row["verification_status"] == "quarantined")[
            "verification_status"
        ] = "verified_official"
    elif defect == "repealed_enabled":
        next(row for row in rows if row["verification_status"] == "retired")[
            "verification_status"
        ] = "verified_official"
    elif defect == "retrieved_at":
        rows[0]["source_retrieved_at"] = "2099-01-01T00:00:00+00:00"
    elif defect == "wrong_version":
        rows[0]["exact_source_version"] = "Current law"
    elif defect == "wrong_page":
        rows[0]["source_policy"]["official_pdf_page"] = 1
    elif defect == "historical_scope":
        historical = next(
            row
            for row in rows
            if row["statute_id"] == "ipc-1860" and row["verification_status"] == "verified_official"
        )
        historical["source_policy"]["edition_scope"] = True
    elif defect.startswith("section_file_"):
        income_tax = {
            row["section_number"]: row for row in rows if row["statute_id"] == "income-tax-1961"
        }
        if defect == "section_file_omission_enabled":
            # A chapter-note omission must never become attachable text.
            income_tax["Section 103"]["verification_status"] = "verified_official"
        else:
            # Any Act: a verified row whose body is only a repeal notice is refused.
            row = income_tax["Section 80C"]
            row["section_text"] = "80C. [Repealed by the Synthetic Repeal Act, 2026.]"
            row["source_sha256"] = hashlib.sha256(row["section_text"].encode()).hexdigest()
    elif defect.startswith("table_"):
        schedule = next(
            row
            for row in rows
            if row["statute_id"] == "ndps-1985" and row["section_number"] == "Schedule"
        )
        if defect == "table_missing":
            schedule["source_policy"]["structured_tables"] = []
        else:
            schedule["source_policy"]["structured_tables"][0]["rows"][0]["cells"][1] = (
                "Synthetic changed cell"
            )
    elif defect.startswith("schedule_"):
        schedule = next(
            row
            for row in rows
            if row["statute_id"] == "bsa-2023" and row["section_number"] == "Schedule"
        )
        if defect == "schedule_kind":
            schedule["source_policy"]["provision_kind"] = "section"
        elif defect == "schedule_page":
            schedule["source_policy"]["official_pdf_page"] = 51
            schedule["source_url"] = schedule["source_url"].replace("#page=52", "#page=51")
        else:
            schedule["section_text"] = "Wrong schedule\n" + schedule["section_text"]
            schedule["source_sha256"] = hashlib.sha256(
                schedule["section_text"].encode()
            ).hexdigest()
    raw = json.dumps(rows)
    bundle = tmp_path / "bundle.json"
    checksum = tmp_path / "bundle.sha256"
    bundle.write_text(raw, encoding="utf-8")
    checksum.write_text(
        "0" * 64 if defect == "checksum" else hashlib.sha256(raw.encode()).hexdigest()
    )
    monkeypatch.setattr(release, "BUNDLE_PATH", bundle)
    monkeypatch.setattr(release, "CHECKSUM_PATH", checksum)
    with pytest.raises(ValueError):
        release.load_release_bundle()


def test_complete_release_seed_details_history_and_idempotence(client):
    token = str(bootstrap_company(client)["access_token"])
    documents, sources = release.load_release_bundle()
    with get_session_factory()() as session:
        _seed(session)
        rows = session.scalars(
            select(StatuteSection).where(StatuteSection.statute_id.in_(documents))
        ).all()
        before = {}
        counts = Counter()
        for row in rows:
            if row.section_number in documents[row.statute_id].get(
                "retained_legacy_placeholders", []
            ):
                assert (row.statute_id, row.section_number) not in sources
                assert row.section_text is None
                assert row.verification_status == "unverified"
                assert not _is_selectable_statute_section(row)
                continue
            source = sources[row.statute_id, row.section_number]
            assert row.section_text == source["section_text"]
            assert row.source_sha256 == source["source_sha256"]
            assert row.section_url == source["source_url"]
            assert row.editorial_notes == source["editorial_notes"]
            assert row.verification_status == source["verification_status"]
            record = StatuteSectionRecord.model_validate(row)
            if source["verification_status"] == "verified_official":
                assert record.section_text == source["section_text"]
                assert _is_selectable_statute_section(row)
                counts[row.statute_id] += 1
            else:
                assert record.section_text is None
                assert not _is_selectable_statute_section(row)
            before[row.id] = (
                row.source_sha256,
                row.source_version,
                row.link_last_checked_at,
                row.verified_at,
                row.source_policy_json,
            )
        assert dict(counts) == VERIFIED
        history = session.scalars(select(StatuteSourceVersion)).all()
        history_before = {
            row.id: (row.section_id, row.proposed_source_version, row.candidate_sha256, row.status)
            for row in history
        }
        assert len(history_before) == len(sources)
        assert _seed(session)[::2] == (0, 0)
        session.expire_all()
        for row in session.scalars(
            select(StatuteSection).where(StatuteSection.statute_id.in_(documents))
        ):
            if row.section_number in documents[row.statute_id].get(
                "retained_legacy_placeholders", []
            ):
                assert row.section_text is None
                assert row.verification_status == "unverified"
                continue
            assert before[row.id] == (
                row.source_sha256,
                row.source_version,
                row.link_last_checked_at,
                row.verified_at,
                row.source_policy_json,
            )
        assert history_before == {
            row.id: (row.section_id, row.proposed_source_version, row.candidate_sha256, row.status)
            for row in session.scalars(select(StatuteSourceVersion))
        }
    headers = auth_headers(token)
    catalog = client.get("/api/statutes", headers=headers)
    assert catalog.status_code == 200, catalog.text
    listed = {row["id"]: row for row in catalog.json()["statutes"]}
    for act_id, expected in VERIFIED.items():
        assert listed[act_id]["section_count"] == expected
        assert listed[act_id]["catalog_section_count"] == release.EXPECTED_COUNTS[act_id] + len(
            documents[act_id].get("retained_legacy_placeholders", [])
        )
        response = client.get(f"/api/statutes/{act_id}/sections", headers=headers)
        assert response.status_code == 200, response.text
        data = response.json()
        assert len(data["sections"]) == expected
        assert data["statute"]["source_url"] == documents[act_id]["act_url"]
        for row in (
            data["sections"][0],
            data["sections"][len(data["sections"]) // 2],
            data["sections"][-1],
        ):
            response = client.get(
                f"/api/statutes/{act_id}/sections/{quote(row['section_number'])}", headers=headers
            )
            assert response.status_code == 200, response.text
            assert (
                response.json()["section"]["section_text"]
                == sources[act_id, row["section_number"]]["section_text"]
            )

    motor_url = "/api/statutes/motor-vehicles-1988/sections"
    response = client.get(motor_url, headers=headers)
    assert response.status_code == 200, response.text
    motor = response.json()
    selectable = {row["section_number"] for row in motor["sections"]}
    assert "Section 147" in selectable
    assert selectable.isdisjoint({"First Schedule", "Second Schedule", "Section 140"})
    catalogue = {row["section_number"]: row["selection_state"] for row in motor["catalog_sections"]}
    for number, state in [("First Schedule", "quarantined"), ("Second Schedule", "retired")]:
        assert catalogue[number] == state
        response = client.get(f"{motor_url}/{quote(number)}", headers=headers)
        assert response.status_code == 200, response.text
        detail = response.json()["section"]
        assert detail["verification_status"] == state
        assert detail["section_text"] is None
        assert detail["section_url"] == sources["motor-vehicles-1988", number]["source_url"]


def test_seed_preserves_reviewed_labels_and_pending_history_when_upgrading_legacy_rows(client):
    bootstrap = bootstrap_company(client)
    with get_session_factory()() as session:
        _seed(session)
        first = session.scalar(
            select(StatuteSection).where(
                StatuteSection.statute_id == "bnss-2023",
                StatuteSection.section_number == "Section 41",
            )
        )
        assert "Arrest by Magistrate" in first.section_text
        assert "Notice of appearance" not in first.section_label
        original = session.scalar(
            select(StatuteSourceVersion).where(StatuteSourceVersion.section_id == first.id)
        )
        pending = StatuteSourceVersion(
            **{
                column.name: getattr(original, column.name)
                for column in StatuteSourceVersion.__table__.columns
                if column.name not in {"id", "proposed_source_version", "status"}
            },
            proposed_source_version=2,
            status="pending",
        )
        session.add(pending)
        first.verification_status = "unverified"
        first.section_text = "Old incorrect catalog description"
        first.source_sha256 = None
        other = session.scalar(
            select(StatuteSection).where(
                StatuteSection.statute_id == "bns-2023",
                StatuteSection.section_number == "Section 63",
            )
        )
        other.section_label = "Independently reviewed label"
        other.exact_source_version = "Independent reviewed source version"
        other.verified_by_membership_id = str(bootstrap["membership"]["id"])
        session.commit()
        pending_id = pending.id
        _seed(session)
        session.expire_all()
        assert first.source_version == 3
        assert "Arrest by Magistrate" in first.section_text
        assert session.get(StatuteSourceVersion, pending_id).status == "pending"
        assert (
            session.scalar(
                select(func.count())
                .select_from(StatuteSourceVersion)
                .where(
                    StatuteSourceVersion.section_id == first.id,
                )
            )
            == 3
        )
        assert other.section_label == "Independently reviewed label"
        assert other.exact_source_version == "Independent reviewed source version"
        assert session.get(Statute, "bnss-2023").source_url == (
            "https://indiacode.gov.in/handle/123456789/496550"
        )


def test_seed_reconciles_stale_release_manifest_rows_without_a_human_reviewer(client):
    bootstrap_company(client)
    _, sources = release.load_release_bundle()
    with get_session_factory()() as session:
        _seed(session)
        row = session.scalar(
            select(StatuteSection).where(
                StatuteSection.statute_id == "bnss-2023",
                StatuteSection.section_number == "Section 191",
            )
        )
        expected = sources["bnss-2023", "Section 191"]
        row.section_label = str(expected["section_label"])[:-12]
        row.section_text = "Stale first-release text"
        row.source_sha256 = hashlib.sha256(row.section_text.encode()).hexdigest()
        row.verified_by_membership_id = None
        session.commit()

        _seed(session)
        session.expire_all()
        session.refresh(row)
        assert row.section_label == expected["section_label"]
        assert row.section_text == expected["section_text"]
        assert row.source_sha256 == expected["source_sha256"]
        assert row.source_version == 2
        assert session.scalar(
            select(func.count()).select_from(StatuteSourceVersion).where(
                StatuteSourceVersion.section_id == row.id,
            )
        ) == 2


def test_seed_reconciles_only_legacy_ai_quarantine_with_official_release(client):
    bootstrap_company(client)
    documents, sources = release.load_release_bundle()
    with get_session_factory()() as session:
        _seed(session)
        row = session.scalar(
            select(StatuteSection).where(
                StatuteSection.statute_id == "ipc-1860",
                StatuteSection.section_number == "Section 74",
            )
        )
        assert row is not None
        row.verification_status = "quarantined"
        row.quarantine_reason = "AI-generated legal text is not authoritative"
        row.section_text_source = "haiku_generated"
        row.section_text = "Legacy generated text that must not be served."
        row.source_sha256 = hashlib.sha256(row.section_text.encode()).hexdigest()
        row.is_provisional = True
        session.commit()

        _seed(session)
        session.expire_all()
        session.refresh(row)
        expected = sources["ipc-1860", "Section 74"]
        assert row.verification_status == "verified_official"
        assert row.section_text == expected["section_text"]
        assert row.source_sha256 == expected["source_sha256"]
        assert row.section_text_source == "official_release_manifest"
        assert row.quarantine_reason is None
        assert row.quarantined_at is None
        assert row.verified_at is not None
        assert row.section_url == expected["source_url"]
        assert row.statute_id in documents


@pytest.mark.parametrize("defect", ["unknown", "changed_text", "missing"])
def test_legacy_placeholder_exception_never_admits_unreconciled_source_rows(
    tmp_path, monkeypatch, defect
):
    from caseops_api.scripts import seed_statutes

    seeds = json.loads(seed_statutes.SEED_PATH.read_text(encoding="utf-8"))
    act = next(row for row in seeds if row["id"] == "ndps-1985")
    placeholder = next(row for row in act["sections"] if row["section_number"] == "Section 89")
    if defect == "unknown":
        placeholder["section_number"] = "Section 90"
    elif defect == "changed_text":
        placeholder["section_text"] = "Synthetic nonempty fixture, not statutory text."
    else:
        act["sections"].remove(placeholder)
    path = tmp_path / "seeds.json"
    path.write_text(json.dumps(seeds), encoding="utf-8")
    monkeypatch.setattr(seed_statutes, "SEED_PATH", path)
    with pytest.raises(ValueError, match="orphan a seeded provision identity"):
        _seed(None)  # Rejection must precede every database write.
