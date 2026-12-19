"""Wave 3 coverage suite 3: closes remaining security-module gaps (file_security,
virus_scan, portal_auth) plus matter_review and external_provider_cache."""

from __future__ import annotations

import builtins
import io
import sys
import types
import zipfile
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError

from caseops_api.db.models import MembershipRole
from caseops_api.schemas.ai import (
    MatterDocumentReviewGenerateRequest,
    MatterDocumentSearchRequest,
)
from caseops_api.services import (
    external_provider_cache,
    file_security,
    matter_review,
    portal_auth,
    virus_scan,
)

# ---------------------------------------------------------------------------
# 1. services/file_security.py (89% -> ~100%)
# ---------------------------------------------------------------------------


def _make_zip(entries: dict[str, bytes]) -> io.BytesIO:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, data in entries.items():
            zf.writestr(name, data)
    buf.seek(0)
    return buf


def test_file_security_docx_and_seek_guards(monkeypatch: pytest.MonkeyPatch) -> None:
    # Bad ZIP bytes with PK header + non-seekable stream finally OSError
    class _UnrewindableBadStream:
        def read(self, _n: int = -1) -> bytes:
            return b"PK\x03\x04corrupted"

        def seek(self, _pos: int, _whence: int = 0) -> int:
            raise OSError("cannot seek")

    with pytest.raises(HTTPException) as e_bad:
        file_security._validate_docx_container(
            _UnrewindableBadStream(),  # type: ignore[arg-type]
            max_uncompressed_bytes=1024,
        )
    assert e_bad.value.status_code == 400

    # Absolute internal path rejected
    abs_zip = _make_zip(
        {
            "/etc/passwd": b"root",
            "[Content_Types].xml": b"<Types/>",
            "word/document.xml": b"<w:document/>",
        }
    )
    with pytest.raises(HTTPException) as e_abs:
        file_security._validate_docx_container(abs_zip, max_uncompressed_bytes=1024 * 1024)
    assert "absolute internal path" in str(e_abs.value.detail)

    # Zip bomb / excessive uncompressed bytes -> 413
    big_zip = _make_zip(
        {
            "[Content_Types].xml": b"<Types/>",
            "word/document.xml": b"A" * 2048,
        }
    )
    with pytest.raises(HTTPException) as e_big:
        file_security._validate_docx_container(big_zip, max_uncompressed_bytes=100)
    assert e_big.value.status_code == 413

    # > 5000 entries rejected cleanly (via mocked infolist)
    class _FakeZip:
        def __init__(self, _stream):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def infolist(self):
            return [SimpleNamespace(filename="a", file_size=1)] * 5001

    monkeypatch.setattr(file_security.zipfile, "ZipFile", _FakeZip)
    with pytest.raises(HTTPException) as e_many:
        file_security._validate_docx_container(io.BytesIO(b"PK\x03\x04"), max_uncompressed_bytes=10)
    assert "too many internal entries" in str(e_many.value.detail)
    monkeypatch.undo()

    # Non-seekable stream after head read, after size check, and after DOCX validation
    class _FailSeekStream:
        def __init__(self, data: bytes, fail_on_seek_call: int):
            self._buf = io.BytesIO(data)
            self._calls = 0
            self._fail_on = fail_on_seek_call

        def read(self, n: int = -1) -> bytes:
            return self._buf.read(n)

        def seek(self, offset: int, whence: int = 0) -> int:
            self._calls += 1
            if self._calls == self._fail_on:
                raise OSError("not seekable")
            return self._buf.seek(offset, whence)

        def tell(self) -> int:
            return self._buf.tell()

    with pytest.raises(HTTPException, match="must be seekable"):
        file_security.verify_upload(
            filename="doc.pdf",
            content_type="application/pdf",
            stream=_FailSeekStream(b"%PDF-1.4\nbody", fail_on_seek_call=1),  # type: ignore[arg-type]
        )

    with pytest.raises(HTTPException, match="seekable after size check"):
        file_security.verify_upload(
            filename="doc.pdf",
            content_type="application/pdf",
            stream=_FailSeekStream(b"%PDF-1.4\nbody", fail_on_seek_call=2),  # type: ignore[arg-type]
        )

    valid_docx = _make_zip(
        {
            "[Content_Types].xml": b"<Types/>",
            "word/document.xml": b"<w:document/>",
        }
    ).getvalue()

    # Inside verify_upload: seek #1 (head), seek #2 (size), ZipFile seeks internally,
    # then _validate_docx_container finally seek, then verify_upload final seek.
    class _FailLastSeek(io.BytesIO):
        def __init__(self, data: bytes):
            super().__init__(data)
            self.fail_now = False

        def seek(self, offset: int, whence: int = 0) -> int:
            if self.fail_now:
                raise OSError("seek failed after docx")
            return super().seek(offset, whence)

    stream_last = _FailLastSeek(valid_docx)
    orig_validate = file_security._validate_docx_container

    def _validate_then_break(s, *, max_uncompressed_bytes: int) -> None:
        orig_validate(s, max_uncompressed_bytes=max_uncompressed_bytes)
        s.fail_now = True

    monkeypatch.setattr(file_security, "_validate_docx_container", _validate_then_break)
    with pytest.raises(HTTPException, match="seekable after DOCX validation"):
        file_security.verify_upload(
            filename="brief.docx",
            content_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            stream=stream_last,
        )


