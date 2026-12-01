# Disposable native run claims and retained failures

J20/M22, US-MOB-01 through US-MOB-08 remain **Partially implemented**.
Release verdict: **NO-GO**. Bug verdict: **Inconclusive** pending complete
replacement native acceptance. No signed store artifact, submission or
publication is claimed.

## Actual 9d395b33 attempt

Both actual QA builds passed: Android ARM64 APK (196.63 seconds) and iOS
Simulator app (317.34 seconds). Neither is a store distribution artifact.
The Android Queue/Privacy attempt executed both calls and both setup/teardown
pairs. Both calls failed; zero complete cases are credited. Queue failed with
`QP_EXACT_NATIVE_PAGE_IDENTITIES` before changing its anchor. Privacy displayed
the unconfirmed state, but its one native POST returned502 at the QA gateway
before a backend POST or a positive control receipt. Postflight failed with
`GATEWAY_EVIDENCE_OVERFLOW`; this is not an accepted ledger. The run finished
before registration expiry. No deadline or lease increase is justified.

Evidence outside Git, under `native-release-20261111-ZzEIol4V/`:

- `qp-9d-android-01/queue-operator-claim-61e8c79d9caea0189868f100/qp-native-reports/2026-11-12T09-11-01-356Z-android-qp-35dd6923/`:
  original events and summary, including all six phases and failed postflight.
- `qp9d-readonly-diagnostic-01/`: a refused diagnostic preflight; a marked
  identity read advanced the observed ledger. No driver session was created.
- `qp9d-readonly-diagnostic-02/`: preserved failed gateway status before/after,
  signed-in native filter observations, exact visible row checks, acknowledged
  logout and deleted session. The focused filter sequence passed on the
  unchanged9d build. It is diagnostic evidence, with zero native suite credit;
  it does not erase or explain the earlier full Queue failure.
- `qp9d-claim-regression-01/original-red.log` and
  `shared-factory-original-red.log`: failing regressions before implementation.

## Reproduced claim collision and candidate

The public gateway journal's native Privacy POST is sequence95/status502.
The old exclusive filename for `native:privacy-one-post` was already present
with creation/modification time05:55:43 UTC, before this09:15 native attempt.
The constructor regression reproduces `FileExistsError` with an unchanged
retained earlier claim. The original gateway did not retain its exception, so
the original exception itself is inferred from the reproduced path, not a
captured stack trace. The old observer then refused the unadmitted POST and
marked the ledger incomplete. No privacy mutation is replayed to diagnose it.

The candidate binds exclusive attempt filenames to the registered run plus
operation identity. Reconstructing a manager in that same run still refuses
the attempt. A different disposable run can execute its own attempt without
deleting or overwriting old claims. Owner recipe labels have the same collision
in adjacent profiles, so V1, Queue/Privacy and client-extension constructors
share the canonical writer. Claims use private exclusive files, bounded writes,
file/directory fsync and no cleanup after uncertain persistence. All four
executable pinned-base digest contracts are updated together.

Opt-in Queue viewport diagnostics record already-read row ranks and digests,
plus existing segment observations. They add no native reads, retries or
promises. Enable only with `CASEOPS_QA_NATIVE_QUEUE_DIAGNOSTICS=1` in the local
QA harness. Exact row order, overlap, complete membership, hidden unauthorized
rows, footer controls and all original budgets remain unchanged. The earlier
Queue failure remains unexplained until a complete replacement run supplies
the missing observations.

## Verification and open acceptance

Focused candidate modules pass43 base Python cases,29 Queue/Privacy Python
cases,21 client-extension Python cases and50 Queue/Privacy Node cases. The
complete frozen source gate, fresh source-bound Android/iOS binaries, complete
Queue/Privacy replacement, V1 and client-extension suites remain required.
Historical a82ded25 Core23/Files17 acceptance is kept separate. Distribution
signing, current CI completion, reviewer readiness and store submission remain
open. This document does not authorize credit for skipped or unexecuted cases.

