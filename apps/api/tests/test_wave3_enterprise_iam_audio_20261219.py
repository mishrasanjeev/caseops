"""Wave 3 coverage suite 6: closes enterprise_iam_governance SAML/OIDC/DLP
guards and enterprise_connectors_and_audio diarization & contradiction checks."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from caseops_api.schemas.enterprise_spaces_eval import SamlAssertionValidateRequest
from caseops_api.services import (
    enterprise_connectors_and_audio as audio_svc,
)
from caseops_api.services import (
    enterprise_iam_governance as iam_svc,
)

# ---------------------------------------------------------------------------
# 1. services/enterprise_iam_governance.py — SAML/OIDC & PEM redaction
# ---------------------------------------------------------------------------


def test_enterprise_iam_saml_timestamp_and_pem_redaction() -> None:
    assert iam_svc._parse_saml_timestamp(None, "NotBefore") is None
    assert iam_svc._parse_saml_timestamp("   ", "NotBefore") is None
    ts_z = iam_svc._parse_saml_timestamp("2026-06-01T10:00:00Z", "NotBefore")
    assert ts_z == datetime(2026, 6, 1, 10, 0, tzinfo=UTC)
    ts_naive = iam_svc._parse_saml_timestamp("2026-06-01T10:00:00", "NotBefore")
    assert ts_naive == datetime(2026, 6, 1, 10, 0, tzinfo=UTC)
    with pytest.raises(HTTPException, match="Invalid SAML timestamp"):
        iam_svc._parse_saml_timestamp("not-a-timestamp", "NotBefore")

    # _redact_pem_blocks_linear all branches
    plain, samples = iam_svc._redact_pem_blocks_linear("No PEM blocks here.")
    assert plain == "No PEM blocks here." and samples == []

    unclosed, s_unc = iam_svc._redact_pem_blocks_linear("prefix -----BEGIN BROKEN")
    assert unclosed == "prefix -----BEGIN BROKEN" and s_unc == []

    dash = "-" * 5
    cert_text = f"{dash}BEGIN CERTIFICATE{dash}\nMIIB...\n{dash}END CERTIFICATE{dash}"
    kept, s_cert = iam_svc._redact_pem_blocks_linear(cert_text)
    assert kept == cert_text and s_cert == []

    rsa_head = f"{dash}BEGIN RSA " + f"PRIVATE KEY{dash}"
    rsa_foot = f"{dash}END RSA " + f"PRIVATE KEY{dash}"
    priv_complete = f"before {rsa_head}\nSYNTHETIC_BODY\n{rsa_foot} after"
    red1, s1 = iam_svc._redact_pem_blocks_linear(priv_complete)
    assert red1 == "before [REDACTED:SECRET] after" and len(s1) == 1

    plain_head = f"{dash}BEGIN " + f"PRIVATE KEY{dash}"
    priv_trunc = f"start {plain_head}\nTRUNCATED_NO_FOOTER"
    red2, s2 = iam_svc._redact_pem_blocks_linear(priv_trunc)
    assert "[REDACTED:SECRET]" in red2 and len(s2) == 1


def test_enterprise_iam_oidc_and_saml_validation_guards(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ctx = SimpleNamespace(
        company=SimpleNamespace(id="co-1", slug="acme", name="Acme"),
        membership=SimpleNamespace(id="mem-1", role="owner"),
    )
    policy = SimpleNamespace(
        id="pol-1",
        oidc_issuer_url="https://idp.acme.in",
        oidc_client_id="caseops-client",
        verified_domains_json=["acme.in"],
    )
    readiness = SimpleNamespace(last_test_status=None, last_tested_at=None)
    monkeypatch.setattr(
        iam_svc, "get_or_create_enterprise_iam_policy_row", lambda *_a, **_kw: policy
    )
    monkeypatch.setattr(
        iam_svc,
        "sp_urls_for_company",
        lambda _c: ("https://app.caseops.ai/sp", "https://app.caseops.ai/acs", "https://app.caseops.ai/m"),
    )
    monkeypatch.setattr(iam_svc, "_sync_identity_readiness_row", lambda *_a, **_kw: readiness)
    monkeypatch.setattr(iam_svc, "record_from_context", lambda *_a, **_kw: None)

    class _FakeSession:
        def __init__(self) -> None:
            self.committed = 0

        def commit(self) -> None:
            self.committed += 1

    session = _FakeSession()
    now_ts = datetime.now(UTC).timestamp()

    # OIDC: email_verified=False or omitted -> 400 (fail-closed)
    with pytest.raises(HTTPException, match="email_verified"):
        iam_svc.validate_saml_or_oidc_assertion(
            session,  # type: ignore[arg-type]
            context=ctx,  # type: ignore[arg-type]
            payload=SamlAssertionValidateRequest(
                oidc_id_token_claims={"email": "a@acme.in", "email_verified": False}
            ),
        )
    with pytest.raises(HTTPException, match="email_verified"):
        iam_svc.validate_saml_or_oidc_assertion(
            session,  # type: ignore[arg-type]
            context=ctx,  # type: ignore[arg-type]
            payload=SamlAssertionValidateRequest(oidc_id_token_claims={"email": "a@acme.in"}),
        )

    # OIDC: missing iss -> 400
    with pytest.raises(HTTPException, match="iss claim is required"):
        iam_svc.validate_saml_or_oidc_assertion(
            session,  # type: ignore[arg-type]
            context=ctx,  # type: ignore[arg-type]
            payload=SamlAssertionValidateRequest(
                oidc_id_token_claims={"email": "a@acme.in", "email_verified": True}
            ),
        )

    # OIDC: issuer mismatch -> 400
    with pytest.raises(HTTPException, match="does not match configured oidc_issuer_url"):
        iam_svc.validate_saml_or_oidc_assertion(
            session,  # type: ignore[arg-type]
            context=ctx,  # type: ignore[arg-type]
            payload=SamlAssertionValidateRequest(
                oidc_id_token_claims={
                    "email": "a@acme.in",
                    "email_verified": True,
                    "iss": "https://evil.example",
                }
            ),
        )

    # OIDC: aud mismatch -> 400
    with pytest.raises(HTTPException, match="aud claim does not match"):
        iam_svc.validate_saml_or_oidc_assertion(
            session,  # type: ignore[arg-type]
            context=ctx,  # type: ignore[arg-type]
            payload=SamlAssertionValidateRequest(
                oidc_id_token_claims={
                    "email": "a@acme.in",
                    "email_verified": True,
                    "iss": "https://idp.acme.in",
                    "aud": ["wrong-aud"],
                }
            ),
        )

    # OIDC: expired exp -> 400
    with pytest.raises(HTTPException, match="has expired"):
        iam_svc.validate_saml_or_oidc_assertion(
            session,  # type: ignore[arg-type]
            context=ctx,  # type: ignore[arg-type]
            payload=SamlAssertionValidateRequest(
                oidc_id_token_claims={
                    "email": "a@acme.in",
                    "email_verified": True,
                    "iss": "https://idp.acme.in",
                    "aud": "caseops-client",
                    "exp": now_ts - 60,
                }
            ),
        )

    # OIDC: future nbf -> 400
    with pytest.raises(HTTPException, match="not yet valid"):
        iam_svc.validate_saml_or_oidc_assertion(
            session,  # type: ignore[arg-type]
            context=ctx,  # type: ignore[arg-type]
            payload=SamlAssertionValidateRequest(
                oidc_id_token_claims={
                    "email": "a@acme.in",
                    "email_verified": True,
                    "iss": "https://idp.acme.in",
                    "aud": "caseops-client",
                    "exp": now_ts + 3600,
                    "nbf": now_ts + 600,
                }
            ),
        )

    # OIDC: unverified domain -> 403
    with pytest.raises(HTTPException, match="verified_domains"):
        iam_svc.validate_saml_or_oidc_assertion(
            session,  # type: ignore[arg-type]
            context=ctx,  # type: ignore[arg-type]
            payload=SamlAssertionValidateRequest(
                oidc_id_token_claims={
                    "email": "outsider@other.org",
                    "email_verified": True,
                    "iss": "https://idp.acme.in",
                    "aud": "caseops-client",
                    "exp": now_ts + 3600,
                    "nbf": now_ts - 10,
                }
            ),
        )

    # OIDC: valid claims succeed & commit
    ok = iam_svc.validate_saml_or_oidc_assertion(
        session,  # type: ignore[arg-type]
        context=ctx,  # type: ignore[arg-type]
        payload=SamlAssertionValidateRequest(
            oidc_id_token_claims={
                "email": "partner@acme.in",
                "email_verified": True,
                "iss": "https://idp.acme.in",
                "aud": ["caseops-client"],
                "exp": (datetime.now(UTC) + timedelta(minutes=10)).timestamp(),
                "nbf": (datetime.now(UTC) - timedelta(minutes=1)).timestamp(),
                "groups": ["partners", 123],
            }
        ),
    )
    assert ok.valid is True and ok.protocol == "oidc" and ok.groups == ["partners"]
    assert session.committed == 1 and readiness.last_test_status == "passed"

    # SAML: invalid base64 -> 400; missing all payloads -> 422
    with pytest.raises(HTTPException, match="Invalid base64"):
        iam_svc.validate_saml_or_oidc_assertion(
            session,  # type: ignore[arg-type]
            context=ctx,  # type: ignore[arg-type]
            payload=SamlAssertionValidateRequest(saml_response_b64="!!!bad!!!"),
        )
    with pytest.raises(HTTPException, match="Provide saml_xml"):
        iam_svc.validate_saml_or_oidc_assertion(
            session,  # type: ignore[arg-type]
            context=ctx,  # type: ignore[arg-type]
            payload=SamlAssertionValidateRequest(),
        )


# ---------------------------------------------------------------------------
# 2. services/enterprise_connectors_and_audio.py — Diarization & Contradictions
# ---------------------------------------------------------------------------


def test_audio_diarization_parsing_and_pleading_contradictions() -> None:
    # _extract_speaker_and_text
    assert audio_svc._extract_speaker_and_text("<v Justice Rao>Proceed counsel.</v>") == (
        "Justice Rao",
        "Proceed counsel.",
    )
    assert audio_svc._extract_speaker_and_text("Senior Counsel: Notice was served.") == (
        "Senior Counsel",
        "Notice was served.",
    )
    assert audio_svc._extract_speaker_and_text("Unattributed statement") == (
        "Speaker 1",
        "Unattributed statement",
    )

    # _parse_bracketed_timestamp_line
    assert audio_svc._parse_bracketed_timestamp_line("short") is None
    assert audio_svc._parse_bracketed_timestamp_line("[01:30 no close") is None
    assert audio_svc._parse_bracketed_timestamp_line("[aa:bb] text") is None
    assert audio_svc._parse_bracketed_timestamp_line("[01:30]   ") is None
    assert audio_svc._parse_bracketed_timestamp_line("[01:30] - Counsel: Hello") == (
        90_000,
        "Counsel: Hello",
    )
    assert audio_svc._parse_bracketed_timestamp_line("(01:02:03) Witness: Agreed") == (
        3_723_000,
        "Witness: Agreed",
    )

    # parse_diarized_transcript_segments: bracketed & plain lines with fallback duration
    raw_log = (
        "[00:15] - Witness: The respondent never received the statutory demand "
        "notice on 12/03/2025.\n"
        "(00:01:00) Counsel: Payment of Rs. 500000 was tendered in January.\n"
        "Plain continuation line without timestamp.\n"
    )
    segs = audio_svc.parse_diarized_transcript_segments(raw_log, fallback_duration_seconds=120)
    assert len(segs) == 3
    assert segs[0].speaker == "Witness" and segs[0].timestamp_label == "[00:15]"
    assert segs[1].speaker == "Counsel" and segs[1].start_ms == 60_000
    assert segs[2].speaker == "Counsel"

    # _detect_pleading_contradictions: empty, polarity reversal, date/amount conflict
    assert audio_svc._detect_pleading_contradictions([], "pleading") == []
    assert audio_svc._detect_pleading_contradictions(segs, "   ") == []
    pleading = (
        "The respondent duly received the statutory demand notice on 12/03/2025 without objection. "
        "Payment of Rs. 900000 was tendered in January towards invoice settlement."
    )
    contradictions = audio_svc._detect_pleading_contradictions(segs, pleading)
    assert any(c.conflict_type == "polarity_reversal" for c in contradictions)
