# Core ledger rotation with a governed V1 fixture

The canonical `begin-core-ledger` action changed only the gateway epoch. An
explicit V1 fixture requires its governed epoch to equal that gateway epoch,
so `compose()` rejected the reset after the active configuration had already
been overwritten. Both Android and iOS coordinator regressions reproduced that
exact assertion through `main()`; ordinary fixtures kept working.

The action now creates one fresh V1 epoch and assigns it to both fields. It
retains the prior traffic ledger and preserves the original disposable company,
expiry, source SHA and API rollout environment. It validates the complete
candidate before replacing the active configuration. Ordinary fixtures keep
their existing Core epoch format. A repeated or malformed epoch is rejected.

Verification on 2026-11-29:

- Seven new coordinator test methods cover both platforms, ordinary fixtures,
  expiry, incomplete or mismatched profiles, dirty or mismatched image sources,
  reused epochs and invalid generated epochs.
- All 133 methods in `scripts/mobile/local-fixture.test.py` passed using the
  existing Python 3.13.17 API environment. No dependency installation was run.
- Original governed failures and two incomplete test-environment attempts were
  retained separately. The first full attempt had four missing-`cryptography`
  errors; it was not counted as passing.
- Full passing log SHA-256:
  `5d5deb3bcbff39a811bd9d6729974c0bbfe52f2a3cf9574b4a332eb91a97ca43`.

Verdict: **Inconclusive for native acceptance**. These are coordinator and
gateway unit tests, with Docker execution mocked in the new coordinator cases.
The real Docker ledger rotation, fresh immutable isolation receipt and complete
Android/iOS native suites remain required. No native case or store submission
is qualified by this change.