The first complete frozen source run,7ae05efc, is retained at
`frozen-source-7ae05efc/`. Mobile units, TypeScript and all17 Python modules
passed. Six route-descriptor harness cases refused the old reviewed gateway
digest after its pinned base changed. Review confirmed that the gateway's only
change is its exact base-module digest. The separate reviewed gateway digest
in `prepare-gateway-routes.mjs` is updated to those actual bytes; runtime source
matching, immutable evidence, exact routes and64/65-event guards stay required.
The complete replacement source inventory must pass before another native build.

## November 30 — complete local tooling replacement

J20/M22, US-MOB-01 through US-MOB-08: **Partially fixed**. The local process
observer repair is verified; app and store acceptance remain **NO-GO**.

The earlier attempts remain retained. The first rejected an owned Bash
working-directory change; a later serial attempt rejected an executable and
argument change. The latter captured the changed fields and argument digests,
but not the resulting executable path. A separate native regression now proves
the relevant lifecycle: an admitted Bash process executes the pinned Node
24.22.3 binary without changing PID, creation time, UID or process group. The
old six-field predicate rejects that transition; the corrected four kernel
identity fields accept it. Exact initial command, working directory, parent,
UID and group admission, kernel before/after identity checks and subsequent
ancestry checks remain unchanged. Genuine identity changes still refuse.

All 37 existing Python test identities remain, with one additional real Mac
exec regression. Both real Mac regressions finish naturally with complete
cleanup and no signals. The six affected source files retain their complete
digest chain, including the actual canonical iOS shell renderer.

On source base `496ca9342dc9ec0a1c00c334cbf6135c22b39906` plus the explicitly
captured candidate changes, the complete replacement `actual-05` passes:

- Python: 38 passed, zero failures, errors or skips. The verified module bytes
  reach the interpreter through stdin and run in the real main-module scope.
- Node: all 45 requested modules and five transitive files execute 1,985
  distinct cases: 1,982 passed, three declared Windows-only checks skipped,
  zero failures, cancellations or todos. Every identity and per-file count
  matches the complete retained inventory.
- The local run uses per-file concurrency one with normal process isolation.
  The committed CI command and its default concurrency remain unchanged.
- Complete canonical source, all three installed JavaScript dependency graphs,
  qualified runtime and held descriptors reconcile before completion. The
  controller is reaped after exiting zero; no owned processes remain,
  with no cleanup signals or separate errors.
- Original 1,200-second body and one 30-second cleanup, 8 GiB read limit,
  2,000,000 observations and 500,000 entries remain. Actual usage is
  2,703,201,886 bytes, 1,143,342 observations and 131,192 entries.

Evidence under `native-release-20261111-ZzEIol4V/`:

- `appium-sharp-native-repair-20261130-01/evidence/private496-native-harness45-actual-05/proof.json`,
  SHA-256 `a45c0c0ef8b524d492a468f438c681a9c1b1bbcf05dcfd19e8391acb1c7ae49e`.
- `appium-sharp-native-repair-20261130-01/evidence/process-owner-exec-lifetime-source-01/source-packet-01.json`,
  SHA-256 `5e77369f9a5644cb119dd1ee48a505cc1374ceed640bbac3e91e7fdd170bd175`.
- `release-review-20261129-01/root-process-owner-exec-native38-acceptance-01.json`,
  SHA-256 `3fdcacd818b4f757eeec9ba530af9022c5ba4534195e01f7ee53f39835fbacb3`.

These are tooling results. Neither platform has a qualified final-source
83-case app run. The maintained Android SDK registry remains disabled; actual
SDK generation and the complete Gradle view inventory are pending. No fresh
release APK/AAB, iOS distribution archive, signing, submission or store update
is established by this replacement. Fresh CI on the pushed candidate and
source-bound app builds, backend, browser and device evidence remain required.

## December 1 — supervisor startup and cleanup replacement gates

J20/M22, US-MOB-01 through US-MOB-08 remain **Partially fixed**. These are
local tooling results; app and store acceptance remain **NO-GO**.

The a5f1a0b3 CI analyses completed, but the separate CodeQL verdict reported
16 source findings: five null supervisor accesses, one unused assignment,
eight cleanup catches and two mixed-return test helpers. The candidate validates
and freezes the supervisor role before input access, preserves source-owned
flags, the original receiver and startup promise, and keeps the disabled SDK
registry disabled. Scoped cleanup now attempts every owned close and retains
the exact original body/control exception, including falsy exceptions. CLI
status handling and public type-only diagnostics retain the original limits.

