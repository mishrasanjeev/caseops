# Native verification npm installer

This private dependency rebundle retains npm11.12.1's own CLI source. It adds
the source-pinned picomatch4.0.7-caseops.1 security backport and an
exact parent range and fdir peer admission to the previously reviewed rebundle.
The peer keeps its upstream ranges and adds only this exact private version.
PROVENANCE.json retains
all previous inputs, changes and historical proof separately from this layer.
Official Arborist9.9.3 fixes root-override propagation across workspace links;
its runtime code is unmodified and the reviewed minimatch11 metadata is retained.
MEMBERS.json binds every current regular payload and mode. Original licence
files and the explicit backport notice are retained. The previous artifact is
source-only reproduction evidence under upstream/, excluded from upload.

Use the pinned Node runtime and scripts/mobile/npm-tooling.mjs. The existing
same-descriptor integrity, namespace, ownership, complete paired inventory,
TLS and current-advisory fences remain required. No global npm mutation,
scanner exception, upstream-release claim or native-app acceptance is implied.

November22 successor: exact private Glob14.0.6-caseops.2, official Minimatch11.0.8,
nonrecursive-glob-match1.1.0 and brace-expansion5.0.13 replace only their four
dependency prefixes and explicit runtime parent ranges. The earlier e11da6ed
candidate retained vulnerable brace5.0.12. Preserve its original evidence/source
as superseded, not security acceptance. The prior Pico/Arborist layer remains
reproducible separately. All replacement licence files are preserved in the
payload. npm's own CLI JavaScript remains unchanged. Fresh health/audits required.

December2 successor: official tar8.0.5 replaces tar7.5.22 (GHSA advisories fixed
only in tar8) as private tar8.0.5-caseops.1 with tar-compat/caseops-v7-compat.cjs, which
gives npm's unchanged callers the tar7 stream forms. Orphaned @isaacs/fs-minipass,
chownr and yallist are removed. npm's and its dependents' JavaScript is unchanged;
only four parent tar ranges change. The audit maps the private version to tar8.0.5.

December6 successor: official minimatch11.0.10 replaces minimatch11.0.8
(GHSA-3924-r96c-gp9w affects 11.0.6 to 11.0.9), and private glob14.0.6-caseops.3
replaces caseops.2 with minimatch11.0.10 inside its default bundles, rebuilt by
scripts/mobile/rebuild-glob-default-bundle.py. Only ten parent ranges change;
npm's and its dependents' JavaScript is unchanged. The audit sees both copies.

December17 successor: official semver7.8.6 replaces semver7.7.4
(GHSA-rfgr-cjwv-66j6 affects >=7.0.0 <7.8.6). All existing ^7.x parent
ranges already admit 7.8.6; npm's and its dependents' JavaScript and
manifests are unchanged.

December21 successor: official http-cache-semantics 4.3.0 replaces 4.2.0
(GHSA-f27v-pv5m-c5g6 affects <4.3.0). make-fetch-happen's existing ^4.1.1
range already admits 4.3.0; npm's and its dependents' JavaScript and
manifests are unchanged.

December22 successor: private promzard 3.0.1-caseops.1 security backport
(GHSA-fc4x-77cm-c82f / CVE-2026-127109 affects <=4.0.0 with no upstream
patched release) validates ctx property names before vm.runInThisContext();
init-package-json admits ^3.0.1 || 3.0.1-caseops.1 and npm's own CLI
JavaScript remains unchanged.

December22b successor: official postcss-selector-parser 7.1.8 replaces 7.1.6
(GHSA-67xj-gfww-g738 affects >=7.0.0 <7.1.8) and removes orphaned cssesc 3.0.0
(7.1.8 replaces cssesc with an internal linear copy). @npmcli/query's ^7.0.0
range already admits 7.1.8; npm's and its dependents' JavaScript and manifests
are unchanged.

December30 successor: official tar 8.2.3 (as private tar 8.2.3-caseops.1 with
tar-compat/caseops-v7-compat-8.2.3.cjs) replaces tar 8.0.5-caseops.1
(GHSA-qxp6-2fh7-hvwj, GHSA-q6pp-gp3x-fc7h, GHSA-4fq2-59rh-c7cw,
GHSA-5vw7-xqq4-x9hg, GHSA-9pfw-68pj-348w, GHSA-hjrx-998g-jwmr,
GHSA-2h56-6pjq-xv8m, GHSA-q375-c72j-q2hj, GHSA-h4px-73qx-fmc4),
official minimatch 11.0.31 (GHSA-p9q2-3w37-w9wr), brace-expansion 5.1.6,
@isaacs/nonrecursive-glob-match 1.1.14 and private glob 14.0.6-caseops.4
replace their predecessors. Only fourteen parent ranges change; npm's and
its dependents' JavaScript remain unchanged.

December31 successor: official glob 15.0.20 (resolving GHSA-c2rc-mfgr-7g6v,
GHSA-hp5p-9wvv-f553, GHSA-ph72-6qx5-m2gq, GHSA-w4g8-mp59-hhc3) and official
path-scurry 4.1.8 replace private glob 14.0.6-caseops.4 and path-scurry 3.0.0.
Only four parent glob ranges change; npm's and its dependents' JavaScript remain unchanged.
