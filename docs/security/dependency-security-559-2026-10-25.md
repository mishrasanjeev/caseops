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
| orjson (11 December 2026, see addendum) | 3.11.8 | Removed; meteorjson 3.13.0 | [Fork package](https://pypi.org/project/meteorjson/3.13.0/) |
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

## orjson Addendum - 11 December 2026

Security run 48690999129 (PR #786, 11 December 01:32 UTC) failed the required
`pip-audit (high+critical)` job with three OSV findings, all against orjson
3.11.8. No other installed distribution had a finding.

| Advisory | Defect | Affected releases |
| --- | --- | --- |
| PYSEC-2026-4403 (CVE-2026-111182) | Colliding hashes in `loads()` can substitute one object key for another | 2.0.10 to 3.13.0 |
| PYSEC-2026-4405 (CVE-2026-111189) | Use-after-free in `loads()` on a released `memoryview` | 3.5.0 to 3.13.0 |
| PYSEC-2026-4406 (CVE-2026-120506) | Heap buffer overflow in `dumps()` when closing nested arrays | 3.8.4 to 3.8.9 and 3.10.6 to 3.13.0 |

None has a fixed release. orjson 3.13.0 (7 October) is the newest and is
inside all three ranges, so a version update cannot clear the job. The OSV
records were last modified 10 December 22:15 UTC, after the last green `main`
Security run (48650593143, `fb668227f`, 10 December 21:22 UTC); every pull
request fails the same job until this lands. The gate failed correctly and is
not changed: no `--ignore-vuln`, no allow-list.

How orjson was installed: `voyageai` 0.3.7 imports `langchain-text-splitters`
when it is imported, which requires `langchain-core`, which requires
`langsmith`, and `langsmith` 0.9.0 required orjson. CaseOps source imports
`voyageai` in one place (`services/embeddings.py`, for `Client.embed` and
`Client.tokenize`) and none of the packages behind it, uses no
`ORJSONResponse`, and the repository sets no `LANGSMITH_*` or `LANGCHAIN_*`
variable. Importing `voyageai` loads no JSON library; `langsmith`'s client
does, and FastAPI imports orjson when it is installed, for `ORJSONResponse`
only. No CaseOps code path is known to hand the library untrusted input.
That lowers the exposure; it does not clear a strict audit of the installed
tree, and the production image installs orjson 3.11.8 today.

Replacement: `langsmith` 0.16.12 (10 December). From 0.16.11 it requires
`meteorjson` in place of orjson, and from 0.12.0 `httpx2` in place of `httpx`.

- `meteorjson` 3.13.0 (9 December) is a fork of orjson published from
  `github.com/trailofbits/meteorjson`; its PyPI files carry a provenance
  attestation naming that repository's release workflow. Licence
  `MPL-2.0 AND (Apache-2.0 OR MIT)`, the same expression as orjson 3.11.8. It
  has no OSV entries. Its changelog records fixes for colliding keys and for
  output buffer sizing. It does not name the `memoryview` defect, so that fix
  is not confirmed from the changelog.
- The fork is classified `Development Status :: 3 - Alpha`, and upstream
  describes it as temporary, maintained until 31 May 2027. The dependency
  policy avoids pre-stable releases in production paths unless approved.
  Owner decision, 11 December 2026, with the classifier and the end date
  stated beforehand: replace the library rather than suppress the audit. The
  manifest pins `meteorjson==3.13.0`, so a later fork release is a reviewed
  change.
- `httpx2` 2.18.1 and `httpcore2` 2.18.1 (BSD-3-Clause, stable) come with
  `truststore` 0.10.5 (MIT, stable). `httpx2` below 2.12.0 and `httpcore2`
  below 2.10.0 have OSV advisories (PYSEC-2026-3846, -3848, -3849 and
  PYSEC-2026-3844). A relock that moved only `langsmith` selected 2.3.0 of
  both, because `httpx2` 2.18.1 needs `idna` 3.18 and the lock held 3.15. The
  manifest therefore sets `httpx2>=2.12.0`, and `idna` moves to 3.22.
- `httpx` 0.28.1 stays: CaseOps pins and uses it. `httpx2` is a second HTTP
  client in the image, required only by `langsmith`.
- `httpx2-jsfetch` 1.0 is locked for the `emscripten` marker only and is not
  installed on Linux or Windows.
- dnspython's DNS-over-HTTPS feature stays off. It also needs `h2`, which is
  not in the lock (`dns._features.have("doh")` is false in the new
  environment).

Lock: `uv lock` with the CI's pinned uv 0.13.7, after the manifest change,
removed orjson 3.11.8, added the five packages above and moved `langsmith`
0.9.0 to 0.16.12 and `idna` 3.15 to 3.22: 164 locked packages become 168. As
on 6 December it also rewrote the unchanged `uharfbuzz` 0.57.0 block, which is
kept byte for byte. `uv lock --check` with uv 0.13.7 passes on the result. The
46 locked file hashes of the seven added or changed packages match PyPI's
published digests.

Local evidence, the CI job's commands in fresh environments
(`uv sync --frozen --all-extras --no-install-project`, `uv pip check`,
`pip-audit --strict --vulnerability-service osv --path <site-packages>`):

| Environment | `fb668227f` | This change |
| --- | --- | --- |
| `python:3.13-slim` container, uv 0.13.7 | 161 packages, the three orjson findings | 164 packages, no findings |
| Windows, uv 0.11.24 | 162 packages, the three orjson findings | 165 packages, no findings |

`uv pip check` passes in all four. In the container the lock-reading and
Voyage tests give the same results on both sides apart from the new cases;
one existing case fails on both because the image has no `git`.

The API image's dependency step (`uv export --frozen --format pylock.toml
--no-dev --extra ocr`, then `uv pip install --system`), run in the same
container with the Dockerfile's uv 0.13.5: on `fb668227f` 139 distributions
with orjson 3.11.8 and the same three findings; here 142 distributions, no
orjson and no findings. The image itself was not built.

Four of the five new cases in `test_dependency_security_20261025.py` fail on
`fb668227f` and pass here. The fifth, that CaseOps source imports none of the
packages behind `voyageai`, passes on both: it holds the reachability
statement above in place. Not run locally: the full backend suite, the
PostgreSQL shards and the API image build. Production environment variables
were not read. The hosted Security and CI runs on the pushed branch are the
acceptance evidence; local runs do not replace them.

Review again when orjson publishes a fixed release, and no later than
31 May 2027. The `meteorjson` pin, and the `langsmith` and `httpx2` floors
with it, stay only while `langsmith` requires them.

### Superseding Change - 11 December 2026 (`voyageai-0.3.7-1caseops1`)

The temporary `langsmith` / `meteorjson` / `httpx2` mitigation above is retained
as historical record and superseded by
[voyageai-orjson-20261211.md](voyageai-orjson-20261211.md): `meteorjson`'s
published build script still built against `yyjson` source affected by
`GHSA-f4vc-345x-4mvm`. Pinning `voyageai` to the reviewed local wheel
(`apps/api/vendor/voyageai-0.3.7-1caseops1-py3-none-any.whl`) moves
`langchain-text-splitters` to an optional extra and removes `orjson`,
`meteorjson`, `langsmith`, `langchain-core`, `langchain-text-splitters`,
`httpx2`, and `httpcore2` from the lock and runtime altogether, while
`httpx[zstd]==0.28.1` explicitly retains `zstandard` for eCourtsIndia CDN zstd
response decoding.