Complete replacement actual-07 passes on source base 496ca934 plus the captured
candidate changes:

- Python: all 40 exact cases passed, zero failures, errors or skips, including
  both real Mac process-lifetime regressions.
- Node: all 45 requested modules and five transitive files executed 1,987
  exact cases: 1,984 passed, the same three declared Windows-only checks
  skipped, zero failures, cancellations or todos. Every identity and per-file
  count reconciled against the complete expected inventory.
- Complete canonical source, all three physical JavaScript dependency graphs,
  qualified Python runtime, cache and held descriptors reconciled globally
  after their final namespace walks. The controller and owned process group
  finished naturally and were reaped, without signals or separate errors.
- Original 1,200-second body, one 30-second cleanup, 8 GiB reads, 2,000,000
  observations, 500,000 entries and the existing convergence bound remain.
  Actual usage: 2,703,811,160 bytes, 1,143,332 observations, 131,192 entries.

The complete fixture replacement also passes all 144 cases across 14 classes,
with zero failures, errors or skips, all three Node children, two real local
TLS transfers and all 230 final import-origin rehashes. Two actual filesystem
controls prove that a nested insertion and a leaf mutation after the cache
walk are rejected by the final global metadata sweep. Original body/cleanup,
byte, entry and observation limits remain; the child used 4,990 of 5,000
entries and the parent used 9,953 of 10,000 entries after terminal publication.

Earlier failures remain separate. The first 144-case attempt had four failed
subtests under one newly added parent method; 143 other parent methods had no
failure. Its injection targeted a read instead of the first final metadata
check. Only that injection ordinal and expected check count changed, retaining
every exception-identity, close, byte-equality and negative assertion. The
earlier timestamp-mapping setup refusal and the stale launch-grant refusal
ran zero test cases; exact integer metadata and current owner references are
now reconciled without relabeling those failed attempts.

Thirteen separate SDK public controls pass with full source/FD/process closure.
They qualify only their exact methods and explicitly declared public doubles;
they do not establish whole SDK generation, private runtime consumption,
Java/Gradle acceptance or app-native execution. Their original failed setup
is retained. Its raw owner-final refusal count is 20; earlier 18/22 summaries
were incorrect, with no owner-close errors.

Evidence under native-release-20261111-ZzEIol4V/:

- appium-sharp-native-repair-20261130-01/evidence/private496-native-harness45-actual-07/proof.json,
  SHA-256 efad63a524c8faa6de92184b228ba7b03bdedd335845ddd3318a2a4765570919.
- release-review-20261129-01/root-private496-full-tooling-actual07-acceptance-01.json,
  SHA-256 2db79412c97b614ee874919f16f585e998ac5730b756f7f85911dc9f66d9d051.
- final-ios-native-preparation-20261130-01/actual-first-full144-02/proof.json,
  SHA-256 a8b4f55def5daca2688ce10c5a9a13f970642a95e1497e3a11008058397a192f.
- release-review-20261129-01/root-full144-actual02-acceptance-01.json,
  SHA-256 aa59c0cf3cc1d347fdaec6c1fad5c53d2d8f5e47cf02ffaeaa6d2cfc2533bd7d.
- release-review-20261129-01/root-sdk-public13-actual02-acceptance-01.json,
  SHA-256 99241df294885440ab03feac734fe8ef205a9d2a7f46285a6d97610ab32764e7.

These two append-only ledger updates follow the measured code gate. Fresh CI
must validate the pushed candidate and its separate CodeQL alert verdict. The
actual maintained SDK and 57 Gradle views, final-source Android/iOS binaries
and 83-case suites, signing and store submissions remain required. Neither
platform has a qualified final-source 83-case app run; no new store update
is established by these tooling results.

## December 1 — explicit CodeQL guards and complete tooling replay

**PARTIAL FIX; app release remains NO-GO.** The separate CodeQL verdict on
acc1fe8d reported seven findings: three null-property accesses in supervisor
startup, one unreachable cancellation return, two cancellation assignments
and one nested cleanup callback return lexically inside a finally block.
The follow-up adds an explicit nullish AssertionError with the same payload,
uses each cancellation decision immediately while retaining final-ACK skip,
removes only the unreachable return, and moves the identical cleanup callback
before the try/finally. Startup getters are still read once with their original
receiver; primary/control exceptions and every cleanup attempt are preserved.

