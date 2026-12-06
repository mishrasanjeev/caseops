# Dependency Security #559 - 25 October 2026

Status: Partially implemented. Release verdict: NO-GO until the acceptance
below is complete. Ownership is existing QG-SEC-001/002/004 and ARCH-OPS-23;
no new product journey, provider policy or legal-source behavior is introduced.

## Root Cause And Scope

The daily Security40180159530 run found newly disclosed vulnerabilities in the
current E3B locked graphs. Existing green release evidence predates that scan.
The gates failed correctly; bypassing them is not the fix. The root Undici
override also requires an actual targeted lock resolution: changing the
manifest alone initially retained7.30.0. Reconcile every nested copy and the
installed graph, not a manifest version string.

| Package | Original Lock | Reviewed Replacement | Primary Evidence |
| --- | --- | --- | --- |
| Filelock | 3.28.0 | 4.2.4 | [Stable package](https://pypi.org/project/filelock/4.2.4/) |
| Filelock (6 December 2026, see addendum) | 4.2.4 | 4.3.3 | [Release 4.3.0 fixes](https://github.com/tox-dev/filelock/releases/tag/4.3.0) |
| Undici | 7.30.0 | 7.30.1 | [EventSource advisory](https://github.com/advisories/GHSA-4qv8-2p9j-2685) |
| Zod | 4.4.3 | 4.6.7 | [Collection advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) |
| Nodemailer | 10.0.13 | 10.2.1 | [Nested-comment advisory](https://github.com/advisories/GHSA-8c8m-p3m8-cjg8) |

Undici8 requires Node22.19+, outside the existing Node22.14 compatibility gate.
Retain the supported patched7 branch for this focused release. Filelock is a
direct security constraint over Hugging Face's transitive cache dependency;
the immutable FastEmbed wheel and all unrelated dependency versions remain.
Nodemailer keeps original MIT-0 bytes; refresh exact metadata/SRI/public notice
and the reviewed-material registry rather than broadening the license allowlist.

The first hosted replacement Security40187192426 passed both dependency audits,
but its native upload gate correctly rejected the obsolete10.0.13 metadata
still in the current upstream subtree. Archive those original bytes under
`license-policy/history` and regress their exclusion; do not weaken exact upload
inventory equality. Initial Docker-full01 refused default Node24 before any
build; replay with the actual Node22.14 binary required by `.nvmrc`.

## Regression And Acceptance

- `apps/web/lib/dependency-security-20261025.test.ts`: three graph/installed
  identity cases plus actual nested-comment recipient parsing. Initial4/4 RED
  includes the original package selecting the wrong reserved example address.
- `apps/api/tests/test_dependency_security_20261025.py`: manifest/lock/installed
  Filelock identity plus real Hugging Face cross-process exclusion, finite
  timeout and successful reacquisition without model download/provider traffic.
- Existing licence notice byte hashes and production graph gates must pass
  on the newly installed graph, including actual pruned Linux x64 musl copies.
- Fresh canonical `scripts/verify-docker.ps1` with no file filter: all native
  PostgreSQL shards, seeded runtime, desktop shards and mobile browser project.
- Complete web tests/build/typed contracts and hosted full API coverage shards;
  preserve exact collections, phase journals, failures and explicit skips.
- Green current-head CI/Security/CodeQL, protected main merge, identical tested
  tree, canonical guarded deployment and exact-release production verification.
- Recheck API/web identity, job images, warm/latest-only traffic and private
  maintenance's two later clean reports before guarded scheduler resume.

No billable provider probes, synthetic public leads, recipient email delivery,
native app shipping or legal catalogue completion is claimed from this repair.
Production QA uses persistent dedicated tenants and the authoritative no-paid
request marker. Historical Google/provider cleanup/owner-MFA gaps stay open.

Retained execution evidence lives in the primary workspace's
`outputs/security-559-20261025`. Initial API reproduction overlapped candidate
preparation and is mixed-source diagnostic evidence only; do not certify it as
an immutable original or replacement run. Fresh gates must run frozen source.

## Filelock Addendum - 6 December 2026

Security run 47586873312 (PR #734, 6 December 00:16 UTC) failed the required
`pip-audit (high+critical)` job with 30 OSV findings, all against Filelock
4.2.4: CVE-2026-144333 to CVE-2026-144405. Twenty-nine are fixed in 4.3.0;
CVE-2026-144405 (a second holder after another account removes a Unix lock
file under a sticky directory) is fixed in 4.2.12. No other installed
distribution had a finding. The table row above records 4.2.4 as it was
reviewed on 25 October; it is not rewritten.

Dates are recorded separately because they explain the timing:

- Upstream fixes: 4.2.12 released 18 November, 4.3.0 on 22 November and the
  chosen 4.3.3 on 4 December 18:20 UTC.
- Disclosure: the GitHub advisories were published 4 December 21:37-22:52 UTC.
- Feed: the OSV records were last modified 5 December 18:47-18:48 UTC, after
  the last green `main` Security run (47526319737, `016c57e7a`, 5 December
  13:40 UTC). `main` fails the same job on its next run until this lands.

Replacement: Filelock 4.3.3, the latest stable release, which has no OSV
entries. The release notes from 4.2.5 to 4.3.3 remove no API; `Timeout`,
`FileLock` and `SoftFileLock` keep their names and signatures. Behaviour that
can now differ: on Unix a lock file owned by another account under a sticky
directory raises `PermissionError` (4.2.12); new native lock files exclude
group and other writes unless `mode=0o660` is passed (4.3.0); a contended
acquire raises `Timeout` once elapsed time reaches the timeout (4.2.10).
CaseOps source does not import Filelock. In the lock only `huggingface-hub`
depends on it, for the model-cache lock that FastEmbed reaches and that the
cross-process test above exercises.

Lock: `uv lock --upgrade-package filelock` with the CI's pinned uv 0.13.7
changed only Filelock's version, sdist and wheel. It also rewrote the
unchanged `uharfbuzz` 0.57.0 block, dropping ten PyPy wheels and shortening
upload times. That block is kept byte for byte, as commit `33c0ccec` did,
because `test_exact_shaper_lock_and_both_native_and_python_license_obligations`
pins all nineteen official wheels. `uv lock --check` with uv 0.13.7 passes.
The Filelock 4.3.3 hashes match PyPI's published digests.

Local evidence, same commands as the CI job in fresh environments
(`uv sync --frozen --all-extras --no-install-project`, `uv pip check`,
`pip-audit --strict --vulnerability-service osv --path <site-packages>`) on
Windows (162 packages) and in a `python:3.13-slim` Linux container with uv
0.13.7 (161 packages, the CI count): `016c57e7a` reports exactly the 30
Filelock findings and the branch reports none. The hosted Security run on the
pushed branch is still the acceptance evidence; local runs do not replace it.
