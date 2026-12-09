"""The repair of the High Court judgments already held runs one court at a time.

Plan step HC-13 and owner decision D3 (8 December 2026): second-layer
details for one court's long English judgments, that court's title chunks
rebuilt, then the probe on that court, all under one money ceiling.

On 7 December production held 828,210 judgments, up to 210,145 for one
court. The three tools had no court filter, the details tool loaded every
candidate's full text before choosing, and its ``--limit`` was applied
before its filters, so a small run could select only judgments it would
then skip. These tests pin the per-court scope, the bounded reads and the
ceiling.
"""
from __future__ import annotations

import io
import threading
import uuid
from contextlib import redirect_stdout
from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.exc import InvalidRequestError

from caseops_api.core.settings import Settings
from caseops_api.db.models import AuthorityDocument, AuthorityDocumentChunk, ModelRun
from caseops_api.db.session import get_session_factory
from caseops_api.scripts import backfill_corpus_quality as details
from caseops_api.scripts import backfill_title_chunks as titles
from caseops_api.scripts import eval_hnsw_recall as probe
from caseops_api.services.corpus_structured import StructuredExtractionSummary
from caseops_api.services.embeddings import EmbeddingMoneyBudgetError, MockProvider
from caseops_api.services.voyage_usage import VoyageDailyCapExceeded
from tests.test_auth_company import bootstrap_company

BOMBAY = "Bombay High Court"
DELHI = "Delhi High Court"
MADRAS = "Madras High Court"