Replacement verification for the five frozen tooling files passed: focused
30 Node and 40 Python cases; the complete 144-case fixture module; then the
complete tooling gate with mandatory Python 40 followed by all 45 requested
Node modules and five transitive files. Its 1,987 exact Node identities contain
1,984 passes and the same three declared Windows-only skips, with zero failures,
cancellations or todos. All three physical dependency graphs, source/runtime,
cache, descriptor and process finals passed under unchanged limits. CI keeps
its original command, concurrency and timeout. Earlier failed runs remain.

Immutable evidence under native-release-20261111-ZzEIol4V/:

- appium-sharp-native-repair-20261130-01/evidence/B-codeql-native-harness45-component-actual-01/proof.json,
  SHA-256 563e1e2593903f22f446c5950b5955ed6a2b903884979546054520d8579c461b.
- release-review-20261129-01/root-B-codeql-complete-tooling-gate-actual-acceptance-01.json,
  SHA-256 223738d63183eb259c5ed706c45c56c54c3782a3882a1b561fc6e58a08ebfa5a.
- final-ios-native-preparation-20261130-01/B-codeql-full144-actual-01/proof.json,
  SHA-256 7320eccfa137735d21821c55cff50e977b4b0d91f4066ae56dbf14e568c4202b.
- release-review-20261129-01/root-B-codeql-complete144-actual-acceptance-01.json,
  SHA-256 e10559c29190aeb22e93fa3d512b5058a5031e74ce7db9cb0e6f038c85d91bba.

These two evidence-ledger appends follow the measured code gate. Fresh CI and
all three CodeQL analyses plus their separate alert verdict remain required on
the pushed follow-up; local tests do not establish a clean scanner verdict.
The Android generation registry remains empty. Actual SDK assembly attempt12
failed before distribution seals; its compile/fixture components do not qualify
the SDK or any app. iOS source acquisition attempt1 stopped before worker/Git
creation on a schema mismatch; its failed accounting evidence is retained.
Final-source Android/iOS binaries and full 83-case suites, physical hardware
checks, signing and store submission remain open. No new APK, AAB, archive or
store update is established here. Apple membership purchase awaits Support
case103029233878; no account-country cause has been verified.

## December 1 — single nullish predicate follow-up (E)

E is prepared atop D e6fa8a22 without a latest-main parity claim. Only `android-maintained-sdk.mjs` changes its null/undefined double predicate to `role == null`; its existing 30-case test adds a throwing Symbol.toPrimitive getter and asserts zero coercion. The original throw payload, object guard, getter counts, flags, receiver and promise remain unchanged. Focused30 passes 30/30 with zero failures/cancellations/skips/todos under original 1200+one30, with complete source/runtime/FD finals and natural group cleanup (proof fe16b233; root acceptance 83c16a87). D's prior full45/40/144 gates remain evidence only for their exact source. D's successful analyses/verdict still contain one retained note; fresh E CI/zero-alert acceptance is unverified. These two ledger appends follow the measured focused run. Native acceptance is Android 0/83 and iOS 0/83; no new APK/AAB/archive, signing or store submission is established. **NO-GO** remains.

## December 1 — null-safe capture follow-up (F)

F is prepared atop E 3e535d42 without a latest-main parity claim. Only SDK supervisor source changes: its original assertion remains, the explicit two-line null-if/throw is removed, and three member captures use optional access. The existing 30-test file is byte-unchanged. All 30 cases pass with zero failures/cancellations/skips/todos, and actual reporter identities/positions are byte-equal to E (proof 9dbba1b7; root acceptance 5b44715f). Source/runtime and descriptor finals passed; the supervisor exited zero and the owned group was naturally reaped with no remaining processes or signals, under original 1200+one30. This focused scope reads no installed-JS graph and transfers no new graph/native acceptance. D's full45/40/144 evidence retains its original scope; E's one note remains. These two ledger appends follow the measured F run; fresh F CI and all three analyses plus a separate zero-alert verdict are unverified. Android and iOS remain 0/83 each; no new APK/AAB/archive, signing or store submission is established. **NO-GO** remains.
