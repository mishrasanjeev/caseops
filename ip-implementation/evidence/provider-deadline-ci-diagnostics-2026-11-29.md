# Provider deadline CI diagnostics — November 29, 2026

Verdict: **Inconclusive** for the original CI failure. This change adds failure
evidence; it does not claim a provider, native app, or release fix.

The existing eCourts search/tracking workflows map to J03/J08/M02/M08 and
IPLF-056B in `docs/PRD_COVERAGE_MOD_TS_2026-04-20.md`. The bounded provider
transport remains in `case_tracking_providers.py`. No production behavior,
credentials, provider budget, retry policy, or product requirement changes.

## Retained failure

PR #691 head `90f1f0a0bbe8094bbe4df8359a51e1dfdff5d91a` was tested as merge
`d92ac9bbf2072eed764fd7098de3a17a0a0e17c7`. GitHub Actions run
46281163259, API shard 10 job 141403421670, ended with 1596 passes, 607 skips,
and one failure after 1812.79 seconds. The headers parameter of
`test_real_loopback_transport_cancels_stalled_response_without_starvation`
failed at the two-second TCP-entry assertion, before its later cancellation,
transport-closure and starvation assertions. The fixture's setup health read
had passed. The complete first-party log was not truncated.

The old failure did not retain the submitted future's exception. Consequently,
it cannot distinguish a worker/client failure before TCP from delayed fixture
entry. A cold AnyIO import is only a hypothesis: a local passive observation
found both backend modules already loaded and very short backend initialization.
Neither that observation nor a passing local replay establishes the CI cause.

Retained local evidence root:
`~/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/release-review-20261129-01/ci691-shard10-failure-01/`.
`firstparty-job-diagnostics.json` SHA-256:
`9825a1d97f75a71b224868a5cf2f6f294497ef4fc744270eeb828271c03cb812`.

## Diagnostic boundary

The original `assert entered.wait(2)` remains unchanged. On its failure, a bare
raise preserves that assertion after attaching diagnostics to the existing
JUnit property and pytest report-section mechanisms. CI already uploads the
JUnit XML and result journal; no artifact glob changes are needed.

At most 64 events retain fixed stage names, elapsed microseconds, test/worker
thread classification, presence of an event loop and backend-module-loaded
booleans. Stages distinguish provider invocation, client construction,
transport dispatch, backend dispatch and server entry. Dispatch observers
return the original coroutine without an asynchronous wrapper. A completed
future contributes only allowlisted exception types and response classes,
including its cause chain; an incomplete future is never awaited. Routes,
arguments, credentials, exception messages and bodies are excluded. Optional
diagnostic-sink errors cannot replace the original assertion.

The provider budget remains 250 ms; TCP entry, completion and responsiveness
bounds remain two seconds. Existing one-request, closure, cancellation and
health assertions remain. Both actual HTTP client constructors carry the
no-paid-provider marker, and the real loopback server checks received markers.
No warmup, extra retry, deadline relaxation or production-code change is made.

## Verification and limits

- Unchanged local baseline: all 12 original cases passed, 2.07 seconds.
- Separate passive observation: both real-loopback cases passed, 1.79 seconds.
- Changed complete module plus six diagnostic controls: 18 passed, zero
  failures or skips, 5.20 seconds under coverage; changed-source Ruff passed.
- The negative control launches the actual headers fixture in a child pytest
  process with an immediate pre-TCP client failure. It requires one expected
  failing child case, the original TCP-entry assertion, retained
  `RuntimeError` → `ReadTimeout` types, no transport dispatch, the unchanged
  budget values, and no private sentinel in JUnit or captured failure output.
- Other controls prove exact coroutine/exception identity, nonblocking
  incomplete/cancelled futures, bounded field allowlists and sink-failure
  preservation. The original client-context-entry deadline case still passes.

The full changed result journal SHA-256 is
`3efaf7f769c6b6604ab1536de1be9cdbaad40cdf3bd38831d073720f6c450ab7`;
JUnit SHA-256 is
`6ad635d6c61d7320d7f09c5597020ce42ced726d59e5d861657dc9204c5476ea`.

Local Python 3.13.17 on macOS arm64 differs from CI Python 3.13.18 on Linux
x64. Installed httpx 0.28.1, httpcore 1.0.9, anyio 4.14.2, pytest 9.0.3,
coverage 7.13.5 and SQLAlchemy 2.0.49 match the failed CI job. No dependency
installation was performed. The original CI failure remains retained and
unresolved until an instrumented exact CI result supplies stronger evidence.