def _judgment(
    *,
    court: str,
    chars: int = 5000,
    structured_version: int | None = None,
    title: str = "HCBM030012342019",
    text: str | None = None,
    decided: date | None = None,
    parties_json: str | None = None,
    source_reference: str | None = None,
) -> str:
    """Store one High Court judgment and return its id."""
    doc_id = f"hc-{uuid.uuid4().hex[:12]}"
    body = text if text is not None else "The petitioner appeals. " * (chars // 24 + 1)
    with get_session_factory()() as session:
        session.add(
            AuthorityDocument(
                id=doc_id,
                source="ecourts-hc",
                adapter_name="corpus-ingest",
                court_name=court,
                forum_level="high_court",
                document_type="judgment",
                title=title,
                canonical_key=f"k-{doc_id}",
                source_reference=source_reference or f"hc/{doc_id}_1_2019-03-04.pdf",
                summary="",
                document_text=body,
                extracted_char_count=chars,
                structured_version=structured_version,
                decision_date=decided,
                parties_json=parties_json,
            )
        )
        session.commit()
    return doc_id


def _summary(document: AuthorityDocument, tier: str) -> StructuredExtractionSummary:
    return StructuredExtractionSummary(
        document_id=document.id,
        chunks_annotated=0,
        provider="openai",
        model="gpt-5-mini",
        prompt_tokens=100,
        completion_tokens=20,
        cost_usd=0.01,
        quality_score=0.9,
        quality_issues=(),
        tier=tier,
    )


class _Extractions:
    """Stands in for the paid extraction call and records what it was given."""

    def __init__(self) -> None:
        self.ids: list[str] = []
        self.text_lengths: dict[str, int] = {}
        self.types: set[type] = set()
        self._lock = threading.Lock()

    def __call__(self, session, *, document, tier):  # noqa: ANN001 - extractor signature
        with self._lock:
            self.ids.append(document.id)
            self.text_lengths[document.id] = len(document.document_text or "")
            self.types.add(type(document))
        return _summary(document, tier)


@pytest.fixture
def extractions(monkeypatch: pytest.MonkeyPatch) -> _Extractions:
    recorder = _Extractions()
    monkeypatch.setattr(details, "extract_and_persist_structured", recorder)
    return recorder


def _details_pass(**overrides) -> dict:
    arguments = {
        "limit": None,
        "dry_run": False,
        "budget_usd": 10.0,
        "force_tier": "standard",
        "year_range": (1900, 2026),
        "concurrency": 1,
        "english_only": True,
        "forums": details._DEFAULT_FORUMS,
    }
    arguments.update(overrides)
    with get_session_factory()() as session:
        return details._structured_pass(session, **arguments)


# -- details: one court, long judgments only ------------------------------


@pytest.mark.parametrize("concurrency", [1, 3])
def test_details_run_for_a_court_takes_only_its_long_uncovered_judgments(
    client: TestClient, extractions: _Extractions, concurrency: int
) -> None:
    _ = client
    wanted = {_judgment(court=BOMBAY, chars=5000), _judgment(court=BOMBAY, chars=3000)}
    _judgment(court=BOMBAY, chars=2999)
    _judgment(court=BOMBAY, chars=5000, structured_version=1)
    _judgment(court=DELHI, chars=5000)

    totals = _details_pass(
        court_names=frozenset({BOMBAY}), min_chars=3000, concurrency=concurrency
    )

    assert set(extractions.ids) == wanted
    assert len(extractions.ids) == 2
    assert totals["standard"]["candidates"] == 2
    assert totals["standard"]["done"] == 2


def test_details_run_without_a_court_still_takes_every_court(
    client: TestClient, extractions: _Extractions
) -> None:
    _ = client
    both = {_judgment(court=BOMBAY), _judgment(court=DELHI)}

    _details_pass()

    assert set(extractions.ids) == both


def test_limit_counts_judgments_that_pass_the_filters(
    client: TestClient, extractions: _Extractions
) -> None:
    """The newest rows are ones the run skips. A small run must still reach
    the judgments it can process: on the old code ``--limit 2`` selected the
    two newest rows, skipped both, and did nothing."""
    _ = client
    _judgment(court=DELHI, decided=date(2025, 6, 3), structured_version=1)
    _judgment(court=DELHI, decided=date(2025, 6, 2), title="राज्य बनाम शर्मा")
    older = {
        _judgment(court=DELHI, decided=date(2024, 6, 1)),
        _judgment(court=DELHI, decided=date(2023, 6, 1)),
    }
    _judgment(court=DELHI, decided=date(2022, 6, 1))

    totals = _details_pass(limit=2)

    assert set(extractions.ids) == older
    assert totals["standard"]["candidates"] == 2


def test_judgments_are_processed_newest_first_whatever_order_they_are_read_in(
    client: TestClient, extractions: _Extractions
) -> None:
    """The query asks the database for no order, so that it never has to
    sort a whole court before answering. The order is by the year in the
    file name, then the decision date with undated judgments last."""
    _ = client

    def _stored(year: int, decided: date | None) -> str:
        doc_id = _judgment(court=BOMBAY, decided=decided)
        with get_session_factory()() as session:
            doc = session.get(AuthorityDocument, doc_id)
            doc.source_reference = f"hc/{doc_id}_1_{year}-03-04.pdf"
            session.commit()
        return doc_id

    undated_2021 = _stored(2021, None)
    early_2021 = _stored(2021, date(2021, 1, 5))
    late_2021 = _stored(2021, date(2021, 6, 5))
    from_2023 = _stored(2023, None)

    _details_pass()

    assert extractions.ids == [from_2023, late_2021, early_2021, undated_2021]

    extractions.ids.clear()
    _details_pass(limit=2)

    assert extractions.ids == [from_2023, late_2021]


def test_triage_reads_the_head_of_the_text_and_the_worker_gets_all_of_it(
    client: TestClient, extractions: _Extractions, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Choosing candidates may not load each judgment's full text; the
    extraction itself still needs the stored judgment."""
    _ = client
    long_text = "The petitioner appeals. " * 500
    assert len(long_text) > 4 * details._LANG_PROBE_CHARS
    doc_id = _judgment(court=BOMBAY, chars=len(long_text), text=long_text)

    seen_at_triage: list[int] = []
    real_check = details._doc_appears_english

    def _measuring(doc):  # noqa: ANN001 - a result row at triage
        seen_at_triage.append(len(doc.document_text or ""))
        return real_check(doc)

    monkeypatch.setattr(details, "_doc_appears_english", _measuring)

    _details_pass()

    assert seen_at_triage == [details._LANG_PROBE_CHARS]
    assert extractions.ids == [doc_id]
    assert extractions.text_lengths[doc_id] == len(long_text)
    assert extractions.types == {AuthorityDocument}


def test_a_script_past_the_probed_head_is_still_treated_as_english(
    client: TestClient, extractions: _Extractions
) -> None:
    """Reading only the head must not change which judgments are chosen."""
    _ = client
    head = "x" * (details._LANG_PROBE_CHARS + 50)
    english_head = _judgment(court=BOMBAY, text=head + "राज्य")
    _judgment(court=BOMBAY, text="राज्य " + head)

    _details_pass()

    assert extractions.ids == [english_head]


# -- details: the money ceiling -------------------------------------------


def _recorded_call(
    *, at: datetime, model: str = "gpt-5-mini", provider: str = "openai",
    prompt_tokens: int = 1_000_000, completion_tokens: int = 100_000,
    purpose: str = "metadata_extract", company_id: str | None = None,
) -> None:
    """Write one ledger row. Corpus tools record their calls with no
    workspace; workspace features record theirs with the workspace's id."""
    with get_session_factory()() as session:
        session.add(
            ModelRun(
                company_id=company_id,
                purpose=purpose, provider=provider, model=model,
                prompt_tokens=prompt_tokens, completion_tokens=completion_tokens,
                latency_ms=1, status="ok", created_at=at,
            )
        )
        session.commit()


SINCE = datetime(2026, 12, 8, tzinfo=UTC)
# One recorded call on the smaller model: 1M tokens in at 0.25 and 0.1M out
# at 2.00 dollars a million.
CALL_USD = 0.25 + 0.20


def test_spend_counts_extraction_calls_from_the_start_time_only(client: TestClient) -> None:
    _ = client
    _recorded_call(at=SINCE - timedelta(seconds=1))
    _recorded_call(at=SINCE)
    _recorded_call(at=SINCE + timedelta(days=3))
    _recorded_call(at=SINCE + timedelta(days=3), purpose="recommendations")

    with get_session_factory()() as session:
        spent = details._spent_since_usd(session, SINCE)

    assert spent == pytest.approx(2 * CALL_USD)


def test_spend_refuses_a_model_it_cannot_price(client: TestClient) -> None:
    _ = client
    _recorded_call(at=SINCE, model="a-model-with-no-price")

    with get_session_factory()() as session, pytest.raises(SystemExit) as stopped:
        details._spent_since_usd(session, SINCE)

    assert "a-model-with-no-price" in str(stopped.value)


def test_spend_leaves_out_calls_a_workspace_made(client: TestClient) -> None:
    """Contract review and other workspace features record their calls
    under the same purpose, some through a provider the corpus pricing
    table does not know. They are neither this repair's spend nor a reason
    to stop it."""
    workspace = str(bootstrap_company(client)["company"]["id"])
    _recorded_call(at=SINCE)
    _recorded_call(at=SINCE, company_id=workspace)
    _recorded_call(at=SINCE, company_id=workspace, provider="mock", model="caseops-mock")

    with get_session_factory()() as session:
        spent = details._spent_since_usd(session, SINCE)

    assert spent == pytest.approx(CALL_USD)


def _run_details(**overrides) -> tuple[int, str]:
    arguments = {
        "stage": "structured",
        "limit": None,
        "dry_run": False,
        "budget_usd": 468.0,
        "force_tier": "standard",
        "year_range": (1900, 2026),
        "court_names": frozenset({BOMBAY}),
        "ceiling_since": SINCE,
    }
    arguments.update(overrides)
    printed = io.StringIO()
    with redirect_stdout(printed):
        code = details.run(**arguments)
    return code, printed.getvalue()


def test_a_reached_ceiling_stops_before_any_extraction(
    client: TestClient, extractions: _Extractions
) -> None:
    _ = client
    _judgment(court=BOMBAY)
    _recorded_call(at=SINCE)

    code, printed = _run_details(ceiling_usd=CALL_USD)

    assert code == details.EXIT_CEILING_REACHED == 3
    assert extractions.ids == []
    assert "stop_reason=ceiling_reached" in printed


def test_a_run_may_spend_only_what_the_ceiling_has_left(
    client: TestClient, extractions: _Extractions
) -> None:
    """Three judgments at one cent each, a cent and a half left under the
    ceiling: the run stops once the second has taken it past what is left."""
    _ = client
    for _index in range(3):
        _judgment(court=BOMBAY)
    _recorded_call(at=SINCE)

    code, printed = _run_details(ceiling_usd=CALL_USD + 0.015)

    assert code == 0
    assert len(extractions.ids) == 2
    assert "standard_done=2/3" in printed


@pytest.mark.parametrize("concurrency", [1, 3])
def test_failed_calls_reach_the_ceiling_through_the_ledger(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, concurrency: int
) -> None:
    """A call that fails is paid for and recorded, but adds nothing to the
    run's own total. Twenty-five judgments, every call failing, room for
    five calls: the run must stop on the ledger, not go on to the end."""
    _ = client
    for _index in range(25):
        _judgment(court=BOMBAY)
    calls: list[str] = []
    lock = threading.Lock()

    def _paid_then_failed(session, *, document, tier):  # noqa: ANN001
        with lock:
            calls.append(document.id)
        _recorded_call(at=SINCE + timedelta(hours=1))
        raise RuntimeError("the model answered with text that is not JSON")

    monkeypatch.setattr(details, "extract_and_persist_structured", _paid_then_failed)

    code, printed = _run_details(ceiling_usd=5 * CALL_USD, concurrency=concurrency)

    assert code == details.EXIT_CEILING_REACHED
    assert "stop_reason=ceiling_reached" in printed
    # The ledger is read before every tenth attempt.
    if concurrency == 1:
        assert len(calls) == 9
    assert len(calls) < 25


def test_a_ledger_that_cannot_be_read_stops_the_run_and_still_reports_it(
    client: TestClient, extractions: _Extractions, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Without the ledger the run cannot know what has been spent, so it
    stops. It must stop the ordinary way: the result line is what tells the
    repair script how many judgments the run completed."""
    _ = client
    for _index in range(25):
        _judgment(court=BOMBAY)
    reads = iter([0.0])

    def _lost_after_the_first_read(session, since):  # noqa: ANN001
        try:
            return next(reads)
        except StopIteration:
            raise RuntimeError("the connection to the database was lost") from None

    monkeypatch.setattr(details, "_spent_since_usd", _lost_after_the_first_read)

    code, printed = _run_details(ceiling_usd=590.0)

    assert code == 1
    assert len(extractions.ids) == 9
    assert "structured-pass: " in printed and "standard_done=9/25" in printed
    assert "stop_reason=ledger_unreadable" in printed


def test_a_run_that_uses_up_what_the_ceiling_had_left_says_so(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Successful calls end such a run on its own budget. Reported as an
    ordinary pause, it would send the operator to wait for the next day."""
    _ = client
    for _index in range(3):
        _judgment(court=BOMBAY)
    done: list[str] = []

    def _paid(session, *, document, tier):  # noqa: ANN001
        done.append(document.id)
        _recorded_call(at=SINCE + timedelta(hours=1))
        return StructuredExtractionSummary(
            document_id=document.id, chunks_annotated=0, provider="openai",
            model="gpt-5-mini", prompt_tokens=1_000_000, completion_tokens=100_000,
            cost_usd=CALL_USD, quality_score=0.9, quality_issues=(), tier=tier,
        )

    monkeypatch.setattr(details, "extract_and_persist_structured", _paid)

    code, printed = _run_details(ceiling_usd=2 * CALL_USD)

    assert len(done) == 2
    assert "standard_done=2/3" in printed
    assert code == details.EXIT_CEILING_REACHED
    assert "stop_reason=ceiling_reached" in printed


def test_counting_candidates_is_allowed_at_the_ceiling(
    client: TestClient, extractions: _Extractions
) -> None:
    _ = client
    _judgment(court=BOMBAY)
    _recorded_call(at=SINCE)

    code, printed = _run_details(ceiling_usd=CALL_USD, triage_only=True)

    assert code == 0
    assert extractions.ids == []
    assert "standard_candidates=1" in printed


def _parsed(monkeypatch: pytest.MonkeyPatch, module, argv: list[str]) -> dict:  # noqa: ANN001
    captured: dict = {}

    def _spy(*args, **kwargs):  # noqa: ANN002, ANN003
        captured.update(kwargs)
        return 0

    monkeypatch.setattr(module, "run", _spy)
    assert module.main(argv) == 0
    return captured


def test_details_command_line_carries_court_length_and_ceiling(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured = _parsed(monkeypatch, details, [
        "--stage", "structured", "--court-name", BOMBAY, "--court-name", DELHI,
        "--min-chars", "3000", "--ceiling-usd", "590",
        "--ceiling-since", "2026-12-08T05:30:00+05:30",
    ])

    assert captured["court_names"] == frozenset({BOMBAY, DELHI})
    assert captured["min_chars"] == 3000
    assert captured["ceiling_usd"] == 590.0
    assert captured["ceiling_since"] == SINCE
    assert captured["ceiling_since"].utcoffset() == timedelta(0)


@pytest.mark.parametrize(
    ("argv", "reason"),
    [
        (["--ceiling-usd", "590"], "--ceiling-usd and --ceiling-since go together"),
        (
            ["--ceiling-since", "2026-12-08T00:00:00+00:00"],
            "--ceiling-usd and --ceiling-since go together",
        ),
        (
            ["--ceiling-usd", "590", "--ceiling-since", "2026-12-08T00:00:00"],
            "--ceiling-since needs an offset",
        ),
    ],
)
def test_details_command_line_refuses_half_a_ceiling(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    argv: list[str],
    reason: str,
) -> None:
    monkeypatch.setattr(details, "run", lambda **_kwargs: pytest.fail("must not run"))

    with pytest.raises(SystemExit) as refused:
        details.main(["--stage", "structured", *argv])

    assert refused.value.code == 2
    # The refusal is this rule's, not the parser's for an option it does not know.
    assert reason in capsys.readouterr().err


def test_details_command_line_without_the_new_options_is_unchanged(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured = _parsed(monkeypatch, details, ["--stage", "structured"])

    assert captured["court_names"] is None
    assert captured["min_chars"] is None
    assert captured["ceiling_usd"] is None
    assert captured["ceiling_since"] is None


# -- title chunks: one court, no judgment text ----------------------------


def _title_chunk(document_id: str, content: str) -> str:
    chunk_id = f"chunk-{uuid.uuid4().hex[:12]}"
    with get_session_factory()() as session:
        session.add(
            AuthorityDocumentChunk(
                id=chunk_id,
                authority_document_id=document_id,
                chunk_index=0,
                chunk_role="metadata",
                content=content,
                embedding_model="old-model",
                embedding_dimensions=4,
                embedding_json="[1,0,0,0]",
            )
        )
        session.commit()
    return chunk_id


def _title_chunks(document_id: str) -> list[tuple[str, str]]:
    with get_session_factory()() as session:
        return [
            (row.id, row.content)
            for row in session.scalars(
                select(AuthorityDocumentChunk)
                .where(AuthorityDocumentChunk.authority_document_id == document_id)
                .where(AuthorityDocumentChunk.chunk_role == "metadata")
            )
        ]


def test_title_refresh_for_a_court_leaves_every_other_court_alone(
    client: TestClient,
) -> None:
    _ = client
    named = _judgment(court=MADRAS, title="Arun Kumar v. State of Tamil Nadu")
    placeholder = _judgment(court=MADRAS, title="HCMA010012342015")
    other_court = _judgment(court=DELHI, title="Meera Shah v. Union of India")
    _title_chunk(named, "HCMA010099992015")
    _title_chunk(placeholder, "HCMA010012342015")
    kept_chunk = _title_chunk(other_court, "A header built before this run")

    with get_session_factory()() as session:
        summary = titles._run(
            session,
            embedder=MockProvider(dimensions=64),
            limit=None,
            batch_size=8,
            refresh=True,
            court_names=frozenset({MADRAS}),
        )

    assert summary.scanned == 2
    assert summary.inserted == 1
    rebuilt = _title_chunks(named)
    assert len(rebuilt) == 1
    assert rebuilt[0][1].startswith("Arun Kumar v. State of Tamil Nadu")
    # A title that is not a case name gets no chunk: the stale one is removed.
    assert _title_chunks(placeholder) == []
    assert _title_chunks(other_court) == [(kept_chunk, "A header built before this run")]


def test_title_refresh_does_not_load_the_judgment_text(client: TestClient) -> None:
    _ = client
    _judgment(court=MADRAS, title="Arun Kumar v. State of Tamil Nadu")
    _judgment(court=DELHI, title="Meera Shah v. Union of India")

    with get_session_factory()() as session:
        docs = titles._docs_needing_header(
            session, refresh=True, court_names=frozenset({MADRAS})
        )
        assert [doc.court_name for doc in docs] == [MADRAS]
        assert titles._build_header_from_row(docs[0]).startswith("Arun Kumar")
        with pytest.raises(InvalidRequestError):
            _ = docs[0].document_text


class _FlakyEmbedder:
    """Fails the first ``failures`` calls, then embeds like the mock."""

    name = "mock"

    def __init__(self, failures: int, error: Exception) -> None:
        self._real = MockProvider(dimensions=64)
        self._left = failures
        self._error = error
        self.calls = 0

    def embed(self, texts):  # noqa: ANN001, ANN201 - embedding provider signature
        self.calls += 1
        if self._left > 0:
            self._left -= 1
            raise self._error
        return self._real.embed(texts)


def _refresh_madras(
    embedder: _FlakyEmbedder, *, embed_retries: int, batch_size: int = 8
) -> titles._Summary:
    with get_session_factory()() as session:
        return titles._run(
            session, embedder=embedder, limit=None, batch_size=batch_size, refresh=True,
            court_names=frozenset({MADRAS}), embed_retries=embed_retries,
        )


def test_a_failed_embedding_batch_is_tried_again_when_asked(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A court's rebuild is thousands of calls and the provider client does
    not retry. One transient error must not fail the court."""
    _ = client
    monkeypatch.setattr(titles.time, "sleep", lambda _seconds: None)
    named = _judgment(court=MADRAS, title="Arun Kumar v. State of Tamil Nadu")

    unretried = _FlakyEmbedder(1, RuntimeError("503 from the provider"))
    summary = _refresh_madras(unretried, embed_retries=0)
    assert (summary.inserted, summary.errors, unretried.calls) == (0, 1, 1)
    assert _title_chunks(named) == []

    retried = _FlakyEmbedder(2, RuntimeError("503 from the provider"))
    summary = _refresh_madras(retried, embed_retries=3)
    assert (summary.inserted, summary.errors, retried.calls) == (1, 0, 3)
    assert len(_title_chunks(named)) == 1


def test_a_money_stop_is_not_tried_again(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    _ = client
    monkeypatch.setattr(titles.time, "sleep", lambda _seconds: None)
    _judgment(court=MADRAS, title="Arun Kumar v. State of Tamil Nadu")
    denied = _FlakyEmbedder(5, EmbeddingMoneyBudgetError("the month's allowance is used"))

    summary = _refresh_madras(denied, embed_retries=3)

    assert denied.calls == 1
    assert summary.stop_reason == "ai_money_budget_denied"
    assert summary.inserted == 0


def test_the_days_embedding_cap_is_not_tried_again(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The cap holds until the next day. Retried, every remaining batch of
    a court would sleep through its retries before the run gave up."""
    _ = client
    slept: list[float] = []
    monkeypatch.setattr(titles.time, "sleep", slept.append)
    for index in range(3):
        _judgment(court=MADRAS, title=f"Arun Kumar {index} v. State of Tamil Nadu")
    capped = _FlakyEmbedder(99, VoyageDailyCapExceeded("today's embedding cap is reached"))

    summary = _refresh_madras(capped, embed_retries=3, batch_size=1)

    assert (capped.calls, slept) == (3, [])
    assert (summary.inserted, summary.errors) == (0, 3)


def test_a_failure_that_outlasts_its_retries_is_not_retried_for_every_later_batch(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A bad key fails every batch. The first batch is tried four times;
    the batches after it are not each made to wait as well."""
    _ = client
    monkeypatch.setattr(titles.time, "sleep", lambda _seconds: None)
    for index in range(3):
        _judgment(court=MADRAS, title=f"Arun Kumar {index} v. State of Tamil Nadu")
    broken = _FlakyEmbedder(99, RuntimeError("401 from the provider"))

    summary = _refresh_madras(broken, embed_retries=3, batch_size=1)

    assert broken.calls == 4 + 1 + 1
    assert (summary.inserted, summary.errors) == (0, 3)


def test_the_database_budgets_the_repair_script_sets_are_settings_the_app_reads(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """``scripts/vm/run_repair_hc.sh`` exports these two names. A renamed
    setting would leave the run on the service's 60 seconds."""
    monkeypatch.setenv("CASEOPS_DB_IDLE_TRANSACTION_TIMEOUT_MS", "900000")
    monkeypatch.setenv("CASEOPS_DB_STATEMENT_TIMEOUT_MS", "600000")

    settings = Settings()

    assert settings.db_idle_transaction_timeout_ms == 900_000
    assert settings.db_statement_timeout_ms == 600_000


def test_title_command_line_carries_the_court(monkeypatch: pytest.MonkeyPatch) -> None:
    captured: dict = {}

    def _spy(session, **kwargs):  # noqa: ANN001, ANN003
        captured.update(kwargs)
        return titles._Summary()

    monkeypatch.setattr(titles, "_run", _spy)
    monkeypatch.setattr(titles, "build_provider", lambda: MockProvider(dimensions=64))

    with redirect_stdout(io.StringIO()):
        assert titles.main(["--refresh", "--court-name", MADRAS]) == 0

    assert captured["court_names"] == frozenset({MADRAS})
    assert captured["refresh"] is True


# -- probe: one court's rating --------------------------------------------


def test_probe_samples_only_the_named_court(client: TestClient) -> None:
    _ = client
    bombay = {
        _judgment(
            court=BOMBAY, structured_version=1,
            title=f"Asha Traders {index} v. State of Maharashtra",
        )
        for index in range(4)
    }
    for index in range(4):
        _judgment(
            court=DELHI, structured_version=1,
            title=f"Meera Shah {index} v. Union of India",
        )

    with get_session_factory()() as session:
        scoped, _skipped = probe._sample_probes(
            session, sample_size=10, seed=42, court_names=frozenset({BOMBAY})
        )
        everything, _skipped = probe._sample_probes(session, sample_size=10, seed=42)

    assert {item.document_id for item in scoped} == bombay
    assert len(everything) == 8


def test_probe_command_line_carries_the_court(monkeypatch: pytest.MonkeyPatch) -> None:
    captured = _parsed(
        monkeypatch, probe, ["--tenant", "any-firm", "--court-name", BOMBAY]
    )

    assert captured["court_names"] == frozenset({BOMBAY})
