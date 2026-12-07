"""A High Court's judgments are stored under that High Court's name.

The bulk ingest reads the public High Court dataset one folder per court
(``data/pdf/year=<year>/court=<code>/``) and stores every file it finds under
the display name the catalogue gives that code. A wrong code is silent: the
ingest succeeds and another court's judgments carry this court's name.

Found on 7 December 2026: ``himachal`` pointed at folder ``21_11`` (Orissa's
files) and ``orissa`` / ``odisha`` at ``18_6`` (Gauhati's). A read-only count
of production on the same day found no judgment stored under either name and
no file from any of the three folders, so nothing stored was misfiled.
"""

from __future__ import annotations

import re
from pathlib import Path
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from caseops_api.db.models import AuthorityDocument
from caseops_api.db.session import get_session_factory
from caseops_api.services import corpus_ingest
from caseops_api.services.corpus_ingest import HC_COURT_CATALOG, resolve_hc_courts
from caseops_api.services.embeddings import MockProvider
from tests.test_authority_viewer_20261203 import _PAGES, _multi_page_pdf

# Every court folder of the source and the court whose judgments it holds,
# with the letters most of that court's file names begin with (the case's
# CNR). All 25 High Courts are here, whether or not the catalogue offers them,
# so a court added later is checked too. Read from the bucket's own folder
# listing and the dataset's table of courts on 7 December 2026.
#
# The letters only name the offline files in this module. The live folders
# also hold some files named otherwise, so they are not a rule for live data.
SOURCE_FOLDERS: dict[str, tuple[tuple[str, ...], str]] = {
    "1_12": (("JKHC",), "Jammu & Kashmir High Court"),
    "2_5": (("HPHC",), "Himachal Pradesh High Court"),
    "3_22": (("PHHC",), "Punjab and Haryana High Court"),
    "5_15": (("UKHC",), "Uttarakhand High Court"),
    "7_26": (("DLHC",), "Delhi High Court"),
    "8_9": (("RJHC",), "Rajasthan High Court"),
    "9_13": (("UPHC",), "Allahabad High Court"),
    "10_8": (("BRHC",), "Patna High Court"),
    "11_24": (("SKHC",), "Sikkim High Court"),
    "14_25": (("MNHC",), "Manipur High Court"),
    "16_20": (("TRHC",), "Tripura High Court"),
    "17_21": (("MLHC",), "Meghalaya High Court"),
    "18_6": (("GAHC",), "Gauhati High Court"),
    "19_16": (("WBCHC",), "Calcutta High Court"),
    "20_7": (("JHHC",), "Jharkhand High Court"),
    "21_11": (("ODHC",), "Orissa High Court"),
    "22_18": (("CGHC",), "Chhattisgarh High Court"),
    "23_23": (("MPHC",), "Madhya Pradesh High Court"),
    "24_17": (("GJHC",), "Gujarat High Court"),
    "27_1": (("HCBM",), "Bombay High Court"),
    "28_2": (("APHC",), "Andhra Pradesh High Court"),
    "29_3": (("KAHC",), "Karnataka High Court"),
    "32_4": (("KLHC",), "Kerala High Court"),
    "33_10": (("HCMA", "HCMD"), "Madras High Court"),
    "36_29": (("HBHC",), "Telangana High Court"),
}


def test_the_reference_names_25_courts_once_each() -> None:
    courts = [court for _letters, court in SOURCE_FOLDERS.values()]
    assert len(SOURCE_FOLDERS) == 25
    assert len(set(courts)) == 25
    letters = [item for found, _court in SOURCE_FOLDERS.values() for item in found]
    assert len(set(letters)) == len(letters), "offline file names must not collide"


def test_every_catalogue_name_points_at_its_own_courts_folder() -> None:
    wrong = {
        name: {
            "folder": meta["code"],
            "catalogue says": meta["display"],
            "the folder holds": SOURCE_FOLDERS.get(meta["code"], ((), "no such folder"))[1],
        }
        for name, meta in HC_COURT_CATALOG.items()
        if SOURCE_FOLDERS.get(meta["code"], ((), None))[1] != meta["display"]
    }
    assert wrong == {}


def test_the_names_that_were_wrong_resolve_to_their_own_folders() -> None:
    assert resolve_hc_courts(["himachal"]) == [("2_5", "Himachal Pradesh High Court")]
    assert resolve_hc_courts(["orissa", "odisha"]) == [("21_11", "Orissa High Court")]


@pytest.mark.usefixtures("client")
def test_a_stored_judgment_carries_the_court_whose_folder_it_came_from(
    monkeypatch, tmp_path
) -> None:
    """Ingest every catalogue court, one court per call as the ingest command
    does, from a bucket laid out as the source is. The production writer
    stores the rows; each must carry the court of the folder it came from."""
    pdf = _multi_page_pdf(_PAGES)
    listed_in: dict[str, str] = {}

    def keys(_client, *, bucket, prefix, suffix=None, limit=None):
        assert bucket == corpus_ingest.HC_BUCKET
        match = re.fullmatch(r"data/pdf/year=2023/court=(\w+)/", prefix)
        assert match, f"unexpected listing {prefix!r}"
        folder = match.group(1)
        if folder not in SOURCE_FOLDERS:
            pytest.fail(f"the catalogue asks for folder {folder!r}, which the source does not have")
        names = [
            f"{first}0100000{number}2023_1_2023-01-0{number}.pdf"
            for number, first in enumerate(SOURCE_FOLDERS[folder][0], start=1)
        ]
        for name in names:
            listed_in[name] = folder
        return iter(f"{prefix}bench=any/{name}" for name in names)

    def download(bucket, key, destination):
        Path(destination).write_bytes(pdf)

    monkeypatch.setattr(corpus_ingest, "_iter_s3_keys", keys)
    monkeypatch.setattr(
        corpus_ingest, "_open_s3_client", lambda: SimpleNamespace(download_file=download)
    )

    courts = resolve_hc_courts(sorted(HC_COURT_CATALOG))
    assert len(courts) == len({meta["display"] for meta in HC_COURT_CATALOG.values()})
    for code, display in courts:
        with get_session_factory()() as session:
            summary = corpus_ingest.ingest_hc_from_s3(
                session,
                year=2023,
                limit=5,
                temp_root=tmp_path / code,
                embedding_provider=MockProvider(dimensions=64),
                hc_courts=[(code, display)],
            )
        assert summary.stop_reason is None and summary.failed_files == 0, (display, summary)
        assert summary.inserted_documents == summary.total_files > 0, (display, summary)

    with get_session_factory()() as session:
        stored = session.execute(
            select(AuthorityDocument.source_reference, AuthorityDocument.court_name).where(
                AuthorityDocument.source_reference.in_(list(listed_in))
            )
        ).all()
    assert len(stored) == len(listed_in)

    misfiled = {
        file_name: {
            "stored under": court_name,
            "came from the folder of": SOURCE_FOLDERS[listed_in[file_name]][1],
        }
        for file_name, court_name in stored
        if SOURCE_FOLDERS[listed_in[file_name]][1] != court_name
    }
    assert misfiled == {}
