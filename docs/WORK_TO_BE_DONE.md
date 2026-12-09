## December3 - IP workspace included in every plan (J14/M14, J08/M08, J19/M21)

**Partially implemented: deployed in `9c99f650a` (#716, #722) on 2026-12-04
and passed exact-release production verification `47254814597`; the items
under Remaining are still open.**
Owner decision 2026-12-03 supersedes the November 22 paid add-on. Every company
holds every IP entitlement key whatever its plan or subscription status
(`ip_capability_catalog.included_ip_entitlements`). Capability, tenant setup,
record access and audit are unchanged. Workspace
Assistant private retrieval keeps its explicit billing `ip_workspace` grant.
`addon_ip_workspace` is no longer listed or sold, and an active one can still be
ended. Public pricing, in-app billing and marketing copy follow.

Second owner decision the same day: every IP and trade mark feature is on by
default. The `ip_*_enabled` settings default true; production sets no override.
Each flag stays a platform kill switch, and tenants still opt in through their
own workspace setup. Registry sync reports `provider_not_configured` because
the only registry adapter (`ipindia-registry`) is blocked pending a provider
contract.

Owner decision 2026-12-04: deadline and notification automation are available
in every enabled IP workspace, with no separate per-workspace switch. Registry
sync stays a per-workspace choice. Status: landed in code, not yet deployed.

Owner decision 2026-12-04: registry sync from the IP India Trade Marks Journal
(`ipindia-tm-journal`, `services/ip_registry_journal_sync.py`). It supersedes
"ships Waiting on a provider" below for trade marks: readiness no longer adds
`provider_not_configured`, and a workspace admin can switch registry sync on.
Status: Partially implemented. Landed in code with native tests; not deployed;
no production pass has run. Coverage is publication facts only, never register
status. Missing: patents and designs journals; an index on
`ip_public_journal_entries.application_number`; a production readback of one
candidate, confirmation and snapshot.

Owner decision 2026-12-04: public Patent and Design Journal archive
(`services/ip_patent_journal_archive.py`, parser
`services/ip_india_patent_journal_parser.py`, table
`ip_public_journal_notices`, migration `20261204_0001`). Status: Partially
implemented. Landed in code with native SQLite tests; the PostgreSQL migration
tests were skipped locally; not deployed; no production pass has run. The
parser was checked against journal 48/2026 (2,381 publications, 2,275
examination reports, 898 grants, 945 designs). Journal search over both
stores is landed in code (`services/ip_journal_search.py`,
`/app/ip/journal-search`); its PostgreSQL trigram indexes have not been
exercised on PostgreSQL locally, and no browser or production run has been
made. Read-only matching of stored notices to the workspace's patent
applications and design records is landed in code
(`services/ip_journal_matches.py`, `GET /api/ip/journal-matches`). Missing:
acknowledgement tracking and notification of a new match; a panel on the
record's own page; retention of the raw files; a
PostgreSQL test of the search predicates and index use; the `20261204_0001`
migration must be re-chained after `20261203_0040` lands.

Owner decisions (2026-12-03):
- notification automation is in-app only, and the product-wide external email
  switch stays untouched;
- registry sync ships "Waiting on a provider" until the owner arranges an
  approved IP India provider contract and licence;
- filing operations turn on behind a filing-transaction screen.

That screen is the IP docket's filing record (IPLF-039I, UJ-32), merged in
#722, and filing operations default on with it. Mobile shows the phase in
words and points pre-filing records to the web.

Remaining:
- a production readiness readback by a signed-in member of a tenant that
  never held the add-on (production verification exercises the IP surfaces
  through the dedicated QA tenants);
- the owner ends any add-on item still active in production;
- the IP India registry adapter, after the provider contract and licence;
- a decision on gating "create as Filed" and Filed imports, which onboarding
  an existing portfolio uses today.

## November24 — issue #513 public lead reconciliation (J19/M21/US-063, J14/M14)

**Partially implemented.** Durable admission, idempotent replay, rate limits,
worker-owned retry and manager readback are implemented and natively tested on
SQLite and PostgreSQL. Undelivered owner alerts are now logged by reference
and fixed code without contact data. Remaining: browser proof of a failed
alert, complete release/deployed acceptance, and owner decisions on sender
approval, 90-day expiry, consent/privacy review, any re-send of an Outcome
unknown alert, and a first-party attribution schema before conversion claims.

## November 23 — Firefox handoff inspection and scoped store history

Partially fixed; native acceptance remains open. The isolated harness candidate
avoids URL-editor inspection after a grant and retains callback/state/verifier,
identity, ledger, one-click and original deadline requirements. Store execution
must observe and reserve only its selected platform; legacy helper callers keep
joint behavior. See [dated evidence](mobile/NATIVE_FIREFOX_POSTGRANT_2026-11-23.md).
No current86 failure or artifact is relabeled as successor acceptance.

## November23 — root dependency release prerequisite

The targeted source repair is locally verified, with the original parser
fixture failure retained. Complete current-source CI and current-built public
notice browser acceptance before claiming the14 distribution prerequisites.
No qualification build or signing has run. Details and remaining conditional
supplier scope are in [the dated record](security/ROOT_DEPENDENCY_SECURITY_2026-11-23.md).

## November23 - source reconciliation before dependency repair

The security repair branch combines deployed main `66f687380dda` with the five
FDD native-tooling commits. Both dated records below are retained. Current Play
production is version1.0.0(3); the earlier public-refresh description of mobile as
not in app stores is historical and does not supersede the signed-in store
observation. FDD APK, Simulator, backend and native evidence remain bound to FDD;
they do not certify this combined source or the pending dependency repair.

## 2026-11-22 - live login update and remaining native work

PR642/6cdbe791 web login is live at100% traffic. The owned-QA production browser
passed one MFA step-up and automatic authorization through Open CaseOps readiness;
the callback was not opened and no native token exchanged. Keep the complete
native verification verdict Inconclusive. Actual Play Console confirms existing
CaseOps1.0.0(3) at100% production rollout, no unpublished changes, and managed
publishing on for future updates. No new native binary was submitted for the
web update. Canonical main Web and Security are green; the rest of CI remains
separate until terminal results are reconciled.

Continue J20/M22 in an isolated current-main native build cohort: verified new
Node/CLI admissions, owned mobile installation, fresh Android and iOS Simulator
artifacts, then independently bound complete83-case platform suites. Do not reuse
old-binary passes, import optional root web tool changes, relax deadlines or
claim a physical-device callback from browser readiness. The OnePlus is connected
with Play-installed code3 but currently locked. Apple organization enrollment
GZQJ2D9M4N remains Pending; no additional owner action is shown on its page.

## November22 — Matter ethical walls admin screen

**Partially implemented.** Admin now has an Ethical walls card that lists
active Matter walls per Matter (walled person, role, reason, set up by), sets up
walls for one or more colleagues after an explicit confirmation, and lifts a
wall after a per-row confirmation, with field-anchored errors. It reads the new
audited `GET /api/matters/ethical-walls` (owner/admin, tenant- and
visibility-scoped, 500-row bound) and writes through the existing audited wall
routes. API, component and desktop/393px journey tests cover listing, creation,
lifting, denial, tenant isolation and what a walled admin, partner or member
sees. Still open: team-subject and time-boxed Matter walls have no writer, the
grants and restricted-access toggle still have no screen. Access management
refuses a walled admin (an ethical wall overrides the admin role, restriction
does not; owners exempt) on Matter and IP docket access and off-boarding. Not
yet deployed or verified in production.

## November22 - IP workspace paid add-on (J14/M14, J08/M08)

**Superseded 2026-12-03:** every plan includes the IP workspace and the
add-on is retired; see "December3 - IP workspace included in every plan".

**Partially implemented: landed in code, not deployed or verified in production.**
Migration `20261122_0002` adds `addon_ip_workspace` to catalog 2026.11.v1
(Rs 9,999 a month, Rs 99,990 a year, GST-exclusive, Firm and GC plans only)
granting exactly the eight IP entitlement keys the IP gates check. Entitlement
resolution ignores the add-on on an ineligible plan; checkout and the new
platform-admin add-on route refuse Solo, trial and internal plans. Activation
and ending are audited for the platform and the tenant. Remaining: deploy, a
production invoice-activation replay on a real Firm or GC tenant, a
platform-admin UI for the route, and a time-based add-on term end if the owner
wants one (today add-ons, like base plans, end by status or explicit ending).
The migration must be re-chained after whichever of this change and the
`sales_demo` plan (PR #628) lands second.

## 2026-11-18 — local Docker04 failures remain release blockers

## November19 — deployed PR624, production Batch5 acceptance still open

**Inconclusive / NO-GO for complete certification.** Main e564 is live and all70
combined-main jobs plus complete Docker07/Windows replacement gates passed.
Exact-serving QA44446805801 fails Batch5 desktop; phone is unexecuted. Its20
other native invocations independently reconcile459 passes/17 declared skips.
The bounded repair addresses a discarded CDP streamed response body and the
Draft read-only harness's omitted, ordinary tenant teams-list GET. It preserves
single-fetch byte/hash/pixel proof, whole Draft DTO equality, all write/marker
fences and original deadlines. Focused45 cases and component compilation pass;
complete replacement/source/CI/deployed desktop+phone verification remain due.
Separate candidate diagnostic44467426442 passes all14 original desktop/phone
Batch5 bodies againste564; this is not the final canonical full-release run.
The earlier team timeout remains unidentified, despite two diagnostic passes.
Projection remains paused behind complete QA and two later clean executions.
See [the dated evidence](security/production-verification-2026-11-17.md).

PR624 head7c6c has green hosted checks but its complete local Docker04 failed.
All4202 PostgreSQL tests/12606 phases passed. Desktop728 retained712 passes,
13 explicit skips and three failures; mobile64 was not executed. The failures
are the journal entry moving out of view after profile pause and two assistant
history fixtures failing on Windows filenames inside Linux. Exact owned
container/volume/network absence and retained artifact bytes are verified.

The separate repair candidate is **Partially fixed / Inconclusive; NO-GO**.
It returns the existing actor-visible intake count with a confirmed status,
before commit, and updates that count with the profile. It maps bundled source
filenames only after the existing Docker ownership fence. Five wrapper controls,
92 focused frontend cases and the complete68-case SQLite family pass; two
subtests pass. Five PostgreSQL cases, actual affected Docker journeys, full
replacement/frontend/source/CI and production acceptance remain required.
OpenAPI is regenerated. No merge/deployment or projection-resume credit.
See [the dated record](security/production-verification-2026-11-17.md).

## 2026-11-17 — production QA follow-up

PRs612,621 and623 are merged and mainacff is live. Release certification remains
incomplete: exact production44011493757 has four IP reference setup failures,
and a fresh audit requires patched Next16.4.6. The source repair moves the
four cases into the existing serialized reporting role. Current CI,
complete native/browser gates and production
replay are still required. Three operational schedules resumed; private
projection maintenance remains paused behind its original QA/recovery guard.
The older Windows full-suite failure also remains incomplete. Historical
entries below retain their dated evidence rather than superseding these facts.
See [the November17 record](security/production-verification-2026-11-17.md).

Later November17: head6967 CI is green, while its complete Windows frontend
replacement still fails three native checks. The candidate preserves all
deadlines and assertions, fences/joins cancelled native children, and adds
independent complete Windows CI coverage. The owner-approved two-view IP18
cleanup is completed with48 unchanged preferences and audited fresh readback;
the journey now cleans up its own acknowledged view. Final source/platform,
Docker and production replay remain pending; projection cadence stays held.

## 2026-11-14 — disposable native V1 setup gateway remains unverified

J20/M22, US-MOB-01/02/08 and SOURCE-01/03/04/06: **Partially implemented**;
production verdict **Inconclusive**, complete native release **NO-GO**. Retain the
unacknowledged synthetic bootstrap attempt; separate invalid probes measure403
for its omitted setup route and501 for workspace PUT, while an independent
read-only query finds zero target-tenant rows. Add only the exact API-origin
workspace PUT handler, keeping explicit route admission, marker, normal authority,
body and query/origin guards. Real TLS red/green proof retains seven original
failures; all119 fixture cases and11 route consumers pass with pinned runtimes.
The first ambient-Node child failures remain retained. Owner bootstrap, the
canonical one-row nonbillable entitlement, normal governance and both actual
83-case suites remain due; no role SQL, direct API bypass, expiry extension or
native-pass transfer. Preserve both source4265240f builds and the77-container park.
See [dated scope and evidence](mobile/NATIVE_V1_SETUP_2026-11-14.md).

## 2026-11-14 — complete installed API audit and optional telemetry repair

QG-SEC-004 / NFT-005, J14/M14; candidate **Implemented**, production verdict
**Inconclusive**, native release **NO-GO**. After the separately retained DNS
failure and repair, the expanded152-package audit found the optional telemetry
API1.45.1 advisory GHSA-mf5v-w3w3-f6cg. Update the coherent official1.45.2/0.66b2
cohort and retain the actual nine-case parser red/green proof. Add the omitted
util-http Apache notice with tagged-source/artifact provenance and exact image,
upload-context and deployment-fence checks. Security CI now installs the optional
extra before its unchanged strict audit. Complete related coverage passes112
cases/22subtests without failures/skips; all152 installed Mac distributions pass
dependency validation and strict OSV audit, independently reconciled by unique
canonical name and exact version. No waiver, native pass transfer or production
closure. Preserve every prior failed report. New-source CI/image and both native
suites remain due. See [telemetry evidence](security/otel-security-20261114.md).

## 2026-11-14 — newly published dnspython WKS audit blocker

QG-SEC-004 / NFT-005, J14/M14; candidate **Implemented**, production bug verdict
**Inconclusive**, complete native release **NO-GO**. Exact4ca30702 Security found
CVE-2026-128089 in the locked2.9.0 dependency after a compatible138-package
installation. The official2.9.2 patch is hash/license/provenance verified; the
API floor, targeted lock, image notice and integrity consumers are updated.
Ten bounded parser regressions retain six red assertions on2.9.0 and pass on
2.9.2. Complete scoped parser/notice/shared packaging coverage passes40cases
plus17subtests with no failures/skips; the complete normal-fixture API selection
also passes53cases/17subtests in the actual152-package Mac API installation,
whose dependency validation passes. Preserve unrelated lock records, earlier
notices, the original CI failure and all prior native evidence. Fresh complete
API installed audit/image/CI and both exact-source native suites remain due;
no advisory waiver or transferred native pass. See
[dated scope and evidence](security/dnspython-security-20261114.md).

## 2026-11-13 — foreground native session-expiry recovery remains unverified

J20/M22, US-MOB-01/02/08 and NATIVE-13: **Partially implemented**; bug verdict
**Inconclusive**; complete native release **NO-GO**. The actual c77076 iOS Core
run passed12 calls, left11 unexecuted after foreground session expiry, reconciled
all69 phases and23 closed/absent sessions, and passed postflight. Read-only native
session timestamps prove expired MFA; the gateway403 body/individual timing was
not captured and remains explicitly unmeasured. The root App now receives a
completed-cleanup notification for foreground JSON/byte rejection as well as
restore; only a separate public policy read may recover sign-in. No refresh,
business mutation, MFA expiry or compatibility rule is relaxed. Focused70-case
coverage passes; rebuilt complete Android/iOS acceptance remains required. See
`docs/mobile/NATIVE_SESSION_RECOVERY_2026-11-13.md` for exact evidence, failed
fixture/isolation attempts, unchanged bounds and current publishing dependencies.

## 2026-11-13 — iOS offscreen Files measurement replacement pending

### 2026-11-13 actual iOS Queue/Privacy failures retained

J20/M22, US-MOB-01..08, QUEUE-01/PRIVACY-01: the actual source391 QP attempt
executed both calls and failed their native visibility waits; all sessions,
controls and postflight cleaned up, with0 deletion submissions. Native hierarchy
proved the tall queue wrapper invisible while its typed child controls were
visible. The candidate now checks scoped visible controls, complete ordered row
identities and measured pagination/privacy inputs. A separate read-only native
candidate reached the older second-page task, exact parent and privacy cancel;
130 adjacent regressions pass. Canonical QP credit remains0/2 until fresh full
source/binary/backend/actor/registration acceptance. Implementation Partially
implemented, bug verdict Inconclusive, full native release NO-GO. See
`docs/mobile/NATIVE_IOS_FILES_MEASUREMENT_2026-11-13.md` for exact evidence and
preserved failed attempts; no source-based assumption is reported as measured.


### 2026-11-13 native Files replacement remains incomplete

J20/M22, US-MOB-01..08, FILES-01..17: source391 passed actual iOS Core23,
but its fresh Files attempt passed5 calls, failed FILES-06 and left11 unexecuted.
All14 created sessions closed; all21 provider originals were preserved with zero
owned private copies. The aggregate lifecycle postflight correctly remained
failed. An atomic WDA fact reader now preserves the existing identity, role,
visibility, geometry and timing bounds; the clocked regression and separate
read-only native candidate pass. Implementation Partially implemented, bug
verdict Inconclusive, full native release NO-GO pending rebuilt full acceptance.
See docs/mobile/NATIVE_IOS_FILES_MEASUREMENT_2026-11-13.md for exact artifacts,
original failure retention and the distinction between measured diagnostics and
an unmeasured original transport cause. Android and iOS83-case suites remain due.


J20/M22 / US-MOB-01..08: **Partially implemented / Inconclusive; NO-GO**.
Actual9d79 iOS Core23 passed; full Files17 retained16 passed calls and one
failed FILES-11 call, with complete postflight and session cleanup. Passive
native diagnostics separately measured redundant offscreen polling and a late
read overlapping the next action. The helper now completes one measured
observation before scrolling, preserves all visibility/identity/geometry guards
and original deadlines, and passes unit and actual read-only Simulator candidate
checks. Candidate credit is zero; a new source-bound cold full17 replacement is
required. Current unique9d79 passes are39/83 iOS and36/83 Android, independently.
Google Play version3 remains submitted/In review; Apple documentation review is
pending. See [dated evidence](mobile/NATIVE_IOS_FILES_MEASUREMENT_2026-11-13.md).

## 2026-11-13 — Android Files filename positioning remains under verification

J20/M22 / US-MOB-01..08: **Partially implemented / Partially fixed; NO-GO**.
At source9d79, Android Core23 passed all69 phases, but Files17 retained13
successful calls, three failed calls and one blocked case. The failures occur
before finding the same older baseline filename. Native observation found16
files, then independently revealed that exact row with bounded UiScrollable
positioning; no pagination or network defect is claimed. The Android details
helper now positions the filename before reading it, retaining exact identity,
hash, source-expansion and lost-acknowledgement checks. A before-fix regression
failed; the complete related60-case unit selection passed. A disclosed dirty
host-candidate replay verified the exact row and hash on the unchanged APK and
closed its session, with zero canonical case credit. Fresh complete native and
store verification remains due. The earlier route-preparation failure, all
failed case reports and the incomplete pagination hypothesis are retained.
See [dated evidence and store dependencies](mobile/NATIVE_FILES_FILENAME_POSITION_2026-11-13.md).

## 2026-11-12 — hosted timeout repair and static-analysis follow-up

J20/M22 release remains **Inconclusive; NO-GO**. Hosted shard3/32 now passes
in5 minutes48 seconds under the same12-minute limit. Three CodeQL test findings
are addressed by moving the deliberate clone interruption into a helper;
all identity, absence, recovery and original-source assertions remain. The
complete10-case module passed on actual PostgreSQL in72.046 seconds/all30 phases,
with source parity and complete database cleanup verified. Fresh CodeQL analysis
and alert verdict, full CI and remaining native/store acceptance stay open.
See [dated proof](mobile/CI_DATED_PROTOCOL_SETUP_2026-11-12.md).

## 2026-11-12 — dated PostgreSQL setup verification

J20/M22 release verification remains **Inconclusive; NO-GO**. CI shard3/32
exceeded its unchanged12-minute budget;41/127 completed cases do not prove green.
The two repeated historical setup paths now clone separately built, immutable
dated templates into a fresh database per test. Historical boundaries, native
DDL and race assertions remain unchanged. All145 cases across the three changed
modules passed on actual PostgreSQL (435 passing phases,261.903 seconds), with
fixture/source database absence and original server/database inventory verified.
The first failed catalogue-ID oracle and original canceled CI artifact remain.
The separate20-command logout source gate passed. Full new CI, native suites,
distribution packages and both store submissions remain open; no native case
credit comes from these database tests. See [dated proof](mobile/CI_DATED_PROTOCOL_SETUP_2026-11-12.md).

## 2026-11-12 — native completion cleanup remains open

J20/M22, US-MOB-01 through US-MOB-08: **Partially implemented; Inconclusive;
release NO-GO**. Actual c8dd Android Queue passed all phases; Privacy setup/call
passed but final teardown exceeded the unchanged480-second suite budget.
The narrow Android sweep correction passed70 protocol cases and an actual-app
logout in6.124 seconds, with one204, private controls cleared and session deleted.
This focused proof earns no full-suite credit. Original failed reports and
unknown original cleanup acknowledgements remain preserved and independently
reconciled. Main CI was canceled at PostgreSQL shard3/32's12-minute limit:
41/127 complete cases is incomplete, despite green source/security/CodeQL gates.
Neither store is submitted. See [dated proof](mobile/NATIVE_QP_CLEANUP_2026-11-12.md).

## 2026-11-12 — native Matter marker and complete rejection diagnostics

J20/M22 and US-MOB-01 through US-MOB-08 remain **Partially implemented;
release NO-GO; unmeasured original causes Inconclusive**. Both actual407c QA
builds and its complete source gate passed. Queue advanced through detail,
filters, pagination and stale restoration, then waited for a nonexistent Matter
marker. A corrected double reproduces it and an actual native diagnostic proves
the real marker and exact Matter code. The full run still credits zero cases;
Privacy stopped at the failed gateway counter. The candidate preserves normal
auth refresh, adds bounded secret-free rejection evidence and batches the same
native row facts without weaker guards or longer budgets. See [evidence and
remaining gates](mobile/NATIVE_QUEUE_MARKER_2026-11-12.md).

## 2026-11-12 — native Queue terminal publication and auth lease preparation

J20/M22 and US-MOB-01 through US-MOB-08 remain **Partially implemented;
release NO-GO; bug verdict Inconclusive**. Both actual718e QA builds passed.
Android PRIVACY-01 passed completely and is independently reconciled as one
case; QUEUE-01 failed awaiting detail, with paired cleanup and passed postflight.
Later read-only geometry did not reproduce clipping. Three regressions reproduce
an independent controller publication race; the candidate releases the completed
read lease before publishing without invalidating its first callbacks or a
successor lease. Hash-bound pre-registration auth retains original observations
and verifies the exact runtime transition without extending budgets. All57
Queue/Privacy Node cases pass; full source/native replacement remains required.
See [evidence and remaining gates](mobile/NATIVE_QUEUE_PUBLICATION_2026-11-12.md).

## 2026-11-12 — disposable native attempt claim isolation

J20/M22 and US-MOB-01 through US-MOB-08 remain **Partially implemented;
release NO-GO; bug verdict Inconclusive**. Actual9d Android/iOS Simulator builds
passed. Both Android Queue/Privacy calls failed; all setup/teardown pairs ran,
and postflight rejected an incomplete gateway ledger. A retained older QA claim
reproduces the Privacy admission collision. Candidate run-scoped durable claims
preserve same-run replay refusal across all three profiles without deleting old
evidence. A focused unchanged-build Queue diagnostic passed but does not explain
or erase the full-run failure; opt-in rank/digest diagnostics preserve every
native assertion and deadline. See [exact evidence and open gates](mobile/NATIVE_RUN_CLAIMS_2026-11-12.md).

## 2026-11-12 — native Queue cursor evidence and restoration

J20/M22, US-MOB-07/08 and QUEUE-01/PRIVACY-01 remain **Partially implemented;
release NO-GO; bug verdict Inconclusive**. Actual b09f2523 Android and iOS
Simulator builds passed. Android's new initial sign-in setup passed, but the
complete Queue/Privacy run failed later: zero complete cases, Privacy suppressed
after failed cleanup. The retained journal proves one native stale409 and no
privacy POST, with closed authority. A serving-API probe reproduces why comparing
independently encrypted cursor bytes is invalid. The candidate binds the actual
native response/request digests and explicitly restores one acknowledged test
change on failure without replaying an unknown mutation. Candidate modules pass
49 Node and28 Python cases; full source/native replacement gates remain open.
See [dated evidence and limits](mobile/NATIVE_QUEUE_CURSOR_2026-11-12.md).

## 2026-11-12 — initial native consent visibility

J20/M22, US-MOB-01/02 and MOB-01/02 remain **Partially implemented; release
NO-GO**. Actual 288b2504 Android and iOS Simulator builds succeeded. The complete
replacement Queue/Privacy attempt stopped in first sign-in setup: both calls
were unexecuted, with zero native case credit. Reports remain under
`native-release-20261111-ZzEIol4V/qp-288b-android-01/` outside Git. Normal login
returned200; no privacy request or anchor PATCH was sent, and the run authority
closed. These facts do not pass either native case or verify the journal race.

A separate passive post-failure observation found the consent page with the
keyboard still open and no visible Connect control. One normal Android Back
revealed the enabled initial Connect button, without an authorization submit;
retain `post-failed-initial-connect-keyboard-01/{before,after,result}.json` in
that cache. This is the reproduced post-failure state, not an original failure
screenshot or a measured network diagnosis.

The candidate focuses the initial button only when current verified consent
renders it enabled, as well as when it remounts after MFA. The existing current
query/epoch, MFA, expiry, explicit-consent and no-replay fences remain unchanged.
The complete component module first retained34passes/1focus failure, then
passed35/35, including delayed initial identity and late-MFA focus preservation.
A prior CLI startup failure selected an absent Vitest project and executed no
cases; it remains separate. Native and deployed-production acceptance are still
open, so the bug verdict remains **Inconclusive** and no store submission is
claimed.

## 2026-11-12 — native Queue/Privacy follow-up

J20/M22, US-MOB-01/02/07/08 and QUEUE-01/PRIVACY-01 remain
**Partially implemented; release NO-GO**. Exact a82ded25 Android acceptance
completed Core23 and Files17 (40/83 cases, 120 unique passing phases). Hosted
CI completed successfully, including the canonical browser union (753 passes,
21 existing reviewed skips); browser passes are separate from native acceptance.
The complete two-case Queue/Privacy run failed both calls and privacy teardown.
Its original reports and gateway journal are retained under
`native-release-20261111-ZzEIol4V/qp-a82d-android-01/` outside Git.

Privacy actor switching and teardown looked for the account header without
scrolling after the receipt assertions had moved it offscreen. The candidate
restores that exact header with bounded upward scrolling before checking the
same principal and dispatching one acknowledged sign-out. No identity or logout
assertion is removed. A separate real-descriptor regression reproduces concurrent
append/close races in the shared native/control journal; one lease now covers
metadata validation, append, fsync, metadata reconciliation and close. The
original Queue refusal has no retained exception detail, so that race remains a
source-based hypothesis for the original dated failure, not measured causality.
Original deadlines, operation limits, unknown-outcome fences and inventories
remain unchanged. The focused scrolled-account logout also passed on the actual a82ded25 APK
(`candidate-privacy-logout-native-01/result.json` in that retained cache), with
normal logout204, no private credential read and a closed Appium session. This
one focused check does not pass the two-case inventory. Fresh complete native
replay, iOS and distribution remain open;
no release AAB, review submission or publication is established by these fixes.

## 2026-11-12 — native core acceptance follow-up

J20/M22 remains **Partially implemented; release NO-GO**. Actual b260802d
Android APK and iOS Simulator app builds succeeded. Android's complete dated
core attempt passed 20/23 calls; fresh sign-in after device-session revocation
failed before Connect, leaving three calls unverified. A verified-code focus
candidate passes its complete 33-case component module; Firefox/device replay
and all remaining native inventories are pending. The original failure and
post-failure diagnostics remain distinct in the bug ledger. Live Play Console
still shows changes not submitted for review. No signed release or store
publication is established by these builds.

## 2026-11-11 - Workbook 5

November15 separate owner request: apply the supplied pleading/conveyancing
formats throughout active drafting and document output. Scope J07/M06,
US-017..021/FT-025..033. Format-source inventory and first source integration
are prepared, including46 prospective guided types, shared Word/PDF source
layout and unexecuted API/render/browser regression sources. Generated client,
full source review, actual visual checks, complete test execution and release
verification remain in progress. Intended browser inventory792 is not a run. Do not
claim the book's example facts or historical law as current matter evidence.
See `DRAFTING_FORMAT_REFERENCE_2026-11-15.md`. Existing bug work and the active
release owner's test window remain separate.

November14 human continuation: PR621 remains open and unshipped. The patch
adds structural drafting-quality and dated official IP India reference
acceptance under the current PRD, without claiming legal accuracy, complete
registry search or filing completion. A worker-safe collection optimization
preserves actual native identities but its final15second cold App run still
fails;615 is not closed. Complete current CI, fresh full Docker and exact-SHA
production replay remain required. Native/MacBook work is excluded.

November14 00:56UTC: e2e0 CI43527128891 failed the October21 FastEmbed test's
exact core-only Security sync command. The workflow intentionally requires
--all-extras; correct only that stale command expectation and retain all strict
installed-metadata/no-ignore checks. This is another missed adjacent workflow
consumer, our propagation error. Hosted17512API=13385P/4126S/1F,4108PGP/55OTELP;
App artifacts absent, not a green release. Full10 deliberately interrupted after
195 complete-phase passes, before native completion/browser execution; power
restored and evidence retained. No production deployment. Complete hosted CI
must pass before replacement local Docker, then exact-main/live acceptance.
Expanded ten-module Linux363cases/1089phases:361P/two environment failures
(missing git; child pytest import), both exact checks then native Windows2P/
6phases. Preserve initial missing-temp-parent setup errors and all raw outputs;
this is not a single all-pass363-case execution or whole-release acceptance.

November14 latest continuation: after restoring every Playwright Git blob to
the accepted baseline, f0db/preflight20 passes2954frontend and14built-browser
cases. Hosted APIshard4 retains one missed adjacent exact-cohort assertion in
test_dependency_security_20261026.py, still pinned to old tracing releases.
Correct that strict dictionary only; grep all code/config pin consumers, and
retain exact manifest/lock/hash/installed checks. Focused five-module Linux
replacement110P/330phases/0S/0F, all intended files/ordered IDs and source hashes
reconciled, no network. Full09 was deliberately interrupted after completed
collection and before any native execution group; capture/source seals and
normal power restoration retained. Seven exact-owned containers/two networks
removed; images/two test volumes/evidence preserved. No full09 acceptance or
production deployment. Newhead CI/preflight21/full10/live replay remain owed.
The prior dated observations below are history, not current certification.

November14 current update: full Docker08 at40b/c67 is complete and independently
reconciled:4108native passes,784browsers=770P/14explicitS/0F/0retry, all14target
cases passed at desktop/phone widths. PR614 merged asf6656bc1 with the same
tree. This does not overwrite the failed full07 observations below.
Release remains NO-GO: fresh main Security43504920237 detects the new high
dnspython advisoryCVE-2026-128089, globally publishedNovember13 20:19UTC;
upstream disclosureNovember4 and patched package uploadNovember3 predate that
feed. Earlier audit success did not replace official maintainer review. Official2.9.2
targeted repair/provenance and safe WKS regressions are in acceptance; prior
2.9.0 local proof is not reused as repaired-runtime proof. Main green, complete
repaired-image Docker and exact production replay remain required. No app/
MacBook change, audit waiver, paid call or production/fixed verdict.

The subsequent163-package all-extras audit finds a second advisory in optional
OpenTelemetry API1.45.1 (CVE-2026-126360). Compatible1.45.2/0.66b2 cohort and
all-extras strict CI auditing are repaired in source; observability remains disabled.
Safe baseline55=45P/10F, patched focused69P and strict installed all-extras
audit163/0known vulnerabilities. Replacement hosted/full/live gates remain owed.
Preflight18 also fails the unchanged15-second App collection budget, with24
inventory cases passed and5unexecuted after its hook failure. Cold import-path
repair is required; a warm retry is not performance closure. Full09 has not
started and no earlier run is relabelled as this replacement's acceptance.
An experimental collector deferred axe/jsQR/JSZip and canonical response schemas.
Fresh profile04-06 timed out (launches briefly
overlapped; not exclusive measurements); serial07 diagnostic completed784IDs in
19.99s under a45s profiling ceiling, NOT original-budget acceptance. The further
schema deferral did not meet the15s budget either. Preflight19 completed both
typechecks/81transportunits/29ordinary-cache inventorycases/2961frontendcases/
freshbuild, but browser14=10P/4F/0S/0retry. Every failing assistant/communications
case hit `SyntaxError: Cannot use import statement outside a module` at the
new schema import. Full structured failures are retained. Remove the ENTIRE
unproved collector optimization, restore exact known-good Playwright files,
add three static-validator loader regressions and replay all14 journeys. Issue615
remains open and separate; do not expand this security release to repair it.
Independent review found two introduced gaps before release: unconditional
optional imports broke core-only collection and lock regeneration dropped ten
unrelated PyPy uharfbuzz wheels. Restore that package's exact prior block,
declare core-only optional absence, and add a mandatory all-extras CI parser
gate plus explicit optional/required collection regressions. No audit waiver.

November13 current checkpoint: full07/48ab ended4108actual=4106P/2captureF,
zero skips/retries/all12324phases retained;784browser cases gated/unexecuted.
No production certification. Controlled frozen filesystem probes reproduce
shared-Temp sibling timestamp refusals while isolated storage passes the exact
same guard; historical exact failure predicates remain unknown. Canonical
native-runner isolation with explicit private runtime-parent/claims, trusted
Windows ACL host and exact cleanup has complementary focused proof:
Windows100=93P/7explicitS and Linux runner91=83P/8WindowsS; all91runner IDs
passed on an applicable platform, plus9Windows wrapper cases. All original
timestamps/security/SQL/460-label assertions, ambient cache/binaries and app/
MacBook boundaries remain unchanged. Complete replacement Docker/CI/protected
main/exact deployment and433-case production replay still required. Old failed
evidence and observer-version limitations are preserved; no fixed verdict.

Candidate-only, release NO-GO. [Twenty-report triage](BUGS5_TRIAGE_2026-11-11.md)
separates actual missing contract edit/view/term actions and a retained email
placeholder leak from enhancements, unconfirmed retrieval/provider reports and
verified-source/evaluation dependencies. Source/script/SDK success cannot close
the broader legal-quality, full corpus, all-India directory, official registry
sync or calibrated prediction requests. Add complete discovered desktop/phone
browser regressions for each bounded repair and keep the original acceptance
boundaries open until exact deployed proof. No native-app change is in scope.
The same audit retains eight legacy binary-success body/deadline consumers and
the pre-existing Matter lock across email transport as separate open adjacent
work. The November24 issue613 candidate bounds those downloads' complete bodies,
and the sibling status-handling downloads, under the caller signal and one
deadline; it stays Partially implemented until merged, deployed and verified
in a browser. Downloads use a 120-second total deadline equal to the API's
server request ceiling. The unbounded synchronous audit export and the
uncapped IP filing bundle are separate open server-side follow-ups. See the explicit inventory in the triage; do not infer global closure from
the new draft/contract helper or from emulated email acceptance.

November12 continuation: current candidate repairs representative assistant
intent, retained `query`/canonical `q` and mode-navigation recovery, and row-local
deep retained JSON. Preserve actual red/green and failed full-Docker evidence;
do not claim legal research/model relevance or original-turn reproduction from
the finite mock-backed controls. Release guard1356 passes and API/page component
passes still require a fresh14-case built desktop/phone selection, complete
canonical Docker/green CI/protected main/exact deployment and live replay.

FullDocker06 continuation is NO-GO: group03 retained a disclosure hydration
work-bound failure after1022complete native passes, although exact2b7 CI52jobs
and all784web cases succeeded with21explicit skips. The isolated complete-key
draft must reproduce stale version-table statistics, retain all original
budgets/ACL/missing-row behavior, and pass focused plus complete replacement
gates before integration. The active2b7 full run remains unchanged; no main or
production action. Canonical ownership is IPLF-080B/UJ-29/PAT-01/IP-SCOPE plus
NFT-005/J14-M14; historical032/UJ-02/090A note labels do not transfer ownership.
This is not MacBook app work.

Owner subsequently approved shared CI trust/setup repairs, not native app work.
Two Windows pre-audit failures are retained. CI-only exact pinned-archive
hardening, unchanged whole-operation budgets and12new regression declarations
still need actual standard tooling/native Windows/green CI acceptance. Default
readers, trust/owner/byte/namespace fences and apps/mobile bytes remain unchanged.
The7949 Linux harness exposed a stale shared-host reference to the changed npm
constructor. Refresh only that exact hash/size, preserving all source-binding
and tamper checks; native Windows and full later-source CI are still owed.
7b fixes that link but retains the generated entry's old helper hash. Update
only the generated fingerprint and verify the complete canonical renderer plus
all input pins; existing binding/tamper assertions and app/MacBook scope stay
unchanged. String metadata validation is not source-suite or build acceptance.
API11 separately retains three new SQLite fixture setup failures, not migration
refusal reproductions. Use canonical writer sessions and enabled foreign keys,
preserve plain-session rejection plus all row/catalog/revision assertions and
rerun the whole migration module and later release inventory before closure.

Current follow-up: exact structured identity equality and two nonunique
concurrent expression indexes replace range proposals in isolated source.
Their55declared migration cases, health/SQLite checks and82physical profiles
are UNEXECUTED. Complete rejected3d PG4088=4078P/10callF/all12264phases also
proves the adjacent application scan defect. No release/fixed claim is made.

F8 hosted original42plan scale now passes501work/400blocks, but its actual
PG8 chained downgrade removed both new indexes before historical refusal.
The follow-up pre-DDL destination guard,61declaredmigration cases/18PG, exact/
relative parent replay, matching compiled governance projection and two
current server-head assertion updates remain unexecuted. Do not weaken the
existing catalog/row/privacy/revision assertions or describe this as certified.

Hosted3d8152 also fails the original scale case (PG4:127P/1F of128,384phases),
with six1000702work/59900block plans. The isolated lower-only full-order seek
and40-plan regression were withdrawn before execution. No source-review or literal-limit
claim overrides this actual failure; keep original successor/ACL/source fences.

## 2026-11-07 - Owner AI Requirements

The 30-section v2.1 document is evaluated in
[the scoped ledger](AI_REQUIREMENTS_TRIAGE_2026-11-07.md). Six candidate
software defects and the Teams membership enhancement are isolated, not
released. The full 60 proposed scenarios and external legal/provider/quality
dependencies are not completed by these bounded patches. Local component
passes, retained browser failures and pending Docker/review/production gates
are explicitly separate. Do not advance main or compete with the prior
release closeout; MacBook app work is unchanged.

## 2026-11-07 — native welcome and reader startup

J20/M22, US-MOB-01/08 and MOB-01/02/37–39 are partially implemented.
The initial compatibility and signed-out screens share the bundled CaseOps
mark, a scrollable safe area and the existing secure sign-in controls.
The private viewer and its bundled PDF assets load when an authorized
attachment route opens. Exact-candidate device timing, large-text rendering
and the complete Android and iOS acceptance suites are pending.
Source Records admits one action from the current page or picker visit
and retires callbacks when a refresh, denial or navigation changes that visit.
Forward paging continues beyond 100 pages with bounded cursor history.
Matters shares that cursor contract: a repeated continuation refuses only
Next, keeping the page's authorized rows, and Previous/First page stay
reachable when a page fails. A privacy-policy launch that never settles no
longer disables sign-in: the welcome browser lease ends at the 10 s
acknowledgement deadline or on return from the background. A reader module
that fails to initialise shows "Document reader unavailable" with Close.

## 2026-11-04 — private invalidation assertion ownership

**Partially fixed; candidate PostgreSQL and CI verification pending.** Three
effectful private-invalidation calls now execute before their result assertions.
The two complete affected files pass seven non-PostgreSQL cases/21 phases;
two PostgreSQL cases were explicitly deselected and remain unverified. Whole-file
AST equivalence after recombining the three new assignments preserves the
original checks. See [the scoped repair](BUGFIX_PRIVATE_INVALIDATION_ASSERTIONS_2026-11-04.md).
This does not close the existing production or competitive-gap acceptance work.

## 2026-11-01 — actual mobile builds and remaining acceptance

J20/M22 remains **Partially implemented; release NO-GO**. PR558 revision17113fbc
has68successful CI checks/two skips. Actual OnePlus and16KiB emulator APKs and a
signed Simulator app now exist; OnePlus installation/cold launch were bound.
A later installed dependency/lock mismatch requires exclusive reinstall and
fresh public-revision builds. Full83-case/249-phase suites per OS remain
unexecuted. V1 and queue/privacy host adapters have complete offline controls,
separate from native acceptance. See [the current evidence](mobile/NATIVE_COMPLETION_2026-11-01.md).

The first bridge publicationfa8ef620 then failed four actual Linux harness
cases (1458P/4F/2S). Test-only Python portability repairs preserve production
ownership and pass replacement Mac controls; fresh hosted Linux is pending.
The approved VM expansion/restoration has actual capacity/state evidence with
explicit daemon bridge/dynamic-port and reporting-clock qualifications in the
same checkpoint. These results do not close native or store acceptance.

## 2026-10-31 — current mobile build-tool security follow-on

J20/M22 remains **Partially implemented; release NO-GO**. Published PR #558 head `bcf881a8b6f8121f71ef52c9f45594fd2330748d` completed all70 CI checks (68success,2explicit skips). The earlier CI timeout regression passed that run. Those results do not certify an APK, Simulator app, connected device, store archive or a dependency advisory published afterwards.

Fresh mobile/tooling review found affected glob/minimatch copies, including pre-fix matcher code inside the official glob14.0.2 default bundles. The local glob14.0.2-caseops.1 artifact rebuilds both default bundles from pinned minimatch11.0.1 inputs, retains raw dist/types and all bundled notices, and reproduced identical archives twice. Sixteen ordinary default-bundle/Expo-consumer controls passed. A clean isolated543-row lock regeneration and ordinary mobile npm ci passed; full physical inventory confirms511installed packages,31typed optional absences and exact local glob payloads. Current combined source/export and Linux/Windows checks remain required. Existing zod/deepmerge versions and reviewed exception policy are unchanged.

The isolated npm11.12.1 dependency rebundle passed complete2149-member extraction, real dependency health, ordinary offline installation and a fresh154-row installed/embedded advisory query with no findings. Its portable helper accepts exact Node22.23.4/24.15.0 and passes24 Mac and24 actual Linux22 controls, including complete paired inventories, descriptor/path failures, marked ordinary and nested npm/npx requests, exact nested CLI identity and kernel executable-access refusal. The prepared runtime has2600 root-present objects. Actual Windows acceptance remains pending. Global npm was not repaired or replaced.

Actual Android/iOS acceptance remains open: the first Android model/APK attempt failed before assembly at a stale source fence, its corrected private source has controls but no replacement APK yet, and canonical backend provisioning stopped before persistent creation at a certificate ownership mapping assertion. The controlled container proof and narrow mapped-UID fix do not create a running backend. Fresh exact-source build, full83-case/249-phase inventories per OS and store signing remain required. Android QA privacy observation is still under development; it must preserve the main process, remain absent from production, and explicitly distinguish its running signed observer from full-package force-stop evidence. DUNS enrollment is underway; no store submission or launch date is established.

See `docs/mobile/HOST_TOOLING_SECURITY_2026-10-28.md` and QA18 in the enterprise ledger.

# CaseOps  - Work To Be Done

## November 2 Four-Case Browser Preflight Passed; Full Replacement Required

NO-GO on1a4: only two new IR101 cases failed, before their pagination assertions,
while742browser cases passed/21skipped and the complete backend gates passed.
The exact wrapping-label selector was not equivalent to the accessible combobox
name in Chromium. Fix only that lookup, execute all four changed journeys on
built Docker through its canonical public proxy (all4nowpassed; zero retries,
skips/failures; native identities/JSON/XML/progress reconciled), then freeze a fresh complete
CI/Docker/main/deployed acceptance. Discovery and unit mocks were insufficient
preflight. Preserve the intentionally superseded native evidence and every
failed focused setup; do not relabel old components as a new full pass. Full09
was gracefully interrupted/reaped with699complete PG passes/2097passed phases,
no failed phases; all765 full-gate browser cases remain unexecuted. Its source
was unchanged and only its own stack was cleaned. Canonical main independently
advanced through PR571 during this run; integrate and revalidate before freezing.

## November 2 Deployment Rehearsal Replacement Pending

NO-GO on286: CI41450975514 retained126 deployment-hardening failures after a
synthetic commit inherited enabled rollout state without its evidence blob.
Production correctly rejected it. Isolate fixture policy, separately replay the
actual committed state and exact evidence. The full changed offline module
passed300/300,900phases,0skips/retries with all298original cases preserved and
all126failed calls passing. Fresh CI/full Docker/release still required. Retain62
PostgreSQL passes/186phases
from intentionally stopped Docker08; remaining native/browser inventory is not
complete. Current green scanner/CodeQL components are not green whole CI, merge,
deployment or final Excel proof. Leave MacBook/app/readthrough0008 untouched.

## November 2 Disclosure Work Replacement Pending

NO-GO:1c Docker02 retained a real fresh-mixed disclosure-loading failure and
was deliberately stopped for repair; its remaining inventory is unverified.
Keep all original plans and incomplete evidence. Prove runtime-bound tenant
lookup and controlled fresh-mixed/default-join profile against actual PostgreSQL
before full fresh-image Docker/current CI/main/live/cadence and both Excel
publications. No threshold increase, fixture dilution or Mac/app/0008 change.

## October 31 Native Replacement and Fresh Dependency Gate

J20/M22 remains **Partially implemented; release NO-GO**. PR #558's
`17812fade00bd82d9d6724ae8267770b4e853ed0` passed the current Android
configuration/prebuild component, and its actual API and web Docker images
built with closed process groups and paired source/output evidence. Those
results do not establish a current APK, iOS app, device suite or store archive.
The older Android 23-case result below retains its original binary identity.

A fresh check of the actual API image's 139 installed identities found four
new high-severity OSV advisories affecting `pyasn1==0.6.4`: GHSA-2qm8-x737-gmw5,
GHSA-9m75-vc3g-4x39, GHSA-fm9c-5rcf-2q5p and GHSA-mm57-4v3p-rchx. Their
official fixed version is 0.6.5. Preserve that failed security verdict and the
completed historical image build separately. The targeted lock update pins
0.6.5, preserves the other 162 records, passes offline lock validation and 15
ordinary decoder checks, and retains exact-version license provenance. The
advisory parser failure boundary was not executed; no algorithmic repair is
claimed. Fresh resolved and installed audits, current CI and replacement images
are required before native acceptance. No dependency exception applies.

Android is the next physical-device target. The combined model/APK controller
is still unarmed while its source, lifecycle and finite resource checks close.
The unchanged 137 ownership cases and 53 Java-verification controls pass as
tooling components; they are not device results. Current Android/iOS core,
picker/upload/reader, cache/privacy and extension acceptance remains open. The
user deferred physical iPhone checks because its USB connection is unreliable;
Simulator work remains required. Enrollment, distribution signing, production
HTTPS associations, public business/support/privacy details and actual signed
store artifacts remain open. The organization website stays private. No merge,
production deployment or store upload has occurred.

## October 31 All-Refs Security And Interrupted Docker

NO-GO: Docker37 passed76fixturecases but the13:55UTC workstation reboot stopped
image export without a completion record. Preserve it as incomplete. Scheduled
main Security41193137288 separately rejected ten historical non-credential
findings outside the successful PR scan's range. Exact source review, ten
origin-only fingerprints and standard regression are in the candidate; real
all-refs scan, fresh full Docker, current CI/main, guarded deployment, exact
production journeys and both actual Excel updates remain required. See the
dated security review. App/Mac implementation stays with its owner.

## October 31 Worker Startup Replacement Pending

**NO-GO.** Docker31 built AB50 and migrated a healthy stack, then stopped at the
disabled document-worker's original 30-second offline startup check. No native
or browser tests executed. Defer work-service imports until validated admission,
prove fresh-process disabled/invalid/enabled paths, then rerun complete canonical
Docker and current CI before normal PR567/main/deployment/live/D29/cadence and
paired Excel publication. No app/Mac changes. Evidence is in the October 31
continuation of `bugfix-document-worker-production-2026-10-10.md`.

## October 31 Generic Disclosure Replacement Pending

**NO-GO.** 3987's correlated range still scans roughly10000 versions per key
under generic planning; four complete failing selections retained. Replace
range/order with every exact unique-key equality inside the barrier, then
replay all four original profiles plus integrity journey and full final-source
CI/Docker. Main, guarded deploy, full live15sD29, private cadences and both
actual Excel final publications remain required. No App/Mac/0008 work.

## October 31 Disclosure Follow-Up Still Requires Full Release

**NO-GO.** 9fd9 CI exposed two real later disclosure-work failures, not flaky
timeouts: PG1/PG4 each150P/1F,10148/10156blocks over the original limit. New
composite seeks, strict page work, exact returned keys, four successor-negative
states and corrected raw-plan retention are unverified replacements. Preserve
all original failures. Complete final-source Docker/CI, normal567/main/tree,
guarded deployment/full original15sD29/cadences and both actual Excel updates.
App/Mac/0008 remain excluded. No replacement production SHA is claimed.

## October 31 Parallel Candidate And Still-Open Release Work

**NO-GO.** Actual1985 CI41149650760 failed14notification+1family-work roots
and2aggregates. ActualAPI10=1311P/14F/92S of1417; PG24=149P/1F of150/450phases,
with custom family hydration10033rows>100. Head/merge tree25ceee9 matches.
Security41149650788/Advanced41149650680 are independently green;17CodeQL
annotations are9warnings/8notices/0failure, not no findings. Strict161audit/0skips
and244P/732 compatibility remain actual components, with243P/1fixtureF retained.

Mail ownership replacement is107P/321 including4PG races/39verified files after
exact ordered48-case34P/14F reproduction; pure-owner8P/24. Actual expanded-map
capture replacement is20P/60/12verified files. Preserve initial7P/1fixtureF and
interrupted49-role38complete/34P/4F/11unverified. Frozen local61 has43P/0F at
03:44UTC and18unverified; later790s fresh setup is not a body failure. Host180s
setup timeout/zero pytest and fresh green03 are retained without a causal claim.

Separate M2 at1985691010f1962fbbe0092e7ebeded8801c1be0 carries the seven
byte-identical projected WIP files (parallel-ci-candidate-01.json). Only its PG
test gains two unexecuted deletion edge cases: original3 race IDs/all21PG cases
remain; expected63=23PG+20SQLite/API+20pure, original8scalar IDs retained within20.
Versionless deletion targets are negative fault injection, not positive legal
records; SQLite race parity remains a gap. Source M remains frozen. Map family
IPLF-032/UJ-02/NFT-005/J14/M14 and mail J19/M21/US-063; no feature/native expansion.
The dated lifecycle-admission brief contains the exact evidence and scope.

Next required work is newALL-CI green and full canonicalDocker31. Retain full
Docker28=3615P/2F of3617,29 incomplete61/3619,30 incomplete18/3619, and0browser
execution (640discovery only). Then normal PR567/current-main proof, guarded
exact-main deployment, exact-live originalD29 15s, post-QA clean private work,
guarded scheduler resume and a distinct natural cadence, plus both original
Excel updates. MainB994 is not a new-source API/web release; no deploy here.
Interim08 stays36fixed/7partial/1inconclusive; onlyD29 may promote after prod.
External legal/old-calendar/unknown-Matter/provider/owner-MFA holds and ACTIVE
release-deferred SEO stay explicit; App/MacBook/native/0008 is excluded. Older
checkpoints below are preserved history, not current replacement acceptance.

## October 31 Actual Release Checkpoint

Continuation: the75FA dependency/CodeQL blockers have a scoped candidate repair.
All161 installed isolated dependencies pass strict audit, zero skips; all244
offline compatibility cases pass732phases. The first243P/1new-fixtureF is
preserved. Owned interrupted Docker29 retains61complete/184phases of3619
intended,0browser: incomplete, not full green. Require fresh final committed
Docker30/hosted security/CI before normal merge and canonical deployment.
See the October31 lifecycle-admission brief. No app/Mac work is included.

**Partially fixed / NO-GO.** Full998A Docker28 completed3617/10851phases:
3615passed/2admission-race failures/0skips; browser0executed. Hosted998A rollup
is55success/2skipped checks, not later-source acceptance. The new lifecycle
read-bound and owned-harness repairs pass complete focused191/573, with
both original failures reaching persistence assertions. Historical timeout
causation remains Inconclusive; budgets/fences are unchanged. See the dated
lifecycle-admission brief. Still require committed full replacement Docker,
same-head CI/security, normal567/main merge/tree proof, guarded deployment,
full exact-live Playwright/D29/cadences and both original Excel final updates.
App/Mac/0008 and external legal/provider/consent/MFA holds remain separate.
Older "latest" checkpoints below are historical, not this release's verdict.

## October 30 Consolidated Remaining Failures

Latest: full135-case component132P/3physical-planF/405phases/0S; all original
observer/multi-order/finalizer/successful1,000-row/workspace cases passed.
5FAA CI is37successful/4failed/2skipped jobs; three root cases plus aggregate.
Exact broad docket/receipt plans require bounded scalar lookup correction and
52-case semantic replacement, with nested plans retained in CI. Both originals
are actual interim08. Full Docker/current CI/main/live/cadence still NO-GO;
the earlier unexecuted/partial checkpoints below are historical, not latest.

**Partially fixed / NO-GO.** D060 CI has57terminalchecks:42success/12failure/
3skips. Complete shard reconciliation identifies seven historical UNION-hook
failures, one worker outcome with missing underlying error, four callback-
identity observer failures and independent CodeQL's one product error. Current
repairs retain all original safety/timing assertions. Dual preflight RED proves
1,000reads per resume; all48 new IP cases and27 ownership cases pass in the
owned interrupted93/321 component (228unexecuted, no natural completion).
Three physical-plan cases and consolidated new source remain unverified. Use
bugfix-import-preflight-and-ci-observers-2026-10-30.md and the full canonical
replacement, not these partial results, for release and workbook decisions.
MacBook App and external legal/provider/consent/MFA holds remain separate.

## October 30 Compliance Work And Workspace Freshness

**Partially implemented / NO-GO pending full replacement release.** Docker26
completed3516native cases with2failures and no browser execution. The next
351-case affected run still has3call failures plus1teardown error; all39new
workspace/metadata cases pass, but that is not Company-lock acceptance.
Bounded metadata reads, clean-entry workspace refresh, stopped-observer
ownership cleanup and one fresh notification decision now retain the original
security/transaction contracts. Both pure roles pass15/45phases. GREEN03 ran
392cases/1176phases:384P/8recorder failures; all26dual-database recipient and
original concurrency cases passed. After correcting structured UNION inventory
without relaxing work bounds, GREEN05 passes the complete41case profile and
five exact original failing variants:46/138phases,0F/0S,unchanged source.
Complete Docker/CI, protected main merge, guarded deployment,
exact-live D29/whole QA/private cadence and actual paired Excel publication
remain required. See bugfix-compliance-lock-work-2026-10-30.md. Preserve old
failures and unknown historical causes; no deadline, GC or authority waiver.
MacBook App work and all external legal/provider/consent/MFA holds stay separate.

## October 30 Scanner Fixture Continuation

**NO-GO pending complete replacement release.** E968's Security gate fails one
positive real-container fixture at unacknowledged creation; the scanner's
fail-closed response is correct. Bounded setup plus original <=1s attached
transport and stronger exact-error/cleanup assertions pass all75local Docker
cases with no skips. No product deadline/security policy changed. Preserve
failed hosted evidence and interrupted prebuild Docker25; commit the corrected
fixture, run full fresh Docker/hosted Security including tree/history scan,
then main/deploy/live/cadence and actual workbook publication. See the dated
scanner fixture brief. MacBook App work and external holds remain separate.

## October 30 Private Invalidation Continuation

**NO-GO pending complete replacement release.** Docker24 EB10 child02 is439P/
1F, private invalidation6.7003345s against5s; child03 is explicitly interrupted
and retained, no browser execution. Bounded Core results/resident rollback
tracking now pass all275focused cases/825phases,0S/0F,167retained files. Large
case1.8983929s preserves original counts/bounds/persistence/replay. Earlier
invalid fixture/setup and failed/interrupted evidence remain preserved. Follow
bugfix-private-invalidation-allocations-2026-10-30.md: full frozen Docker, new
green committed CI, main/tree proof, guarded deploy, exact-live QA/D29, later
clean cadences/scheduler recovery and actual paired Excel publication. App
belongs to the MacBook; external legal/provider/consent/MFA holds stay separate.

## October 29 Shared Writer CI Continuation

**NO-GO pending full replacement release.** Complete540E CI has two source
contract failures and a downstream aggregate failure, not a security waiver.
Canonical actor/capability/lock-order assertions now follow the extracted writer;
the public wrapper is pinned by its full synchronous definition/delegation.
Fresh complete three-module Docker-PG component passes50/150phases; later
definition-level tightening separately passes both exact original failures2/6.
No product implementation changes. Docker22's pre-build storage timeout and
Docker23's intentional pre-build interruption remain failed/incomplete, not
application acceptance. A separate owned measurement passed2.414s with169GB
available; it does not establish a permanent historical timeout cause. Fresh
whole Docker/CI/main/tree/deploy/live/private-cadence and original workbook
publication remain required. MacBook owns both app PRs; external holds stay.

## October 29 Web Fixture Preflight Continuation

**NO-GO pending new full acceptance.** Docker21 failed before images/main
regression: process18has16P/2F, remaining57fixture checks and all expected
3514native/640browser cases unexecuted. The old10s isolated driver timeout
and EBUSY cleanup are preserved separately. Async bounded owned-root removal,
exhaustion/no-child-retry control and exact19/51/6 inventories now pass all76
fixture cases on Node22.14 with source equality and three owned trees reaped.
Pinned browser typecheck passes. The unchanged product writer remains covered
by GREEN46/138; neither component certifies a release. No driver/root-cause
claim, timeout extension, App/native/readthrough0008 or shared supervisor edit.
Require fresh committed full Docker/CI/main/deploy/live/private-cadence evidence
and both actual workbook publications. External owner/provider/legal holds stay.

## October 29 Import Materialization Continuation

**NO-GO pending full replacement release.** Docker20 retains437P/2F over its
complete439case group;3070native and640browser cases remain unexecuted. Both
failures are original import90s deadline assertions, not export plan failures.
The historical timing cause remains unknown. A deterministic3row RED separately
proves27discarded rich DTO SELECTs. Shared canonical writer/public response
separation now passes a complete46case/138phase seven-module replacement,
including public DTO/transaction/recovery and unchanged201-row/source/export
controls. All37retained files verify; no deadline or safety fence changed.
Profile02's diagnostic failure remains INCOMPLETE. Full current-source Docker,
new CI/Security/CodeQL, main/tree proof, guarded deployment, live CSV/private
cadence and both original Excel publications remain required. The MacBook owns
app work. Legal/provider/consent/owner-MFA and old Calendar holds stay separate.

## October 29 Precommit Metadata Continuation

**NO-GO pending full replacement release.** AFBC Docker19 retains1313P/1F
over three complete groups, not acceptance. A separate deterministic RED shows
a14-query precommit graph containing unrelated work. The metadata-only profile now
passes all206affected cases/618phases (new6 plus unchanged16/32/122/30), with
six3-query profiles and177retained files verified using extended Windows paths.
The failed post-test verifier and both earlier incomplete/setup attempts remain
preserved. No historical lock/barrier timing cause or production fix is claimed.
See the precommit continuation in the dated Matter hydration brief. Full fresh
Docker/CI/main/deploy/live/private cadence and both actual summaries remain
required; app work belongs to the MacBook and external holds remain separate.

## October 29 Exact Provenance Seek Replacement

Release remains **NO-GO**. Source13D CI40823363939 has one actual PostgreSQL
failure: the 200-row export proof performs81600recorded visits against820.
The retained company-only index wins despite the composite index and earlier
company/action-prefix retirement. A controlled local RED reproduces both fresh
and stale-empty failures; analyzed success cannot close those failures.

The replacement orders/seeks the complete audit key and rechecks all five
exact predicates outside LIMIT1. Both indexes, source-row guards and the
canonical Python reader stay unchanged. Fresh independent GREEN passes17cases/
51phases: new5, unchanged cross-database proof4 and original export8. All three
statistics states and the original failed case now record400visits, below820;
retained-width controls also pass. This is component evidence only. Docker18
was deliberately stopped after438native passes/1314phases, with3061native and
640browser cases unexecuted; outerexit0 is not acceptance. Both originals are
actually INTERIM07/NO-GO with36/7/1verdicts, not final certification. See
bugfix-provenance-seek-2026-10-29.md. Require complete replacement Docker/CI,
canonical main, guarded routing, exact-release E2E and private cadence before
#561/#564/IP15-018 closure. Legal/provider/consent/MFA/Mac holds remain separate.

## October 29 Matter Response Work Bound

Current release remains **NO-GO**. Complete BFF Docker17 retained3483 native
cases:3482passed/1failed/0skipped and10449phases; no640browsercases ran.
The metadata-IP finalizer overlap failed its unchanged5second writer-result
oracle after a successful durable commit. Complete transaction/phase evidence
separates commit from response hydration; it does not establish a host/GC cause.
The response repeated a workspace graph with ten unused collections.

The narrow update_matter commitTrue-only candidate replaces13response queries
with3, preserving all scalar/tag/stay/interim data. Independently migrated RED
proves the original13queries with valid setup/teardown; fresh GREEN passes all
16newMRH cases plus30unchanged original finalizer cases (46P/138phases, no skips).
The added same-session follow-up also preserves the full workspace DTO.
This is dirty-source component evidence, not a clean committed Docker result.
Keep shared workspace/lifecycle loaders, locks, private revocation, audit and
all original timeouts unchanged. See bugfix-matter-response-hydration-2026-10-29.md.
Fresh full Docker/CI/main/deploy/live/cadence and actual workbook publication
remain required; #561/#564 and IP15-018 stay open. DailySEO is ACTIVE but today's
critical-path deferral is not a completed Google audit. Mac/native work is separate.

## October 29 Local Invitation Race Evidence Hold

Historical source `36a56e77` has green CI40733874352 (42 passed jobs and one
intentional staging skip), Security40733874351 (8 passed), Advanced
CodeQL40733874380 (3 passed) and independent results122977389785 (zero
annotations). Docker16 nevertheless failed the accept-first administrator
invitation/removal race at its unchanged 3-second rendezvous. Six complete
native groups contain 2,612 passes, one failure and 7,839 phases. The first
future was joined but not inspected on that failure path; its historical cause
remains Inconclusive. The red run was deliberately interrupted after retaining
the full failing group. Groups 7/8 and 640 browser cases did not run. The outer
wrapper's exit0 is not acceptance.

An isolated original-source passive diagnostic passed both orderings and six
phases, with real hashing and unchanged locks/waits. It did not reproduce or
explain the failure. The replacement adds test-only joined-actor sections and
JUnit properties, bounded real-stage timing and 31 pure support regressions.
All 31 pass with 93 reconciled phases. Both complete affected PostgreSQL files
also pass: 27 cases, 81 phases, zero skips. All nine changed race identities
have identical actual call-section and JUnit payloads. Accept/remove, reinvite,
first-invite and reader/revocation-writer assertions remain authoritative under
J14/M14/PRA-10..12. No product, KDF, deadline or lock change is introduced.
Full replacement Docker, current-head hosted checks, protected main merge and
exact-serving production replay remain required.

Read-only Cloud Run evidence at October 28 20:52:41 UTC confirms main `b9946c71`
and API/web `f49b274e` at 100% traffic. Both original workbooks were actually
published and read back as INTERIM06/NO-GO at 21:11 UTC, with seven formulas and
all 44 tracked verdicts preserved. No new release is claimed. The daily 07:30
SEO heartbeat is ACTIVE with a non-interruption guard. The October 27 browser
URL-safety stop remains; no fresh Google audit is claimed. Native #558,
MacBook/readthrough0008, legal review, old-calendar consent and owner MFA remain
separate. Evidence is under the primary workspace's
`outputs/fix-561-20261026/portfolio-export-worker/platform-invite-race-20261028`.

## October 28 Scanner Creation Race Replacement

A729 Security40729502028 failed one of67 offline scanner tests: its cleanup
receipt claimed absence, but a later inspect found the owned container. The
deterministic regression confirms unsettled daemon creation can outlive the
killed `docker run` client and appear after that absence snapshot. The new
scanner acknowledges `create` before `start --attach` on its immutable ID,
sharing the original deadline; unacknowledged creation remains unconfirmed.
No timeout, network, digest pin, redaction, history or policy fence is weakened.
All original67 identities plus8 regressions pass in the isolated proposal
(75/75,113.867s), with real timeout/interruption/lost-ack cases and26 owned
containers confirmed absent. The joined checkout and hosted gates still need
fresh verification. The remaining observed-state helper note now returns the
pytest failure explicitly, not a misplaced change to its capture callback.

A729 CI40729501940 was deliberately cancelled for changed source (43jobs:
8success/35cancelled), not accepted; CodeQL Advanced3P and independent results
success with1note do not cancel Security failure. New current-head Security,
independent results, CI, complete Docker and production replay remain required.
Both original workbooks were actually published/read back as INTERIM05 at
17:05UTC, retaining7formulas and44tracked36fixed/7partial/1inconclusive rows.
IP15-018 remains partial; no new production51-row export or release is claimed.

## October 28 Independent CodeQL Results Correction

68c394b9 CI40710768303 succeeded (42 jobs passed, one intentional staging
skip); Security40710768226 and CodeQL Advanced40710768204 also succeeded.
However the separate GitHub Advanced Security CodeQL results check122895415429
FAILED with two conditional-driver initialization errors and four quality notes.
Earlier workflow-only green statements were incomplete, not release clearance.
Driver initialization is now explicit; controller interruptions propagate while
retaining incomplete completion evidence, with six additional supervised cases.
The standard preflight now has75 tests (18 process,51 SQLite,6 controller), all
passed locally with complete inventories/JUnit and unchanged source. No deadlines,
policy, provider-cost fences, existing SQL or shared mobile/OAuth code changed.
The other notes receive consistent callback returns and an explained fail-closed
malformed404 handler. Fresh independent scan results and full gates remain open.

Docker15 was deliberately interrupted before editing its frozen68C source.
It retains1887 passing calls across four complete groups and one interrupted
group, not3483-case acceptance; no browser execution or complete Docker PASS.
Its owned processes and Compose resources were cleaned. New source needs fresh
CI/results, complete Docker and exact production replay. Production remains
F49; neither merge, new deployment nor final workbook certification is claimed.

## October 28 CI Capacity Replacement

DE333 CI40698272945 is cancelled, not green. Its PostgreSQL shard15 hit the
12-minute job boundary after pytest, report upload and cleanup reported success;
the aggregate correctly refused its cancelled prerequisite. Retained artifacts
independently reconcile all3483 cases/10449 ordered phases and matching JUnit,
but that is not an accepted CI run. Security8/8 and CodeQL3/3 passed separately.

The unchanged partition algorithm now distributes the complete CI selection
across24 rather than16 shards, preserving12minutes, concurrency4, fail-fastfalse,
all phase/report guards and the browser dependency. Replaying observed costs
estimates maximum phase work649.065s ->384.334s, excluding overhead/variance;
actual new CI headroom still requires execution. Static guards, the actual
24-child synthetic launcher and exact-once/error cases are included in replay.

Docker14's69 fixture preflight passed, then its obsolete DE333 native run was
explicitly interrupted for this changed candidate. It retains338 complete call
passes,339 setup/338 teardown passes, session exit2 and interrupted/reaped receipt.
The wrapper's exit0 is not acceptance: no full native/browser completion or PASS.
All owned processes and Compose resources were cleaned; original evidence stays.
New frozen-source full Docker and CI are required. No merge/deploy or new GSC
audit is claimed; both original workbook snapshots remain INTERIM04/NO-GO.

## October 28 Docker13 Completion And Browser Replacement

This checkpoint supersedes the older candidate descriptions below. At5df10f35,
full canonical PostgreSQL acceptance completed3483passes/10449phases with no
failures, skips or retries and identical before/after source fingerprints.
Feature CI40606343710, Security40606343777 and CodeQL40606343729 succeeded.
Nevertheless Docker13 is **NO-GO**: desktop shard1/2 selected319 and finished
308passed/4failed/5configured skips/2serially unexecuted;321other intended
browser cases did not execute. No whole-release pass or production upgrade.

The three patent failures include measured unbounded synchronous local grant
gaps74.167s,47.105s and35.152s, not slow bootstrap HTTPs. The replacement local
fixture is being integrated with explicit scope/default/foreign-key parity,
asynchronous process supervision and no retries or deadline increases. Its
proposal passed18process,51SQLite and51PostgreSQL component cases. The actual
integrated18/51runner now passes with source and owned-tree reconciliation.
Unchanged dated patent workflows, complete Docker and new CI remain
unverified. See `bugfix-ip-fixture-budget-2026-10-28.md`.

The Judge aliases loading failure remains unproved. An isolated unchanged
natural walk and six-case accessibility/module prefix passed; a directed
Company-lock/cancel overlap retained nine
successful HTTP checks, including21ms health and four reads within501ms. Those
negative reproductions do not close the historical failure. Do not speculate a
shared transaction fix or rerun until a failure is hidden.

Read-only12:21UTC Cloud Run metadata confirms API00504-478/web00481-qbn still
route100%toF49; canonical main isB994. Both original Excel summaries were
published as INTERIM04/NO-GO with exact Docker13 results, seven preserved
formulas and unchanged44tracked-row verdicts36fixed/7partial/1inconclusive.
IP15-018 remains partial pending actual new production desktop/mobile15s CSV
acceptance. Legal/source, deferred MFA/Ram cleanup and provider holds remain.
SEO automation was observed PAUSED; restore the owner's daily program after
critical release coordination, without inventing a new GSC audit. Mobile558,
MacA2A, native-security and read-through0008 remain separately owned.

## October 28 Replacement Release Is Still Blocked

PR567/6cc has green Security and CodeQL but one actual CI PostgreSQL failure
at the unchanged fresh-statistics provenance bound. A full support index is
not sufficient: unchanged PostgreSQL17.11 reproduction retains excessive
company/action scans. Finish scoped query and CI-plan-retention repairs,
prove fresh/analyzed work plus cross-database oracle parity, then complete a
new frozen Docker/CI/main/deployment/production replacement. Docker11 was
stopped, not accepted. The native155-case PDF/email component completed
152P/3cacheS; platform/security/owner-Mac holds remain separately open.
Both original workbooks still carry interim results, not final certification.
The SEO daily automation is ACTIVE and must not compete with these gates.

942 is also rejected: scalar LIMIT did not fix the cold plan. The original
EXISTS query is retained. A SQL-only cold diagnostic shows69907 to106 visits
after dropping only the redundant historical company/action prefix; this is
not application acceptance. Finish guarded0002 consolidation/restoration and
shared audit-reader coverage before the complete short-root replacement.
Focused07's348P/1F failure is observed at a265-character Windows CSV rename;
the unchanged short-root control passes. Keep the failed full inventory open.
The native155-case compatibility replacement now has152P/3cacheS/0F with
complete phases/JUnit; it is not whole Android/iOS or production acceptance.

## October 26 Export Completion Gate Found During Release

Issue564 is a real production performance failure, not a failed header fix.
The f49 release is live but NO-GO: QA40323857026 has395passed/18skips/1failed
and3unexecuted intended cases. Its one51-row export completed16.502seconds
after post-response execution on request-based Cloud Run. Keep issue561 open
until full replacement closure. `bugfix-portfolio-export-worker-2026-10-26.md`
defines EXW-01..08, authenticated durable warm dispatch, explicit rolling-writer
protocol, bounded duplicate/lease/source/access fences and projection work.
No completion-budget or billing-mode relaxation. Historical failed evidence is
retained; an interim clean maintenance is not guarded resume certification.

## October 26 Verification Isolation And Interrupted Native Work

Current focused release: issue561and the actual October26 SEO daily evidence.
The previous559release is certified on29865557; do not repeat its obsolete
pending deployment descriptions below. Preserve failed and skipped evidence.
Actual-client marker regressions are locally green, but full frozen Docker,
current CI/Security, protected main merge and exact-serving production replay
remain required. Ownership/bounds: bugfix-verification-markers-2026-10-26.md.

Resume the independently interrupted Android Files diagnostics/recovery in
mobile558, preserving the failed0/2replacement and accepted23-case older core
receipt. Full native/core/security/release and owner-MacBook iOS acceptance are
not established by the verification-client release. Keep heavyweight workstation
gates exclusive and preserve deferred external cleanup/consent boundaries.

## October 26 Two-Platform Store Preparation

J20/M22 remains **Partially implemented; release NO-GO**. PR #558 is being
integrated with current main while the remaining native iOS Files cases and
fresh Mac Android acceptance are completed. Earlier platform receipts retain
their original binary/source identities; they do not certify the merged release.
The iOS private Inbox leak and independent rapid-input cleanup race have source
repairs and regression evidence. A new iOS candidate uses Expo's documented
cache-copy contract for the reproduced unreadable raw picker URI; its complete
native Files and replacement core runs remain required. The SDK copy occurs
before JavaScript size validation. No ambiguous upload is replayed and all failed
runs remain retained.

The selected publisher is **Orchestrum Technologies LLP from the first release**.
D-U-N-S, Apple organization membership, Play organization account, final app
identities and distribution signing are not provisioned. Android's seven
approved SDK packages are installed and verified. The Expo/node-forge high
advisory remains unpatched and blocks release. The Python OpenTelemetry repair
passes its current installed audit and scoped regressions; that does not waive
Linux/Docker, full CI or deployed acceptance. Production HTTPS app links also
need implementation and native proof: the current local custom-scheme callback
does not satisfy the non-local API's registered HTTPS-only policy.
Current evidence and enrollment steps: [store preparation](mobile/STORE_RELEASE_2026-10-26.md).

## October 25 Android Core Result

J20/M22: **23/23 dated Android core cases pass** on the real Android16/API36
emulator and local Docker, exact app/API/web4959129a. All phases, byte-attested
binary boundaries and postflight completed; prior failures stay retained.
Two native picker uploads are read-confirmed indexed with exact204-byte hashes;
no upload replayed. Files end-to-end certification is still open: latest059d496c
has0/2 passed calls, source-hash visibility after reload and browser-menu setup
failure. Reproduce those precise boundaries and complete the entire replacement,
preserving data and earlier1/2/MFA-expiry/offscreen-confirmation evidence.
Tooling263/4 files passes; that is not a native Files pass.
Mobile304 component tests/22 files and Windows iOS Hermes export
are not full native release acceptance. The new upstream node-forge high
advisory leaves the unwaived dependency gate blocked. Mac native, GC/IP breadth,
inbox/push, physical privacy/accessibility/performance, signing/store, full
canonical Docker/CI/main and production gates remain open. No production change.
Current evidence: `mobile/MOBILE_BUILD_CHECKPOINT_2026-10-25.md`.

## October 25 Native Runtime Follow-Up

J20/M22 remains release NO-GO. The source-bound ee8dde90 Android run has 14
passed calls, three failed calls and six unexecuted calls. Files/TXT read passes
separately; picker return is observed but its single attempted upload was not
acknowledged and was not replayed. The actual Expo encoder rejects the prior
URI part. The replacement passes mobile304/22 files and strict TypeScript;
rebuild and actual picker/upload/reload/open plus complete core replay remain
required. Preserve the wrong-binary, interrupted and failed receipts. Mac native
iOS, physical/privacy/accessibility/push and release/security gates remain open.
See `mobile/MOBILE_BUILD_CHECKPOINT_2026-10-25.md` for current evidence.

## October 25 Native Handoff Replay

The standalone Android APK runs without a Metro development server. Actual
23-case attempts exposed browser-control orchestration defects and an unreliable
post-consent app launch. Explicit user-gesture launch and bounded server lifetime
now pass web79; fresh API/web/APK builds and complete native replacement are
required before closure. Preserve all earlier incomplete/failed evidence. iOS
fixture portability is implemented but actual Mac/Xcode execution remains open.

## October 25 Native Integration

J20/M22 is **Partially implemented**, not shipped. Integrated mobile components
pass 295 tests across all 20 intended files plus strict TypeScript; web handoff
passes 44 checks. Native 23-case inventory, candidate Docker/APK identity and
actual Android execution remain pending at source freeze. Private reader/cache,
GC/IP scope, inbox/push, iOS MacBook and release gates are not waived.
See `mobile/MOBILE_BUILD_CHECKPOINT_2026-10-25.md`; no production change occurred.

## October 24 Native Build

J20/M22 is **Partially implemented**. The first Expo/Compose-Expressive/SwiftUI
client and native session integration are development code, not certified apps.
See `mobile/MOBILE_BUILD_CHECKPOINT_2026-10-24.md` for component results and the
remaining GC/IP/files/push/native-navigation/security gates. Actual Android and
iOS core E2E, full Docker/shared regression and signed distribution remain open.
Owner-authorized Android SDK setup and an accelerated emulator boot are now
verified. Actual app acceptance and separate MacBook/Xcode execution remain
required; tooling readiness is not a waiver.
The first Android debug APK also compiled, installed and opened its development
launcher; CaseOps screens and native core workflows remain unverified.
No production deployment occurred. October23's Missing status below is historical.

## October 23 Native App Planning

J20/M22 native Android/iOS client: **Missing**. Planning is retained in
`mobile/MOBILE_APP_PLAN_2026-10-23.md`, with five sequential expert UI/UX rounds
and forty planned acceptance groups. No app build, native test or store release
is claimed. Current web/API E3B was independently read during planning; old
dated release checkpoints below are not the current serving identity.

Next: P0 stable two-platform/auth-session feasibility, followed by a design-only
prototype and scoped implementation. Native rotating refresh/device revocation,
safe browser handoff, Today ownership/GC read integration, inbox/push and private
viewer/cache behavior require actual contracts and proof. Preserve existing
server owners and keep private offline mutation queues, lifecycle commands,
paid AI generation and formal legal approvals outside v1. iOS needs approved
macOS/Xcode/signing/device access; workstation Docker is not iOS acceptance.

## October 25 Security Dependency Closure

Issue559 is the current release priority under QG-SEC-001/002/004. Candidate
dependency repair and parser/cache-lock regressions are present; Docker, current
hosted gates, protected merge and exact production replay are not yet complete.
Do not merge unfinished mobile development or describe a manifest change as a
shipped fix. See `security/dependency-security-559-2026-10-25.md`.

## October 23 Batch 3 Replacement Release

The complete88 Docker gate passed3376 native and630 browser cases,with10
explicit browser skips; all seven changed journeys passed. PR554/552/553 are
merged into366686f6 with the identical accepted tree. A fresh main Security
critical Next advisory stopped deployment before migrations/routing; API/web
remain92f162b4. Next16.4.2/Vitest4.1.12 pins,four RED-to-GREEN lock checks and
zero-finding strict local audit are implemented components. Exact-main Security
admission,fresh full candidate gates and live replay remain required. Both bug
production verdicts remain Inconclusive. See the dated Batch3 brief for evidence.

## October 22 Ram Batch 3

J07/M06 and J12/M11 are partially implemented for the two populated rows in
`CaseOps_Bugs (3).xlsx`. The client contact API already existed; its missing
prefilled profile editor is now implemented locally with dirty-only contact
patches and explicit null clearing. The complete client module passed47 cases,
including9 new PostgreSQL cases, with stable API source and no skips. Local
components passed37 cases across the client and draft pages. These are not
Docker/browser or production acceptance.

Keep approval unavailable for the current zero-citation draft revision, expose
the existing bounded regeneration focus and Matter context, and verify that
only a newly reviewed positive current revision can be approved. Catalogue
matching is not proposition verification. The historical browser test claimed
more transitions than it executed; its name is corrected and a complete new
local deterministic journey is required. Standard mobile discovery must select
the new cases. See `bugfix-ram-batch3-2026-10-22.md`; deployment remains pending.

## October 22 Administrator Re-Invitation

PRA-13 account-name presentation is locally implemented alongside IDs in financial
report rows and account-specific Overview alerts. Preserve already-named
Activity/Profit views, bounded pagination and exact financial values; use
server-owned names with legacy-compatible opt-in read DTOs. Native query bounds
and actual visible names after desktop/mobile reload remain required.

J14/M14/US-040/042/PRA-10..12 is partially implemented: local manager-directory resend,
explicit recovery after revoking an unopened invitation, and confirmed removal
of report access followed by same-email re-admission. Keep shared User/tenant
data and all audit history unchanged. Require old-link/session rejection,
manager/root/issuer/CSRF/fresh-MFA fencing, deterministic local mail capture,
complete regression inventory and exact-serving verification. The user did not
report an opened-link failure after clarification. See the dated recovery guide;
leads081e Docker/CI does not certify this new source. Complete frontend1835/1835,
typed contracts and focused backend/issuer-boundary proof are retained; fresh
committed Docker browser/full-suite, current CI and combined production release
remain pending. Keep the PostgreSQL wrapper's unselected-test source drift
qualification, rather than calling it an unchanged whole-tree gate.

## October 22 Recent Matter Notes

Close the actual CI notes-order defect before this release. Workspace reads must
be stable and Recent notes must show the newest three; do not replace the whole
DTO equality assertion with a sorted test projection. Require deterministic
timestamp/tie and reversed-materialization coverage plus fresh native and
desktop/mobile deployed reload proof. This current failure predates the enquiry
and nullable-contact corrections; preserve its original full failure evidence.

## October 21 Public Leads

Partially implemented: reuse durable demo admission/outbox for new-only,
reference-only owner notification and an MFA-manager /platform/leads directory
covering retained enquiries with bounded pagination. Prove immutable eligibility,
legacy/converted migration visibility without historical sends, claim races and
unknown no-resend, protected read scopes and responsive reload before release.
No CRM expansion or retention-policy approval. See
`docs/public-leads-admin-2026-10-21.md`; full release/deployed proof is pending.

The mail boundary must be worker-owned, not an HTTP background task. The first
HTTP-only-queues regression retained a real offline failure (sent instead of
pending). Replace that behavior and prove explicit worker delivery across
admission, replay, founder retry and all seven browser entry points. The149-case
historical migration/index replacement passed, but predates this mail correction
and cannot certify it. Keep original failures and source-bound replacement proof.

Close the reproduced rolling-upgrade classification gap before release: old
writers omit the new flag after backfill, and those successful requests remain
hidden. Require an atomic insertion-only old-protocol bridge without changing
outbox state, current-policy exclusions or subsequent revocations. Both dialects
must prove the complete corrected path, not merely rerun the earlier backfill.
The founder reader must also accept nullable retained contact fields without
hiding valid sibling enquiries; its complete28-case local replay now passes,
but whole Docker/CI and production proof remain pending.

## October 21 Authenticator QR Usability

PRA-09 under J14/M14/US-040/042: add browser-local QR encoding of the existing
enrollment URL, preserve manual entry and MFA fences, and independently decode
the rendered pixels before real local API verification. Candidate and release
evidence remain pending; see `platform-report-admin-2026-10-20.md`.

## October 21 Current Release Blocker

C24 Security39506605978 failed nine Pillow12.3.0 vulnerabilities. Docker15
was deliberately superseded before native/browser acceptance. Close the
Pillow13/FastEmbed metadata constraint with the pinned compatibility rebuild,
retain ordinary dependency checks, and audit actual installed inventories plus
shipped uv0.13.5 with fresh data before another complete candidate gate.
Its clean120 roots are distinct from the fixed0.103.16 certificate verifier;
actual Linux image/TLS/inference acceptance remains required.

C23 patches Python certifi but leaves the affected anchor in pinned Node's
web HTTPS defaults. Close both trust stores before fresh combined gates;
Docker14 is preserved as deliberately superseded/incomplete, not a pass.

Follow-up checkpoint: C22 `30d9ba70` passes the complete four-case dated IP
browser focus, but Security39490391664 finds newly published critical
GHSA-6q48-6c7w-9gw2 in certifi2026.2.25. The replacement must use the patched
2026.10.19 trust bundle and fresh images/security/full gates. Docker12 is an
operator host failure; Docker13 was superseded for this dependency change.
Neither is a completed Docker gate. Production is unchanged.

R21 `f4fa6dcd` is NO-GO: main CI39465871860 failed one dated renewal browser
case despite C21's completed Docker11 and candidate CI. Preserve those distinct
results. Correct nested CTE identity and notification timestamp ambiguity,
replay the complete dated journey, then require fresh combined Docker/CI,
normal main merge, guarded deployment and exact-release production evidence.
Details: `docs/bugfix-renewal-cte-identity-2026-10-21.md`. Production, initial
manager setup, four-recipient delivery and genuine legal/external partials are
not upgraded by local diagnosis.

## October 20 Current Release Gate

Source-freeze checkpoint, October 20 14:37 UTC: C20 `2948b3a6` completed CI,
Security and CodeQL and merged normally through PR547 to `445b359b`, with an
identical tree. Its Docker10 native scope completed all 3,252 tests and 9,756
phases. The whole Docker run nevertheless failed: the browser evidence
validator compared two reporters' differing fixture-pool order by position.
All 301 second-group identities and outcomes reconcile independently; mobile
five never started. This is not completed Docker acceptance or deployment.

Correct the narrow report join and its negative controls, preserve native
collection order and full progress equality, and require complete replacement
release gates plus exact-serving production replay. See
`docs/bugfix-docker-native-progress-order-2026-10-20.md`. C19's failures remain
retained history, not current C20 failures. Manager setup, actual delivery and
the existing genuine legal/external partials remain separately open.

## October 20 Report And Admin Extension

Partially implemented under J14/M14/US-040/042: repair the confirmed solo
category omission across the complete report, expose evidence-based dormant
accounts without removing their metrics, and deliver the named manager's
invited, MFA-protected, reports-only console. Follow PRA-01..08 in
`docs/platform-report-admin-2026-10-20.md`. The earlier founder console exists;
delegation and tenant-independent report login are the new boundaries, not
missing tenant administration. Do not deploy C17 as proof of this extension.
Fresh full Docker/CI, guarded main release and production replay remain open,
as do the separate owner setup and truthful mail-delivery outcomes.

## October 20 Activity Report Cadence

J14/M14/US-040/042: review the separate C15-based activity-report branch's
bounded four-recipient/private-send contract, same-scheduler 07:30 IST cadence
and zero task retries. Host tests are scoped evidence only; parent review,
fresh combined-C16 Docker09 and deployment/delivery acceptance remain pending.
Do not confuse provider acceptance with inbox receipt or carry this feature
into frozen C15 proof. See `docs/activity-report-0730-2026-10-20.md`.

## October 19 SQL Read Oracle Recovery

C7 `d5ecdab2` is NO-GO: completed CI39212375169 has API8904P/1F/3232S
and native3223P/3F across9678 complete native phases; browsers did not execute.
Web1535P and all16 specialist plans do not waive the four failed SQL-observer
cases. A retained one-case RED establishes the prefix defect with actual typed
WITH SQL. C8 is a test-only extraction/collector correction, runtime unchanged.
Separate focused runs completed29 compiler/unit,72 PostgreSQL/216 phases
and79 SQLite/237 phases with no skips or failures and stable source checks. Reconcile the full
replacement inventory, then fresh C8 Docker/CI/main/security/CodeQL/tree and
exact-serving acceptance before any release claim. Preserve failed C7 and its
operator-superseded incomplete Docker; do not reuse C7 deploy pins for C8.
No merge/deploy or QA-grant replay is admitted by these checks; last observed P9cf
and user-deferred external cleanup remain unchanged. See
`docs/bugfix-sql-read-oracles-2026-10-19.md`.

## October 19 Import Review Recovery

Do not merge/deploy C6 on earlier green: source-identical CI and deterministic
PostgreSQL RED exceed the unchanged work cap. PR546 is draft. Corrected PR547
combines the import UX with statement-local canonical active-team SQL. Four
compiler checks and42 focused PostgreSQL cases/126 phases passed, including
16 normal/stale-statistics plans. Broader shared-policy, full Docker, hosted
and exact production gates remain pending. External cleanup remains owner-deferred.
See `docs/bugfix-ip-statement-team-plan-2026-10-19.md`.

Overall BUG-008 verdict is **Inconclusive**, pending committed exact-serving
production proof. Candidate source implements the bounded review/recovery UX;
it is not a released fix. Existing runtime already admits incomplete draft/image
references as notes; parent read-only diagnostic is not mutation acceptance.
Keep absent/ambiguous context fail-closed and preserve original rows, expiry,
duplicates and zero-created history. No C6 release prerequisite or workbook
change. See `docs/bugfix-ip-import-recovery-2026-10-19.md` for bounded proof.

## October 19 Specialist Read Recovery

Merged401d1615 is not deployable: Docker15 completed1603P/1F with the rest
incomplete. The actual10k specialist plan charged390055>2048 work. A bounded
ordered key lookup followed by unchanged exact-identity/tenant/ACL checks now
passes the complete25-case native module/75 phases, four plans1000-1485 and two
compile guards. This is source-only proof; new browser list acceptance, full
Docker, candidate/main CI and exact-live certification remain required. Manual
IP stays test-legal-only/already consumed; private cadence is paused. Scope and
failed evidence: `docs/bugfix-specialist-docket-seek-2026-10-19.md`.

## October 19 CI Correction

Release remains NO-GO: C3ed13138d failed compiled-projection validation and
historical compliance-tail concurrent-index call phases. The corrected source
must regenerate/validate the runtime projection before Docker and separate the
paused historical fence from the post-join captured-head upgrade, retaining raw
rows, the negative baseline and original lock budget. Docker13 was deliberately
stopped and is incomplete. Complete new gates before merge/deploy/certification;
do not replay the consumed test-legal-only manual-IP grant. Serving9cf/private
PAUSED and the two workbooks56/23 remain actual truth, not the next candidate.

The scoped correction now passes the whole74-case module/222 phases plus two
genuine0003 negative controls, sealed26125c6550f3424c. All17 CI preflight
commands and104 adjacent Docker guard controls pass. The invalid earlier
guarded baseline remains retained. Full Docker/current hosted/main/live and
cadence acceptance still gate release; no provider/legal verdict is upgraded.

## October 18 Processing Snapshot Blocker

C3 remains release NO-GO pending full gates. Original59 native cases/177 phases passed the
assertions executed, but the oracle omitted Bitmap Index Scan work and nested
opaque TextualSelect DML. Actual typed helper SQL is read-only; no mutation is
inferred. Reported24,580 was undercounted. Corrected RED6 completed3P/3F across
18 phases, foreign-default40,998/40,999>33,028. Raw Job work16,387<=16,514,
rank input8,193 and latest16 remain valid. Ordered six-key index EMPTY/RETAINED
modes each yielded3P/3F and12 plans (24 plans/36 phases total), insufficient
receipt0a0e6608cf906b80; see the bug doc below. Preserve prior failures and all15
original plans. Both LIMIT variants completed3P/3F. The narrow company/type
index passed both six-case timings, default16,418 and worst adverse24,612<=33,028,
exact DTOs preserved. Causal receipt087c2764140591d9 is not migration or full
native acceptance. Full release acceptance remains outstanding. Keep company
scoping/latest-only
materialization and original16,514/33,028 budgets. Serving P remains failed,
private cadence PAUSED, manual-IP grant unreplayed, workbooks56/23 unchanged.
Complete Docker/hosted candidate/main, exact live replay
and guarded cadence recovery/resume remain required before verdict upgrades.
The actual first101/303 run is82P/19F, with32 migration and10 legacy passes.
Eighteen HTTP setup paths hit the operator's long Windows temp storage; one
upload barrier remains unclassified after its Future exception was lost. Keep
failed7e79a3fd evidence and require full short-root replay plus four diagnostic
controls without weakening the original barriers, inventory or work bounds.
Complete replacement now passes105/315, zero skips/retries/errors, with all15
plans and32+10 migration cases passed. Source-owned receipt99f2c417488ae98b is
not full Docker/hosted/main/live certification. Preserve failed101/UNKNOWN
history; commit the frozen candidate, complete fresh gates, then guarded release.

J04/M03 is Partially implemented. Latest serving9cf has production39143613520
NO-GO:385P/1F/18 explicit skips. All50 IP/Calendar dated cases pass; source-only
snapshot repair addresses the remaining reproduced Matter/Contract read race
and adjacent IP frozen-receipt/OCR consistency. Complete current native/Docker/
CI, merge canonical main, guarded deployment and exact-live replay, then the
held private-cadence recovery/guarded resume. Do not mark source, consent,
verified-date-writer or unidentified reopening dependencies closed. See
`docs/bugfix-document-workspace-snapshot-2026-10-18.md`.
Scoped combined-02 is complete:50 native cases/150 phases all passed, zero
skips/retries/errors, frozen source and reaped resources. Fresh full Docker,
CI, canonical merge, deployment, live replay and cadence remain required.

## October 18 Production Acceptance Repair

J08/M08 and UJ-02/04/26 are Partially implemented at serving `ee351e0c`.
PR542 deployment is complete, certification is not: production39042539115
finished383P/3F/18 reasoned skips, including47/50 dated passes. Fix the measured
retained-volume tracker latency without weakening source/access/date checks or
raising timeouts. Scoped1345-record native RED/GREEN now measures and removes
repeated source-fact expansion while preserving exact counts and50+1identities.
The family API's omitted five shared filters have seven passing contract cases;
fullfrontend1529passes, current typechecks and build do not replace fresh release
gates. Investigate the separate mobile Calendar failure; its unchanged
2/2 diagnostic replay does not establish cause. Fresh combined Docker/CI/main/
deployment/live and private-cadence proof remain required. Do not repeat the
test-legal grant or invent legal approval, verified source dates or OAuth consent.
See `docs/BUGFIX_IP_TRACKER_PRODUCTION_SCALE_2026-10-17.md`.

## October 17 IP And Calendar Follow-Up

Partially implemented under J08/M08 and UJ-02/04/26. The serving6af release has
complete production38989524122 and guarded cadence proof; older release-blocked
checkpoints below are historical. Remaining source work targets actual dismissal
without cancelling recurrence, full hearing/reminder save/reload and authorized
tracker filter/view/export/paging parity. Genuine approved-source positives,
external Calendar consent and the unidentified historical incident remain
distinct evidence boundaries. Require fresh amended-source Docker/CI and exact
production acceptance. See `docs/BUGFIX_IP_CALENDAR_OPEN_ITEMS_2026-10-17.md`.

## October 17 Remaining Resume Gate

Serving29d's production38942699099 passed all11 required jobs and396 cases
(378 pass/18 explicit skip,all42 dated). Serial maintenance tctjr/wdnj9 was clean
with7 candidates each and3 then0 rebuilds. Resume65074 failed before mutation
on doubled GitHub matrix display names, so private cadence remains PAUSED.
Review/merge the strict role-identity correction, obtain fresh PR/main CI,
deploy through the canonical guard and replay all396 production cases before
later clean maintenance and guarded resume. No direct resume, grant repetition
or acceptance waiver. See `docs/bugfix-prod-verification-job-identity-2026-10-17.md`.

## October 16 Production Certification Budget

API/web599defc3 includes merged PR539; local Docker and fresh main gates passed.
Production38888165664's complete tester115 has102 passes/13 explicit skips,
but its job exceeded38 minutes. Certification and private-cadence resume remain
blocked. Split the canonical tester inventory without losing or repeating cases,
retain serial mutation and existing deadlines, and fix initial metric-maturity
waiting without weakening positive stop proof. Candidate regression evidence is
not production acceptance. See `docs/bugfix-prod-verification-budget-2026-10-16.md`.
Do not repeat the consumed test-legal grant or alter GBA/provider/source gaps.

## October 15 IP Controls And Renewal Tracker

Partially implemented under existing J08/M08 and UJ-02/04/26,
IPLF-023/030/032/037. Current portfolio source alerts are one-off; the new
specification requires persistent daily recurrence, independently editable
application/renewal dates and a truthful authorized tracker. The seven new IP
control/layout rows require exact-response and responsive browser proof.
IP15-001..022 in `docs/BUGFIX_IP_RENEWAL_TRACKER_2026-10-15.md` own acceptance.
New source needs fresh complete gates and production certification.

## October 15 Production Replay And Candidate Recovery

PR537/API/web0c82fbb0 and the one-time test-legal manual-IP grant are deployed.
Four production indexing journeys pass, but38693611994 is NO-GO: one unended
tester case, six unstarted October13 cases, a legacy-worker Review epoch race
and a distinct Notice reply-filter failure. The combined candidate coordinates
QA queue quiescence, serial inventory-complete budgets and the disabled Sent
reply filter. Fresh Docker/CI/release/live proof and post-QA private cadence remain
open. See `docs/bugfix-qa-quiescence-2026-10-15.md`. Do not replay the grant;
GBA/provider gaps and historical reopening diagnosis remain unchanged.

PR538 candidate15458561 is not releasable: complete CI has one Calendar browser
failure despite33 successful jobs and clear current-tree scans. The trace shows
the wrong modal, not duplicated API data. Repair dated keyboard lifecycle
synchronization, then require fresh complete amended-source CI/Docker and live
desktop/mobile acceptance. Do not transfer the older tree's security clearance.

## October 15 Worker Environment Acceptance

API/web62243583 and the approved test-legal-only manual-IP grant are deployed,
not certified. Exact production38660900422 exposes worker startup string/int
protocol mismatch and index/Notice failures before October13 live acceptance.
The strict two-field fix has212 scoped passes plus offline real-image startup
proof. Complete fresh Docker/CI/main release and original browser replay remain;
private cadence is held. Details and historical checkpoints:
`docs/RELEASE_RECOVERY_IP_CALENDAR_2026-10-14.md`.

## October 14 Serving Release Recovery

PR535 merged and API/web serve09d79527. Manual IP remains ungranted and release
certification incomplete after guarded preflight failure. Native CI budget and
Windows grant transport corrections require fresh joined acceptance. See
`docs/RELEASE_RECOVERY_IP_CALENDAR_2026-10-14.md`. Preserve all failed evidence;
older checkpoints below are history, not current production identity.

## October 13 Canonical Release Checkpoint

October14 dfa full Docker is NO-GO: 2,996 native passes/one work-bound failure,
8,991 phases; all556 browser cases unexecuted. A separately labelled retained
plan isolates repeated global Team scans, not the bounded docket lookup. The
26f97222 shared IP membership-first correction has166 scoped native passes,
144 SQLite passes and60 exact native supplements; max page work1,279 under
unchanged2,048/128/5s bounds. All failed scopes remain retained. Fresh joined
gates, canonical merge, guarded release and live replay are pending; production
is3dbf, the QA grant is unexecuted and historical reopening is Inconclusive.
See `docs/BUGFIX_IP_CALENDAR_2026-10-13.md` for cause and proof limitations.

The new participant-observation correction has114 scoped native passes/342
phases, preserving105 original identities and111 assertions under unchanged
deadlines/GC/security. Real admission and delayed-preflight controls supplement,
not replace, the failed40e8 hosted evidence. Complete amended-source gates and
exact live acceptance remain pending; no deployed closure or QA grant is claimed.

October14 fresh40e8 CI is NO-GO despite19 prerequisite passes and clean secret
scans. The web gate fails two offline readiness fixtures after a required
timezone read; the a446 local correction has a complete204-file/1,323-pass
frontend replacement, not hosted closure. Native shard3 has373 passes and one
missed directed-wait deadline; its final snapshot contains the expected edge,
and its process-wide GC timing is retained without thread/cause overclaim.
Complete deterministic native and final-source release gates remain required.
The independent099 specialist module passes19 cases with measured executor
bounds; that scoped proof does not accept the joined release. Production is
still3dbf and the approved QA grant is unexecuted. See the October13 bug document.

October14 native gate: frozen655 has2,957 native passes and one genuine5s
specialist-list timeout; its556 browser cases did not execute. The parent join,
not its indexed grant probes, materialized the authorized docket set. The
PostgreSQL per-candidate lookup correction preserves all access/lifecycle
predicates and adds actual executor-work proof. Fresh complete native replay,
joined Docker/CI/CodeQL and deployed acceptance remain required; no old proof
transfers. Adjacent ordinary joins remain audit candidates, not demonstrated
defects. The query bound currently targets the reported alternating-visibility
first-page fixture. Production is still3dbf and the QA grant remains unexecuted.

October14 acceptance correction: J08/M08/US-022..025/FT-042..043 and
FT-078..082 retain non-hearing stable ties and actual loaded hearing navigation.
UJ-02/04/26 and IPLF-037 require recipient-readable delivered renewal content,
not only a queued/delivered status. The complete local content RED has two
failures plus two history passes on3f639af0; current read-path closure is pending.
The QA grant remains approved but unexecuted. Canonical audit ownership is
restored with219 scoped passes across seven complete modules; fresh joined
CI/CodeQL/Docker/main/deploy/live gates remain required. Production remains3dbf,
canonical main30e, historical reopening cause Inconclusive. These scoped results
do not certify the final joined release. See the October13 bug document.

The earlier four-PR batch is merged as main
`30e7229368de013123e9a48db2b19230829ddac2`, tree
`88cf5e4c9a59ea8ad721e69cf2efe7784e5081e0`, identical to accepted `51ecde9c`.
Its complete workstation Docker gate has 2,898 native passes and 540 browser
passes plus ten explicit skips, natural exit zero and sealed artifact/cleanup
reconciliation. Candidate CI/Security/CodeQL passed. Main Security and CodeQL
passed; main CI38399405530 also completed successfully. This supersedes earlier merge/local-gate
checkpoints below, not their retained failed evidence. Production is still
`3dbf364d`; no new deployed closure or scheduler resume is claimed.

The October 13 IP/Calendar scope is draft PR535, with subsequent acceptance
corrections under review and fresh whole-candidate gates required. Actual
production preview reproduces native Excel datetime upload 500 on serving
3dbf, request `ip-native-date-prod-7a0ae37155884f198720b24eda3006b8`; native
baseline establishes JSON serialization cause. Scoped corrections remain
Partially fixed pending fresh Docker/full CI and exact-production browser
replay. Historical reopening cause remains Inconclusive. See
`docs/BUGFIX_IP_CALENDAR_2026-10-13.md` and
`docs/RELEASE_PR533_ACCEPTANCE_2026-10-13.md`.

October14 QA readiness checkpoint: the owner approved one non-billable manual-IP
grant for test-legal only under existing M14/US-041 and IP workspace ownership.
Read-only production inspection finds one manual_active grandfathered_free
subscription with no IP override. The one-shot control preserves plan/status,
other entitlements, providers, configuration and GBA; consumed replay cannot
regrant after revocation. No production grant has executed. Scoped operator
coverage has39 SQLite and29 PostgreSQL passes, and the four governance modules
have47 passes. These do not certify the joined release. Fresh final-source
Docker/CI, canonical merge, guarded execution and exact live browser replay
remain required. The historical unidentified reopening remains Inconclusive.
See `docs/runbooks/test-legal-manual-ip-qa-grant.md` for the operator procedure.

## October 13 IP And Calendar Owner Scope

The two new DOCX specifications extend existing UJ-02/04/26, IPLF-030/032/037
and J08/M08 ownership. Calendar joined court metadata/order and accessible
exact-date overflow are locally corrected; new Docker/browser/canonical-release
proof is outstanding. IP optional-header import, partial outcomes and business
renewal alerts are being implemented against the canonical owners. No deployed
closure follows from the older frozen #533 gate. See
`docs/BUGFIX_IP_CALENDAR_2026-10-13.md` for the complete requirement inventory.

## October 12 Combined Release

October 13 passive evidence checkpoint: **NO-GO**. faff CI failed on a bounded
GC-observer overflow in teardown, not a failed court-history call. The recorder
correction passes both complete affected native modules (37 tests/111 phases)
and retains strict capacity/pairing guards. The original fixture exceeds the
old 512-phase buffer. No production GC, lock or workload-budget change is made.
Full amended-tree CI/Docker and deployed replay remain;
see `docs/RELEASE_PR533_ACCEPTANCE_2026-10-13.md`.

October 13 PostgreSQL strategy checkpoint: **NO-GO**. ba has green hosted CI,
2,854 fresh local native passes and working real browser artifact retention,
but actual Docker strategy generation returns 500. Shared authority retrieval
uses unproven indexed literal columns and a raw availability SELECT; fix its
construction without relaxing the provider write fence or index/work bounds.
Three serial cases and four mobile cases remain unexecuted. Evidence and
remaining complete/live gates: `docs/RELEASE_PR533_ACCEPTANCE_2026-10-13.md`.

The shared structured-read correction has 42 native PostgreSQL and 299 adjacent
unit passes, with all phases and identities reconciled. It preserves the guard,
index eligibility, vector bounds and caller writes. Fresh full CI/Docker and
canonical deployment/live replay remain pending, so release remains NO-GO.

October13 Windows artifact checkpoint: ce has green complete hosted CI and
2,854 fresh local native passes, but Docker stopped after its first browser
shard (272 pass/one skip); 277 cases did not run. Real forward-slash report paths
became invalid extended Windows paths and falsely triggered reparse rejection.
Correct normalization without weakening fences; 50 offline Windows controls
pass. Fresh amended-tree gates and production remain **NO-GO**. See
`docs/RELEASE_PR533_ACCEPTANCE_2026-10-13.md`; all failed evidence is preserved.

October13 browser checkpoint:6fc has green API/coverage/native/web jobs but
complete browser RED (550 cases:532 pass/17 skip/one393px layout failure).
Fix contract wrapping height and prove all tab hit targets before a fresh
complete release. CodeQL552 current SARIF absence is verified, not a provider
or production claim. See `docs/RELEASE_PR533_ACCEPTANCE_2026-10-13.md`; **NO-GO**.

October13 final-candidate checkpoint: dd7 local native acceptance naturally
completed2,853 identities/8,559 phases with one failed global recovery assertion.
Browser acceptance did not run; hosted CI also failed one artifact expectation.
CodeQL552 is under a narrow decoder clarity correction, not dismissed.
See `docs/RELEASE_PR533_ACCEPTANCE_2026-10-13.md` for current proof and remaining
full gates. **NO-GO**; no main merge, production deploy or scheduler resume.

Replacement-freeze proof: the corrected runner passes51 unit controls and252
real PostgreSQL cases/756 phases, including all84 original failed identities.
Complete retained bytes include55 Windows paths over260 characters and33 real
document-storage files. The original RED and both stopped runs remain intact.
Full wrapper/deploy/backup/runner scope passes341 of342 cases; the sole unchanged
skip is POSIX mount policy on Windows. Bounded sanitized future/journal controls
pass24 units and127 selected cases/381 phases (103 PG-marked and24 pure),
including the exact court-worker
node's actual PID/token/Company blocking edge. Historical hosted cause remains
Inconclusive; observability is not a speculative product fix. New frozen full
CI/Docker/browser/live acceptance remains required before merge/deployment.

October13 IST recovery checkpoint: published4eda remains **NO-GO**, not merged
or deployed. Its full hosted API coverage is green; native shard3 has356
passes/one failed directed-blocker proof among357, with every phase retained.
The hosted artifact omitted native SQL/PID/future journals, so the cause is
Inconclusive. Bounded failure evidence/upload correction is under native replay;
no deadline, assertion or production-runtime waiver is authorized.

Local4eda Docker is stopped and Incomplete: first native child completed357
cases/1,071 phases (273 passes/84 failed calls); the second has17 complete
passing identities but no completion. All84 full failures are inspected:
82 expose long Windows fixture paths; two absent blocking edges remain
Inconclusive without retained future exceptions. The runner now needs short
owned runtime storage and verified complete long-path evidence retention.
All owned Docker resources are removed; browser inventory550 was discovered,
not executed. Canonical native inventory is2,853, not an accepted result.
Both pinned secret boundaries, all16 control-plane gates and actual19-package
musl packaging pass on4eda; none substitutes for full replacement acceptance.

Candidate-freeze note: independent review found `row_number` must also reject
arguments. A retained one-case RED proves the gap; the narrow zero-argument
check passes the complete current transport/strategy/deadline/governance scope:
175 cases/525 phases, zero failures/skips, `transport-unit-final-09`. The earlier
44-file/1,749-case finite scope is also explicitly interrupted, not accepted;
fresh full CI/Docker must reconcile both interrupted inventories. No existing
timeout, GC policy, provider-cost fence or caller-write assertion was weakened.

20:20 UTC checkpoint: 7cb CI finished RED with 37 failed API calls across
shards2/5/9; Security and CodeQL are green, not release acceptance. Complete
failure artifacts distinguish the 35 safe-read false positives from two stale
test callers. Accounting now exercises the authenticated contract route with
an invalid-domain native SDK emulator, preserving 8/3 tokens, quota and unowned
generation rejection (whole governance module8 passes). The deadline fixture
uses a typed read, not an arbitrary-text waiver; its fresh full module is due.

Current native fixture proof has126 passes/378 phases, including committed
same-prefix identity and unchanged20/500-recipient notification assertions.
Its original wrapper failure is preserved: the cursor observer misclassified
two expected deferred-FK COMMIT errors; independent retained-record validation
passes161 checks. It does not invent an original source-after or identify the
historical conflicting user's UUID. Owned resources are cleaned up.

The whole-file native driver and revised wrapper controls pass327 of328
selected offline cases; the sole existing Windows skip is POSIX mount policy,
not native acceptance. All27 original isolation cases pass on both shells.
The mixed broad run is explicitly interrupted after a known failure:4329
collected,1192 reported identities, no pytest completion or JUnit. Its prefix
does not certify the release. Fresh exact-candidate full CI and Docker native/
browser inventories must cover every retained identity. Source/remaining
seven-caller acceptance is pending; no main merge or production deployment.

19:17 UTC checkpoint: candidate `7cb0c80c` is published in draft PR533 and is
NOT merged/deployed. All 561 affected cases/1,683 phases and 16 static gates
pass, but hosted API shard2 exposes 35 strategy failures among48. Complete
local replay and all35 directed traces prove two safe reads falsely marked as
writes: the exact existing transaction-local 60,000ms timeout setting and
`row_number()`. Current narrow classification correction passes all48 strategy
cases; fresh seven-caller and caller-write-preservation coverage remains due.

Full local 7cb Docker is intentionally interrupted and Incomplete after two
retained failed calls: court-worker compliance lock timeout and a 500-recipient
fixture email unique violation. Controller exits1 at19:17:31 UTC and its owned
stack is cleaned up; no browser execution or full-native pass is claimed.
Current lock timing proves prompt release, followed by a 1.8158s process-wide
GC interval while the mutation still holds its transaction. It does not prove
the triggering allocation or retrospectively explain the uninstrumented3e
delay. Runner-only fresh-process partitioning is admitted for review, preserving
canonical collection, all phases, GC behavior, workload and original deadlines.
The shared membership fixture now retains full UUID emails and a deterministic
same-prefix regression is prepared; its actual native/500-row replay remains
pending. The original conflicting stored UUID was not retrieved. Production
still serves3db on both surfaces; external gaps remain open and release NO-GO.

18:49 UTC replacement checkpoint: all 20 selected strict-response/native retry/
wire-cap controls pass, including the ten previous failed identities and eight
new private-model controls. Parent's complete 134-case unit scope also passes.
Both preserved RED inventories remain unchanged. The current full 561-case
affected scope, fresh frozen Docker/CI and production release gates are pending;
no main merge or deployed-fix claim follows from these focused greens.

18:44 UTC: complete current affected scope retained 553 identities/1,659 phases,
543 passes and ten failed calls. Eight native failures prove unknown contract
response fields are silently dropped into empty success, preventing expected
rejection/retry. The narrow correction closes all four private roots and four
items, keeping valid empty lists and public OpenAPI byte-identical. Two other
failures are an incorrect fixture floor (4,096 versus the actual 8,192 wire
limit); keep wire/reservation/receipt equality assertions, correct only that
expectation. Complete replacement proof remains required. Fresh full backup/
deployment scope passes 281/282 with one unchanged Windows mount-policy skip.

18:24 UTC checkpoint: frozen `3e56c2cb` Docker02 finished naturally RED at
16:58 UTC: 2,631 passes and two failures among 2,633 native identities, zero
skips/errors, all 7,899 phases retained, and no browser execution. Owned
containers, networks, volumes and controller processes are cleaned up. The
earlier 16:40 progress below is historical, not the final result.

The native lock-timeout and 8.8866s private invalidation remain historically
Inconclusive; neither an observer-order correction nor a focused pass explains
the original delay. Bounded passive timing now retains SQL/GC/transaction phases
without changing original assertions, lock deadlines or the five-second budget.
Full replacement timing proof passes 157 native identities/471 phases; the
private-invalidation instrumentation still needs the full native replay.

Contract transport/source/access fences have 474 focused passes/1,422 phases
on the previous amendment. Review then found rejected returned completions
could escape accounting: current source records sanitized spent usage before
schema/deadline/debit denials, rejects each retained attempt, and uses a
conservative labelled estimate when native counters are missing/invalid. Fresh
native SDK and complete affected-suite proof are pending; old 474 is not
transferred. Route contracts remain byte-identical to frozen3e's OpenAPI dump.

The canonical deployment now requires one completed exact-release SQL backup
after drains and before migration. Native SDK568 proved filter-after-limit can
hide older running operations; unfiltered bounded inventory plus a saturation
rejection replaces that behavior. Missing backup IDs fail closed without a
history scan or duplicate creation. Read-only snapshot at 18:13 UTC contains
194 exact-instance terminal operations, not a future drain/backup lease.
Actual checkpoint creation, full fresh Docker/CI/main/live QA and guarded
scheduler resume remain NO-GO. The pinned statute compiler check passes with
4,496 provisions and unchanged bundle hash; Windows test readers explicitly
use UTF-8. No production/model/provider/financial configuration changed.

16:40 UTC checkpoint: candidate `3e56c2cb` has completely reconciled green CI,
Security/CodeQL, 2,633 native CI cases, 548 hosted browser cases (531 passes,
17 explicit skips) and fresh 1,279-case local web acceptance. Local frozen
Docker02 is still running and contains one real native lock-timeout failure;
no browser, main merge or production acceptance is inferred from that progress.

The complete original timeline disproves pre-release receipt delay as the cause:
its intentional pause returned in 0.0558921s, but an unexplained 4.257497s interval
occurred later before a retained mutation write. A separate observer-order hazard
has RED/GREEN proof and 145 complete focused local passes with original deadlines
and assertions. Historical timeout diagnosis remains Inconclusive; fresh complete
Docker evidence must measure that interval and must preserve the original RED.

Independent active-path review found a P1 on all four contract AI actions:
retrieval transactions persisted through model work, without fresh source/access
finalization. The owned read/transport/finalize correction and bounded source/
policy fences are under regression review in a separate working checkout.
New `test_contract_transport_boundary_20261012*.py` native SDK/HTTP probes and
`ram-2026-10-12-prod.spec.ts` cover the four routes; both browser inventories
discover its two responsive journeys, but discovery is not a passed execution.
Six source-only mock-schema controls pass locally after retaining an initial
empty-source fixture failure. These fixes are Partially fixed, not deployed.

Backup metadata is bound to `perfect-period-305406:asia-south1:caseops-db`:
automated backups enabled, one retained backup, 03:00 UTC start; PITR and log
archiving are disabled. Latest automated backup completed 03:40:53 UTC on
October 12. This is not restore proof or a fresh pre-migration checkpoint.
Six bounded v2 job inventories returned 3,303 terminal executions at 14:52 UTC;
terminal is not successful and a snapshot is not a drain lease. Future document/
court executor jobs are absent on the serving old release. First rollout still
requires real retirement/admission fences, fresh backup and exact-release QA.
External consent/mapping, invoice opening baseline and recovery-drill gaps stay
open; no production, provider, financial baseline or AI fallback was changed.

13:40 UTC security follow-up: real network-disabled Docker scratch export of
frozen2ade admits 17 unlisted app/test canaries (91 files versus74 intended),
while every required builder/material file and prior exclusion survives. This
proves context widening, not actual credential exposure, SDK upload or runtime
image inclusion. Add descendant resets for all six reopened ancestors, retain
the real RED tar, and independently remove each reset in regression controls.
The original2ade full Docker gate remains frozen; amended source needs fresh
complete Docker/CI/main/live acceptance before any deployment verdict.

The amended native context replacement passes all five unittest identities,
including seven real Docker exports (positive plus six independent negative
controls) and actual SDK traversal. Both synthetic engines retain exactly74
approved inputs; SDK excludes34 and Docker35 configured canaries. The first
replacement failed to spawn tools under Windows commit exhaustion; its complete
errors remain retained separately. Superseded2ade Docker was intentionally
interrupted, not certified, and all its owned resources were cleaned up.

Resumed release checkpoint, October 12 IST: the old frozen9c local Docker gate
completed naturally with 2,617/2,623 PostgreSQL passes and six failures, zero
skips/errors; browsers did not run. Its full RED journal/JUnit/diagnostics and
controller completion are retained. Complete narrow replacement proof now has
74 tail cases/222 phases and 24 court cases/72 phases, zero failures/skips,
with original inventories, positive upload/worker provenance, captured migration
head/ancestry, exact final locks and rich default readers preserved. Court
preparation now materializes zero history and both getters remain two SQL;
operation/replay work is equal at histories1/501. Independent review passes.
These are Partially fixed pending full fresh frozen Docker/CI/main/live proof,
not a transfer of the old image's RED or prior staged public green.

Human explicitly requests all open PRs integrated, green CI, local workstation
Docker end-to-end acceptance, canonical merge and guarded production deployment.
Combine the reviewed #531/#532/#533 runtime with green docs-only #534, preserving
its daily GSC/account/privacy instructions and dated history. External consent,
sender/retention/provider mappings, selected fallback activation and financial
invoice reconciliation are unchanged. No new paid probe or monthly baseline.

03:32 UTC: owner-selected exact-19 licensing review is complete for stock
managed-SaaS use with its stated obligations/caveats and unchanged base14.
Final independent local coverage passes 252 Node, four native SDK/Docker and
five static packaging cases. Native contexts retain all 62 approved inputs;
synthetic contexts contain exactly 63 safe files including the reviewed public
example, excluding 17 SDK and 18 Docker private/environment canaries. Original
canary failures remain retained, not evidence of an actual credential leak.
The adjacent deploy dirty-input omission is repaired: original 231 controls
plus 12 native Git controls yield 242 passes/one unchanged Windows skip. Ten
individual RED cases proved omitted registry/material/document/builder inputs.

Frozen 9c CI is FAILED: 9,990 API identities pass/skip as recorded; native
2,623 identities contain six failed calls and the hosted browser never ran.
The incomplete local Docker run retains its failures; neither Security GO nor
30 old staged-image browser passes certify the amended source. The three stale
downgrade expectations now capture the canonical head with retained ancestry;
the upload fixture exercises real admission/worker/source/marker boundaries.
Background execution must preserve its intentional null creator and the
original upload/requesting principal separately.

Correcting the court lock probe exposed a real preparation performance defect:
it hydrated 501 unrelated historical rows/relations before external work.
The narrow source correction honors the existing bounded-load opt-out for
unlocked preparation, preserves default rich reads and reacquires final locks.
Complete final native replacements, independent source review, fresh combined
Docker/CI, canonical main and exact-live verification remain pending/NO-GO.
No production/model/provider/financial-baseline change has occurred.

02:21 UTC: the frozen 9c candidate's hosted Security/CodeQL gates are complete:
139 Python and 252 Node controls, actual host/musl 129 IDs/163 copies, logical
166 IDs/200 locations and zero policy denials/new open scan findings. Main and
PR-ref findings are reconciled separately; historical dismissals remain visible.
The actual local final image retains all 61 material bindings and original
public assets. Its full Docker PostgreSQL/browser gate is still running.

Native gcloud 568 discovery exposed a distinct release blocker: the old
`license-policy/**` reset prunes all 55 operator paths despite passing Docker
and direct Git leaf checks. A separate child changes only this reset to `/*`.
Three native regressions now pass, including all 62 required upload paths
(registry plus 61 materials/document), builder closure, secret/cache canaries
and the old-glob negative control. The expanded fixture's earlier 61-versus-62
setup failure is retained, not a product diagnosis. A pinned SDK Security job
runs without credentials or uploads and always retains discovery receipts.
Child review/full fresh gates, canonical-main merge and live replay remain
NO-GO; no production/model/provider/baseline change has occurred.

01:29 UTC pre-freeze: exact-19 managed-SaaS engineering review is GO with
documented obligations/caveats, not binary-distribution or production approval.
The populated registry binds 61 original material/document paths; base14 remains
unchanged. Fresh Windows coverage passes 124 identities/158 copies/seven scoped
admissions. Fresh logical coverage passes 166 IDs/200 locations/158 installed/42
absent optional, with 19 scoped admissions and explicit dev-only extras. Python
139 cases/417 phases and Node 252 cases pass. Original real-read/graph failures
are retained; CRLF binary reading and absent-native-marker handling have RED/GREEN
proof. Operator records preserve canonical paths outside public assets.

The complete original five-module replacement passes 328/331 with three explicit
environment skips, identical ordered inventory and no selected-source drift.
All 99 worker cases, four packaging and 32 changed-context cases pass; API Ruff,
16 static gates and current E2E typecheck pass. Final web R3 passes all 1,279
identities/200 files; its two observer-delivery fixtures retain original UI
assertions and deadlines. Earlier failures/incomplete wrapper evidence remain
open as historical evidence, not reclassified. Fresh public browsers pass the
previous 29 cases, but the added operator-404 case makes the required inventory
30 and still needs replay. Stock built assets show all three unchanged font
families and no native/standalone Sharp-WASM copies, not live/container proof.
Full new Docker, real musl, hosted CI/security, main and production gates remain
NO-GO. No production/provider/model/baseline mutation has occurred.

Owner selected complete compliance review; this resolves the earlier unanswered
review-versus-replacement choice, not the obligations or release gates. All 19
reported package archives now match their locked npm SRI and original package
metadata. Original notices and bundled version inventories are retained; scoped
admission and independent managed-SaaS assessment are in progress. The 14-term
global allowlist remains unchanged. The actual Windows report covers 124
identities/158 copies and correctly retains seven pre-review denials; it is not
Alpine/musl evidence. The amended Python guard passes all 128 cases with retained
phases and unchanged source pins. Node and actual target-container replay remain
required. Do not equate this checkpoint with completed licensing or deployment.

Combining PR532/533 exposed two unpublished migration heads; the money revision
now follows all four worker-protocol revisions. Graph/SQLite checks pass, but
fresh PostgreSQL upgrade/downgrade and full acceptance are pending. The original
five-module run remains failed (326 passes, two migration setup failures, three
skips); its full replacement is running. Documents-only recovery now independently
caps at five while drain retains 1..100: all 99 owned tests pass. Public notices
have 11 unit passes; fresh build/browser and final-image download proof are pending.
Full amended Docker/CI, canonical main, guarded deployment and exact-live replay
remain NO-GO. Production was last read as 3db on both surfaces; no new deployment,
financial initialization, model promotion or provider activation has occurred.

## October 11 Release Recovery

22:12 UTC: narrow workspace repair is independently reviewed with 117 passes/
351 phases, 107 standard units and current-guard actual musl R2. It checks
129 identities/163 copies and still blocks eight policy entries. Retention
repair passes 38 Windows cases/114 phases; finish independent review and prove
Linux/current full amended Docker/CI/main/live acceptance. Original R11 missing
attachments are not recovered by fake controls. Ruff/16 static gates pass.
Owner license review/replacement remains unanswered. API/web still serve 3db
at 22:08:49 UTC; no merge/deploy, financial initialization, activation or
primary promotion. Separate Google processing/retention review stays open.

21:47 UTC: d829 R11 has completed results (2,344 native passes; browser
540 identities/530 passes/10 explicit skips/no failures or retries), final API
health/worker state and owned cleanup. Do not close its artifact gap: 28 path
attachments were cleared, including the actual Drive receipt/seven-unit
transcript. Add and prove per-invocation retention. Actual musl production
license coverage is 129 identities/163 copies; strict policy correctly denies
eight identities, pending the unanswered owner review/replacement decision.
Fix the independently found workspace-link target exemption and retain its
RED/GREEN proof. Complete amended Docker/CI/main/live remains mandatory; PR533
is still draft/unmerged at d829, with no runtime or primary changes/deploy.

20:55 UTC: d829 hosted CI is fully reconciled, including 540 browser identities
(523 pass/17 skips/no retries); frozen Docker R11 has all 2,344 native passes
but browser/final-health acceptance is pending. Test-code cleanup in the separate
security child passes 45 cases/135 phases. Keep the dynamically used migration
fixture; alert 550 was dismissed with independent four-case native proof. Require
a new exact-ref scan for the four actual cleanup findings. The nonempty license
guard exposes existing out-of-policy licenses. Owner review or replacement is
pending, and Windows/glibc inventory is not Alpine/musl runtime coverage. Keep
full amended Docker/CI/main/live gates open. Production API/web still serve 3db
at 20:55 UTC; no merge, deploy, financial baseline or provider activation. Exact
Gemini fallback selection does not authorize global processing or promotion.

20:27 UTC: current d829 hosted native/API inventories and combined coverage
are reconciled, but its browser/Docker R11 are still running. Security has five
open PR-instance quality findings despite a zero unqualified alert listing;
the license job uploaded an empty report. Test-code cleanup and nonempty exact
workspace production-license admission are being implemented in a separate
child. Prove the dynamic migration fixture before false-positive disposition.
Keep these gaps and full amended Docker/CI/main/live acceptance open; no new
deployment, provider activation, primary promotion or financial initialization.

19:17 UTC checkpoint: R10 is completed failed, not still running: 2,291/2,301
passed, two call failures/eight setup errors, browser unrun. Original evidence
and owned cleanup are reconciled. Amended six-module R4 reports 202/202 native
passes; R3's one receipt-shape failure and pre-test R1/R2 failures remain retained.
The former strong auth lock gives four intended negative-control failures.
Twenty-eight offline receipt controls, Ruff, E2E typecheck and sixteen static
gates pass. Full amended Docker/CI/live and uploaded-artifact retention remain
open; original upload latency is still Inconclusive. Runtime/primary/October
and production remain unchanged; Gemini activation is not authorized or done.

Add bounded configured-DSN admission for native fixture names: eight R10 setup
errors are not product call failures. Preserve failed evidence and rerun every
affected case. Hosted a770 CI passed, but selection/Drive receipts and the
seven-unit transcript were omitted before upload; persist selected sanitized
files and reconcile the next actual artifact. Full amended release stays open.

R10 on `a770f6cd` remains in progress with two complete inspected native
failures. Correct the pairwise auth/writer orchestration and explicitly select
post-storage upload admission while retaining original deadlines and assertions.
Keep the original upload preflight latency Inconclusive; add passive timing
receipts and require complete affected/adjacent, Docker, CI and exact-live replay.
No prior hosted or local green gate certifies the amended candidate.

47 CI `38156566072` failed one stale header-expression assertion; browser
acceptance skipped. Preserve all failed evidence and the no-paid fence.
Replacement passes 44 API / twenty offline browser cases, with exact inventory
agreement and no skips/retries; 532 standard browser identities are discovered.
Fresh full acceptance is required. R9 was intentionally superseded with 1,075
passing calls/no completion; retained raw evidence is not amended acceptance.

R8 on `3ca46ae5` stopped before native/browser tests on a noncanonical image
handle from the real caller. Caller/inspection guards are being corrected;
failed raw evidence is retained. This is still NO-GO, not a deployed repair.

Latest checkpoint: bf2 hosted CI is fully green, but exact-bf2 Docker R7 is
NO-GO: 2,301 native passes / 6,903 phases; desktop 490 passes / five failures /
12 skips, with four mobile tests and final health unrun. All five failures are
retained and individually inspected; no common product cause is established.
New native/browser database isolation, fixture receipts and loopback transport
controls require complete amended acceptance. Production still serves 3db at
15:38 UTC. No merge, provider activation or primary promotion has occurred.
[Current checkpoint](runbooks/AI_BUDGET_RELEASE_2026-10-11.md).

Current `9667ad02` hosted gate is NO-GO: native shard 1 timed out at 12 minutes
after 571/576 passing calls, without completion/JUnit. The other three native
shards and all API/web/security checks passed, but hosted browser acceptance
skipped. Retain the incomplete gate; lower native work per runner using eight
shards with at most four simultaneous runners and unchanged timeout/inventory.
Fresh amended acceptance remains required. Frozen Docker R5 continues separately.

NO-GO: earlier PR #533 hosted CI was green, but `67fab368` failed PostgreSQL
shards 1/3/4 and its aggregate; cancelled shard 2's retained native journal also
completed with one failure. The shared fixture's no-paid
marker correctly excluded live fallback; preserve that fence and test human
routing only with offline emulators. Separate reviewer-found stale authority
grounding and credential/deadline gaps have source amendments, not release
certification. Original retrieval metadata/excerpts, current bounded source
hashes, final-save locks and credential/admission deadline checks need complete
amended Docker/CI and exact live acceptance.
The frozen affected/adjacent replacement has 762 passes across all 24 files,
including 39 PostgreSQL cases, 2,286 phases, no skips and exact retained
collection/JUnit/hash agreement. It does not supersede the full release gates.
The recorded local Docker R2 failed
one of 2,262 PostgreSQL cases before any browser phase. Recover the missing
checkout/evidence with fresh tests. Court-write hydration is bounded in source,
with intended RED and 68-case PostgreSQL GREEN; original timeout remains
Inconclusive until stronger proof. Corpus finalization controls passed 154/154.
Production remains `3dbf364d`; complete amended Docker/CI/main/live proof is
required. [Investigation](runbooks/MATTER_COURT_WRITE_BOUNDS_2026-10-11.md).

## October 11 AI Money And Provider Gate

New scope: owner-selected `gemini-3.5-flash-lite` recommendations fallback,
not a primary promotion. Default managed activation remains off pending global
processing/retention and runtime review. Preserve October and share November's
INR 10,000 ceiling. Docker R3 on `5a66c091` was intentionally interrupted
(169 passed calls/no completion); replace it after the fallback amendment.
No old or scoped green result certifies the new tree or live provider.
R4 on `67fab368` was interrupted for these corrections: 2,270 collected,
80 completed calls, 241 phase records and no completion event. Preserve its
raw journal; the 26 passing exact-image public tests do not close that gate.

In progress / not production-certified: shared INR 10,000 paid-AI admission,
October exemption, model request compatibility, detailed recommendation guide
and a model-neutral public article. Require complete money/transport/concurrency
regressions, fresh Docker/Playwright, green CI, canonical main and exact live
replay. Gemini migration/fallback remains unverified and cannot exceed the
shared ceiling. No October billing baseline or provider-quality result is
invented. [Assessment](AI_PROVIDER_BUDGET_GEMINI_ASSESSMENT_2026-10-11.md).

Adjacent-path review reproduced financial-denial misclassification in corpus,
statute/predictive and summary workflows. Candidate amendments preserve source
files and accepted classifications, halt batches, defer summaries without
spending transport retries and annotate compliance's deferred optional AI phase.
J05/M04 and J08/M08 join the existing J09/M07 and J14/M14 scope. Full combined
native, Docker, amended CI and exact-production proof remain required; the first
Docker journal is incomplete, not a pass. See the [release evidence](runbooks/AI_BUDGET_RELEASE_2026-10-11.md).

## October 11 Browser Contract Repair

Finish full fresh Docker/CI/SARIF and exact-production replay after reviewed
two-spec correction `91486e85`. Earlier5f browser completes490 pass/17
unverified skip/five contract failures, not green. Docker307 R3 is retained
as incomplete at623 passed calls, no finished event/JUnit. Do not relabel
those results or the unexecuted two-reindex/download journeys as accepted.
Production remains3db; license policy, Google exclusion and owner-kept
dependencies remain open. [Evidence](bugfix-document-worker-production-2026-10-10.md).

## October 11 Container Input Regression

Reviewed packaging fix and twenty regression controls are integrated at
`19f12ec8`; independently owned frozen-runtime local replay has557 passes,
one known POSIX-only skip, stable source and dependency hashes. Earlier5f
native backend replacement reconciles9,074 unique passes/two opt-in or
platform skips and all six original PG failures corrected. Finish the new
actual-builder CI gate, clean final-image Docker and exact production replay.
This checkpoint is not a new merge/deployment or production-green claim.

NO-GO: finish the actual web container's missing shared-helper dependency
closure, both ignore policies and a real web-builder CI gate. `5f4e70a8` has
528 local passes/one unverified POSIX skip and clean actual SARIF, not complete
frozen-runtime/full-image/live proof. Its first Docker build fails before
PG or Playwright; preserve that failed evidence. Finish complete fresh native
CI/Docker, merge to canonical main and guarded exact-release production replay.
Serving `3dbf364d`, paused private cadence, missing independent Docs/Court
resources, unchanged license-policy rejections and owner-kept dependencies
remain open. [Details](bugfix-document-worker-production-2026-10-10.md).

## October 10 Live Certification Failure

NO-GO: PR528/522 are deployed as exact main `3dbf364d`, but the complete live
341-case inventory has 320 passes, 18 unverified skips and three failures.
Finish atomic document claims, no-transaction I/O, crash recovery, no-paid
propagation and final-source full release gates. The old zero-byte secret
scan replacement is merged in PR529 onto main `dfda0eb3`, with nonempty hosted
proof, while API/web still serve `3dbf364d`. Complete the worker handoff and
final-image gates, including the separate post-index compliance persistence
barrier. The replacement license inventory has 19 policy rejections among
200 runtime locations after SPDX OR repair; 140 native/hosted controls pass
and its file-read-race alert is fixed, but the draft remains held by unchanged
license policy. License/external consent and
Google exclusion remain open. Private cadence stays paused until certification.
Candidate `e0fc0044` now passes complete scoped 120-case actor/compliance/
governance replay and 12 control-plane commands. These are not full Docker,
PostgreSQL interleaving, hosted CI/SARIF or serving-release browser proof.
Full evidence, current verdict and required replacement:
[document execution and production certification](bugfix-document-worker-production-2026-10-10.md).

Draft `1d5eb65b` still has seven complete API failures and an interrupted
2,511-identity PostgreSQL gate (449 not started). Required-runtime dependency
selection, unchanged-deadline eight-shard partition controls and downgrade
units complete local 76/76. Finish dated pre-feature migration fixtures,
native rolling-reader/recovery and retained-root fence coverage, worker
replacements, CodeQL 540, then complete Docker/CI and exact production replay.

Checkpoint `9b524ab6` integrates the reviewed test corrections and completes
109 changed unit/SQLite cases/327 phases with no skips/errors. Its actual
three-language SARIF is clean; CodeQL540 is fixed, not dismissed. Refreshed
control-plane commands pass. Finish every native PostgreSQL failure in
CI38071812851, including the legacy positive child-row fixture that currently
stops before the execution guard, then full Docker and exact live replay.
Serving production is still `3dbf364d`; no new deployment is certified.

## October 10 Summary Gate Repair

NO-GO: integrated `a8979a41` completes 66 Python passes/198 phases and 42
Node 22 cleanup passes with exact native inventories, unchanged assertions
and budgets. Bounded startup and failure-safe cleanup are implemented locally;
full fresh Docker/CI and guarded production acceptance remain pending.
Keep all external dependencies and original failed evidence open/preserved.
[Details](bugfix-production-acceptance-and-security-2026-10-09.md).

## October 10 E489 Release Checkpoint

NO-GO: full Docker PostgreSQL completes 2,235 passes/6,705 phases; browser
partition one completes 252 passes/one unverified skip/one summary timeout,
leaving 254 discovered browser identities unexecuted. Full hosted CI passes
on this exact tree, but production remains b1 and main has 28 open alerts.
Repair bounded fixture startup and independent cleanup, then run the complete
fresh replacement and guarded live release. Retain the inherited license,
Google exclusion/consent and user-kept provider/privacy dependencies. See
[native evidence and closure boundary](bugfix-production-acceptance-and-security-2026-10-09.md).

## October 10 Participant-Fence Integration

Before release, finish adjacent Company-disable delivery correction `e3f16940`:
complete 42-case dual-database baseline has 12 active passes/30 genuine product
failures and 126 reconciled phases. Replay new/fallback and retained internal/
IP/portal/external admission, native external claim/disable winner orders and
original all-SQL limits. Company replacement passes 260 combined cases/780
phases. Four late-grant worker failures in a separate complete 16-case baseline
are corrected in `20f3f72b`. Complete replacement on `e1a8182c` passes 128
cases/384 phases in eight files, zero skips/errors, exact JUnit and unchanged
source. Updated native replacement passes 115 cases/345 phases, both Company
claim/disable orders and unchanged total-SQL limits 394/400 and 7,114/7,600.
Complete Docker/CI and the discovered Calendar browser on the exact production
revision remain required. Earlier passes below
are source checkpoints, not final release acceptance.

**NO-GO / not deployed.** Combined `ea625cac` passes 75 complete API
cases/225 phases and all 1,234 frontend cases in 197 files, zero skips,
exact discovery/JSON/JUnit agreement, unchanged frontend hashes and fresh
web build. Native downstream participant/finalizer checkpoint passes 102
cases after evidence-fixture corrections. Its filtered SQL tally is not total
query proof; full accounting exposes 17,621 statements for 500 recipients
against 7,600. Shared live batch visibility `bcde1467` passes 107 cases/321
phases across SQLite and independently migrated PostgreSQL, one SQL per batch.
The integrated fanout passes unchanged all-statement limits (394/400 and
7,114/7,600) with 20/500 notifications delivered. Complete Main adjacent-policy,
notification and expanded isolation/nested-query gates pass 69, 26 and 42
identities respectively. Automatic Calendar suggestion's pre-existing wrong
filter signature is corrected with 56 dual-database replacement passes;
this does not prove actual Google/Outlook OAuth consent.
Complete final native races pass 108 identities/324 phases with exact JUnit,
source identity and clean owned-database teardown. Complete combined backend
integration passes 218 cases/654 phases in 12 files, zero skips.
Then run complete Docker/CI/security, canonical merge, guarded deployment,
complete production matrix and later clean cadence. Retain all failed receipts
and owner-kept external dependencies. Detailed evidence:
`docs/bugfix-production-acceptance-and-security-2026-10-09.md`.

## October 10 Interrupted Browser Evidence

Release remains **NO-GO / not deployed**. Independent review reproduces lost
completed browser outcomes on hard interruption: the existing final-only
reporter remains fail-closed, but its diagnostics disappear. The candidate
adds bounded, exclusive, fsynced privacy-safe collection/attempt/error receipts
and full final-report reconciliation. Complete two-file local proof is 139
passes/417 phases with exact JUnit agreement, including actual Node termination
and 27 first-write reporter controls. This is not browser or release acceptance.
An overlapping formatting change makes the later 174-pass four-file checkpoint
non-frozen; rerun its complete stable inventory before certification. The
downstream participant repair, final Docker/CI/main/security/live gates and
external consent/privacy/provider dependencies remain open. Detailed receipts:
`docs/bugfix-production-acceptance-and-security-2026-10-09.md`.

Stable incremental-evidence replacement now passes all 180 cases in four
complete files/540 phases, zero skips, plus 32 reporter controls. Real installed
Playwright replays six browser-free cases (four expected, two skipped) and
validates native receipts; actual global-setup failure remains incomplete.
Invocation startup is durable before collection, but the public adapter may
defer early errors. No private reporter protocol or false early-error guarantee
is introduced. These are scoped controls, not final release acceptance.

## October 10 Frozen C7 NO-GO

PR #528 is not releasable: frozen `c7dfdc5c` completes PostgreSQL (1999 pass)
but Docker has two browser failures and 254 unexecuted identities. Downstream
document-compliance provenance creates a real `40P01` parent/actor deadlock;
the historical FAQ expectation is stale. Hosted CI separately fails that FAQ
and lacks full structured browser collection/outcomes. Repair the entire
downstream participant fence, preserve actor/null semantics, reconcile the
corrected 505-case standard browser inventory and 40-case read-only public
gate, and require fresh CI/Docker/main/security/live acceptance. No failed
evidence is overwritten and no production closure is claimed.

## October 10 Integrated Follow-Up, Final Gates Pending

Integrated `e0004687` completes the scoped follow-ups: 257 edge/admin API
passes, 1,225 frontend passes and 335 report/deploy passes plus one explicit
POSIX-only Windows skip. Native forwarding, Windows CLI resolution, strict
readiness and exact report identity/outcome proof are implemented. PR #528
remains draft/NO-GO until fresh final-head Docker and current hosted gates,
canonical merge, guarded deployment and complete live replay. Production
remains `b1d3fb23`; old frozen Docker proof does not cover the later source.
Evidence: `docs/bugfix-production-acceptance-and-security-2026-10-09.md`.

## October 10 Frozen Docker And Follow-Up Repairs

Frozen `99297e17` completes fresh Docker acceptance: 1992 PostgreSQL passes,
5976 reconciled phases and 503 browser identities (495 passes, eight unchanged
known skips). This supersedes the earlier incomplete local gate, not failed
production certification. Current-head CI still fails two missing page tests
and the authorization-dependency sweep. New tests reproduce inherited demo
source names bypassing 404; actual edge configuration does not authenticate raw
forwarded throttle identities. Native success/skip production evidence also
needs always-retained privacy-safe capture. Scoped repairs are in progress.
PR #528 remains draft/NO-GO; production is still `b1d3fb23`. Final repaired-head
Docker/CI/security, guarded main deployment and full live replay remain required.
See `docs/bugfix-production-acceptance-and-security-2026-10-09.md`.

## October 9 Serving-Release Acceptance And Security

PRs #525/#526 are deployed as `b1d3fb23` on API/web, superseding older
not-deployed checkpoints below. Production run `37909107955` fails five
complete journeys (276/299 pass, 18 skips); the product is not certified green.
Issue #527 and 28 main scan alerts remain open while auth/provenance, private
invalidation, storage and dependency repairs are validated. PRs #520/#522 and
SEO issues #513/#515 are included; Google exclusion and Calendar consent stay
separately unverified. Evidence and gates:
`docs/bugfix-production-acceptance-and-security-2026-10-09.md`.

## October 9 Merged-Main Cursor Blocker

PR #525 merged as `47e3554c`, with the exact Docker-accepted `df6c971f` tree:
1938 PostgreSQL passes and 467 browser passes / eight known skips. Merged-main
CI `37889146392` nevertheless finds a real custom cursor-plan counterexample:
9803 family keys are scanned/sorted before the next page. Deployment remains
blocked; production still serves `b20f86bd`. A deterministic stale-histogram
regression reproduces 10005 family-row work and passes the narrow InitPlan
cursor repair. Complete replacement gates and production replay remain open.
See `docs/bugfix-patent-cursor-plan-2026-10-09.md`; older checkpoints below
remain historical. Calendar BUG-003/004 still require real Google consent.

## October 9 Docker Counterexample

The later retained-history replay supersedes the scoped 89-pass checkpoint:
canonical IP ACL work scans global active grants repeatedly, and an isolated
fresh regression exposes global family-PK traversal. Shared ACL/tenant-seek
repair now passes 112 affected-file cases plus a deterministic successor case
and 60 bounded plans. Complete replacement release acceptance remains open.

PR #525 / `82ccf412` has green CI but is **not deployed**. Complete Docker r3
reconciles 1,931 PostgreSQL identities: 1,930 pass and the patent-family scale
test fails on 11,437 buffer accesses. Its generic plan scans/sorts all 10,001
wide family rows despite bounded unique docket probes. Preserve earlier
failed/incomplete Docker attempts; browser execution in r3 never starts.
The narrow outer-key replacement now passes its complete 89-case affected-file
gate, including 32 bounded page plans, 16 bounded hydration plans, complete
5,001-ID pagination per scale and warm-identity races. Fresh committed-candidate
CI, full Docker/browser and production gates remain open. Production API/web
still serve `b20f86bd`; Calendar consent
remains unverified. See `docs/bugfix-patent-outer-pagination-2026-10-09.md`.

## October 8 Final Release Evidence Gate

`888a2c92` passes the four hosted PostgreSQL shards after the bounded docket
lookup repair; full CI is still running. The Docker launcher now needs unique
native browser execution reports, reconciled completion and discovery-output
isolation before freezing the final candidate. Scoped guard/real-browser proof
is not full Docker or production certification. PR #525 remains not deployed
and production still serves `b20f86bd`; retain the earlier failed/incomplete
evidence. Details: `docs/bugfix-private-authority-followup-2026-10-08.md`.

## October 8 Private Authority Follow-Up

Production `b20f86bd` remains uncertified. Quiescent maintenance `kxm4s`
rebuilt two tenants that immediately failed canonical-source integrity;
read-only persisted evidence confirms whitespace-normalization disagreement
on eight current Matter sources. Separate real PostgreSQL races confirm
pre-existing Company/actor cycles beyond PR #524's document-version fix.
Repairs and full regression/release gates are in progress, not deployed or
closed. Details and retained failed evidence:
`docs/bugfix-private-authority-followup-2026-10-08.md`.
PR #524 is merged as `f146ad8c` and its main CI is green, but has not been
deployed. Follow-up local evidence includes the 302-case Matter/notice gate,
173-case inbound/outside-counsel gate, 229-case client/portal gate and two
desktop/mobile notice browser journeys. These are overlapping scoped gates,
not combined Docker or production certification. The isolated migration-order
proof also passes both orders and the complete eight-case patent file; IP final
acceptance now passes 599 tests across 18 complete files with exact phase/XML
reconciliation. One frozen candidate still requires full Docker and new PR CI.
PR #525 is still open and not deployed. Candidate `e9faae03` exposed CI-default
race evidence stored inside the upload root, stale OAuth lock-owner expectations,
dated browser inventory drift and a real Gmail attachment caller-contract 502.
The harness/static-analysis correction passes its complete 531-case gate;
OAuth replacement passes 216, caller-ownership/upload coverage 470 and the
Gmail affected-file gate 425. External-Connection ownership has another 120-case
PostgreSQL proof. These inventories overlap and must not be summed. Independent
reviews found no remaining actionable blocker in the repaired shared ownership
guard or Gmail admission. Full committed-candidate CI, Docker and serving-release
verification remain open; current collection selects 1,743 PostgreSQL cases.
The final helper-caller inventory additionally found Drive content import still
using the obsolete contract. It is a known release blocker, under repair with
PostgreSQL and emulator-backed browser coverage, not deferred adjacent work.
The later `2d52545f` inventory supersedes that count with 1,929 PostgreSQL
cases and 475 app/Docker browser cases. Drive's complete corrected local gate
passes 369 cases and all five desktop/mobile browser cases; it is not production
closure. Hosted CI completes with two failing tests: a selector-contract mismatch
(replacement whole-file 16/16 passes) and a patent 10,000-row query timeout.
Real plans plus a failing work-bound regression confirm tenant-wide authorization
before sorting; optimization and final committed-candidate acceptance remain open.
API CI shards now also need unique incremental journals, XML and selected-file
inventories retained with coverage; that workflow correction passes 38 local
tests and is committed in `329175eb`; hosted evidence reconciliation confirms
all thirteen API sessions, 510 files exactly once and 7,289 identities, with
5,358 passes and 1,931 classified skips. That candidate's PostgreSQL shard 2
fails the strengthened work bound:
an ordered outer barrier still permits 1,010,427 docket rows examined through
a company-only inner scan. The complete 252-case local pass is limited evidence,
not a permanent repair. Its Docker attempt is interrupted during image builds
before PostgreSQL/browser execution; preserve it as incomplete and replace only
after the bounded-identity lookup is proven. PR #525 is still not deployed.

## October 8 Production Acceptance Follow-Up

Calendar repair PR #523 is deployed as `b20f86bd`; both services route 100%
to that revision and main CI was green. Exact-release verification
`37716144183` failed the 393px patent source correction with a Cloud SQL
deadlock. Repair worker/autoflush and adjacent document-writer ordering, then
repeat fresh Docker, CI, canonical release and complete production acceptance.
Private cadence stays under its guarded hold. Actual Google consent for the
owner-authorized account remains outstanding; both workbook bugs remain
**Inconclusive**. Evidence: `docs/bugfix-patent-source-deadlock-2026-10-08.md`.

## September 14 Release Engineering Checkpoint

Recorded 2026-09-14 by the release-engineering handover session; the
Codex-owned queue and the ownership ledger are unchanged. Release verdict for
the programme remains **NO-GO**: BUG-013 and BUG-014 stay **Inconclusive**, the
catalogue inventory is incomplete, and the 25 IP slices are unchanged. This
entry records what was proven about the current candidate, not a closure.

- Candidate `20e34129d58d4218849872cd8c22e76a5b2a631d` (`main`, PR #461) is
  validated but **not deployed**. Production still serves
  `3681517726993b7b59e2ab7bd342b86de729627f` (API `caseops-api-00451-b57`,
  web `caseops-web-00428-77v`). The delta is migration
  `20260913_0001_ip_filing_transactions` plus the IP filing-transaction slice.
- Gates passed on the candidate: CI `34766275625`, Security `34766275620`,
  CodeQL `34766275618` (all `main`, 2026-09-13); nine contract validators and
  both change gates green locally; migration graph single head. Fresh local
  Docker acceptance (`scripts/verify-docker.ps1`, detached worktree, Node
  22.14.0 hash-verified, source fingerprint unchanged across build, browser
  and certification): PostgreSQL + pgvector suite **388 passed, 0 failed**;
  Playwright against Docker + PostgreSQL **191 + 187 + 4 passed, 6 skipped**.
  The six skips are local-inapplicable by design - one provider-gated Pine
  Labs payment link and five exact-deployed-release/production-Matter
  assertions - and are covered by the recurring production workflow instead.
  Retained: `postgres.xml`, `postgres-results.jsonl`, proxy logs.
- Recurring `Prod verification (Playwright)` on the serving release passed
  three times (`34753951907`, `34766559670`, `34780794244`): ram-batch 122
  passed / 7 skipped, statute sources 113/113, patent 23/23. The seven skips
  (BUG-012 x3, BUG-016/018/019/021) and the always-skipped IPLF-037B renewal
  step (no approved fixture IDs configured) are standing `Inconclusive` items.
  The canary-survival property (retained answers, exports, search,
  autocomplete, count, scope discovery all revoked without reopening the
  terminal fixture) is exercised on every run by
  `iplf-066b-private-retrieval-2026-08-31-prod.spec.ts`.
- Every CI failure on `main` since 2026-09-12 was root-caused and is already
  repaired by a later commit: stale release-managed statute rows (`ef809f21`),
  IPLF-063B review detail (`36815177`), BUG-002 structured search latency
  (`439fa1d6`), mid-run release flip (`a710263e`), one pytest attribute
  (`0de9d641`). No recurring signature remains open on `main`.
- `scripts/deploy-prod.sh 20e34129d58d...` was prepared from the validated
  detached worktree and **not executed**: the workstation's automation policy
  refused the production mutation. It is an operator action. Merging PR #462
  first would advance `main` and invalidate this candidate's acceptance;
  deploy `20e34129` first, then merge.
- PR #462 (`claude/release-engineering-20260914`): EH-SGR-06 fail-open
  controls closed with falsified regressions; enterprise-ledger integrity
  repaired and pinned by tests; EH-SGR-05..16 re-verified (nine unchanged,
  three partially fixed, only 06 closes). Codex automated review did not run
  (reviewer usage limit). Its own Docker acceptance is still required before
  it can be a release candidate.
- Not started, with reasons: client-data catalogue acquisition for
  `constitution-india`, `income-tax-1961`, `motor-vehicles-1988` and the
  `cpc-1908` page inventory (official-source work under RAM10-S2, not code);
  BUG-014 court identity (owner clarification outstanding since Sep 10);
  EH-SGR-10 pagination (two web surfaces consume the unbounded list, so a
  server bound alone would silently truncate - a bounded UI+API slice).

## September 10 Workbook In Progress

BUG-013 and BUG-014 remain **Inconclusive** pending complete local Docker and
exact-release production Playwright acceptance. They extend the existing
catalogue and hearing work; they do not create duplicate modules. Fresh
production inspection confirms 17 of 23 Acts have zero selectable provisions,
and three screenshot Matters lack both CNR and court identity. Never enable
unverified provisions or guess a court from party names. Source reconciliation,
journey/test mappings, root causes and release gates are in
`docs/bugfix-ram10sep-2026.md`. Release remains **NO-GO**.

Local checkpoints now include 1,012 integrated frontend tests, 308 combined
hearing/provider tests, 102 catalogue API tests, 12 isolated compiler tests and
289 preservation/governance tests. These overlapping, source-pinned inventories
are not one final release gate. Hearing concurrency follow-ups and the complete
Docker browser candidate still require acceptance; neither workbook issue nor
any of the 25 IP slices is closed by these counts.

## September 09 Execution In Progress

Owner: Codex, with user-authorized parallel implementation agents. Release remains
**NO-GO**. The catalogue and 25 IP slices are not relabelled complete while their
requirements and integrated proof remain outstanding. Provider repair now includes
durable leases, post-transport authorization, conservative spend reservations,
free asynchronous refresh-status recovery and a bounded 18:00-20:00 cadence.
The first PostgreSQL provider gate passed 8 tests. A broader offline provider
run passed 68 tests and exposed one obsolete cost assertion; its correction and
new adjacent-path tests are still being verified. Cold-start changes and tests
are integrated, with three sidecar local HTTP runs below 30 seconds; this is not
production or integrated release-image certification. Exact ownership, milestones
and gates: `docs/ip-implementation/closure-execution-2026-09-09.md`.

## September 08 Workbook And Expanded Candidate (Historical Snapshot)

Owner: Codex. Release verdict: **NO-GO**. BUG-011 remains **Partially fixed**
under the existing BUG-010 catalogue scope (J05/J07, MOD-TS-017, US-046A-D,
IPLF-006). BUG-012 remains **Inconclusive** (J08, MOD-TS-006, FT-078-082).
The two workbook rows do not create duplicate programme work.

The uncommitted runtime fingerprint `f0a13e53a55d6c52d9f8530764777e1d9cadc6c3`
passed fresh Docker acceptance: all 204 PostgreSQL tests and 310 Playwright
tests, with five explicit browser skips (four production-only and one payment
provider). The hearing journeys cover CNR, case-number/court and a supported
record beyond 50 rejected records, with actual dates and reload at three widths.
All 2,941 current source records were checked; this does not prove a complete
catalogue. Source selection, attachment and reload passed at 393/768/1280px.

The full offline API run had 4,276 passes, 200 skips and ten storage-exhaustion
failures/errors. Every affected node passed with corrected executable storage.
Together with PostgreSQL, native-model, Windows and focused supplements, all
4,496 currently collected identities have passing observations. This is composed
evidence, not a clean single current-source full run or release approval.

Open: eight existing Act editions and wider source packs; provider transaction,
durable-claim and crash-recovery repair; whole-tenant nightly throughput;
party-only identity discovery; all 25 unfinished IP slices; production acceptance.
Real-scanner HTTP upload/download, rejection, outage and recovery passed locally,
but cold readiness varied from a failed 30-second gate to a 29.66-second pass.
The earlier 19.36-second result was a scanner-service check, not HTTP upload
proof. The reported 53-second production latency remains open.

Canonical detail, failed attempts, source provenance and next acceptance:
`docs/bugfix-ram08sep-2026.md`. Programme ownership and remaining work:
`docs/ip-implementation/catalogue-ip-completion-2026-09-08.md`.

## Earlier September 08 Expanded Catalogue Checkpoint

Codex owns the expanded BUG-010 / RAM05-STATUTES scope (J05/J07, MOD-TS-017,
US-046A-D, IPLF-006) and all 25 unfinished IP slices. Baseline production is
`5145fb3a4b51b26af116220ff10a7389bde6324d`; older pre-deployment notes below
are historical, not the current serving identity. This new candidate is not
committed, deployed or certified.

The source audit found a real retained-data defect: BNS section 358 omitted
subsection (4) on PDF page 111. The candidate restores it and adds a regression.
BSA's 170 sections and complete certificate Schedule, NI's 155 numbered
identities and retired Schedule, and the Limitation Act's 32 sections plus
complete Schedule are compiled from retained official bytes. Eight source
documents yield 2,049 identities (1,987 verified, 60 retired, two quarantined).
These are source-bundle counts, not fresh database or global-completeness proof.
Fifteen existing Act editions and four retained editions' wider page inventories
remain incomplete. The Income-tax Act, 2025 successor and IP source packs are
additional required scope. Incorrect, missing and incomplete publisher files
are recorded, not admitted as complete law.

A cold-start candidate removes duplicate route cloning and serial scanner/API
initialization while preserving required scanner readiness. Its OpenAPI is
byte-identical to baseline. Focused offline Docker startup/deployment checks
pass 111 tests; full integrated acceptance and production latency remain open.
All 25 IP slice statuses remain unchanged: no new IP workflow is complete in
this checkpoint. Existing family/application/party/priority work must not be
reimplemented just because older notes call it pending.

Authoritative new work map: `docs/ip-implementation/catalogue-ip-completion-2026-09-08.md`.
Source candidates and gaps: `docs/ip-implementation/catalogue-sources-2026-09-08.json`.
`python scripts/audit_statute_catalogue.py --require-complete` must fail while
this inventory is partial. BUG-010 is **Partially fixed**, not closed; the
expanded release verdict is **NO-GO** pending implementation and full acceptance.


September 08 follow-up pre-deployment checkpoint: PR #458's release
`2664ee29` is deployed, but its production certification failed on three stale
contracts and sixteen HTTPS-to-HTTP patent setup redirects. The repaired local
Docker candidate now passes 4,198 API, 192 PostgreSQL, 968 frontend and 275
browser tests. All 194 API skips have exact passing supplements; the five
browser skips remain explicit. All 1,689 statute records and 23 production-shaped
patent journeys pass locally. Committed-source, PR/main CI and exact-production
acceptance remain required before certifying the follow-up release.
See `docs/ip-implementation/evidence/bug010-production-followup-2026-09-08.md`.
Broader catalog and pending IP requirements remain open.

Historical September 08 pre-deployment checkpoint: PR #458 was open. The rebuilt
Docker runtime is `19a33de2b82f6253d42ba6ba5a7ae63dcf6a5d6e`, a source
fingerprint, not a released commit. Its complete browser suite passes 274 tests
with zero failures and five explicitly reconciled skips. All 192 PostgreSQL
tests pass across four independent fresh databases with exact collection/result
reconciliation. The 112 focused API checks and ten dated replay/history browser
journeys pass. The unchanged frontend retains its 968-test coverage proof,
verified against all 449 frontend/configuration hashes. The original 496-row
import and all 1,689 named-Act source records pass on this new runtime.
Complete API coverage passes 4,173 tests and all thresholds. Every one of its
194 skipped identities has an exact passing supplement. All 23 production-shaped
patent/domain journeys and all 43 source-data batches also pass locally.
Final PR/main CI and exact-production acceptance remain separate pending gates;
production is unchanged. The terminal replay fix is published in PR #458;
its later CI-launcher guard passes separately without changing application bytes.
See `ip-implementation/evidence/bug010-source-release-2026-09-07.md` for the
authoritative scoped checkpoint and retained failures. Older dated statuses
below are historical, not the result of this candidate. Wider catalog coverage
and all 25 unfinished IP slices remain open.

## BUG-010 Scoped Release - 2026-09-07

Codex owns the current request: fix BUG-010 and release accumulated changes
after local workstation Docker acceptance. The five reported official editions
now have a complete numbered-section source bundle with explicit retired and
conflicted exclusions. Current implementation, source limitations, targeted
Docker results and remaining release gates are recorded in
`ip-implementation/evidence/bug010-source-release-2026-09-07.md`.
Verdict is Inconclusive until exact production proof; local browser acceptance
passes on the rebuilt source. The
remaining 25 IP slices are not declared complete or silently release-enabled;
they do not replace the explicitly authorized scope of this release.

## Current Priority Candidate - 2026-09-07

Production-request follow-up: b525 contains the corrected ancestry row/query
bounds, with 145 affected offline API passes, six boundary PostgreSQL/HTTP
passes and seven freshly built PostgreSQL HTTP journey passes. The latter
overlap existing evidence and are not a complete-suite claim. The fresh seeded
browser replay passed nine of ten unchanged dated tests; BUG-010 still fails
for all five reported Acts. The local verifier now restores the exact release
statute seed after database rehearsals. The original 496-row import and all
10,416 retained cells / 28 fields per created Matter passed on b525. No Git or
cloud mutation has run. Full local acceptance and the 25 incomplete program
slices remain open; the implemented ancestry bound is not a duplicate pending
feature. See the current evidence record below for exact image identities.

The newer priority/parent graph implementation is not the c351 party image.
It extends canonical relationships with append-only sourced evidence and adds
application/family UI plus the existing Product Guide entry. The 7ec22 Docker
runtime has 178 PostgreSQL and 968 frontend passes, 225 passing desktop
identities after a guarded test-only replay, and four mobile passes. BUG-010
still fails; five desktop checks are skipped. All 4,314 API identities have
explicit passing original/supplemental evidence, not a clean original full run.
E2E typechecking now gates CI and the local Docker verifier. See
`ip-implementation/evidence/local-patent-priorities-2026-09-07.md` for exact
scope, results and remaining gates. All 25 incomplete program slices remain
incomplete. No Git or production publication is authorized by these partial
results; the user's local-first release condition remains in force.

## Current Execution Ownership - 2026-09-06

Owner: Codex. All pending implementation in this backlog and the IP program,
including patent and broader-IP child domains, is in the Codex execution queue.
Historical contributor names are attribution, not assignments. No separate
external-agent queue or approval handoff is required.

The canonical program manifest currently records 25 repository-incomplete
slices out of 144. This is a slice count, not a percentage of effort or a
production-completion claim. The dependency and evidence reconciliation is in
`ip-implementation/codex-takeover-2026-09-06.md`. Preserve existing uncommitted
bug and judgment-enrichment work; integrate it explicitly, never overwrite it.
Implement and test locally on this workstation's Docker before publication.
Use deterministic providers for automated tests. A failed or skipped acceptance
gate remains visible and cannot be converted into a completion claim.

September 07 continuation: the independent application vertical passed 155
PostgreSQL checks and seven dated fresh-image family/application/source journeys;
the browser replay and original verifier failure are distinguished in the
takeover record. The party vertical now has fresh Docker acceptance: all 168
PostgreSQL checks, 899 frontend tests and 13 complete patent browser journeys
pass. The original API inventory failure is resolved by the 121-test replay;
all 4,286 collected identities have explicit passing evidence. The current
228-test complete desktop browser regression finished at 222 passed, one
BUG-010 failure and five skips. The separate mobile project passed four tests;
production remains NO-GO. See
`ip-implementation/evidence/local-patent-parties-2026-09-07.md` for exact images,
retained failures, skip reconciliation and the remaining release gates.
A different-actor closure deadlock was reproduced and corrected at the shared
private-authority lock boundary, with no security-fence relaxation. Priority
graph acceptance at that older checkpoint, prosecution and maintenance remain
incomplete. The newer priority checkpoint above supersedes its pending-browser
status but does not close P2-P6. No production verification
is claimed; the takeover record retains exact results and previous failures.

Historical family-only local checkpoint: restricted patent-family disclosure intake, immutable
corrections/history, source pins/downloads, closed-family reads and canonical
close/reopen/backdated-reclose controls are implemented locally. The shared
lifecycle identity and backdate defects are corrected without relaxing terminal
writes. Public marketing no longer asserts unsupported legal-retrieval metrics.
Guide indexing caches only bounded public text, never authorization or results.

Complete offline API: 4,093 passed, zero failures, 147 environment-specific
skips. Every skipped node was matched by exact test identity to separate passing
PostgreSQL (145), native-reranker (one) or Windows-shim (one) evidence. The real
Temporal workflow passes offline using the hash-pinned test-tools image.
Frontend: 862 passed. Fresh Docker runtime f2f21af176f9 passed builds, all 145
PostgreSQL tests and post-test index health. Its complete desktop Playwright run
is NOT green: 213 passed, one failed (BUG-010), five explicitly skipped. All four
mobile journeys passed separately with zero retries. The unchanged original
496-row browser replay created 391 Matters; all 28 mapped fields per Matter,
10,416 original cells, list identity and confirmation idempotence passed.
Native local-model proof is not the requested production quality benchmark.

Current tester app: http://127.0.0.1:38452; API port 38450; PostgreSQL 38453.
The runtime is derived from dirty-source fingerprint f2f21af176f9, not a Git
commit. No commit, push, merge or production deployment has occurred. BUG-010
and full program completion remain release blockers. The current checkpoint,
exact source/image identities, all prior failures and skip details are in the
takeover record. Later documentation updates do not change those tested images.
The 25 incomplete slices comprise 10 in progress and 15 not started; patent
family workflow progress does not complete application/prosecution/maintenance.
Previous failed runs and skip reconciliation remain in the checkpoint. Local
URLs below describe historical test environments; the current tester URL is above.

## Ram September 05 Bug Batch

Owner: Codex. Release verdict: NO-GO; no production closure is claimed.
The row-level register and PRD/test mapping are in `bugfix-ram05sep-2026.md`.
One populated BUG-010 row, nine bulk-validation categories and one additive
temporary E-Case requirement were supplied. The workbook's four-bug summary
is stale. The 496-row production job was inspected without committing it.

Implemented locally: independent temporary identifiers through create, edit,
workspace, search and CSV/XLSX imports; concurrent PostgreSQL search indexes;
valid-row-only duplicate claims; usable template assignment examples; explicit
catalog-ID and category/name context validation plus uncatalogued context
retention; three official-source qualified court aliases; original-cell commit
and interrupted-import revalidation; empty-admission rejection; billing
stale-list protection, saved-profile hydration and dirty-only updates;
outside-counsel upload/invoice/time list races; local proxy cancellation.
Focused Docker API tests: 90 passed. Final clean Docker PostgreSQL tests:
122 passed, including interrupted concurrent-index recovery. Docker frontend
tests: 831 passed. Final fresh-image browser suite: 196 passed, BUG-010 failed,
five skipped. Complete API closure: 3,966 passed, zero failed, 140 skipped;
prior failures and exact evidence are retained in the batch record. Skipped
dialect/native/production-only tests are not blanket verification.
The dated Playwright spec covers mobile/desktop retention and terminal guards,
bulk preview/commit/replay and rejected identities/hierarchy. Exact-production
retesting remains mandatory before closure.

All 496 original source rows were recovered with bounded read-only access.
The unchanged original-cell local browser replay now gives 391 valid, 97
invalid and 8 duplicate rows after adding the three qualified aliases.
All 391 valid Matters were created in local test-legal for ram@testfirm.com;
all 28 importable fields, complete list identity, idempotent confirmation and
10,416 original retained cells passed verification. This complete original-data
replay passed again on the earlier September 06 Docker images. That historical
local app at http://127.0.0.1:35547 is now stopped with data preserved.
Source rows 7, 10, 26 and 143 are the four improved rows.
The dated Downloads update is
`CaseOps_Bug_Fix_Summary_Ram05Sep2026_Update06Sep2026.xlsx`; it retains the
earlier report and adds current Docker evidence plus the 25-slice IP queue.
Still open: BUG-010's verified statutory content (production Playwright proves
22 of 23 Acts disabled), ambiguous/unsupported court reconciliation, complete
statute browser acceptance, skip reconciliation after content changes, and deployment.
Do not unblock legal references by misclassifying unverified seed text.

## Automatic Next-Hearing Sync Ledger - 2026-09-04

- **Scope:** `J08`, `M08`, `US-057`, `FT-078..082`, `NFT-021`, and `SEC-027`
  in the unified PRD.
- **Repository status:** implemented in the release candidate. The scheduler is
  exactly 18:00 IST; bounded backfill covers eligible old and new matters; CNR
  is preferred and case-number-plus-court is the exact fallback; only one
  approved provider/catalog match can write the existing next-hearing field.
- **Fail-closed behavior:** ambiguity, mismatch, not-found, invalid identifiers,
  and past dates do not update a matter. Provider failure retains the last valid
  date. Confirmed absence is distinct and cannot clear a manual lock. Terminal
  matters remain terminal and are never reopened by this workflow.
- **Concurrency and cost:** one tenant/matter refresh can run at a time;
  bookmarks and running operations are database-constrained; regular, bulk,
  Docker, and production regression tests use the no-paid-provider boundary or
  the local emulator. Any live provider check is a separate one-case,
  budget-capped release canary.
- **Closure gate:** the final commit must pass the complete PostgreSQL and
  Docker acceptance inventory, the dated Playwright journey, canonical CI, an
  exact-main production deployment, and the same production surface test.
  Until that chain is green, this ledger is implementation evidence, not a
  production-complete claim.

## Current Billing And Provider-Automation Ledger - 2026-06-02

- Pricing, SaaS billing, tenant billing pages/downloads, and founder-only
  platform-admin billing/profit/provider-event surfaces are implemented and
  deployed. Manual production billing signoff is still pending.
- Pine Labs production payments remain disabled. UAT is blocked until
  credentials, webhook registration, product enablement, endpoint schemas,
  MDR/settlement details, UAT scenarios, and founder go/no-go are supplied.
- ADP-20 is implemented only as readiness-gated CaseOps-to-Outlook hearing sync.
  Broad two-way Outlook/mailbox/provider webhook automation is not included.
- ADP-24 provider operations foundation is implemented under
  `/app/admin/provider-operations` for failed/blocked job listing, redacted
  errors, and audited replay/ignore/resolve actions.
- ADP-21 Google Drive, ADP-22 mailbox ingestion, and ADP-23 external digests
  have names-only readiness status but no durable provider automation yet.

**Author:** Engineering review
**Date:** 2026-04-16 (originating); last refreshed 2026-04-17 after Phase 14b.
**Scope:** Gap analysis between `docs/PRD.md` v1.0.0 and the current codebase (`main` branch, commits through `113719b`).
**Status:** For founder review and sprint planning. All P0 items are closed; remaining P1-P3 items are sequenced in Section 15.
**Instructions for readers:** Every item below traces to either (a) a specific PRD section, (b) a concrete file:line or Alembic revision, or (c) a security/correctness bug that blocks production. Do not expand scope beyond these. `Section 1.1` has the phase-by-phase commit ladder; `Section 1.2` has the corpus-ingestion state.

> **For the most-recent bug-fix status (2026-04-22 / 23 batch),
> see [`docs/STRICT_BUG_TASKLIST_2026-04-22.md`](./STRICT_BUG_TASKLIST_2026-04-22.md)**
>  - closed 10/10 Properly fixed under the strict bug-fixing skill.
> Hari + Ram bug sheets, mobile-responsive proof, contract-extraction
> success-path coverage, and the per-matter in-app reminder strip all
> live in production at HEAD `a44ea31`.
>
> Enterprise-readiness and scale audits must also update
> [`docs/STRICT_ENTERPRISE_GAP_TASKLIST.md`](./STRICT_ENTERPRISE_GAP_TASKLIST.md).
> This file is a planning backlog, not closure evidence.
>
> The unified execution PRD for Codex work now lives at
> [`docs/PRD_CODEX_2026-04-23.md`](./PRD_CODEX_2026-04-23.md).
> Use that for merged product scope, journey detail, test mapping, and
> source-data rules.

---

## 0. How to read this document

### Severity levels

- **P0  - Blocking.** Cannot ship to any external user. Either a security bug, a legally-sensitive data risk, or a core PRD promise that is absent (drafting, recommendations, agents).
- **P1  - Launch-gating.** Required before first paying customer or enterprise pilot.
- **P2  - Hardening.** Required before enterprise / multi-tenant SaaS scale, but not for founder-stage pilot.
- **P3  - Phase 3+.** Post-GA polish.

### Work-item format

Every work item uses:

- **Traces to:** PRD section and/or concrete file:line
- **Problem:** what is wrong today
- **Done when:** acceptance criteria

---

## 1. Executive summary

The backend has a respectable Phase-0/early-Phase-1 foundation: matter workspace, documents, contracts, billing with Pine Labs, and authority ingestion are real. Multi-tenant scoping is consistently threaded through services via `SessionContext`. Alembic migrations are clean (now at `20260417_0003`).

However, three very large gaps exist between the PRD and the product:

1. **The frontend is a prototype, not a product.** The entire web app is one 5,965-line `apps/web/app/page.tsx` with anchor-link navigation, 26+ `useState` hooks, no component decomposition, and an information architecture that covers 6 of the PRD's 10 top-level sections. The user has explicitly said the UX is unacceptable.
2. **The PRD's AI promise is unbuilt.** There is no LLM integration anywhere in the codebase, no Drafting Studio, no Recommendation Engine, no Grantex agent identity, no Temporal, and no proper RAG (pgvector is installed but unused; "semantic" search is a hardcoded synonym map).
3. **Several security and governance primitives are missing.** System-wide audit trail, token revocation on suspend, webhook idempotency, MFA, rate limiting, password policy, and a cross-tenant check on the payment webhook path.

This document enumerates the work needed to close these gaps, in priority order, with acceptance criteria per item.

### 1.1 Shipped-phase ladder (as of 2026-04-18)

| Phase | Commit | Scope | PRD sections closed |
| --- | --- | --- | --- |
| Phase 2 | `b990da4` | Security hardening: webhook auth, JWT key, session revocation, cross-tenant webhook, idempotency, rate limit, password policy, payload redaction | Section 2.1-Section 2.8 |
| Phase 3.1-3.4 | `aa1a7c1` | Frontend rebuild: App Router spine, Matter Cockpit v1, sign-in, TanStack Query data layer | Section 3.1-Section 3.4 |
| Phase 4A | `ee158f7` | AI core: LLM provider abstraction, ModelRun audit, Recommendation engine v1 (forum + authority), citation verification, refusal logic | Section 4.1, Section 4.4, Section 4.6, Section 7.3 (partial) |
| Phase 5 | `5f0b555` | Impeccable design refresh: Caslon + Atkinson + JetBrains Mono, OKLCH palette, tabular figures, reduced-motion | Section 3.10 |
| Phase 6 | `ced5780` | DataTable reuse on Contracts + Outside Counsel, role-aware UI via capability map | Section 3.5, Section 3.6 (partial) |
| Phase 7 | `4359c30` | RAG foundation: pgvector + HNSW, EmbeddingProvider, streaming S3 corpus ingest with disk cap | Section 4.2 (partial) |
| Phase 8 | `1913a11` | OCR fallback (RapidOCR), native pgvector `<=>` retrieval, multi-year CLI, chunk-flush fix | Section 4.2 (extended) |
| Phase 9 | `f8a502c` | Keyset cursor pagination API+UI, 29-HC `HC_COURT_CATALOG`, `--hc-courts` CLI flag | Section 6.1 |
| Phase 10 | `d502939` | Accessibility baseline: `:focus-visible`, skip-link, heading hierarchy, form aria-invalid/describedby, DataTable keyboard activation, colour contrast, `@axe-core/playwright` gate | Section 3.7 |
| Phase 11 | `2a2a781` | Loading / empty / error resilience: `QueryErrorState`, `OfflineBanner`, `NetworkError` class, segment `error.tsx` + `loading.tsx`, `not-found.tsx`, branded 404 for matters | Section 3.8 |
| Phase 12 | `3c66491` | Frontend component tests: Vitest + RTL harness, 14 component-test cases; persona Playwright spec (law-firm / GC / solo); root-caused and fixed the queryKey-collision spine regression | Section 3.9 |
| Phase 13 | `14c2370` | Hearing pack workflow: `hearing_packs`/`hearing_pack_items` schema, LLM-assembled pack with 7 item kinds, review state + DOCX-ready surface, PATCH hearing outcome auto-creates follow-up task | Section 4.5 |
| Phase 14a | `3fc98b9` | Drafting studio backend: `drafts`/`draft_versions`/`draft_reviews` schema, full state machine with fail-closed approve gate, citations verifier hook, review audit trail | Section 4.3 (backend) |
| Phase 14b | `113719b` | Drafting studio UI + DOCX export: list + detail editor, state-aware action bar, citations panel, review history, DOCX stream via `python-docx`, Drafts tab in cockpit | Section 4.3 (UI + export) |
| Phase 15 | `1df67c1` | Tiny wins (`/icon.png` 404 fix, GitHub Actions CI workflow), Sprint G tooling (`caseops-ingest-corpus --reembed` with keyset pagination + runbook), Sprint H foundation (`audit_events` schema, `services/audit.record_audit` helper wired into matter create, draft create + generate + state transitions, hearing pack generate + review, hearing outcome capture, `GET /api/admin/audit/export` streaming JSONL export that audits itself) | Section 5.4, Section 5.5 (extended), Section 10.4, Section 8.4 (partial), Section 4.2 tooling |
| Phase 16 | `cf38b72` | Sprint H completion: matter-level ACL (`matter_access_grants` + `ethical_walls` + `matters.restricted_access`), `services/matter_access` with can_access / assert_access / visible_matters_filter, enforcement threaded through matter / drafting / hearing-pack / recommendation `_load_matter` call sites, CRUD API for grants and walls (owner/admin only, each mutation audited), owner-bypass on self-walls, audit-export UI on `/app/admin` with date pickers + action filter | Section 5.6, Section 10.4 (UI) |
| Phase 17 | `775242a` | Sprint J: `require_role` + `require_capability` FastAPI dependencies with a server-side capability table that mirrors `lib/capabilities.ts`, RFC 7807 problem-details envelope with machine-readable `type` slugs (`matter_not_found`, `verified_citations_required`, `draft_finalized_immutable`, ...), frontend `ApiError.problemType` consumed by the drafting approve-fail toast, Court / Bench / Judge master tables seeded with SC + 5 HCs + Patna HC + read-only `/api/courts` + `/api/courts/{id}/judges` endpoints, `Matter.court_id` nullable FK alongside the freeform `court_name` | Section 6.2, Section 6.4, Section 7.1, Section 7.5 |
| Phase 18 | `08d8c8e` | Sprint J wrap: `services/file_security.verify_upload` with extension whitelist + declared-content-type coherence + magic-byte signature check, wired into matter and contract attachment services, fixtures tightened to carry real PDF/PNG magic; OpenAPI completeness lint that walks `application.openapi()` and fails CI on any /api route without summary / tag / response | Section 6.3, Section 6.5 |
| Phase 19 | *this session* | Thread A (bail draft quality): `caseops-extract-authority-metadata` CLI backfilled `neutral_citation` / `case_reference` / `bench_name` across 2 408 of 2 436 corpus rows; `services/drafting._build_messages` hardened with ABSOLUTE RULES (no invented facts -> `[____]` placeholders; BNS vs BNSS statute guidance; authorities emitted by `neutral_citation` or `case_reference`, never UUID); `services/draft_validators` with `check_statute_confusion` / `check_uuid_leakage` / `check_citation_coverage`, findings appended to `DraftVersion.summary`; multi-query retrieval via `_retrieve_for_draft` with bail / anticipatory-bail / quashing seed packs; `_verify_version_citations` now matches `case_reference` too; `GET /api/admin/audit/export?format=csv` toggle; Alembic migration-order lint in `tests/test_migration_order.py`; `tests/conftest.py` forces `CASEOPS_LLM_PROVIDER=mock` so the suite never hits live Haiku | Section 4.2 (metadata), Section 4.3 (quality), Section 7.3 (model-run depth), Section 8.4 (lint), Section 10.4 (CSV) |

**All P0 items closed. Sprints H and J complete (Phases 15-18).** Phase 19 extended the draft-quality loop and closed doc drift between the ladder and Section 2-Section 7. This historical snapshot predates later P1 deliveries; current status is maintained in the detailed sections and program manifest. `EvaluationRun`/`EvaluationCase`, the deterministic WTD-11.4 safety release gate, OpenTelemetry, structured logging, generated OpenAPI types, and Teams are implemented and must not be treated as pending from this snapshot.

### 1.2 Authority corpus  - vector embedding status

Every chunk still lands in Postgres `pgvector` with an HNSW cosine index and a
shared `vector(1024)` column, so a model change is a re-embedding pass, not a
re-ingestion. However, the old **`BAAI/bge-small-en-v1.5`** baseline is no
longer the production truth for CaseOps.

**Current production standard (GCP, 2026-04-23):**

- production embeddings use **Voyage `voyage-4-large`**
- production-quality corpus cleanup and eval loops use **OpenAI-backed**
  high-reliability normalization where required
- production retrieval keeps reranking enabled where the retrieval path
  supports it
- no vector slice should be called production-ready below the **4.8+/5** corpus
  quality bar

`BAAI/bge-small-en-v1.5` remains relevant only as a local/dev or offline
fallback. It should not be described as the current production embedding model.

**Completed as of 2026-04-18**  - 2 436 documents, 36 510 chunks, all embedded:

| Jurisdiction | Court | Years ingested | Documents |
| --- | --- | --- | --- |
| Supreme Court | Supreme Court of India | 1929-2024 (sparse pre-2014; bulk 2014, 2023, 2024) | 1 209 |
| High Court | Delhi High Court | 1982-2025 (sparse pre-2022; bulk 2024) | 1 175 |
| High Court | Bombay High Court | 2023 (sample) | 8 |
| High Court | Karnataka High Court | 2023 (sample) | 8 |
| High Court | Madras High Court | 2023 (sample) | 8 |
| High Court | Telangana High Court | 2022-2023 (sample) | 8 |
| High Court | Patna High Court (labelled `High Court of India` pre-catalog) | 2010 | 20 |

SC coverage by year (selection): 2014 x53, 2016 x13, 2018 x15, 2019 x15, 2021 x15, 2022 x29, **2023 x484**, **2024 x354**. 1929-1994 rows are archival samples. Delhi HC coverage: **2024 x888**, 2025 x174, 2023 x34, pre-2023 sparse.

**Structured metadata (Phase 19, 2026-04-18):** `caseops-extract-authority-metadata` CLI LLM-extracts `{neutral_citation, case_reference, bench_name, parties}` from `document_text`. Final coverage: **neutral_citation on 1 218 / 2 436 rows** (SC: 100 %; Delhi HC: ~ 0 % because the HC only stamped neutral citations inconsistently before mid-2024), **case_reference on 2 413 / 2 436** (98.6 %), **bench_name on 2 404 / 2 436**. This unlocked inline citations in drafting (`[BAIL APPLN. 178/2024]`, `[2023:DHC:8921]`) instead of raw UUIDs.

**Planned Phase 15  - full 10-year corpus for the target jurisdictions** (tracked under Section 4.2 "Remaining"):

| Jurisdiction | Court | Target window | Estimated documents |
| --- | --- | --- | --- |
| Supreme Court | Supreme Court of India | 2015-2024 | ~35,000 |
| High Court | Delhi High Court | 2015-2024 | ~120,000 |
| High Court | Bombay High Court | 2015-2024 | ~90,000 |
| High Court | Karnataka High Court | 2015-2024 | ~80,000 |
| High Court | Madras High Court | 2015-2024 | ~110,000 |
| High Court | Telangana High Court | 2015-2024 | ~40,000 |

Estimated total: ~475,000 documents / ~10 M chunks at current chunk size. Operator-run; not a session-sized task  - budget ~500 GB S3 egress and 50-150 GPU-hours on a consumer GPU (or ~12 hours on FastEmbed-CPU per 10 k docs for the smallest model). CLI is already in place: `caseops-ingest-corpus --from-s3 --court hc --year 2015 --year 2016 ... --hc-courts delhi,bombay,karnataka,madras,telangana`, and `--court sc --year 2015 --year ...` for the SC tarballs. Disk is streamed through a soft cap of `CASEOPS_CORPUS_INGEST_MAX_WORKDIR_MB` (default 500 MB).

**Quality tiers** (in descending expected production usefulness, then cost):

1. **Voyage `voyage-4-large`**  - current production standard and default
   enterprise-quality path.
2. **Voyage `voyage-3-law`**  - legal-tuned challenger. Keep as a benchmarked
   option, not the default production claim unless it wins on measured quality
   and cost.
3. **Google `gemini-embedding-001` / `text-embedding-005`**  - strong general
   alternative where Gemini-aligned stacks are preferred.
4. **`BAAI/bge-large-en-v1.5`**  - free, local, stronger offline fallback than
   `bge-small`.
5. **`BAAI/bge-small-en-v1.5`**  - free, local, fast; acceptable for dev,
   smoke tests, and offline demos, but not the current production truth.

A model swap is a one-shot `UPDATE ... SET embedding_* = NULL` + re-embed pass. The corpus text stays put.

Phase 15 sub-tasks appear under Section 4.2 "Remaining" below.

---

## 2. P0  - Security and correctness fixes

> **Status (Phase 2, 2026-04-17):** Section 2.1, Section 2.2, Section 2.3, Section 2.4, Section 2.5, Section 2.6, Section 2.7, Section 2.8 all **landed**.
> 35 new security tests (101 total API tests green). Alembic migration `20260417_0001`
> adds `payment_webhook_events.provider_event_id` (unique per provider) and
> `company_memberships.sessions_valid_after`. `slowapi` wired for auth rate limiting.

### 2.1 Pine Labs webhook accepts unsigned requests when secret is empty  - **DONE**

- **Traces to:** `apps/api/src/caseops_api/services/pine_labs.py:85-92`
- **Problem:** `verify_pine_labs_signature` returned `True` when `pine_labs_webhook_secret` was unset.
- **Landed:** `verify_pine_labs_signature` now raises `WebhookSecretNotConfigured`; the handler maps that to `503`. Tampered signatures still return `401`.
- **Tests:** `tests/test_webhook_security.py::test_webhook_without_configured_secret_returns_503`, `::test_webhook_with_tampered_signature_returns_401`.

### 2.2 JWT signing key ships with a hardcoded default  - **DONE**

- **Traces to:** `apps/api/src/caseops_api/core/settings.py:22`
- **Landed:** `Settings` validator rejects the placeholder secret whenever `CASEOPS_ENV` is `staging`/`production`/`prod`. `local` still accepts it for dev. `.env.example` annotated.
- **Tests:** `tests/test_security_settings.py` (5 cases).
- **Open:** Cloud Run manifest update to reference Secret Manager  - covered under Section 8.5.

### 2.3 Suspended users keep working tokens until expiry  - **DONE**

- **Traces to:** `apps/api/src/caseops_api/services/identity.py:159-166`; `apps/api/src/caseops_api/api/dependencies.py`
- **Landed:** Added `company_memberships.sessions_valid_after` (nullable timestamptz). JWTs now carry `iat`; `get_session_context` rejects tokens whose `iat` predates the cutoff. Membership suspension bumps the cutoff to now. Existing `is_active` check continues to block suspended memberships immediately.
- **Tests:** `tests/test_session_revocation.py` (4 cases including a real pre-cutoff token being rejected).
- **Deferred:** refresh-token rotation and explicit logout endpoint remain for the auth-service workstream.

### 2.4 Payment webhook has no cross-tenant assertion  - **DONE**

- **Traces to:** `apps/api/src/caseops_api/services/payments.py:322-401`
- **Landed:** Handler loads the invoice with its matter + company and asserts `attempt.merchant_order_id` begins with `{company.slug}-`. Mismatch -> `409 Conflict`, webhook event recorded with `processing_status="cross_tenant_rejected"`, invoice state unchanged.
- **Tests:** `tests/test_webhook_security.py::test_webhook_rejects_cross_tenant_attempt` (also asserts the invoice status did not advance).

### 2.5 Payment webhook has no idempotency key  - **DONE**

- **Traces to:** `apps/api/src/caseops_api/services/payments.py:322-401`; `apps/api/src/caseops_api/db/models.py` (PaymentWebhookEvent)
- **Landed:** Added `payment_webhook_events.provider_event_id` (nullable, indexed) and a unique index on `(provider, provider_event_id)`. Handler extracts event id from payload (`event_id` / `webhook_event_id` / `id` / `notification_id` / `reference_id`) and returns `200 already_processed=true` on duplicates without re-applying state. `PaymentWebhookAckResponse.already_processed` added.
- **Tests:** `tests/test_webhook_security.py::test_webhook_is_idempotent_on_repeat_event_id`.

### 2.6 No rate limiting on auth endpoints  - **DONE**

- **Traces to:** `apps/api/src/caseops_api/api/routes/auth.py`, `.../bootstrap.py`
- **Landed:** `slowapi` added; per-IP limiter on `/api/auth/login` (default 20/min) and `/api/bootstrap/company` (default 10/hour). Limits are settings-driven (`CASEOPS_AUTH_RATE_LIMIT_LOGIN_PER_MINUTE`, `..._BOOTSTRAP_PER_HOUR`, `..._ENABLED`). Exceeding returns `429`.
- **Tests:** `tests/test_rate_limiting.py` (2 cases). Default conftest disables the limiter to keep the broader suite stable; the rate-limit tests opt in.

### 2.7 No password policy  - **DONE**

- **Traces to:** `apps/api/src/caseops_api/services/identity.py` (registration path)
- **Landed:** New `core/password_policy.py` enforces min 12, max 128, upper/lower/digit/symbol, no whitespace. Applied on `register_company_owner` and `create_company_user`. Weak passwords return `400` with a specific message.
- **Tests:** `tests/test_password_policy.py` (11 cases covering policy unit rules + API routes).

### 2.8 Provider payload is persisted raw  - **DONE**

- **Traces to:** `apps/api/src/caseops_api/services/payments.py:186` writes `provider_payload_json` directly.
- **Landed:** `redact_provider_payload` in `services/pine_labs.py` replaces known-sensitive fields (`card_*`, `cvv*`, `vpa`, `customer_email`, `customer_phone`, `pan`, `aadhaar`, `otp`) with `[redacted]` at any nesting depth before storage on both `MatterInvoicePaymentAttempt.provider_payload_json` and `PaymentWebhookEvent.payload_json`.
- **Tests:** `tests/test_webhook_security.py::test_webhook_redacts_sensitive_fields_before_persistence` asserts sensitive values never land in either table.

---

## 3. P0  - Frontend rebuild

> **Status (Phase 3, 2026-04-17):** Section 3.1-3.4 **landed**. Legacy single-page console moved to
> `/legacy`; new app shell, Matter Cockpit with 5 tabs (Overview, Documents, Hearings,
> Billing, Audit), sign-in page with zod + RHF, TanStack Query data layer, and DataTable
> primitive. Roadmap stubs for Hearings, Research, Drafting, Recommendations, Contracts,
> Outside Counsel, Portfolio, Admin. 3 new Playwright specs, 10/10 e2e green, 101/101 pytest
> green. Section 3.5 (portfolio-wide DataTable reuse) started; Section 3.6 (role-aware UI), Section 3.7 (a11y
> baseline), Section 3.8 (error states), Section 3.9 (component tests) deferred.

The user has rejected the original UI. A targeted rebuild is mandatory. This is the largest single workstream.

### 3.1 Replace the monolithic `page.tsx`  - **DONE**

- **Traces to:** (pre-rebuild) `apps/web/app/page.tsx` (5,965 lines)
- **Landed:** legacy UI preserved at `/legacy` (kept so founder-mode flows like bootstrap still work). New App Router tree under `/app`: dashboard, `/app/matters`, `/app/matters/[id]` with nested `documents/`, `hearings/`, `billing/`, `audit/`. Stubs for `/app/hearings`, `research`, `drafting`, `recommendations`, `contracts`, `outside-counsel`, `portfolio`, `admin`. No single component exceeds 300 lines. Public `/sign-in` page with RHF + zod.
- **Remaining from the original "Done when" list:**
  - Next.js App Router used for real routing. Route tree at minimum:
    - `/` (home dashboard, persona-aware: law-firm / GC / solo, per PRD Section 8.3)
    - `/matters` and `/matters/[id]` (Matter Cockpit spine)
    - `/matters/[id]/documents`, `/matters/[id]/hearings`, `/matters/[id]/drafts`, `/matters/[id]/recommendations`, `/matters/[id]/billing`, `/matters/[id]/audit`
    - `/hearings` (portfolio-level)
    - `/research`
    - `/drafting`
    - `/recommendations`
    - `/contracts` and `/contracts/[id]`
    - `/outside-counsel` and `/outside-counsel/[id]`
    - `/portfolio`
    - `/admin` and its sub-routes (users, SSO, AI policy, audit export, billing)
  - `page.tsx` reduced to a persona-selecting home; all other surface lives under dedicated route modules.
  - No component in the tree exceeds 300 lines.

### 3.2 Adopt a component library and design system  - **DONE**

- **Landed:** Tailwind v4 `@theme` tokens (color, font, radius, shadow), Radix primitives (Dialog, Dropdown, Tabs, Avatar, Label, Select, Slot, Tooltip), `@tanstack/react-query` + `@tanstack/react-table`, `react-hook-form` + `zod` + `@hookform/resolvers`, `sonner` toasts, `lucide-react` icons, `class-variance-authority` + `tailwind-merge`. All at latest stable. Shadcn-style `components/ui/` primitives (Card, Input, Label, Textarea, Select, Tabs, Dialog, DropdownMenu, Avatar, Skeleton, EmptyState, StatusBadge, PageHeader, DataTable).
- **Deferred:** `@testing-library/react` + Playwright component tests  - Section 3.9.

### 3.3 State and data layer  - **DONE**

- **Landed:** `lib/api/client.ts` typed `apiRequest` with auth header injection + RFC-like error normalization. `lib/api/schemas.ts` zod schemas for `AuthSession`, `AuthContext`, `Matter`, `MattersList`. `lib/api/endpoints.ts` typed `signIn`, `fetchAuthContext`, `listMatters`, `fetchMatter`, `fetchMatterWorkspace`, `createMatter`. `lib/session.ts` with localStorage + event-bus and `lib/use-session.ts` hook (single source). `AppProviders` mounts `QueryClient` with sane defaults. No duplicate fetchers; TanStack Query cache keys: `["matters", "list"]`, `["matters", id, "workspace"]`.

### 3.4 Matter Cockpit (primary spine)  - **DONE (v1)**

- **Landed:** `/app/matters/[id]/layout.tsx` fetches `/api/matters/{id}/workspace` once; nested routes for Overview, Documents, Hearings, Billing, Audit all read the same cache. Header shows parties, status, practice area, court, next hearing, matter code. Overview: summary, latest court order, open tasks, upcoming hearings, recent activity, recent notes. Audit tab renders the full activity timeline. Hearings tab renders cause-list imports, orders, and scheduled hearings. Billing tab computes totals (billed, collected, balance, billable minutes) and lists invoices + recent time entries. Empty states on every tab; all driven by real API data. Renders correctly for matters with zero data and for loaded matters.
- **Deferred:** Drafts, Research, Recommendations tabs  - blocked on their respective backends (Section 4.3, Section 4.2, Section 4.4).

### 3.5 Tables everywhere that today are timeline-cards  - **PARTIAL (Phase 6, 2026-04-17)**

- **Landed:** `/app/contracts` and `/app/outside-counsel` are now real pages backed by `/api/contracts/` and `/api/outside-counsel/workspace`. Both use the `DataTable` primitive with sort / filter / pagination. Counsel page carries four KPI cards (profiles, active assignments, approved spend, total spend). Typed via zod in `lib/api/schemas.ts` and wired through the cached TanStack Query layer.
- **Remaining:** Invoices table in the Matter Cockpit billing tab (already right-aligned + tabular after Phase 5 but not routed through `DataTable`  - acceptable at per-matter scale), authorities portfolio, portfolio-wide hearings. Server-side pagination is still client-side today.

### 3.6 Role-aware UI  - **PARTIAL (Phase 6, 2026-04-17)**

- **Landed:** `lib/capabilities.ts` enumerates Capabilities (13 today) and maps them to the three runtime roles (owner / admin / member). `useCapability` hook + `useRole` hook available to any client component. Sidebar Admin entry is hidden for members. Matters page `New Matter` button is gated on `matters:create`. Empty state copy adapts to capability. Server is still the source of truth  - UI gating is alignment, not enforcement.
- **Remaining:** Roles beyond owner/admin/member (Partner / Senior / Junior / Paralegal / GC / Ops / Auditor / Billing / OutsideCounselViewer from the PRD) need schema support in the API before we can gate UI against them. Team-scoping and ethical walls (Section 5.6) are the prerequisites for matter-level gates.

### 3.7 Accessibility baseline  - **DONE v1 (Phase 10, 2026-04-17)**

- **Traces to:** PRD Section 19.7; `apps/web/app/globals.css`, `components/ui/SkipLink.tsx`, `tests/e2e/a11y.spec.ts`.
- **Landed:**
  - Global `:focus-visible` ring (2px brand-500 outline, 2px offset) in `globals.css`; Select trigger migrated from `focus:` to `focus-visible:` for consistency.
  - `SkipLink` component on the marketing landing, sign-in, and `/app` shells targets `#main`; `<main id="main" tabIndex={-1}>` accepts programmatic focus after skip.
  - Sidebar already uses `<aside aria-label="Primary navigation"><nav>...</nav></aside>`; `<html lang="en">` set at the root layout.
  - Exactly one `<h1>` per route: `PageHeader` always renders `<h1>`; `CardTitle` is polymorphic (`as="h1" | "h2" | "h3" | "h4"`), sign-in uses `<h1>` for its page heading, and the dashboard cards emit `<h2>` for section titles.
  - Form a11y: `SignInForm` + `NewMatterDialog` inputs now set `aria-invalid={invalid || undefined}` and `aria-describedby` linked to an error `<p id="...-error" role="alert">` that screen readers announce on submit.
  - `DataTable` rows with `onRowClick` expose `role="button"`, `tabIndex=0`, and an `onKeyDown` handler that activates on Enter/Space with a visible focus ring. Pagination buttons now carry `aria-label="Previous page"` / `"Next page"`.
  - Colour tokens darkened to satisfy 4.5:1: `--color-mute` 0.55->0.48, `--color-mute-2` 0.68->0.55, secondary `Button` shifted from `brand-500` to `brand-700`, "Most popular" pricing pill moved off `brand-500`.
  - `@axe-core/playwright` wired; `tests/e2e/a11y.spec.ts` fails the build on any `serious`/`critical` violation for `/`, `/sign-in`, `/app`, `/app/matters`, `/app/contracts`. All three suites currently pass.
- **Remaining:**
  - Keyboard-walkthrough specs for the full create-matter / upload / approve-invoice flows (axe is static-only).
  - Screen-reader spot-checks documented in a runbook.
  - Dashboard cockpit subsection headings (`<h3>` under `<h2>`) audit  - currently emit one level deep where a proper `<h2>` would help.
  - ~~Known unrelated spine regression  - fixed in phase 12 (queryKey collision between dashboard `useQuery` and matters `useInfiniteQuery`). Full app Playwright suite is 21/21 green as of phase 12.~~

### 3.8 Error, empty, and loading states  - **DONE v1 (Phase 11, 2026-04-17)**

- **Traces to:** PRD Section 19; `components/ui/QueryErrorState.tsx`, `components/app/OfflineBanner.tsx`, `app/app/error.tsx`, `app/app/loading.tsx`, `app/app/matters/[id]/not-found.tsx`, `app/not-found.tsx`, `lib/api/config.ts`, `tests/e2e/query-states.spec.ts`.
- **Landed:**
  - New `QueryErrorState` component: branded EmptyState + "Try again" button wired to react-query's `refetch()`; escalates to "Workspace is offline" copy + icon when the error is a `NetworkError`; supports an optional `secondaryAction` slot for dead-end paths (404, forbidden) where a retry makes no sense.
  - All list error states now use it with `onRetry` from the query: `/app/matters`, `/app/contracts`, `/app/outside-counsel`, the `/app` dashboard, the matter cockpit layout, and the matter recommendations page (previously silently printed "Loading recommendations..." on error).
  - Segment-level Next.js boundaries: `app/app/error.tsx` (reset + support mailto + digest), `app/app/loading.tsx` (skeleton), `app/not-found.tsx`, `app/app/matters/[id]/not-found.tsx`.
  - Matter cockpit layout now distinguishes 404 (API `ApiError.status === 404`) from other errors  - 404 hides the retry button and shows "Back to matter portfolio" instead.
  - New `NetworkError` class in `lib/api/config.ts` + `isNetworkError()` helper; `apiRequest` wraps `fetch()` in try/catch and throws `NetworkError` for DNS/offline/CORS failures (previously raw `TypeError` leaked through).
  - `OfflineBanner` subscribes to the react-query cache and `navigator.onLine` / `online` / `offline` events; shows a calm amber stripe above the Topbar the moment either a network-flavoured error is unresolved OR the browser is offline, and auto-hides on recovery. Mounted in `app/app/layout.tsx`.
  - Tests: new `tests/e2e/query-states.spec.ts` stubs `/api/matters` to 500, `/api/contracts` to 503, asserts the UI surfaces the error copy + retry, clicks through, and asserts recovery  - plus a 404 matter id test that asserts the branded not-found renders with the "Back to matter portfolio" link. All 3 pass. Full app suite: 16/18 green; the 2 failures are the pre-existing phase-9 spine regression already tracked in Section 3.7.
- **Remaining:**
  - Component-level tests for error copy (deferred to Section 3.9 Frontend tests).
  - Error-context enrichment: ship the Next `error.digest` to a Sentry-equivalent once OTEL lands (Section 8.1).
  - Persist in-flight toast notifications across the offline-banner transition so a dismissed success toast doesn't hide the banner arrival.

### 3.10 Impeccable design refresh  - **DONE (Phase 5, 2026-04-17)**

- **Landed:** Type pair swapped off Inter via the impeccable font-selection procedure. **Libre Caslon Text** (display) + **Atkinson Hyperlegible** (UI body) + **JetBrains Mono** (tabular), all OFL, all served via `next/font/google` with `swap` strategy. Colour tokens migrated to OKLCH with neutrals tinted to the indigo brand hue (chroma 0.008, 265 degrees); brand scale with reduced chroma at lightness extremes; shadows now in OKLCH alpha. Utilities added: `tabular`, `text-prose` (65ch), `text-prose-wide` (75ch), `font-display`. Tabular figures applied to the billing table, KPI cards, dashboard stats. Marketing hero now uses the Caslon display face for the "legal work" phrase. `prefers-reduced-motion` honoured globally in `@layer base`.
- **Verification:** `npm run typecheck:web` + `npm run build:web` clean; `npm run test:e2e:app` 10/10 passed.
- **Deferred:** `--space-*` 4-pt semantic tokens and a dark theme remain follow-ups (separate workstreams).

### 3.9 Frontend tests  - **DONE v1 (Phase 12, 2026-04-17)**

- **Traces to:** PRD Section 19; `apps/web/vitest.config.ts`, `apps/web/vitest.setup.ts`, `tests/e2e/personas.spec.ts`.
- **Landed:**
  - Vitest + React Testing Library + jsdom harness wired via `apps/web/vitest.config.ts`; `npm run test:web` + `npm run test:watch`.
  - Component tests green (14 assertions across 4 suites):
    - `QueryErrorState`  - retry flow, NetworkError copy, secondaryAction slot, no-op when onRetry is absent (5 cases).
    - `SignInForm`  - zod validation with aria-invalid + aria-describedby correctly linked, happy-path submit, API error toast (4 cases).
    - `NewMatterDialog`  - validation, uppercase + trim on matter_code, submit success (2 cases).
    - `DataTable`  - filter input, Enter/Space keyboard activation, labelled pagination buttons (3 cases).
  - Persona Playwright spec (`tests/e2e/personas.spec.ts`) exercises sign-in -> dashboard -> create first matter for law-firm owner, corporate GC (`company_type=corporate_legal`), and solo  - the PRD Section 8.3 personas. All three green.
  - **Root-caused + fixed the phase-9 spine regression** flagged in Section 3.7 Remaining: the dashboard's `useQuery(["matters", "list"])` and the matters page's `useInfiniteQuery(["matters", "list"])` shared a key, so react-query tried to reconcile a `MattersList` with an `InfiniteData<MattersList>` on client nav, which crashed the transition (Chromium ERR_ABORTED). Moved the dashboard to `["matters", "dashboard-overview"]`. App-spine suite: 5/5 green, full app Playwright run: **21/21 green**.
- **Remaining:**
  - Component tests for invoice approval and user invite flows once those dialogs land.
  - Vitest runs aren't yet wired into CI (Section 8.4 CI/CD follow-up).

---

## 4. P0  - AI core (LLM, drafting, recommendations)

Without this, the PRD's central promise does not exist.

### 4.1 LLM integration  - **DONE (Phase 4A, 2026-04-17, `ee158f7`)**

- **Traces to:** `apps/api/pyproject.toml` (no SDK); PRD Section 12.1, Section 3.5
- **Landed:**
  - `services/llm.py` exposes a `LLMProvider` Protocol with `generate` + provider pluggability. Mock is deterministic for local/CI use; OpenAI is the hosted production adapter; Gemini remains explicit non-production evaluation only.
  - Provider selected by `CASEOPS_LLM_PROVIDER` / `CASEOPS_LLM_MODEL` / `CASEOPS_LLM_API_KEY`.
  - `ModelRun` rows now capture prompt hash, model id, input/output tokens, latency, tenant, matter for every call (see Section 7.3 landed).
  - Prompt templates live in `apps/api/src/caseops_api/prompts/` and are keyed by template name + version.
- **Deferred:** self-hosted / vLLM routing flag (Section 13.1 enterprise) and `rerank`/`embed` on the same Protocol  - `embed` is handled by the parallel `EmbeddingProvider` in `services/embeddings.py` (Section 4.2).

### 4.2 Proper RAG  - **PARTIAL (Phase 7, 2026-04-17)**

- **Landed:**
  - Alembic `20260417_0003` enables pgvector on Postgres and adds `embedding_vector vector(1024)` on `authority_document_chunks` with a cosine HNSW index. SQLite tests fall back to a JSON column so the pipeline has a uniform shape.
  - `services/embeddings.py`  - provider Protocol + Mock (default, deterministic, offline) + FastEmbed (local, Apache-2.0, ~250 MB) + Voyage (current default `voyage-4-large`, with model swaps still supported) + Gemini (`text-embedding-005`) adapters behind runtime imports. `CASEOPS_EMBEDDING_PROVIDER` / `MODEL` / `API_KEY` / `DIMENSIONS` config.
  - `services/corpus_ingest.py` + `caseops-ingest-corpus` CLI stream the public Indian HC and SC buckets (boto3 unsigned). Downloads a batch, ingests, deletes each PDF after its chunks land, enforces a soft disk cap (`CASEOPS_CORPUS_INGEST_MAX_WORKDIR_MB`, default 500 MB). Canonical-key dedup lets re-runs skip already-indexed documents.
  - `services/retrieval.py` accepts `query_vector`; when present and candidate chunks carry embeddings, blends cosine similarity with the existing lexical score (60/40 vector/lexical). Falls back cleanly to pure lexical when no embeddings exist yet.
  - `docker-compose.yml` Postgres runs `CREATE EXTENSION vector` on first boot via `infra/postgres/init/00-extensions.sql` and gains a healthcheck.
  - Decision recorded: the **authority corpus is shared public** (SC / HC judgments are public law), while **tenant-private overlays** (internal notes, linked matters, flags) stay on separate per-tenant tables. Matter attachments remain tenant-scoped.
- **Landed in Phase 8 (2026-04-17, `1913a11`):**
  - Native pgvector `<=>` cosine operator now drives the SQL prefilter in `services/authorities._pg_prefilter_document_ids` (HNSW index used).
  - OCR fallback: `services/ocr.py` with RapidOCR (pure-Python ONNX) + Tesseract backends, invoked when pdfminer yields too few characters.
  - Multi-year CLI: `caseops-ingest-corpus --from-s3 --year Y1 --year Y2 ...` with per-year progress + disk reset between scopes.
  - Chunk flush-before-UPDATE fix: vectors now actually persist (was silently `NULL` pre-fix).
- **Landed in Phase 9 (2026-04-17, `f8a502c`):**
  - `HC_COURT_CATALOG` maps 29 Indian High Courts (incl. Delhi, Bombay, Telangana, Madras, Karnataka) to their S3 `court=<code>_<n>/` partitions.
  - `--hc-courts delhi,bombay,telangana,madras,karnataka` CLI flag + `resolve_hc_courts` validator for targeted jurisdictional ingestion.
  - Sample ingestion verified: 5 HCs x 2023 = 40 judgments / 188 chunks / all embedded.
- **Remaining  - Phase 15 full corpus ingestion (operator-run):**
  - Supreme Court 2015-2024 via the yearly `english.tar` bundles (~35 k docs).
  - Delhi, Bombay, Karnataka, Madras, Telangana HCs 2015-2024 via the `court=<code>_<n>/` partitions (~440 k docs across the five).
  - Rerun the ingester under `CASEOPS_EMBEDDING_PROVIDER=fastembed` (or voyage/gemini once the budget is approved).
  - Verify HNSW recall on a fixed 50-query legal-eval set after full ingestion; record p95 retrieval latency.
  - Commit a per-court ingestion log (`docs/runbooks/corpus-ingest.md`) with the exact CLI invocations and the resulting `authority_documents` counts.
- **Remaining  - model swap procedure (one-time when the team picks a production embedding model):**
  - SQL: `UPDATE authority_document_chunks SET embedding_vector=NULL, embedding_json=NULL, embedding_model=NULL, embedded_at=NULL;` (text and chunking survive).
  - Re-run the ingester with `--reembed` flag (new; one-off script that iterates chunks `WHERE embedding IS NULL` in batches).
  - Run a blind A/B on a fixed query set to quantify the upgrade. Ship only if recall@10 improves by >= 10 pp or legal-NDCG improves measurably.
- **Remaining  - quality & governance layers:**
  - Cross-encoder reranker over the top-50 candidates (BGE-reranker-large or Jina-reranker).
  - Per-tenant overlay schema (`AuthorityAnnotation` + link table) so firms can pin notes and flags on shared judgments without mutating the public corpus.
  - Integration tests against a live Postgres + `fastembed` / `voyage` / `gemini`  - current suite covers only the mock provider.
  - Extend embedding columns onto `matter_attachment_chunk` so tenant documents can be retrieved semantically alongside public authorities (with tenant filter).
  - Query-side hybrid scoring tune: today 60/40 vector/lexical, unvalidated. Measure and adjust on a real eval set once the full corpus lands.

### 4.3 Drafting Studio  - **DONE (Phase 14a backend + 14b UI/DOCX, 2026-04-17)**

- **Traces to:** PRD Section 9.5, Section 10.3; Alembic `20260417_0005`; `services/drafting.py`; `schemas/drafts.py`.
- **Landed (14a):**
  - Schema: `Draft`, `DraftVersion`, `DraftReview` tables with full FK cascades. `Draft.status` enum (`draft | in_review | changes_requested | approved | finalized`), `DraftVersion.revision` unique per draft, `DraftVersion.citations_json` for portable citation storage, `DraftReview.action` audit row for every transition.
  - Service `services/drafting.py` assembles matter context + top-K retrieved authorities (via `search_authority_catalog`) + draft metadata into a structured prompt; invokes the LLM provider; validates the JSON response as `_LLMDraftResponse`; runs citations through `verify_citations`; persists only surviving identifiers.
  - State machine enforced in the service: `submit` from {draft, changes_requested} -> in_review; `request_changes` from in_review -> changes_requested; `approve` from in_review -> approved **only** if the current version has `verified_citation_count > 0` (fails closed with 422 otherwise  - PRD Section 17.4 "no approve without sources"); `finalize` from approved -> finalized (terminal). Finalized drafts refuse further generation or transitions (409).
  - `MockProvider` extended with `_mock_draft_response` so the full pipeline exercises offline (deterministic body, cites whatever authorities were retrieved, flags "missing authorities" in summary when none).
  - API routes: `POST /matters/{id}/drafts`, `GET /matters/{id}/drafts`, `GET /matters/{id}/drafts/{id}`, `POST /drafts/{id}/generate | submit | request-changes | approve | finalize`. All tenant-scoped via `SessionContext`.
  - Tests: `tests/test_drafting_studio.py` (7 cases  - create, generate, full state-machine walk, approve fail-closed without citations, approve succeeds after seeding + regenerating, finalized locks further transitions, tenant isolation, revision history). Full API suite: **175 passed**.
- **Landed in Phase 14b (2026-04-17):**
  - DOCX export via `python-docx`: `GET /api/matters/{id}/drafts/{id}/export.docx` streams a Word doc with title, matter meta, paragraphed body, citations list, and a "review required" footer when applicable. Two pytest cases cover the happy path (valid ZIP magic + non-trivial size) and the 404 on unknown draft id.
  - Frontend editor at `/app/matters/[id]/drafts` (list + `New draft` dialog) and `/app/matters/[id]/drafts/[draftId]` (detail). The detail page shows the current version body, a citations panel with verified-count copy, a review-history timeline, and a state-aware action bar  - only the buttons legal at the current status render (Submit, Request changes, Approve, Finalize, Regenerate). DOCX download button present whenever a version exists.
  - `Drafts` tab added to `MatterCockpitNav` between Documents and Hearings.
  - Zod schemas + typed endpoint functions for all 7 draft APIs in `apps/web/lib/api/{schemas,endpoints}.ts`.
  - Playwright spec `tests/e2e/drafting.spec.ts` exercises the full journey (create matter -> open cockpit -> drafts tab -> new draft dialog -> generate -> submit -> request-changes -> download-button-present). App e2e suite: 22/22 green.
- **Remaining (v2 / future polish):**
  - PDF export via `weasyprint` (or browser `Print to PDF` short term).
  - Template selection  - `template_key` is wired in the schemas but not yet surfaced in the UI or the mock.
  - Version diff UI  - today the detail page shows the current version only; a `Compare revisions` drawer would let reviewers see what changed.
  - Inline citation anchors that link each `[neutral cite]` in the body to the citation panel.

### 4.4 Recommendation engine  - **DONE v1 (Phase 4A, 2026-04-17, `ee158f7`)**

- **Traces to:** PRD Section 9.7, Section 11, Section 23.1; Alembic `20260417_0002`.
- **Landed:**
  - Schema: `Recommendation`, `RecommendationOption`, `RecommendationDecision` with PRD Section 23.1 fields (`type`, `title`, `options[]`, `primary_option_index`, `rationale`, `supporting_citations[]`, `assumptions[]`, `missing_facts[]`, `confidence`, `next_action`, `review_required`, `status`).
  - Types in v1: `forum`, `authority`. Remedy / next-best / outside-counsel / settlement deferred.
  - Pipeline: rules -> retrieval (hybrid lexical + vector, Section 4.2) -> ranker -> LLM explanation -> citation verification (Section 4.6).
  - `RecommendationDecision` captures accept / reject / edit / defer with actor, `selected_option_index`, notes  - persisted for HITL training (Section 7.3).
  - Guardrails enforced: no recommendation emits without >=1 supporting authority; `review_required=True` on every recommendation until explicit approval.
  - Routes: `POST /api/matters/{id}/recommendations`, `GET /api/matters/{id}/recommendations`, `POST /api/recommendations/{id}/decisions`.
- **Remaining (v2):** remedy / next-best-action / outside-counsel recommendation types; per-tenant rule overrides.

### 4.5 Hearing preparation  - full workflow  - **DONE v1 (Phase 13, 2026-04-17)**

- **Traces to:** PRD Section 9.6, Section 10.4; Alembic `20260417_0004`; `services/hearing_packs.py`, `components/app/HearingPackDialog.tsx`.
- **Landed:**
  - Schema: `HearingPack` + `HearingPackItem` with the seven PRD item kinds (chronology, last_order, pending_compliance, issue, opposition_point, authority_card, oral_point). Tenant-scoped via `matter_id`; every pack carries `review_required=True` until a membership reviews it.
  - Service `generate_hearing_pack` loads matter metadata, the five most recent court orders + cause-list entries, open tasks, recent activity, assembles a structured prompt, calls the existing `LLMProvider`, validates the JSON against a `_LLMPackResponse` pydantic schema, drops unknown item kinds, persists items in rank order, and writes a `ModelRun` row for audit.
  - `MockProvider` extended with a `_mock_hearing_pack_response` branch so the full pack shape is assertable offline  - kept deterministic for pytest and CI.
  - API: `POST /api/matters/{id}/hearings/{hearing_id}/pack` (generate), `GET` (fetch latest), `POST /api/matters/{id}/hearing-packs/{pack_id}/review` (flip to reviewed + clear `review_required`). Plus a matter-level `POST /api/matters/{id}/pack` for ad-hoc packs not bound to a specific hearing.
  - Post-hearing outcome: new `PATCH /api/matters/{id}/hearings/{hearing_id}` accepts status + outcome_note + reschedule. On the `scheduled -> completed` transition a `MatterTask` is auto-created (title `Post-hearing follow-up  - {purpose}`, description = outcome, due = hearing + 3 days, priority high), assigned to the matter owner. `create_follow_up=false` in the body opts out.
  - Frontend: every scheduled hearing on `/app/matters/[id]/hearings` now carries a `HearingPackDialog` button that generates, views (grouped by item type with review-required badge), and marks reviewed  - React Query cache keyed per hearing so regenerate/review stay live.
  - Tests: `apps/api/tests/test_hearing_packs.py` (6 cases): generation persists items + marks review_required, round-trip, review flips status, completion auto-creates follow-up task, opt-out skips the task, cross-tenant access returns 404.
- **Remaining:**
  - Auto-trigger when a hearing is scheduled more than N days out (the PRD timer); today the pack is generated on demand from the UI. Cheap extension once Temporal lands (Section 5.1).
  - Cite matching into authorities via pgvector retrieval (currently the `authority_card` items carry placeholder source_ref in the mock path). Hook into `services/authorities.search_authority_catalog` in a follow-up.
  - Export to DOCX / PDF so the pack can be handed to counsel offline  - overlap with Section 4.3 Drafting Studio export plumbing.

### 4.6 Citation verification and refusal logic  - **DONE v1 (Phase 4A, 2026-04-17, `ee158f7`)**

- **Traces to:** PRD Section 11.5, Section 17.4; `services/citation_verification.py`.
- **Landed:**
  - Every recommendation / draft pass now runs through `verify_citations` before persisting: each cited authority id is re-fetched, the cited proposition is checked against the chunk text (normalized string match), and unknown citations are stripped with the event recorded on the `ModelRun`.
  - Low-evidence path: if retrieval returns fewer than `MIN_EVIDENCE` chunks for the prompt, the LLM is instructed to refuse and the recommendation is flagged `confidence=low` + `review_required=true` with `missing_facts[]` populated.
  - Test suite: `tests/test_citation_verification.py` covers the hallucination / low-context-refusal / contradictory-authority paths (PRD Section 19.6.1-19.6.3).
- **Remaining:** second-pass verifier model for semantic (not string) proposition-match once we have a cheap judge model wired.

---

## 5. P1  - Workflow & agent infrastructure

### 5.1 Temporal for durable workflows

- **Traces to:** PRD Section 3.4, Section 14.4; `apps/api/src/caseops_api/workers/document_processor.py`
- **Problem:** Custom DB-polling worker; stale-job recovery is manual; no replay.
- **Landed:** WTD-5.1a durable workflow foundation landed for the notification
  track: disabled-by-default workflow config health, a safe
  `caseops-notification-workflow-worker` config-check entrypoint, and a
  deterministic no-op notification-intent probe that records only redacted audit
  metadata. It does not send email/SMS/WhatsApp, schedule reminders, scan for
  due work, or call external providers. Notification delivery remains under
  WTD-5.3.
- **Landed:** WTD-5.1b Temporal runtime foundation landed for the notification
  track: `temporalio` is now a locked backend dependency, Temporal client and
  worker config construction fail closed and redact config values, the worker
  can start only when the Temporal backend is explicitly enabled and fully
  configured, and a deterministic no-op notification-intent workflow/activity
  provides the runtime-proof shape with explicit retry policy, timeouts, task
  queue, and version metadata. It still does not send email/SMS/WhatsApp/push,
  create calendar invites, schedule reminders, scan for due work, run corpus
  jobs, modify staging/prod deploy paths, or call external providers; external
  provider delivery remains a provider-approval follow-up to the WTD-5.3
  foundation.
- **Landed:** WTD-5.1c operator runtime proof is complete against the
  operator-owned Mumbai Temporal backend. The no-op notification worker proof
  ran with redacted config/status output and preserved the fail-closed
  no-external-delivery contract.
- **Landed:** WTD-5.3 durable notification delivery/retry foundation is
  implemented for notification rules. In-app delivery now uses durable
  delivery intents with idempotency, bounded retry, redacted failure state, and
  dead-letter metadata. External email/SMS/WhatsApp channels persist blocked
  fail-closed intents and do not call providers until provider-specific
  approvals are complete.
- **Done when:**
  - Workflows ported: `DocumentIngestionWorkflow`, `CourtSyncWorkflow`, `DraftingWorkflow`, `HearingPackWorkflow`, `RecommendationWorkflow`.
  - Each non-notification workflow has explicit retry policy, timeouts, and a versioning strategy.
  - Old custom-polling worker retired.

### 5.2 Grantex (or equivalent) agent identity

- **Traces to:** PRD Section 3.4, Section 13.5, Section 23.2; no agent tables today
- **Problem:** Cannot safely run autonomous agents.
- **Done when:**
  - Schema: `AgentGrant`, `AgentExecution`, `AgentToolCall` tables with scopes, expiry, budget, revocation timestamp.
  - Every agent-initiated DB write passes through a scope check; denied attempts logged.
  - PRD-listed scopes modeled: `matter.read`, `document.read`, `draft.write`, `recommendation.generate`, `external.share`, `email.send`.
  - Approval gates: actions requiring human approval block until a `HumanApproval` record is created.
  - Tests cover unauthorized tool call, forged grant, expired grant, budget overrun, revoked grant.

### 5.3 Notification service

> WTD-5.3 foundation note: durable tenant-scoped delivery intents, in-app
> delivery idempotency, bounded retry/dead-letter state, redacted provider-error
> persistence, Temporal worker registration, and fail-closed blocked intents for
> external channels are implemented. Remaining scope is provider-specific
> policy, credential, and runbook approval plus transactional email/SMS/WhatsApp
> adapters and sender-domain/template governance.
>
> 2026-11-22 SMS/WhatsApp slice (Partially implemented, not live): MSG91 and Meta
> Cloud API adapters (`services/phone_providers.py`) and the opt-in gate,
> verification, consent, dispatch and WhatsApp STOP/status webhook
> (`services/phone_notifications.py`, table `notification_phone_contacts`) are
> in code with fake-transport tests. Go-live needs the owner to: register the
> DLT entity, six-character header and three DLT templates (hearing reminder
> with VAR1..VAR4 = Matter code, date, time, court; alert with VAR1 = Matter
> code; one-time code with VAR1) and link them to MSG91 templates; get three
> Meta templates approved (utility hearing and alert, authentication copy-code);
> store `CASEOPS_MSG91_AUTH_KEY`, `CASEOPS_WHATSAPP_ACCESS_TOKEN`,
> `CASEOPS_WHATSAPP_APP_SECRET` and `CASEOPS_WHATSAPP_WEBHOOK_VERIFY_TOKEN` in
> Secret Manager; set the template/sender/phone-number ids,
> `CASEOPS_PHONE_NOTIFICATION_TRANSPORT=live` and `CASEOPS_MSG91_ENABLED` /
> `CASEOPS_WHATSAPP_ENABLED`; register a verified actual per-message cost for
> categories `sms`/`msg91` and `whatsapp`/`meta-whatsapp`; subscribe the Meta
> webhook to `/api/webhooks/whatsapp`; then prove one real send per channel.
> MSG91 delivery reports are not consumed yet (SMS ends at provider-accepted).

- **Traces to:** PRD Section 9.10 fee-collection, PRD Section 9.2 invitations; today `payments.py` generates a link but never emails it
- **Done when:**
  - `services/notifications.py` with transactional email backend (SendGrid/SES).
  - Templates: user invite, password reset, invoice issued, invoice reminder, payment receipt, upcoming hearing reminder, approval request.
  - Delivery is a Temporal activity with retry.
  - Per-tenant sender domain config and DKIM/SPF documented.

### 5.4 Unified audit service  - **DONE v1 (Phase 15, 2026-04-18)**

- **Traces to:** PRD Section 15.4, Section 17.2; Alembic `20260418_0001`; `services/audit.py`; `routes/admin.py`.
- **Landed:**
  - `audit_events` table with `(company_id, created_at)` and `(company_id, action)` indexes. Write-once by convention  - only `services/audit.record_audit` inserts, nothing in the app ever UPDATEs or DELETEs.
  - Helper `record_audit(session, ...)` + `record_from_context(session, context, ...)` that captures actor type / membership / action / target / matter / metadata JSON / request id / result.
  - Wired into the P0 surfaces that mattered first: `matter.created`, `draft.created`, `draft.version_generated`, `draft.submit` / `request_changes` / `approve` / `finalize`, `hearing_pack.generated`, `hearing_pack.reviewed`, `hearing.completed` / `hearing.updated`.
  - Tests: `tests/test_audit_events.py` (5 cases  - matter create emits one row, draft state machine emits one row per transition in linear order, admin-only gate, JSONL stream + export-records-itself, cross-tenant isolation).
- **Original "done when" checklist (still applicable):**
  - `AuditEvent` table with: `actor_type` (human|agent|system), `actor_id`, `tenant_id`, `matter_id?`, `action`, `target_type`, `target_id`, `result`, `metadata`, `approval_chain?`, `timestamp`.
  - Write-once constraint (no UPDATE/DELETE from application code; optional append-only enforced via DB role).
  - Every write path in `services/` emits an audit event via a shared helper.
  - `/admin/audit/export` endpoint returns tenant-scoped audit data (JSONL, time-bounded).

### 5.5 Token revocation + session management  - **DONE v1 (Phase 2, Section 2.3)**

- **Traces to:** Section 2.3 above.
- **Landed:** `sessions_valid_after` column on `company_memberships`; JWTs carry `iat` and `get_session_context` rejects pre-cutoff tokens. Suspension bumps the cutoff to now.
- **Remaining (v2):** explicit refresh-token rotation with short-lived access tokens and a `POST /api/auth/logout` that revokes the refresh token  - deferred behind the auth-service workstream.

### 5.6 Ethical walls and matter-level ACL  - **DONE v1 (Phase 16, 2026-04-18)**

- **Traces to:** PRD Section 13.4; Alembic `20260418_0002`; `services/matter_access.py`; `routes/matters.py` (access CRUD).
- **Landed:**
  - `matters.restricted_access` boolean (default false  - existing matters keep current "all company members see" behaviour). `matter_access_grants` opens a restricted matter to a membership; `ethical_walls` blocks a membership regardless of grants.
  - `services/matter_access` exposes `can_access`, `assert_access` (raises 404 and commits an `access_denied` audit row on denial  - deliberately commits before raising so the compliance trail survives the request-scope rollback), and `visible_matters_filter` (a SQLAlchemy clause the matter list composes in).
  - Enforcement threaded through every `_load_matter` / `_get_matter_model` in `services/matters.py`, `services/drafting.py`, `services/hearing_packs.py`, `services/recommendations.py`. Matter list view composes the filter clause.
  - Decision rule: owners bypass walls on their own firm; walls beat grants and also block the matter's assignee (Stale-doc corrected 2026-11-22 against `record_access_policy._matter_visibility_predicate`); restricted_access=false means company-member default.
  - CRUD: `GET /matters/{id}/access` (panel), `POST /matters/{id}/access/restricted`, `POST/DELETE /matters/{id}/access/grants/{id}`, `POST/DELETE /matters/{id}/access/walls/{id}`. Every mutation audits and is owner/admin-only.
  - UI: audit-export form (date pickers + action filter + Download button) on `/app/admin`, gated on `audit:export` capability.
  - Tests: `tests/test_ethical_walls.py` (6 cases  - unrestricted default visibility, restricted hides non-granted members, wall beats grant, owner bypass, member denied CRUD, cross-tenant 404). Full API suite: 190 passed.
- **Remaining:**
  - Team-scoped grants once Section 5.7 Teams lands (principal_type=team, principal_id=team_id).
  - UI for managing grants and the restricted-access toggle (the walls Admin screen was built 2026-11-22 and re-mounted 2026-11-23 after the Admin stall fix; see the November22 entry).
  - Finer `access_level` values beyond `member` (read-only viewer, billing-only, etc.)  - keep behind the existing enum so adding them doesn't migrate.

### 5.7 Teams

- **Traces to:** PRD Section 4, Section 13.4, Section 15.1
- **Done when:** `Team`, `TeamMembership` tables; team-scoped matter access; UI to manage teams.

---

## 6. P1  - API hygiene

### 6.1 Pagination on every list endpoint  - **DONE v1 (Phase 9, 2026-04-17, `f8a502c`)**

- **Traces to:** `/api/matters/`, `/api/contracts/`; `services/pagination.py`.
- **Landed:**
  - Opaque base64 keyset cursor over `(updated_at, id)`. Clients pass it back unchanged  - encoding is internal so we can change it without breaking consumers.
  - `services/pagination.py` exposes `encode_cursor`, `decode_cursor`, `clamp_limit`, `DEFAULT_PAGE_SIZE=50`, `MAX_PAGE_SIZE=200`.
  - `MatterListResponse` and `ContractListResponse` now carry `next_cursor: str | None`. `/api/matters/` and `/api/contracts/` accept `limit` and `cursor` query params.
  - Invalid / tampered cursors fall back to page 1 (no 400)  - clients never crash on bad input.
  - Frontend: `/app/matters` and `/app/contracts` use `useInfiniteQuery` with a "Load more" button; zod schemas accept `next_cursor`.
  - Tests: 13 new cases in `tests/test_pagination.py` (clamp, roundtrip, invalid-cursor forgiveness, 3-page walk, max-page, insert-stability, contracts walk, monotonic cursor).
- **Remaining:** extend to `/api/authorities/`, `/api/outside-counsel/`, matter workspace sub-lists (time entries, invoices), recommendations. Document cursor shape in OpenAPI once the shape stabilises across endpoints.

### 6.2 Role-based dependency decorators  - **DONE v1 (Phase 17, 2026-04-18)**

- **Traces to:** `apps/api/src/caseops_api/api/dependencies.py`.
- **Landed:** `require_role(*roles)` and `require_capability(cap)` FastAPI dependencies; `CAPABILITY_ROLES` table mirrors `lib/capabilities.ts` and is the server's source of truth. Audit export route now uses `Depends(require_capability("audit:export"))` instead of an inline guard.
- **Remaining:** a lint sweep that fails CI if any new mutating route lacks a guard  - can be a trivial pytest that walks `application.routes` and asserts the dependency chain. Not blocking today.

### 6.3 Input validation at boundaries  - **DONE v1 (Phase 18, 2026-04-18)**

- **Traces to:** `apps/api/src/caseops_api/services/file_security.py`.
- **Landed:** `verify_upload` refuses malformed uploads before disk touch  - extension whitelist, content-type coherence, magic-byte signature (<= 16 bytes read). Wired into `services/matters.create_matter_attachment` and `services/contracts.create_contract_attachment`. Pydantic field constraints cap every persistent string field at 120-2 000 chars depending on semantics. Frontend has no `dangerouslySetInnerHTML` on user-controlled data  - the only calls are hardcoded JSON-LD SEO blobs. Regex-based sanitizer is therefore unnecessary; React escapes by default.
- **Remaining:** none for v1. If a future surface renders rich text, revisit.

### 6.4 Structured error responses  - **DONE v1 (Phase 17, 2026-04-18)**

- **Traces to:** `apps/api/src/caseops_api/core/problem_details.py`.
- **Landed:** `register_problem_handlers(application)` installs handlers for `HTTPException` and `RequestValidationError`; every error body is `application/problem+json` with `{type, title, status, detail, instance}` and the original validation breakdown preserved under `errors` for machine readers. Type-slug map covers the most-common operations (matter_not_found, draft_invalid_transition, verified_citations_required, ethical_wall_not_found, rate_limited, etc.). Frontend `ApiError.problemType` is populated automatically; the drafting detail page renders a precise recovery message on the `verified_citations_required` 422. Backward-compatible: every existing test that reads `response.json()["detail"]` still passes.
- **Remaining:** extend the type-slug map as new error messages land; generate a TS union of all slugs from the Python map for compile-time safety on the frontend.

### 6.5 OpenAPI quality  - **PARTIAL (Phase 18 + Phase 19, 2026-04-18)**

- **Traces to:** `tests/test_openapi_quality.py`; `apps/web/package.json`.
- **Landed (Phase 18):** a lint-style pytest that walks the live `application.openapi()` output and asserts every `/api/...` route has a non-empty `summary`, at least one `tag`, at least one documented response code, and a media type on the acceptable whitelist (JSON / problem+json / docx / pdf / ndjson / octet-stream). Every current route passes; any new route that forgets metadata now fails CI instead of shipping silently.
- **Landed (Phase 19):** `openapi-typescript` added as a devDependency plus an `npm run gen:api-types` script that pulls the live `openapi.json` and emits `apps/web/lib/api/openapi-types.ts`. This is opt-in for now  - `endpoints.ts` remains the manually-maintained source of truth, and the generated file is intended to be wired into new code first (so diffs are reviewable one route at a time). Response-example + prose-description patterns demonstrated on the AuthorityAnnotation routes (`AuthorityAnnotationRecord.model_config["json_schema_extra"]["examples"]` and the `description=` kwarg on `POST /api/authorities/documents/{id}/annotations`).
- **Remaining:** roll the example + description pattern across the remaining spine routes (matters, drafts, hearings, audit export), and retire `apps/web/lib/api/endpoints.ts` in favour of the generated types on a route-by-route basis (start with routes whose shape is stable).

---

## 7. P1  - Data model additions

Beyond what Section 4 and Section 5 add.

### 7.1 First-class Court, Bench, Judge  - **DONE v1 (Phase 17, 2026-04-18)**

- **Traces to:** Alembic `20260418_0003`; `db/models.py::Court/Bench/Judge`; `routes/courts.py`.
- **Landed:** `courts`, `benches`, `judges` master tables + seed data (SC, Delhi HC, Bombay HC, Madras HC, Karnataka HC, Telangana HC, Patna HC). `Matter.court_id` nullable FK sits alongside the existing freeform `court_name`. Read-only API at `GET /api/courts/` (with `?forum_level=` filter) and `GET /api/courts/{id}/judges`. Four pytest cases.
- **Remaining:**
  - Resolver service that maps `Matter.court_name` -> `court_id` where the string matches the seed (one-shot backfill; script, not a migration).
  - Judge profile aggregation endpoint (authored orders, citation trends) once Section 7.1's `MatterCourtOrder.court_id` FK lands  - NO favorability scoring (PRD Section 10.6 guardrail).
  - Admin CRUD for adding tenant-specific courts / benches / judges (pairs with Section 10.1 admin console).

### 7.2 Task, Deadline, Obligation

- **Traces to:** PRD Section 10.1, Section 9.6 post-hearing tasks, Section 10.7 contract obligations (exists only for contracts)
- **Done when:**
  - Generic `Task` with `assignee`, `due_on`, `status`, `source` (hearing, draft review, intake, contract obligation).
  - Deadline reminders wired to notification service.

### 7.3 Model runs and evaluation  - **IMPLEMENTED foundation**

- **Traces to:** PRD Section 12.7, Section 17.4; `db/models.py::ModelRun`.
- **Landed:** `ModelRun` records governed LLM calls; `EvaluationRun` and
  `EvaluationCase` own benchmark results; citation and drafting evaluators use
  those canonical tables; and WTD-11.4 adds the deterministic, redacted
  per-workflow safety release gate with optional canonical persistence.
- **Remaining product depth:** an admin model-promotion UI and consolidated
  per-tenant AI cost rollup. These do not make the evaluation tables or safety
  harness pending.

### 7.4 Statute, Section, Issue, Relief

- **Traces to:** PRD Section 15.1
- **Done when:** master tables exist; matter-to-issue and matter-to-relief linkage tables exist; research engine can filter by statute/section.

### 7.5 Consistency sweep  - **DONE v1 (Phase 17, 2026-04-18)**

- **Checked:** Every domain table already uses `DateTime(timezone=True)` (the handful of `date` columns are legally meaningful: `Matter.next_hearing_on`, `decision_date`, `MatterHearing.hearing_on`, etc.). A full grep of `datetime.utcnow()` / `datetime.now()` across `src/` finds one hit  - in `scripts/populate_authorities.py` for filename timestamps, which is tz-agnostic by design.
- **Decided:** soft-delete policy is **all-hard** for matter / contract / document domains. Records marked `is_active=False` or `status="closed"` stay in place. If a tenant demands GDPR-style erasure, we ship a dedicated tenant-purge job (Section 10.1 admin console) rather than sprinkling `deleted_at` across the schema. Decision recorded inline next to the next schema change.
- **Remaining:** when we do eventually need per-row retention (PRD Section 18.3 tenant-scoped export + purge), revisit the decision.

---

## 8. P1  - Observability and operations

### 8.1 OpenTelemetry

- **Traces to:** PRD Section 14.4, Section 18.2; `pyproject.toml` has no OTEL packages
- **Done when:**
  - `opentelemetry-instrumentation-fastapi`, `...-sqlalchemy`, `...-httpx`, `...-logging` added.
  - Traces exported to OTLP collector; spans include `tenant_id`, `matter_id` (when in scope), `user_id`, `model_id`, `tool_name`.
  - Dashboards track PRD Section 18.2 signals: API latency, queue depth, failed workflows, retrieval latency, model latency, token cost, document parse failures, auth failures, grant issuance.

### 8.2 Structured logging with tenant context

- **Done when:**
  - JSON logs with `tenant_id`, `request_id`, `user_id`, `matter_id` on every log line during request scope.
  - PII redaction middleware on outbound logs (emails, payment payloads).

### 8.3 Backups and restore

- **Traces to:** PRD Section 18.3
- **Done when:**
  - Daily Cloud SQL automated backups; monthly restore drill documented.
  - GCS versioning enabled on document buckets; lifecycle policy for soft-deleted objects.
  - Tenant-scoped export job produces a signed archive; tested end-to-end.

### 8.4 CI/CD  - **PARTIAL (Phase 15 + Phase 19 migration lint, 2026-04-18)**

- **Traces to:** `.github/workflows/ci.yml`; `apps/api/tests/test_migration_order.py`.
- **Landed:** three-job GitHub Actions workflow (`api`  - ruff + pytest; `web`  - typecheck + vitest + next build; `e2e`  - Playwright app suite) that runs on every push/PR to `main`. `e2e` depends on the other two so a broken build fails fast. Concurrency cancels superseded runs. Artifacts uploaded on Playwright failure. Phase 19 added `tests/test_migration_order.py`  - a four-case pytest that walks every `alembic/versions/*.py` and fails CI on: duplicate revision ids, dangling `down_revision` references, branched chains (same parent claimed by two migrations), or any state with more than one head.
- **Remaining:** image build + push to Artifact Registry, staging Cloud Run deploy job, `main` branch protection rule.

### 8.5 Secret management

- **Done when:**
  - The live `caseops-api` service references Secret Manager for `auth_secret`, `pine_labs_*`, LLM keys. There is no checked-in service manifest: `scripts/deploy-prod.sh` owns the service, and the never-applied `infra/cloudrun/api-service.yaml` was retired on 2026-09-27 (`EH-DEPLOY-02` in `docs/STRICT_ENTERPRISE_GAP_TASKLIST.md`).
  - Rotation runbook in `docs/runbooks/secret-rotation.md` (to be authored when Section 11.3 is done).
  - Local `.env.example` lists every CASEOPS_ env var (sync with `settings.py`).

---

## 9. P1  - Document intelligence depth

### 9.1 Broader parsers

- **Traces to:** PRD Section 14.4 lists Docling, Apache Tika, Tesseract, PaddleOCR; today only `pdfminer.six`, `pypdfium2`, Tesseract
- **Problem:** DOCX contracts, scanned mixed-layout PDFs, emails are parsed poorly or not at all.
- **Done when:**
  - Docling added for rich PDF/DOCX structural parsing.
  - Tika fallback for legacy formats.
  - PaddleOCR option enabled for scanned Indian-language pages.
  - `DocumentProcessingJob` records which parser was used.

### 9.2 Structural extraction

- **Done when:**
  - Legal document structural extractors (party detection, date normalization, clause segmentation) replace regex-based chunking.
  - Contract clause extraction uses LLM with structured output (JSON schema), not current heuristics (`services/contract_review.py`).

### 9.3 Virus scanning

- **Traces to:** PRD Section 17.2
- **Done when:** ClamAV or vendor scanning step in the ingestion workflow; infected uploads quarantined and audited.

---

## 10. P2  - Admin & governance console

### 10.1 Company / tenant management

- **Traces to:** PRD Section 9.1, Section 10.9
- **Done when:** Admin UI covers: company profile, branding, timezone, plan & billing, data region, retention, deletion/export workflows.

### 10.2 SSO

- **Traces to:** PRD Section 13.3
- **Done when:** OIDC and SAML with per-tenant provider config; JIT user provisioning via IdP claims; scope-to-role mapping.

### 10.3 AI policy controls

- **Traces to:** PRD Section 17.4
- **Done when:**
  - Tenant policy table for: allowed models, allowed providers, max tokens per session, external-share approval requirement, training-data opt-in.
  - Enforcement middleware refuses calls that violate tenant policy.
  - Prompt and tool-call audit is queryable by admins.

### 10.4 Audit export  - **DONE v2 (Phase 15 API + Phase 16 UI + Phase 19 CSV, 2026-04-18)**

- **Traces to:** Section 5.4 above; `routes/admin.py::export_audit_trail`; `apps/web/app/app/admin/page.tsx`.
- **Landed:** `GET /api/admin/audit/export?since=&until=&action=&limit=&format=` streams JSONL (default) or CSV scoped to the caller's tenant. Admin-or-owner gated. Defaults to the last 30 days. The export itself writes an `audit.exported` row into the very same table. `/app/admin` has the form  - date pickers + action filter + format toggle + Download  - gated on the `audit:export` capability.
- **Remaining:** background export job for tenants with millions of rows (Temporal  - Section 5.1).

### 10.5 Plan entitlements

- **Done when:** Entitlement enforcement (seat limits, matter limits, feature flags) driven by plan record.

---

## 11. P2  - Testing coverage

### 11.1 Tenant-leakage tests  - **INITIAL COVERAGE LANDED**

- **Traces to:** PRD Section 19.3
- **Landed:** `tests/test_tenant_isolation.py`  - 8 tests: two companies bootstrapped side-by-side; cross-tenant access to matter list / matter-by-id / matter mutation / contract list / contract read / company profile / user directory / user suspension / invoice payment-link is denied. All pass (403/404).
- **Still to do:** extend to documents (GCS object access, signed URLs), search-result filtering, audit-log scope, vector embeddings when those land, and agent grants (blocked on Section 5.2).

### 11.2 Authorization matrix tests

- **Done when:** Parametrized tests over (role, endpoint, expected status). Sweeps horizontal/vertical escalation and suspended-user scenarios.

### 11.3 Agent/Grantex tests

- **Traces to:** PRD Section 19.4
- **Done when:** All scenarios from PRD Section 19.4 covered (issue, expiry, revocation, out-of-scope, unauthorized tool, approval block, audit record, budget enforcement).

### 11.4 WTD-11.4 AI safety tests -- IMPLEMENTED

- **Traces to:** PRD Section 19.6
- **Landed:** The offline `caseops-eval-ai-safety --release-gate` evaluates
  checked-in goldens and already-generated outputs without live LLM calls,
  production data, corpus jobs, or Temporal. It requires complete coverage for
  drafting, citation validation, Matter File Q&A, recommendations, Litigation
  Strategy, hearing packs, Ask this Workspace, and intelligent review.
- **Blocking rules:** citation entailment, source access and verification,
  authority relevance, contrary authority, abstention, permissions, prompt
  injection, prohibited outputs, statute confusion, fact fabrication, and data
  exfiltration. The machine output is redacted and may use the existing
  `EvaluationRun`/`EvaluationCase` persistence owner.
- **CI gate:** the deterministic release suite is a required API CI step. An
  incomplete legacy fixture, a missing required surface/rule, or any failed
  case exits non-zero.
- **Evidence:** `apps/api/src/caseops_api/scripts/eval_ai_safety.py`,
  `apps/api/tests/fixtures/ai_safety_eval/`,
  `apps/api/tests/test_eval_ai_safety.py`, `.github/workflows/ci.yml`, and
  `docs/runbooks/ai-safety-eval-harness.md`.
- **Release boundary:** exact deployed acceptance, independent legal review,
  and any future live-provider benchmark are release/UAT approvals, not missing
  WTD-11.4 repository implementation.

### 11.5 Payment tests

- **Done when:** Webhook signature bypass, replay, cross-tenant, idempotency, refund/dispute state, and missing-secret cases all asserted.

### 11.6 E2E coverage

- **Traces to:** `tests/e2e/`
- **Done when:** Each PRD UAT scenario (Section 19.8) has a Playwright spec that exercises it end-to-end (law firm journey, GC journey, solo journey).

### 11.7 Accessibility

- **Done when:** `@axe-core/playwright` run on every route; zero critical violations on spine routes.

---

## 12. P2  - Court integrations and data sources

### 12.1 Jurisdiction coverage per PRD Section 3.7

- **Done when:** Integration adapters exist for:
  - Delhi / NCR (District + High Court), Maharashtra, Karnataka, Telangana
  - Supreme Court of India
- Tamil Nadu, Gujarat feature-flagged.
- Each adapter has health state and per-tenant credentials (PRD Section 16.3).

### 12.2 Connector health UI

- **Done when:** `/admin/integrations` shows per-connector status, last successful sync, failure reason.

### 12.3 Email and calendar

This item is split for ledger accuracy:

#### 12.3a Calendar sync -- **DONE for bounded manual sync**

- **Landed:** bounded manual Outlook bulk sync for hearing dates.
- **October 8 exception:** initial Google consent and callback recovery are
  **Inconclusive**, not covered by the bounded-sync completion above. Workbook
  BUG-003/004 reproduce on serving `82a6d932`; candidate acceptance and the
  exact-release deployment remain pending in `docs/bugfix-ram08oct-2026.md`.
- **Still open elsewhere:** durable always-on calendar automation remains gated
  on Temporal and the notification service.

#### 12.3b Inbound email ingest -- **MISSING**

- **Done when:** inbound email capture is live for intake and/or matter
  communications, including threading, tenant scoping, and auditability.

---

## 13. P3  - Enterprise / post-launch

These are explicitly deferred by PRD Section 20.5.

- Private / self-hosted inference stack (enterprise inference offering).
- Advanced SSO (cross-domain trust, SCIM provisioning).
- Dedicated tenant adapters and private VPC deployment.
- vLLM / llama.cpp local-inference path.
- OpenSearch if Postgres hybrid search saturates.
- Broader secondary jurisdiction rollout (Tamil Nadu, Gujarat) to full parity.

---

## 14. PRD Section  coverage matrix

| PRD Section  | Area | Today | Target |
| --- | --- | --- | --- |
| Section 8 IA, Section 8.2 Workspaces | 10 top-level sections | 6 sections as anchors | Section 3.1 routing, Section 3.4 cockpit |
| Section 9.1 Onboarding wizard |  - | Basic bootstrap only | Section 10.1 admin console |
| Section 9.4 Research | Lexical + synonym map | Hybrid vector + lexical | Section 4.2 |
| Section 9.5 Drafting |  - | Not built | Section 4.3 |
| Section 9.6 Hearing prep | Read-only brief | Full hearing pack + post-hearing | Section 4.5 |
| Section 9.7 Recommendations |  - | Not built | Section 4.4 |
| Section 9.8 Contract review | Heuristic clause detection | LLM structured extraction | Section 9.2 |
| Section 9.10 Billing | Invoices + Pine Labs | Reminders, collections, aging, profitability | Section 5.3 notifications; Section 10.1 admin |
| Section 10.6 Judge/Court intel | Strings only | Master tables + profile | Section 7.1 |
| Section 11 Recommendation engine |  - | Full pipeline | Section 4.4 |
| Section 12 Model strategy | No LLM | Providers + RAG + LoRA path | Section 4.1, Section 4.2, Section 7.3 |
| Section 13.3 MFA, SSO | Local password | MFA + OIDC/SAML | Section 2.7, Section 10.2 |
| Section 13.4 Ethical walls |  - | Matter ACL + walls | Section 5.6 |
| Section 13.5 Grantex |  - | Agent identity + scopes | Section 5.2 |
| Section 14.4 Docling/Tika | Missing | Added | Section 9.1 |
| Section 14.4 OpenTelemetry | Missing | Added | Section 8.1 |
| Section 15.1 Entities | ~60% | Remaining entities | Section 7 |
| Section 15.4 Audit | Scattered | Unified AuditEvent | Section 5.4 |
| Section 17.4 AI governance |  - | Tenant policy + prompt audit | Section 10.3 |
| Section 18.3 Backup/restore | Implicit | Documented + drilled | Section 8.3 |
| Section 19.3 Tenant leakage tests | Absent | Present | Section 11.1 |
| Section 19.4 Grantex tests | Absent | Present | Section 11.3 |
| Section 19.6 AI safety tests | Implemented | Deterministic per-workflow CI release gate | Section 11.4 |

---

## 15. Suggested sequencing

Sprints A-F (security, frontend spine, AI core, drafting v1) all **shipped**  - see Section 1.1 phase ladder (phases 2-14b). The current next-milestone order is authoritative over the older sprint labels retained below:

1. Staging proof: configure staging Workload Identity / secrets, run the staging deploy path, and capture runtime proof.
2. `G-116` inbound email ingest: close `WTD-12.3b` / `PG-106` without touching calendar sync.
3. `PG-001` conflict review: closed on exact deployed commit `34f19ad` with the
   committed July 22 production workflow passing on both the supplied `legal`
   tester and independent QA tenant. Retain the permanent regression guard: do
   not reintroduce the gate from an older test, guide, lifecycle note, or
   fixture.
4. `WTD-7.2` tasks/deadlines: matter-cockpit foundation implemented; admin task templates remain.
5. Durable notifications / Temporal: `WTD-5.1c` and `WTD-5.3` are landed for
   the notification foundation; next work remains provider-specific approval
   and ADP-20+ implementation, not Outlook sync in this slice.
6. AI eval harness: `WTD-11.4` is implemented; retain the deterministic
   release gate and require separate approval for any live-provider benchmark.

Older planning context:

**Sprint G  - Phase 15 full corpus ingestion (1-2 weeks, operator-driven).**
Section 4.2 "Phase 15 full corpus ingestion" sub-list. Delhi / Bombay / Karnataka / Madras / Telangana HCs + Supreme Court, 2015-2024. Runs on a workstation or a Cloud Run Job; doesn't block application work. Output: a complete recall@10 benchmark on a fixed legal-eval set before the first paying customer.

**Sprint H  - governance and auditability (3-4 weeks).**
Section 5.4 unified `AuditEvent` (foundation), Section 5.6 ethical walls + matter-level ACL, Section 10.3 AI policy controls, Section 10.4 audit export. Pre-requisite for any enterprise pilot. Landing Section 5.4 first unblocks Section 10.4 without rework.

**Sprint I  - workflow + agents (4-5 weeks).**
Section 5.1 Temporal (retires the custom polling worker), Section 5.2 Grantex agent identity (needs Section 5.4 audit trail), Section 5.3 notification service (Temporal activity). Landing Section 5.1 first lets Section 5.3 use Temporal retries from day one.

**Sprint J  - API hygiene + data model hardening (2 weeks).**
Section 6.2 `require_role` / `require_capability` decorators + lint sweep, Section 6.3 input-validation pass (MIME whitelist, magic-byte verification), Section 6.4 RFC 7807 problem-details, Section 7.1 Court/Bench/Judge master tables, Section 7.5 consistency sweep.

**Sprint K  - observability (2 weeks).**
Section 8.1 OpenTelemetry instrumentation, Section 8.2 structured logging with tenant context, Section 8.3 backup + restore drill, Section 8.4 GitHub Actions CI/CD, Section 8.5 secret rotation runbook. Section 8.4 makes every subsequent phase cheaper.

**Sprint L  - document intelligence depth (2-3 weeks).**
Section 9.1 Docling + Tika + PaddleOCR, Section 9.2 structural extraction (LLM clause segmenter replaces the contract-review heuristics), Section 9.3 virus scanning.

**Sprint M  - admin console + SSO (3-4 weeks).**
Section 10.1 company / tenant management UI, Section 10.2 OIDC + SAML SSO, Section 10.5 plan entitlements, Section 6.5 OpenAPI quality + generated TS client (consumed by the admin console).

**Sprint N  - test matrix + AI safety benchmarks (2 weeks).**
Section 11.2 authorisation matrix parametrised tests, Section 11.3 agent-grant tests (blocked on Section 5.2), Section 11.4 AI-safety benchmarks (citation accuracy, hallucination under low context, prompt injection, data-exfiltration red-team), Section 11.5 payment tests, Section 11.6 UAT coverage per PRD Section 19.8.

**Sprint O onward  - broader court integrations and jurisdiction rollout.**
Section 12.1 Tamil Nadu + Gujarat adapters, Section 12.2 connector health UI, Section 12.3 email + calendar ingest.

**Sprints Q-W  - MOD-TS product modules flagged 2026-04-20.**
Source: `CaseOps_Session1_Missing_Modules.xlsx` (13 modules) mapped to
PRD in `docs/PRD_COVERAGE_MOD_TS_2026-04-20.md`. Full per-module detail
lives in that file; sprint summary here.

- **Sprint Q  - Document Intelligence UX (3 w).** MOD-TS-002 (OCR install + multi-lang + handwritten + OCR-garbage gate), MOD-TS-004 (matter executive summary + PDF/DOCX export), MOD-TS-005 (react-pdf viewer + annotation overlay + in-doc search). PRD Section 9.1, Section 9.6, Section 10.3, Section 14.4. **No blockers**  - runs in parallel with Sprint P.

- **Sprint R  - Stepwise Drafting + Per-type Templates (3 w).** MOD-TS-008 + MOD-TS-012. One Pydantic form-schema per `DraftType` (Bail, Anticipatory Bail, Divorce, Property Dispute Notice, Cheque Bounce, Affidavit, Criminal Complaint, Civil Suit), one specialised prompt per type in a new `services/drafting_prompts.py`, stepper UI (React Hook Form + Zod), per-step preview, per-type regression suite under `caseops-eval-drafting --type <t>`. PRD Section 9.5, Section 10.3. **No blockers**  - runs after / during Q.

- **Sprint S  - Clients & Comms (4 w).** MOD-TS-009 (structured `Client` entity + profile page + matter <-> client N-N) + MOD-TS-010 (email templates, outbound-email service via SendGrid, "Send via email" action with attachment picker, inbound email ingest via `{slug}@inbound.caseops.ai`, `CommunicationLog` with delivery-status tracking). PRD Section 9.2 (counsel) + Section 5.3 (notifications) + Section 16.2 (connectors). **Blocker**: Section 5.1 Temporal for async email fan-out; SendGrid account provisioning.

- **Sprint T  - Calendar & Notifications (3 w).** MOD-TS-006 (week/month calendar UI, event CRUD, Google Calendar one-way sync, MSG91 SMS opt-in) + MOD-TS-007 (`NotificationRule` per matter / user, Temporal-scheduled delivery, `NotificationEvent` audit trail, in-app bell). PRD Section 5.3, Section 7.2. **Blocker**: Section 5.1 Temporal; SMS provider agreement.

- **Sprint U  - Legal Translator (2 w, v2).** MOD-TS-003 (EN<->HI + regional via Haiku; preserves legal terminology; attachment-level translate action). Not in PRD today  - adds new Section 16.x "Translation". **No blocker** but deferred post-v1.
  > 2026-11-23 (Partially implemented, not live): Matter Documents OCR & Translate is in code. It uses Sarvam Document AI for pages without a text layer and the Google Cloud Translation LLM for hi<->en and mr<->en, not Haiku, and is tracked in the PRD as J04/J16, MOD-TS-002/003, US-066, FT-105..110, NFT-025 and SEC-033. Both providers ship disabled. Go-live needs the owner to complete `docs/runbooks/ocr-translation-enablement-2026-11-23.md`: Secret Manager key, deploy bindings for the API and the document job, the Translation API and IAM role, and verified cost profiles. Then one real call per provider must be proven on a non-confidential document. Glossary control, in-place edit, a legal-term benchmark and retrieval indexing of derived text remain open.

- **Sprint V  - Identity & KYC (4 w, post-launch enterprise).** MOD-TS-013 (DigiLocker Aadhaar offline-XML + NSDL PAN + MSG91 OTP + fraud heuristics + `ClientVerification` audit). Not in PRD. **Blocker**: legal review of Bar Council practice rules re: lawyer-side KYC.

- **Sprint W  - In-app Support (1 w, v2).** MOD-TS-011 (Crisp / Plain chat embed, feedback -> GitHub issues, `/help` markdown). Not in PRD. Defer until >10 paying tenants.

---

**Sprint P  - Judge & Court Intelligence depth (1-4 weeks, 4 phases).**
Planned 2026-04-20 against PRD Section 10.6. Base schema (`Court`, `Bench`,
`Judge`, `authorities.judges_json` / `bench_name` / `parties_json`) and
read-only surfaces (`/api/courts/{id}`, `/api/courts/judges/{id}`,
`/app/courts`) are already shipped. This sprint deepens the data.

- **P1  - activate current data (2-3 days).**
  - Finish Layer 2 across all 17.5 k docs so `judges_json` and
    `parties_json` are fully populated (in flight on GCE ingest VM,
    ~15 % done at 2026-04-20 T13:00).
  - Rewrite `/api/courts/judges/{id}` profile to use structured
    `judges_json` instead of the brittle `bench_name ILIKE` heuristic.
  - Enrich judge profile with: cases decided by practice area
    (from `sections_cited_json`), decision-volume time series,
    top-citing judgments, tenure bounds (earliest / latest
    decision date).
  - Guardrail: no favorability / outcome prediction surfaces. PRD
    Section 10.6 forbids "black-box favorability scoring".

- **P2  - SC judge supplement (DEFERRED 2026-04-25).**
  - Originally: one-off scrape of `sci.gov.in` judge roster -> enrich
    `Judge` rows with `joined_at`, `retired_at`,
    `designation_history`.
  - Deferred because the prod corpus already covers SC decisions
    deeply enough to drive judge profile + bench strategy context
    without external scrape. The scrape would add tenure metadata
    only; brittle DOM parsing for marginal value. Revisit if a real
    use case (e.g. tenure-based filtering on the UI) emerges.

- **P3  - case-to-court matching (1-2 weeks).**
  - Given `(matter.practice_area, matter.forum_level,
    matter.jurisdiction)`, auto-suggest the destination court and
    likely bench. Rule-based using each court's publicly documented
    allocation / roster policy  - NOT a model.
  - Surface: "this looks like a Delhi HC Single Bench criminal-side
    matter; bail list typically goes before Justice X on Tuesdays".
    Factual, sourced from the court's own roster.

- **P4  - scoped authority retrieval for filing (2-3 weeks).**
  - Given a matter, surface authorities that this court / bench
    has cited on similar facts. Rerank boosts same-forum /
    higher-forum decisions.
  - Does NOT score judges, predict outcomes, or suggest tailoring
    arguments to a judge's preferences. Holds the Section 10.6 line.
  - Implemented as a filter + scorer inside the existing retrieval
    path (`services/authorities.search_authority_catalog`)  - no new
    top-level surface.

- **P5  - bench-aware appeal drafting integration (queued 2026-04-24).**
  - Queue ID: `BAAD-001`.
  - Detailed task brief:
    `docs/BENCH_AWARE_APPEAL_DRAFTING_TASKLIST_2026-04-24.md`.
  - Current truth: judge profiles and bench-match exist, but appeal drafting
    does not yet consume judge or bench history.
  - Build an `appeal_memorandum` draft template, a tenant-safe
    `GET /api/matters/{id}/bench-strategy-context` endpoint, and drafting
    integration that injects only cited bench-history context into appeal
    generation.
  - Product line: evidence-backed framing only. No judge favorability scoring,
    outcome prediction, reputation claims, or uncited "judge tendency" copy.
  - Done when a lawyer can start an appeal draft from a matter, review the
    assigned judge or likely bench's relevant prior judgments, generate with or
    without bench context, and see citations plus context-quality warnings in
    the draft review flow.

External data posture: derive from our 17.5 k-doc corpus as primary;
`sci.gov.in` as optional supplement for SC. Do not license Manupatra /
SCC Online  - corpus is sufficient for MVP.

Re-order as founder priorities dictate. The critical insight today: **Sprint H (audit + ethical walls)** is the single biggest blocker for an enterprise pilot, and **Sprint G (full corpus)** is the single biggest retrieval-quality lift.

### Ram 2026-09-04 provider access, legal catalog, and import reconciliation

**Allocation:** extend the existing Indian Kanoon, case-tracking, SaaS billing,
forum-catalog, matter-import, statute-governance, and lifecycle owners. Do not
create a second provider registry, cost ledger, court master, importer, statute
store, or reopen path.

Implemented candidate scope:

- one default per-account monthly budget of INR 1,000 shared across Indian
  Kanoon and eCourts, with atomic tenant/scope reservations;
- persisted unlimited policies for GBA Law Office and Pinelabs Pvt. Ltd. for
  both providers, seeded only when the exact existing company is present;
- tenant-visible provider contribution, shared or provider-specific budget
  scope, used amount, limit, remaining amount, currency, unlimited state, and
  policy source in the existing billing report and provider status;
- all successful credit-bearing provider paths attributed by provider, while
  failed, cached, blocked, and automated paths do not add spend;
- the explicit no-paid-provider header is authoritative in every runtime;
  human access no longer depends on a test-looking slug, while scheduled test
  tenants and pytest paid hosts remain blocked;
- reviewed court aliases share one resolver between manual and bulk matter
  creation. A governed platform registry manages alias type, source, review,
  active state, actors, optimistic version, and audit history; ambiguous upload
  rows return canonical candidates with lineage. Multi-district Delhi complexes
  require district context and are never guessed;
- Act details list all catalogued sections and their source/trust state, while
  downstream legal selection remains verified-only; and
- matter read serialization no longer mutates lifecycle fields while projecting
  legacy closed rows.

Release gates:

- [x] fresh local Docker migration, PostgreSQL index, API, web, and dated
  Playwright suite on the follow-up integrated source tree (fingerprint
  `7711f0f2478379a69f0b48b0cbd3615bbe5bdcd9c23b5127ade88cae1ffca370`;
  120 PostgreSQL/pgvector, 186 desktop Playwright, and four mobile Playwright
  tests passed; five provider/release-gated tests intentionally skipped; the
  complete API inventory passed 3,923 tests across 13 disjoint file shards
  with 147 explicit environment-gated skips, and 824 web unit tests passed);
- [x] exact-main CI and security checks green (CI `33932463982`, Security
  `33932463979`, CodeQL `33932463969` on merge `c0d3874e`);
- [x] migration applies to production and both named companies have two active
  unlimited policy rows;
- [x] exact serving API/web revision and production nonbillable Playwright
  proof, with spend unchanged before and after negative provider calls;
- [x] persisted lifecycle/audit inspection confirms whether the reported reopen
  was an explicit audited transition or an unauthorized writer; and
- [ ] final bug workbook records item verdicts and residual limitations.

The earlier deployed candidate `7734ec35` passed CI, security, migration,
provider-policy, live-provider, and persisted lifecycle audits, but did not
close the release because exact-release production workflow `33923480806`
failed. Its real Matter-disposal failure was a concurrent failed-shadow cleanup
race that rolled the lifecycle transaction back with SQLAlchemy
`StaleDataError`. The 2026-09-05 follow-up scopes ordinary event mutation to the
captured active generation, preserves a set-based all-generation tenant
disposition, fences shadows by epoch, and reconciles ambiguous committed
mutation responses without replay. The unchecked gates above apply to that
follow-up candidate and must not inherit the earlier candidate's evidence.

The follow-up merged through PR #454 as `c0d3874e`. Fresh exact-main CI,
Security, and CodeQL passed. The canonical deployment routed API revision
`caseops-api-00442-n4p` and web revision `caseops-web-00419-r76`; exact-release
production workflow `33934998564` passed 110 browser journeys plus its cost and
notice gates. A separate no-paid-provider production run proved both
provider-specific and shared-account spend unchanged. Read-only production
audit execution `caseops-provider-policy-audit-c0d3874-qs5mf` proved the four
named unlimited rows and was removed. Private-projection execution `hjblt`
repaired the alerted tenant, while `n8chm`, `j2q6v`, and `nc7fr` proved clean
steady state with no blockers, no pending or failed events, and no rebuild.

Honest residual scope:

- All-India forum catalog rows exist, but reviewed aliases are not complete for
  every court complex and local spelling. Add aliases only from an authoritative
  source and collision review; do not add parser guesses.
- Catalogued Bare Act sections are visible, but only verified provisions with
  exact official text, hash, publisher, issuing body, source version, and
  section link may be used as legal evidence. Remaining source verification is
  a controlled data operation, not a UI shortcut.
- Provider credentials, licensing, billing balance, support scope, and positive
  verified INR prices must still pass at runtime. Configuration alone is not a
  claim that a live paid result was returned.

---

## 16. Explicit non-goals for now

These items are PRD-scoped but should not be started yet:

- Foundation model training (PRD Section 12.2 explicitly excludes).
- Autonomous filing in court (PRD Section 6.3 non-goal).
- Judge favorability scoring (PRD Section 6.3, Section 10.6 non-goal).
- Solo self-serve tier launch (PRD Section 22.2 open question).
- On-prem air-gapped deployment (PRD Section 20.5, not before enterprise).

---

## 17. Open questions for founder

Items whose resolution changes the plan:

1. **Authority corpus model.** Shared global corpus (current default, simpler) or per-tenant namespaces (PRD Section 13.2 implies). Decision affects Section 4.2 schema.
2. ~~**LLM provider.**~~ **Resolved:** OpenAI is the sole hosted production provider, default model `gpt-5.1`. Revisit before first enterprise deal if self-host becomes a contractual requirement (PRD Section 3.5).
3. **SSO priority.** Is OIDC+SAML required for first paying customer, or deferrable?
4. **Commercial packaging.** Per-seat / per-matter / hybrid (PRD Section 22.2 open). Affects Section 10.5 entitlements.
5. **Grantex deployment.** Is there an existing Grantex service, or do we build a minimal internal equivalent?
6. **Drafting exports.** DOCX-only for v1, or PDF-parity from day one?

---

## 18. Definition of "done" for this document

**P0  - closed.** Every P0 item under Section 2, Section 3, and Section 4 has a commit SHA
annotated in the header or the body of its entry and a passing test
suite. The phase ladder at Section 1.1 is the canonical record.

**P1  - in progress.** Sequenced in Section 15 Sprints G-N. Each item is
"done" when:

- a PR has landed that satisfies the "Done when" criteria;
- the item is annotated with the commit SHA and a status badge in this
  document;
- tests land alongside (pytest, vitest, and/or Playwright, per the
  surface);
- the `Section 1.1 Shipped-phase ladder` is extended with the new phase.

**P2 / P3** items ship opportunistically  - each only becomes a blocker
when a pilot customer, enterprise prospect, or open incident makes it
one. Founder may defer any P2 / P3 item indefinitely.

**Corpus ingestion (Section 4.2 Phase 15)** is "done" for the founder-stage
demo when Delhi + Bombay + Supreme Court 2020-2024 are fully embedded;
full 10-year x 5-HC + SC is "done" for first paying customer
onboarding. Either threshold is recorded in `docs/runbooks/corpus-ingest.md`.
# 2026-09-24 — Ram bug workbook / bulk update checkpoint

Review of 22 populated BUG-010..BUG-031 rows and the bulk-update/eCourts DOCX is
recorded in `docs/bugfix-ram24sep-2026.md`; row-by-row evidence is in the
sanitized `CaseOps_Bug_Fix_Summary_2026-09-24.xlsx`. PR #468 reached candidate
`12a9832e` but is not on `origin/main` and is **NO-GO** for application
deployment. The earlier frozen Docker run passed 389 PostgreSQL tests and all
selected desktop/mobile browser tests; clean-checkout CI exposed generated
contract and locale drift, which is being revalidated on the newer candidate.
The final changed source still needs a new full Docker run and exact-release
production Playwright. No bug is marked properly fixed. The eCourts feature,
faithful DOCX rendering, and exact incident proof for BUG-014 and BUG-031 remain
open. A bounded, read-only audit of `test-legal` on old production release
`723debe8` found two ordinary active matters, codes `5972` and `5966`, with
case-tracking-sourced next-hearing dates but zero scheduled hearings; their
history shows `Not set -> date` after manual clearing. This is a real BUG-017
data gap, distinct from a Matter lifecycle reopen. Backfill and repeatable
same-record production UI proof remain required. Diagnose any alleged Matter
reopening from persisted lifecycle version and ordered audit events, not from
hearing updates or private-projection alerts.
## October 10 Public-Claims Boundary

#515 residual legal-safety copy and public-review proof scope
are corrected locally; final-head Docker/CI and exact live acceptance remain
open. Public release selection is 23+16 read-only cases; sender/retention/consent
and independent GSC exclusion remain open. See the dated production audit.

Shared homepage/FAQ, GC and guide pack/recommendation claims are now also
qualified locally. Source replacement passes 25 cases; existing browser cases
open nondefault drafting/FAQ states. Complete final-head gates are still open,
including PostgreSQL CI image acquisition; no cache or partial pass is a waiver.


### Native Queue input follow-up — 2026-11-12

J20/M22, US-MOB-01 through US-MOB-08: **Partially implemented**; release
**NO-GO**. Actual f4942cfd Android and iOS Simulator builds passed. The actual
f494 Android Queue/Privacy run completed both setups and teardowns with paired
sessions and passing postflight: Privacy passed completely, Queue failed at
its first task-detail transition. One current Privacy case is independently
reconciled; the whole suite remains failed. The ordinary native click had no
corresponding detail-read request. A separate, source-bound native diagnostic
found the exact task button fully visible and enabled; one documented Android
clickGesture opened its exact detail and produced one successful queue read.
This is measured input-path evidence, not proof of an original network cause.
The narrower idle-scope candidate alone still failed and is retained. A fresh
complete page/detail replay of the primary gesture passed, with normal logout,
session deletion and settings restoration. It has zero full-suite credit. No full-suite,
distribution-signing or store-submission completion is claimed. See
`docs/mobile/NATIVE_QUEUE_TOUCH_2026-11-12.md`.


## 2026-11-12 — exact native Matter reads and settled Queue input

J20/M22, US-MOB-01..08 and QUEUE-01/PRIVACY-01 remain **Partially implemented;
release NO-GO; bug verdict Inconclusive**. Both dbd2 actual QA builds and the
complete source gate passed. Its full Android QP attempt credits zero cases:
Queue failed a retained unclassified403 after Matter navigation; Privacy stopped
on the poisoned ledger. Source proves a missing exact owned drafts read, now
admitted in both registration validators with strict foreign/write refusals.
Candidate native replays preserve task/First-page input failures; one replay
proved exact task facts, and a separate gesture reached all25 first-page rows
before its collector failed. Settled-frame single primary input now covers the
four fixed Queue navigation controls and task rows, without retries or longer
bounds.70 JavaScript,30 controls and109 gateway cases pass. Replacement native
acceptance and both store submissions remain open. See
[dated evidence](mobile/NATIVE_QUEUE_WORK_READS_2026-11-12.md).

The subsequent expanded native05 replay passed both complete pages, all nine
filters, exact task facts/Matter identity and one owned drafts GET200, with
settings restoration, normal exact-member logout and session deletion. The
independent reconciliation retains the original rejection counter. This focused
dirty-harness proof earns zero full-case credit; complete replacement acceptance
and the release NO-GO remain unchanged.


### 2026-11-12 native Core rules setup

J20/M22 / US-MOB-01..08 remain Partially implemented, Inconclusive and release
NO-GO. The full c8dd iOS Core23 run had 8 passing cases, 14 failed phases and
8 unexecuted calls; all 23 sessions were closed. NATIVE-09 reached Add note, then
the missing policy GET blocked its editor. Exact read admission and synthetic
native consent setup now have focused actual Simulator proof; a complete
replacement run is still pending. See
[the dated evidence](mobile/NATIVE_CORE_CONDUCT_SETUP_2026-11-12.md).
The 300b CodeQL analyses and independent alert verdict pass without waiver;
main CI, remaining native inventories, signing and store submission are not
inferred from that result.


### 2026-11-12 Android-first packaging scope

J20/M22 remains Partially implemented / Inconclusive / NO-GO. Schema-v2 reviewed
store gates now bind the exact shipping platform, preserving all 14 common gates
and its own native acceptance; the other platform is independent. Complete
32-case executor contracts pass, with no actual distribution acceptance or
submission inferred. The LINK-05 qualification/build cycle remains open. See
[the platform gate record](mobile/STORE_PLATFORM_GATES_2026-11-12.md).


### 2026-11-12 replacement iOS Core and CI diagnostic evidence

J20/M22 / US-MOB-01..08 release remains Inconclusive / NO-GO. The separate full
iOS Core23 replacement now passes all 69 phases, postflight, native exit 0 and
all 23 unique session cleanups; the old failed run remains retained. See
[Core evidence](mobile/NATIVE_CORE_CONDUCT_SETUP_2026-11-12.md). The remaining
60 iOS cases are not inferred. Android's remaining native work and both store
submissions remain outstanding.

300b CI shard 9 crashed on SIGSEGV during a partial 60-second thread dump; its
127 selected cases include only 67 completed passes. The exact crash cause is
Inconclusive without a core backtrace. An equally timed Python-owned observer,
with fatal crash handling and all budgets/assertions intact, passed a physical
60-second qualification plus all 147 affected native Python/PG cases (441 phases,
native exit 0). See [diagnostic evidence](mobile/CI_THREAD_DIAGNOSTICS_2026-11-12.md).
New hosted CI is still required; no mobile/store case credit is granted by that
infrastructure replay.


### 2026-11-13 — native V1 fixture foundations (partial)

See [V1 fixture foundations](mobile/V1_FIXTURE_FOUNDATIONS_2026-11-13.md).
Explicit local rollout and nonbillable entitlement contracts are implemented;
actual PostgreSQL and remaining V1/CX native acceptance are unverified. NO-GO;
no store submission or native case credit.

### 2026-11-13 — diagnostic review follow-up

Hosted ea68f74b PostgreSQL shard 9 passed. CodeQL findings 845/846 required a
separate frame-release and thread-control-flow repair; complete 140 host
diagnostic/launcher cases passed. Fresh hosted alert verdicts are still pending.
See [diagnostic evidence](mobile/CI_THREAD_DIAGNOSTICS_2026-11-12.md). Native
platform completion and store submission remain unverified; release NO-GO.


### 2026-11-13 — V1 Calendar producer host integration (native acceptance pending)

J20/M22 US-MOB-01..08: normal MFA/private ACL bridge, typed three-family
Calendar catalogue and complete base-producer integration retain the original
request/write/deadline limits. Full V1 module:178/178 offline/real-loopback-TLS
checks; no native case credit. See
`docs/mobile/V1_CALENDAR_PRODUCER_INTEGRATION_2026-11-13.md`. Fresh governed
PostgreSQL fixture production, native V1/CX/QP inventories, reviewer readiness and
production store submission remain open. Release verdict:NO-GO.

### 2026-11-13 — API coverage shard 13 cleanup-double regression

The hosted shard failed two offline journal tests because their database
double omitted the canonical post-DROP absence read. The complete original
25-case module reproduced both failures; the complete replacement passes
27 cases, including retained-database and lost-observation refusal controls.
Canonical fixture behavior is unchanged. Verdict: Partially fixed; fresh
full hosted CI remains required. See [journal evidence](mobile/CI_DATABASE_JOURNAL_2026-11-13.md).

## 2026-11-13 — native stored-session recovery and private Play qualification

J20/M22, US-MOB-01/02/08 remain **Partially implemented; Inconclusive; NO-GO**.
An actual iOS Files setup stopped after compatibility 200 / native refresh 403 /
logout 204 and left an idle compatibility panel. One bounded public recheck after
acknowledged authentication rejection now allows fresh secure sign-in; it never
replays the rotating token and preserves cleanup, unknown-outcome and policy
denials. The complete mobile suite passed 690 cases and type-checking passed;
rebuilt native acceptance remains pending. Google Play version2 is available only
to the owner on the internal test track, unreviewed and not publicly launched.
See [dated evidence and limits](mobile/NATIVE_SESSION_RECOVERY_2026-11-13.md).

## 2026-11-13 — Android public compatibility auth proof

J20/M22, US-MOB-01/02 and NATIVE-01 remain **Partially implemented; Inconclusive;
NO-GO**. The rebuilt Android app completed normal MFA/PKCE and native identity
checks, but its auth proof wrongly counted the credential-free compatibility GET
as prior authenticated success. The consumer now applies the existing exact-GET
public-policy exception;40 consumer/MFA/traffic checks passed, retaining every
negative guard. Fresh native acceptance remains pending. Binaries/backend stay
6fbcad12; this host-consumer revision is recorded separately, with no source
guard relaxed or older failed report upgraded. See [dated evidence](mobile/NATIVE_AUTH_PUBLIC_POLICY_PROOF_2026-11-13.md).


## 2026-11-13 — native MFA status viewport

J20/M22 / US-MOB-01..08 / Android NATIVE-13: **Partially implemented**,
bug **Partially fixed**, release **NO-GO**. The actual rebuilt Android Core run
retains 12 passed calls and 11 unexecuted calls after the MFA success status
was offscreen. Native fixed-control/frame observations revealed the exact
message after one upward scroll; the gateway acknowledged MFA and identity
reads with 200. The browser status now accompanies its connection action and
is its accessible description. The complete 35-case component suite and web
TypeScript passed; replacement native/production acceptance remains pending.
No native assertions, timeouts, MFA/PKCE or authorization rules were relaxed.
See [exact evidence and limits](mobile/NATIVE_MFA_STATUS_VIEWPORT_2026-11-13.md).


## 2026-11-14 — Android native receipt-search latency

J20/M22 / US-MOB-01/02/08 / QUEUE-01 and PRIVACY-01 remain **Partially
implemented; Inconclusive; NO-GO**. Both source5 Android QP call bodies passed,
but the original time window interrupted final cleanup; no full QP credit.
A real native comparison found three unnecessary upward searches while reading
ordered receipt fields (11.457seconds versus3.695seconds with downward search).
The narrow harness correction preserves every receipt value, negative guard,
request count, gesture limit and deadline. Two red regressions became green
in the complete77-case module; fresh full native and source gates remain open.
See [retained evidence and limits](mobile/ANDROID_RECEIPT_SEARCH_LATENCY_2026-11-14.md).


### 2026-11-15 — J20/M22 production HTTPS qualification source repair

US-MOB-01/02/08; CX28-LINK-05. **Partially implemented / Inconclusive;
release NO-GO.** The common native runner admits local QA identities while its
signed HTTPS case needs the production identity; the final submission builder
previously required that native result before creating its qualification
artifact. The new explicitly non-submittable Android qualification entry keeps
all 14 shared prerequisites and all 15 final/promotion gates. A private, typed
case-only lease independently binds installed APK/source/version/signer, public
DAL, current OS verification/default resolver and exact cold/warm matter
readbacks. Metadata flags and package-forced intents grant no positive proof.
Normal disposable setup uses single acknowledged bootstrap/MFA/matter APIs, not
database or entitlement overrides. Canonical completed reports for all83/249
phases and V1's two verified streams/session absence are mandatory for unchanged
artifact promotion; failed Files journal close cannot publish a passed result.

The complete source snapshot now includes the extracted SDK parser and nine
qualification/support/policy inputs previously outside its explicit selection.
The original count1-vs11 source-closure failure and stale CI-tooling inventory
failure are retained; the new regression proves exact fingerprint, tracked
modification and untracked-index retention without increasing bounds. Pure
contract/negative tests are source verification, not native acceptance. Earlier
7247 builds and historical qualification artifacts receive zero new-source
credit. Fresh freeze/full CI and alert verdict, actual APK/Simulator builds,
all83 cases independently on each platform, hardware checks and store review
remain required. iOS HTTPS qualification is still unavailable pending
Orchestrum's Apple Team/provisioning/AASA; never substitute MU-ZERO.
See docs/mobile/NATIVE_HTTPS_QUALIFICATION_2026-11-15.md and the MacBook runbook.


### 2026-11-15 — J20/M22 normal HTTPS subject capability mismatch

US-MOB-01/02/08, CX28-LINK-05: **Partially fixed / Inconclusive; release NO-GO**.
The actual producer acknowledged bootstrap but an invented `matters:read` guard
stopped it before MFA; the normal API catalogue/current owner/read200 evidence
instead establishes `matters:create` and tenant/per-record read authorization.
Require actual creation capability both initially and on fresh identity; retain
the exact authorized status/tenant/matter readback, no entitlement changes and
no mutation retries. The complete original seven-case module with a real
create-only fixture reproduces6pass/1failure; the repair passes11/11, preserving
all seven original test bodies/titles and adding four refused identity/readback
cases. The repaired default production CLI then passed all9 marked normal-API
acknowledgements with a fresh subject, exact created-matter readback and exit0
(proof `production-subject-02-actual-default-cli-pass.json`, SHA-256
`b6fac7e942469de05f7a6d68823fb446184f9436eb8c9bd20865cdffa90b15d1`).
The original incomplete subject01 was not replayed. Native authentication and
rendered QR remain unverified. Final source/security gates, native83/platform
and store evidence remain due; old14179 native/build proof cannot transfer.
See [contract and retained proof](mobile/NATIVE_HTTPS_QUALIFICATION_2026-11-15.md).

### 2026-11-15 — iOS HTTPS qualification boundary (isolated candidate)

J20/M22, US-MOB-01/02/08, CX28-LINK-05: **Partially implemented; Inconclusive; NO-GO**.
A separate iOS/platform-facade candidate implements typed declarations and
contract-only private-lease/physical-child ownership and finite cleanup interfaces.
Default real admission still refuses before child creation: actual installed-byte
attestation, real physical adapter, Orchestrum signing/profile and public AASA
remain unavailable. Synthetic providers cannot enter the native runner or create
actual qualification/promotion evidence. Android14/final15 and all83 IDs remain
unchanged. Focused22 iOS/23 Android/36 packaging contract tests passed; complete affected
replay is incomplete because two modules need this clone's uninstalled dependencies.
Full source/native verification remains required; no new native or store credit. See `docs/mobile/NATIVE_HTTPS_QUALIFICATION_2026-11-15.md`.


### 2026-11-15 — native WebDriver constructor isolation and host-tool HOLD

J20/M22, US-MOB-01/02/08: **Partially implemented / Partially fixed; release NO-GO**.
All six native WebDriver constructors now use the existing shared no-paid marker
on their own HTTP transport. Exact other option/capability/retry/deadline bytes,
83 native IDs/roles, Android14 and final15 gates are preserved. A real pinned
WebdriverIO/owned-loopback reproduction received no marker before the patch;
the corrected 30-case receive/error/lost-acknowledgement matrix passes, as does
the complete 469-case tooling module. These are transport/source proofs, not
new-source native acceptance. Earlier fixture refusals and socket-close evidence
remain retained; final committed source/full21/CI/native/hardware gates are due.

Separate host bundletool1.18.3 qualification is HOLD: the audit owner confirmed
Guava32.0.1-jre GHSA-xxph-c9ww-hj94/CVE-2026-102554 and jose4j0.9.5
GHSA-3677-xxcr-wjqv/CVE-2024-29371; protobuf-java3.22.3
GHSA-735f-pc8j-v9w8/CVE-2024-7254 is also primary-confirmed (<3.25.5 fixed).
The selected official3.25.9 input has registry/OSV0; the host-tool repair itself
has not passed closure/smoke.
The unshipped private host-tool repair is outside this repo; actual closure/smoke
are pending, without an app-vulnerability or distribution claim. See
[dated transport proof and immutable host-tool plan](mobile/NATIVE_WEBDRIVER_ISOLATION_2026-11-15.md).


### 2026-11-15 — native Files cancellation and bounded evidence

J20/M22, US-MOB-02/03/04/08, FILES-02/05: **Partially implemented;
Inconclusive; release NO-GO**. At source9d5c3124, actual Android Core23 passed
all69 phases with acknowledged owned-session cleanup. The following Files17
run retained3 passed calls,2 failed calls and12 unexecuted calls. Cancellation
did not return from the system picker; PDF upload was acknowledged200 and its
full-source read was200 at the gateway's500th retained row, with overflow true.
The failing range response/status/timing were not retained; later bounded logs
contained no rows. Capacity is a source-supported mechanism, not a measured
503 or PDF product-defect claim. Both acknowledged uploads remain unreplayed.

The isolated successor bounds positively identified DocumentsUI Back navigation
to four single acknowledged commands sharing the original15-second return
window; it stops on QA return, foreign package, lost acknowledgement or expiry.
All27 previous Android Files unit cases and9 new composition/negative cases
passed36/36. Android/iOS source-admission units passed49/49, retaining all43
old test methods and adding6 cases. These are harness/source proofs, not
replacement native acceptance. Expensive picker/staging preparation stays in
its retained setup phase. A fresh final Files epoch must precede the final
auth/control/export binding through a reviewed phase transition, preserving
the original500-row bound and all prior evidence. The original under100-row
entry fence is restored before privacy/session work; it does not guarantee
that every permitted starting count can complete the full suite. Shared Android/iOS source-admission diagnostics retain allowlisted
status/timing without private bodies, IDs, queries or mutation replay.

Host-only SDK repair separately passed exact-schema compilation, identical
private repacks, strict negative and all17 positive compatibility checks; it
grants no app/native/store credit. Fresh final source/CI/build acceptance and
complete83 cases per platform, physical checks and signing/promotion remain
required. See [dated evidence and boundaries](mobile/NATIVE_FILES_CANCEL_CAPACITY_2026-11-15.md).


## 2026-11-18 — PR624 dependency security blocker

Partially implemented / Inconclusive / NO-GO. Newly reviewed picomatch
advisory data rejects b28. The private parser backport, exact installer
compatibility, native negative controls and preserved failures require fresh
complete source/platform/frontend/Docker/CI acceptance before merge. Full
exact-serving production QA and the guarded projection resume remain pending.
See [current evidence and boundaries](security/picomatch-security-2026-11-18.md).


## 2026-11-18 — PR624 pruned inventory and bounded matcher follow-up

Partially implemented / Inconclusive / NO-GO. Exact head92 source checks pass
871 cases with five declared POSIX skips; native frontend passes3203/313,
with the original stale-count wrapper refusal retained. The corrected actual
pruned musl licence audit covers127 identities/161 copies and native Sharp
pixels;151 offline regressions keep copied GPL and shared required paths
closed. Matcher startup retains inherited trust while matching keeps its
one-second bound. The successor restores unrelated native SDK identities
and rebinds canonical source bytes. Fresh final CI, full Docker, exact-serving
production QA and guarded projection recovery remain required. See the
[source-bound follow-up](security/dependency-release-followup-2026-11-18.md).

### November18 PR624: separate CodeQL verdict still NO-GO

Headcd13 passed full frontend3203/313 and Windows release harness871P/5
explicit POSIX skips, but alert879 exposes quadratic backslash removal and
note880 a duplicate unittest import. Retain the successful analysis jobs and
failed separate alert verdict. The isolated replacement has native original/
repaired controls and exact-output coverage; full current-head security,
source, Docker, production QA and guarded scheduler recovery remain pending.
See docs/security/dependency-release-followup-2026-11-18.md. No deployment,
projection resume, scanner exception or completed release is claimed.
### November18 PR624: independent matcher P1, replacement required

Partially fixed / NO-GO. The configured reviewer found that25ab loses the
original safe refusal for `aa|aaa`; native Node22/24 controls confirm entered
backtracking under the unchanged1s budget. The repair preserves the old guard
and covers the adjacent non-divisible repeated-word case. Its archives and
held-source pins are regenerated; complete installed/locked/source/frontend/
Docker/CI and exact-serving production acceptance remain due. Docker05 is
interrupted after one complete526-case group and276 partial bodies, not a
whole pass. Projection remains paused. See
[the overlap handoff](security/matcher-overlap-2026-11-18.md).

## November18 - hosted Windows discovery remains a release blocker

**Partially implemented; NO-GO.** Local frozen frontend13 passes3208/313 on
cb734abf, but hosted CI44307961816/job134814523691 times out the complete App
metadata constructor and skips its seven dependent cases. Neither result
erases the other. The replacement preserves15s/8s limits, introduces no cache
or retry and places the complete source oracle in its own first project.
Precommit native discovery proves the disjoint1+312 file partition; actual
component compilation and all51 source cases pass. Full3210/313 coverage,
native temporal/identity proof, hosted CI and release gates remain pending.
See [bounded native inventory scheduling](security/frontend-inventory-scheduling-2026-11-18.md).


## November 19 — Teams initial-list creation race

**Partially fixed; production verification pending.** J14 / M13 / US-040 /
FT-059, FT-061, AI-TEAM-01. The unchanged page reproduces a lost newly created
row when initial-list invalidation coalesces an older request. Cancel that
read after creation acknowledgement, then refresh. Focused Windows56 and
compilation pass; complete release and forced-race desktop/phone production
proof remain required. Historical120s incident cause remains unknown. See
[the evidence and remaining gates](security/teams-initial-list-race-2026-11-19.md).


## November 19 - Registry shared-version settlement

**Partially fixed; release NO-GO.** J08/M08, IP UJ-07, BUG-012. Full
production44519464549 failed at Retire. A separate deterministic regression
proves the sibling-write window while the new workspace version is pending.
The initial shared write/read fence passes19 page cases; adjacent writers,
complete browser/release/production proof remain required. Preserve backend
409 and prohibit automatic write replay. See [evidence and remaining work](security/registry-link-settlement-2026-11-19.md).


## November 19 - Windows native TLS preparation

**Partially fixed; release NO-GO.** J14/M14. Retain the77ed OpenSSL5s
preparation timeout and the578b missing-native-executable CI failure.
The repository fixture now uses pinned Node22.23.4: original21 plus one
unsupported-target case pass, with real TLS checks and unchanged deadlines.
Independent cryptography parsing/signature/extension checks also pass.
Full input closure, replacement3249-case frontend/1704 affected API
inventories, current CI/Docker and production acceptance remain pending.
See [evidence and remaining gates](security/windows-native-tls-fixture-2026-11-19.md).


## November 22 — simpler native sign-in

**Partially implemented; Inconclusive; release NO-GO.** J20/M22,
US-MOB-01/02/08. The user requests a single explicit Verify and continue
transaction in place of verification followed by repeated Connect consent.
Keep exact-session MFA, current account/workspace identity, PKCE, grant lifetime
and the final synchronous Open CaseOps gesture. Real built-client baseline
reproduced an unfocused 40px MFA field and a below-viewport button at 360×640.
The canonical native authorization POST cannot inherit generic 401 refresh
and bearer retry. Complete UI/client79 and real built-browser14 cases pass;
current native harness647 passes with two declared Windows-only skips. The old
production flow reproduces the exact typed403 and succeeds after its extra
manual connection step. The new flow is not yet deployed; actual native and
production acceptance remain pending. Existing Android version 3 went live November
17; Managed publishing now holds future updates. Historical private-only status
entries describe earlier dates. See [contract, evidence and remaining gates](mobile/NATIVE_LOGIN_SIMPLIFICATION_2026-11-22.md).

2026-12-08 Android store-toolchain follow-up: **Inconclusive; release NO-GO.**
J20/M22, US-MOB-01/02/08. The maintained SDK's fixed local-acceptance task did
not authorize the canonical store executor's offline `:app:bundleRelease`.
The isolated candidate adds only that exact task through the existing store
executor, protected signing boundary, SDK lease and owned Python process
transport. It retains the 15 release/14 qualification gates, private one-use
issuance, all nine Node trust outputs, isolated Python startup and the original
1800-second work plus 30-second cleanup ends. Complete component coverage is
72 Node cases and 42 protected-host Python cases; these are source/protocol
proof, not an actual SDK build, signed AAB, native 83-case acceptance or Play
submission. Original interrupted/failed component reports remain retained.
See [scope and remaining acceptance](mobile/ANDROID_STORE_PURPOSE_2026-12-08.md).

2026-12-08 CI follow-up: **Inconclusive; release NO-GO.** PR761's actual
Mobile job failed in stale SDK-owner protocol fixtures after its Node gates
passed. Its separate CodeQL verdict reports 22 annotations after all three
analysis jobs completed. The isolated repair retains those reports, fixes
descriptor acquisition/registration failure paths, preserves primary cleanup
errors and exact native inventories, and reconciles the shared iOS entry and
APK inspector source pins. Contract tests and the passing harmless protected
transport constructor do not establish a current APK, AAB, native83 result or
Play submission. Replacement complete source/fixture gates and the separate
hosted alert verdict remain required before release acceptance.

2026-11-23 PR645 dependency-release follow-up: the actual hosted licence scan
selected Vite's development-only Nanoid copy for a production identity. Preserve
that failed report and the strict installed-path guard. The host producer now
uses canonical production pruning before inventory, scan and verification,
matching the shipped production stage; both inventory and verification require
a pruned tree. All 153 offline controls pass, including both duplicate-copy
orders and missing/reordered pruning. The actual Darwin production phase passes
125 identities/161 physical paths with no denied licence; Linux's 129-identity
replacement remains separate hosted evidence. The original local supervisor
exit1 is retained: acknowledged pruning changed only the root lock timestamps,
with all 4,392 source byte maps unchanged. Governance rendering and the complete
12-command contract step pass on committed inputs; no release/store acceptance
is inferred from these component checks.

2026-11-23 PR645 Windows scheduling follow-up: retained actual native discovery
reports prove short 8.3 and long paths for the same owned fixture. Canonicalize
the fixture and reported files before relative identity checks, retain explicit
outside-root/missing-file rejection, and preserve every four-case role, pooled
negative and phase timing assertion. Fresh installation and the complete local
scheduling test pass; actual Windows acceptance remains the replacement CI job.

2026-11-23 PR645 deadline-inventory follow-up: retain the hosted API shard9
failure (1 failed/1463 passed/528 skipped). Move the existing npm Undici
redirect regression to one explicit repository test fixture, preserving the
actual npm client, two owned loopback endpoints, fixed public headers, received
NoPaid markers, Authorization stripping and original 4500/3000/500ms bounds.
The original default-runtime TLS probe and cross-language inventory remain
unchanged. Reconcile the new fixture across exact builder COPY, upload, deploy
and source-fingerprint inventories. Complete local regression, typing and
contract-step outcomes are retained separately; current-source hosted and
native qualification remain required before release.