# ---------------------------------------------------------------------------
# 2. services/virus_scan.py (92.2% -> ~100%)
# ---------------------------------------------------------------------------


def test_virus_scan_missing_clamd_and_unexpected_responses(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    sample = tmp_path / "sample.pdf"
    sample.write_bytes(b"%PDF-1.4\n")
    monkeypatch.setattr(virus_scan, "_config_from_env", lambda: ("127.0.0.1", 3310, 5.0, True))

    # ImportError when clamd is missing
    real_import = builtins.__import__

    def _no_clamd(name, *args, **kwargs):
        if name == "clamd":
            raise ImportError("no clamd")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", _no_clamd)
    monkeypatch.delitem(sys.modules, "clamd", raising=False)
    res_missing = virus_scan.scan_file_for_viruses(sample)
    assert res_missing.status == "error" and "not installed" in (res_missing.detail or "")
    monkeypatch.setattr(builtins, "__import__", real_import)

    # Unexpected response shape and unknown status label
    for raw_reply, expected_detail in [
        ({"wrong_key": ("OK", None)}, "unexpected response shape"),
        ({"stream": ("WEIRD_STATUS", None)}, "unknown status label: WEIRD_STATUS"),
    ]:
        fake_clamd = types.ModuleType("clamd")

        class _FakeClient:
            reply = raw_reply

            def __init__(self, **_kw):
                pass

            def instream(self, _fh):
                return self.reply

        fake_clamd.ClamdNetworkSocket = _FakeClient  # type: ignore[attr-defined]
        monkeypatch.setitem(sys.modules, "clamd", fake_clamd)
        monkeypatch.setattr(virus_scan, "_bound_clamd_connect_timeout", lambda _c: None)
        r = virus_scan.scan_file_for_viruses(sample)
        assert r.status == "error" and r.detail == expected_detail


# ---------------------------------------------------------------------------
# 3. services/portal_auth.py (83.7% -> ~98%)
# ---------------------------------------------------------------------------


def test_portal_auth_validation_and_consume_guards() -> None:
    # Blank email returns (None, None) without hitting DB
    assert portal_auth.request_magic_link(
        SimpleNamespace(), company_slug="acme", email="   "  # type: ignore[arg-type]
    ) == (None, None)

    # Empty token rejected immediately
    with pytest.raises(portal_auth.InvalidMagicLink):
        portal_auth.verify_magic_link(SimpleNamespace(), token="")  # type: ignore[arg-type]

    # Claimed row disappears / inactive portal user triggers rollback + InvalidMagicLink
    class _ConsumeSession:
        def __init__(self, *, link_row, portal_user):
            self._link = link_row
            self._user = portal_user
            self.rolled_back = 0

        def execute(self, _stmt):
            return SimpleNamespace(rowcount=1)

        def scalar(self, _stmt):
            return self._link

        def get(self, _model, _pk):
            return self._user

        def rollback(self):
            self.rolled_back += 1

    s_nolink = _ConsumeSession(link_row=None, portal_user=None)
    with pytest.raises(portal_auth.InvalidMagicLink):
        portal_auth.verify_magic_link(s_nolink, token="tok-1")  # type: ignore[arg-type]
    assert s_nolink.rolled_back == 1

    s_inactive = _ConsumeSession(
        link_row=SimpleNamespace(portal_user_id="pu-1"),
        portal_user=SimpleNamespace(is_active=False),
    )
    with pytest.raises(portal_auth.InvalidMagicLink):
        portal_auth.verify_magic_link(s_inactive, token="tok-2")  # type: ignore[arg-type]
    assert s_inactive.rolled_back == 1

    # invite_portal_user validation guards
    ctx = SimpleNamespace(
        company=SimpleNamespace(id="co-1"),
        membership=SimpleNamespace(id="mem-1", role=MembershipRole.OWNER),
    )
    base_kw = dict(
        context=ctx,
        email="client@example.com",
        full_name="Client User",
        role="client",
        matter_ids=["m-1"],
    )

    with pytest.raises(HTTPException, match="Unknown portal role"):
        portal_auth.invite_portal_user(SimpleNamespace(), **{**base_kw, "role": "invalid"})  # type: ignore[arg-type]
    with pytest.raises(HTTPException, match="valid email"):
        portal_auth.invite_portal_user(SimpleNamespace(), **{**base_kw, "email": "not-an-email"})  # type: ignore[arg-type]
    with pytest.raises(HTTPException, match="Full name"):
        portal_auth.invite_portal_user(SimpleNamespace(), **{**base_kw, "full_name": "   "})  # type: ignore[arg-type]
    with pytest.raises(HTTPException, match="At least one Matter"):
        portal_auth.invite_portal_user(SimpleNamespace(), **{**base_kw, "matter_ids": []})  # type: ignore[arg-type]
    with pytest.raises(HTTPException, match="client portal users"):
        portal_auth.invite_portal_user(
            SimpleNamespace(),  # type: ignore[arg-type]
            **{**base_kw, "role": "outside_counsel", "ip_docket_ids": ["ip-1"]},
        )
    with pytest.raises(HTTPException, match="in the future"):
        portal_auth.invite_portal_user(
            SimpleNamespace(),  # type: ignore[arg-type]
            **{**base_kw, "expires_at": datetime.now(UTC) - timedelta(minutes=5)},
        )

    # Naive future expires_at normalized to UTC, then missing IP docket returns 404
    class _MissingIpSession:
        def scalars(self, _stmt):
            return []

    with pytest.raises(HTTPException) as e_ip:
        portal_auth.invite_portal_user(
            _MissingIpSession(),  # type: ignore[arg-type]
            context=ctx,
            email="client@example.com",
            full_name="Client",
            role="client",
            matter_ids=[],
            ip_docket_ids=["ip-missing"],
            expires_at=datetime.now(UTC).replace(tzinfo=None) + timedelta(days=5),
        )
    assert e_ip.value.status_code == 404


# ---------------------------------------------------------------------------
# 4. services/matter_review.py (69.8% -> ~100%)
# ---------------------------------------------------------------------------


def test_matter_review_all_branches(monkeypatch: pytest.MonkeyPatch) -> None:
    assert matter_review._normalize_chunks("Para 1\n\nPara 2") == ["Para 1", "Para 2"]
    assert matter_review._normalize_chunks("Sentence 1. Sentence 2!") == [
        "Sentence 1. Sentence 2!",
    ]
    assert matter_review._normalize_chunks("   \n  ") == []

    # Duplicate/overflow fact & chronology caps
    many_chunks = [f"Petition filed on 2026-01-0{i} regarding order {i}." for i in range(1, 8)] + [
        "Petition filed on 2026-01-01 regarding order 1.",
        "   ",
        "No date here.",
    ]
    assert len(matter_review._extract_facts(many_chunks)) == 5
    assert len(matter_review._extract_chronology(many_chunks)) == 5

    # Case A: attachments needing OCR, no readable text, active without next_hearing_on, no notes
    att_ocr = SimpleNamespace(
        id="a1",
        original_filename="scan.pdf",
        extracted_text=None,
        processing_status="needs_ocr",
        chunks=[],
    )
    matter_a = SimpleNamespace(
        id="m1",
        matter_code="M-01",
        title="Acme v Beta",
        practice_area="litigation",
        description="desc",
        client_name="Acme",
        opposing_party="Beta",
        court_name="DHC",
        judge_name="Justice X",
        status="active",
        next_hearing_on=None,
        attachments=[att_ocr],
    )
    ws_a = SimpleNamespace(matter=matter_a, attachments=[att_ocr], notes=[])
    monkeypatch.setattr(matter_review, "get_matter_workspace", lambda *_a, **_kw: ws_a)
    monkeypatch.setattr(matter_review, "_get_matter_model", lambda *_a, **_kw: matter_a)

    rev_a = matter_review.generate_matter_document_review(
        SimpleNamespace(),
        context=SimpleNamespace(),  # type: ignore[arg-type]
        matter_id="m1",
        payload=MatterDocumentReviewGenerateRequest(review_type="workspace_review", focus=None),
    )
    assert any("OCR" in r for r in rev_a.risks)
    assert any("no readable text" in r for r in rev_a.risks)

    # Case B: readable extracted_text (no chunks), no dates, no attachments vs clean healthy case
    att_text = SimpleNamespace(
        id="a2",
        original_filename="brief.txt",
        extracted_text="Petition filed on 2026-05-10 with affidavit attached.",
        processing_status="completed",
        chunks=[],
    )
    matter_b = SimpleNamespace(
        **{**matter_a.__dict__, "next_hearing_on": "2027-01-10", "attachments": [att_text]}
    )
    ws_b = SimpleNamespace(
        matter=matter_b, attachments=[att_text], notes=[SimpleNamespace(id="n1")]
    )
    monkeypatch.setattr(matter_review, "get_matter_workspace", lambda *_a, **_kw: ws_b)
    monkeypatch.setattr(matter_review, "_get_matter_model", lambda *_a, **_kw: matter_b)

    rev_b = matter_review.generate_matter_document_review(
        SimpleNamespace(),
        context=SimpleNamespace(),  # type: ignore[arg-type]
        matter_id="m1",
        payload=MatterDocumentReviewGenerateRequest(
            review_type="workspace_review", focus="jurisdiction"
        ),
    )
    assert any("No critical workspace" in r for r in rev_b.risks)
    assert any("2027-01-10" in a for a in rev_b.recommended_actions)

    # Case C: readable text WITHOUT dates -> sparse chronology summary
    att_nodate = SimpleNamespace(
        id="a3",
        original_filename="memo.txt",
        extracted_text="Internal affidavit memorandum regarding injunction relief.",
        processing_status="completed",
        chunks=[],
    )
    matter_c = SimpleNamespace(**{**matter_a.__dict__, "attachments": [att_nodate]})
    ws_c = SimpleNamespace(matter=matter_c, attachments=[], notes=[])
    monkeypatch.setattr(matter_review, "get_matter_workspace", lambda *_a, **_kw: ws_c)
    monkeypatch.setattr(matter_review, "_get_matter_model", lambda *_a, **_kw: matter_c)
    rev_c = matter_review.generate_matter_document_review(
        SimpleNamespace(),
        context=SimpleNamespace(),  # type: ignore[arg-type]
        matter_id="m1",
        payload=MatterDocumentReviewGenerateRequest(review_type="workspace_review"),
    )
    assert "sparse" in rev_c.summary
    assert any("No matter documents" in r for r in rev_c.risks)

    sr = matter_review.search_matter_documents(
        SimpleNamespace(),
        context=SimpleNamespace(),  # type: ignore[arg-type]
        matter_id="m1",
        payload=MatterDocumentSearchRequest(query="injunction", limit=5),
    )
    assert sr.matter_id == "m1"


# ---------------------------------------------------------------------------
# 5. services/external_provider_cache.py (70% -> ~95%+)
# ---------------------------------------------------------------------------


def test_external_provider_cache_edge_and_race_paths(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    # _read_verified_file_bytes: bad storage key, missing file, OSError on open, oversize, mismatch
    monkeypatch.setattr(
        external_provider_cache,
        "resolve_storage_path",
        lambda _k: (_ for _ in ()).throw(ValueError("bad path")),
    )
    assert external_provider_cache._read_verified_file_bytes("bad", expected_sha256="x") is None

    missing = tmp_path / "missing.bin"
    monkeypatch.setattr(external_provider_cache, "resolve_storage_path", lambda _k: missing)
    assert external_provider_cache._read_verified_file_bytes("m", expected_sha256="x") is None

    present = tmp_path / "doc.bin"
    present.write_bytes(b"hello world")
    monkeypatch.setattr(external_provider_cache, "resolve_storage_path", lambda _k: present)

    # OSError on os.open
    orig_open = external_provider_cache.os.open
    monkeypatch.setattr(
        external_provider_cache.os,
        "open",
        lambda *_a, **_kw: (_ for _ in ()).throw(OSError("perm")),
    )
    assert external_provider_cache._read_verified_file_bytes("k", expected_sha256="x") is None
    monkeypatch.setattr(external_provider_cache.os, "open", orig_open)

    # fdopen fails after open -> closes fd safely
    orig_fdopen = external_provider_cache.os.fdopen
    monkeypatch.setattr(
        external_provider_cache.os,
        "fdopen",
        lambda *_a, **_kw: (_ for _ in ()).throw(RuntimeError("fdopen fail")),
    )
    assert external_provider_cache._read_verified_file_bytes("k", expected_sha256="x") is None
    monkeypatch.setattr(external_provider_cache.os, "fdopen", orig_fdopen)

    # Oversize & hash mismatch
    assert (
        external_provider_cache._read_verified_file_bytes("k", expected_sha256="x", max_bytes=3)
        is None
    )
    assert external_provider_cache._read_verified_file_bytes("k", expected_sha256="wrong") is None

    # touch_cache_validated miss & full update
    monkeypatch.setattr(external_provider_cache, "get_cached_row", lambda *_a, **_kw: None)
    assert (
        external_provider_cache.touch_cache_validated(
            SimpleNamespace(),
            provider="ik",
            resource_kind="doc",
            cache_key="k1",  # type: ignore[arg-type]
        )
        is None
    )

    row = SimpleNamespace(
        validated_at=None,
        updated_at=None,
        expires_at=None,
        etag=None,
        last_modified=None,
        provider_updated_at=None,
    )
    monkeypatch.setattr(external_provider_cache, "get_cached_row", lambda *_a, **_kw: row)
    fake_session = SimpleNamespace(flush=lambda: None)
    updated = external_provider_cache.touch_cache_validated(
        fake_session,  # type: ignore[arg-type]
        provider="ik",
        resource_kind="doc",
        cache_key="k1",
        ttl_seconds=3600,
        max_expires_at=datetime.now(UTC) + timedelta(seconds=60),
        etag="e1",
        last_modified="Mon, 01 Jan 2026",
        provider_updated_at=datetime.now(UTC),
    )
    assert updated is row and row.last_modified == "Mon, 01 Jan 2026"

    # upsert_cached_binary rejects empty content
    with pytest.raises(ValueError, match="empty or exceeds"):
        external_provider_cache.upsert_cached_binary(
            fake_session,  # type: ignore[arg-type]
            provider="ik",
            resource_kind="pdf",
            cache_key="k1",
            canonical_ref="ref1",
            content=b"",
            media_type="application/pdf",
            filename="a.pdf",
        )

    # upsert_cached_binary IntegrityError race recovery + update existing path
    existing_bin = SimpleNamespace(
        content_sha256="old-sha",
        canonical_ref="",
        storage_object_key="",
        media_type="",
        filename="",
        byte_size=0,
        etag=None,
        last_modified=None,
        provider_updated_at=None,
        fetched_at=None,
        validated_at=None,
        expires_at=None,
        license_policy_version=None,
        updated_at=None,
    )
    monkeypatch.setattr(
        external_provider_cache,
        "persist_workspace_attachment",
        lambda **_kw: SimpleNamespace(storage_key="k/file.pdf", size_bytes=8),
    )

    calls = iter([None, existing_bin])
    monkeypatch.setattr(external_provider_cache, "get_cached_row", lambda *_a, **_kw: next(calls))

    class _RaceSession:
        def __init__(self):
            self.flushes = 0

        @contextmanager
        def begin_nested(self):
            yield

        def add(self, _row):
            return None

        def flush(self):
            self.flushes += 1
            if self.flushes == 1:
                raise IntegrityError("INSERT", {}, Exception("dup"))

    r_row, changed = external_provider_cache.upsert_cached_binary(
        _RaceSession(),  # type: ignore[arg-type]
        provider="ik",
        resource_kind="pdf",
        cache_key="k1",
        canonical_ref="ref1",
        content=b"%PDF-1.4",
        media_type="application/pdf",
        filename="a.pdf",
        ttl_seconds=300,
        etag="e1",
        last_modified="Tue",
        provider_updated_at=datetime.now(UTC),
        license_policy_version="v1",
    )
    assert r_row is existing_bin and changed is True
