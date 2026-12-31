"""Offline deterministic security backport from the pinned picomatch 4.0.7 archive."""
from pathlib import Path
import argparse
import base64
import gzip
import hashlib
import io
import json
import os
import stat
import tarfile
import time

UPSTREAM_SHA256 = "697b463be3cdbd9ffc8f4194fd5019a69ddf95875fb703d78b2b115cc9e740a8"
UPSTREAM_INTEGRITY = "sha512-qcJu88Q2IWqJsDD529JKMdwGm/dvInW4HvQnRwiH9JtihJvzGOscDtHE3x1pBKeUOTysQ8kVmLnJ2kJu7yhcGA=="
VERSION = "4.0.7-caseops.1"
NPM_BASE_SHA256 = "fcfa9290ee0acca362be71768de3dcc591f6af00622270529e70fbb25b831052"
NPM_BASE_PROVENANCE_SHA256 = "8503f15b490279b9c5f26622c5c1a21e03e6fd8a1934b942e925adb576ea7480"
ARBORIST_SHA256 = "1df524ba355949e271d9d2259b05fdd914b7f3a57fe1880595c41483c53d57e4"
ARBORIST_INTEGRITY = "sha512-OxRSMNRPzL2/x2zsVrzdMZItfNj3cVXZIYgGNlUaBRUyH16YKdwN1r9z+I13keR1mjVNKelMfi2a7A/0JJ4NCw=="
MINIMATCH_SECURITY_SHA256 = "1dc838a033c6105308d3d49c1881f9304b2b6821683dfe4815c37f8e19e7956a"
NONRECURSIVE_SECURITY_SHA256 = "d8eab172188bcaa83b950160fcd7c0b9dc68f44f7c470660e5d7f4c8a437d658"
# Exact separately qualified two-build private Glob output, not a registry alias.
GLOB_SECURITY_SHA256 = "f9c33abe2f13a5965bd3c32d70955742821d4e5e8ee6edb7a7f16d1c0aaaf374"
BRACE_SECURITY_SHA256 = "015c8761629e59fc31f3a6e472a940f6d759fc8227e67882c399dfb9a703ae6e"
# December 2 layer: official tar 8.0.5 under a private version with a tar 7
# compatibility entry, over the exact November 22 artifact.
NPM_NOV22_SHA256 = "3b5af1e81a20ae19f3759a281ad2074564b0cca5392100c9c0043b4ac97c45cc"
TAR_UPSTREAM_SHA256 = "0105d40ba4e9add00bff55c5f55cfad7a678b8f614dcb4af59c04078d96f41c3"
TAR_UPSTREAM_INTEGRITY = "sha512-iYroSHv/iVs5Bfy7uXCZVTye64oecqEETP3jvxksDcJlf8E3hreHYyhT+Qu7b+JgniditLaQbk4ZujNAnPEX9w=="
TAR_COMPAT_SHA256 = "8fead421598575a276bf7ceabf5daac91d2c86b392d9a38d02eca579c3f99e59"
TAR_PRIVATE_VERSION = "8.0.5-caseops.1"
TAR_COMPAT_ENTRY = "caseops-v7-compat.cjs"
TAR_ORPHAN_PREFIXES = ("package/node_modules/@isaacs/fs-minipass/", "package/node_modules/chownr/",
                       "package/node_modules/yallist/")
TAR_PARENT_RANGES = {
    "package/package.json": "^7.5.11",
    "package/node_modules/libnpmdiff/package.json": "^7.5.1",
    "package/node_modules/node-gyp/package.json": "^7.5.4",
    "package/node_modules/pacote/package.json": "^7.4.3",
}
TAR_ADVISORIES = (
    "GHSA-25mm-r35j-6hgm", "GHSA-3wwj-8j6r-q339", "GHSA-4pf9-5fpx-xmr6", "GHSA-6wwr-g865-f46r",
    "GHSA-72fp-85cc-g945", "GHSA-7c32-79xj-j3jp", "GHSA-98v3-7xjr-fg83", "GHSA-ffhw-4r4q-5cwv",
    "GHSA-gvrf-jx37-rjv5", "GHSA-hqgx-p3r3-2cfg", "GHSA-jmj2-9c5q-vw73", "GHSA-mhqm-9wj8-w7r4",
    "GHSA-mpg7-vg3p-wc3m", "GHSA-p96f-8xj2-g85p", "GHSA-ph3c-p786-j4rp", "GHSA-qv2w-fc3h-pm27",
    "GHSA-rgjp-p5j7-w36x", "GHSA-wpwg-r92p-fjjh",
)
TAR_NOTICE = """tar 8.0.5-caseops.1: private CaseOps packaging of tar 8.0.5, not an upstream release.
Original tar 8.0.5: https://registry.npmjs.org/tar/-/tar-8.0.5.tgz
Every file of the original package is retained byte-for-byte, including its
BlueOak-1.0.0 LICENSE.md. package.json changes only "version", "main", the
"." export and the added "caseops" record. The added caseops-v7-compat.cjs
gives npm 11.12.1, pacote 21, node-gyp 12 and libnpmdiff 8 the tar 7 stream
forms of x/extract, t/list and c/create that they call. Archive parsing, path
checks and file system work stay in the unmodified tar 8.0.5 code.

tar 7.5.22 is affected by advisories that are fixed only in tar 8.0.0 and
later (GHSA-7c32-79xj-j3jp: 8.0.2). The private version names modified
packaging, not an upstream fix or a scanner waiver. The advisory inventory
maps it to upstream tar 8.0.5, so advisories for tar 8 still fail the audit.
"""
# December 6 layer: official minimatch 11.0.10 (GHSA-3924-r96c-gp9w affects
# 11.0.6 to 11.0.9) as the installed copy and inside the default bundles of
# private glob 14.0.6-caseops.3, over the exact December 2 artifact.
NPM_DEC02_SHA256 = "92580c9ba2c0d29f87ce4f23d8a420a9e33a75962c808d5a0c1301cf3feab1d4"
MINIMATCH_ADVISORY = "GHSA-3924-r96c-gp9w"
MINIMATCH_FIXED_VERSION = "11.0.10"
MINIMATCH_FIXED_SHA256 = "d40cebf4cdc8685dc7d4dad80e9da37e37d40a182d23232a9468062a46304258"
MINIMATCH_FIXED_INTEGRITY = "sha512-L3/cjhQ5E6lft0VCp/2mO3Ic74RnutKy3rz7iGwp/6w1hKcO262g2rbfacFyw6eBig5OdI0nu5PpuA0/WQs9Tw=="
GLOB_FIXED_VERSION = "14.0.6-caseops.3"
# Outputs of scripts/mobile/rebuild-glob-default-bundle.py; Windows and Linux
# builds with the official esbuild 0.28.2 binaries are byte-equal.
GLOB_FIXED_SHA256 = "5276e0b13328feede786c2f3ab40c26580572c46fdaddb4376f3fa8fd5010a86"
GLOB_FIXED_PROVENANCE_SHA256 = "b16868a80e1692c771741a8315638361adf987c46ded9d31de96d485ea8d0b46"
MINIMATCH_REPLACED = {"minimatch": ("11.0.8", MINIMATCH_FIXED_VERSION), "glob": ("14.0.6-caseops.2", GLOB_FIXED_VERSION)}
MINIMATCH_PARENT_EDGES = (
    ("package/node_modules/@npmcli/arborist/package.json", "minimatch"),
    ("package/node_modules/@npmcli/map-workspaces/package.json", "minimatch"),
    ("package/node_modules/@tufjs/models/package.json", "minimatch"),
    ("package/node_modules/ignore-walk/package.json", "minimatch"),
    ("package/node_modules/libnpmdiff/package.json", "minimatch"),
    ("package/package.json", "minimatch"),
    ("package/node_modules/@npmcli/map-workspaces/package.json", "glob"),
    ("package/node_modules/@npmcli/package-json/package.json", "glob"),
    ("package/node_modules/cacache/package.json", "glob"),
    ("package/package.json", "glob"),
)
# December 17 layer: official semver 7.8.6 (GHSA-rfgr-cjwv-66j6 affects
# >=7.0.0 <7.8.6) replaces semver 7.7.4 over the exact December 6 artifact.
NPM_DEC06_SHA256 = "3cd38bc311b2075d416326a99d6845b8ee1aa46201d0cd01a3c643a971fbd1d8"
SEMVER_ADVISORY = "GHSA-rfgr-cjwv-66j6"
SEMVER_FIXED_VERSION = "7.8.6"
SEMVER_FIXED_SHA256 = "c6584c324e8b1e5d0403c6c16ee2b25dd61567c13f0449a58820350c21cd71bf"
SEMVER_FIXED_INTEGRITY = "sha512-9lpSSU4Mly3mrtruwLs1eLK6+gzbzqeBFwRNjIjE+9LuDpWdYctrQlQ3ej1Ilgi7gknpsTRnPoLP8DpCHqHIJw=="
# December 21 layer: official http-cache-semantics 4.3.0 (GHSA-f27v-pv5m-c5g6
# affects <4.3.0) replaces http-cache-semantics 4.2.0 over the exact December 17 artifact.
NPM_DEC17_SHA256 = "cbca0be23e75fb69dccb8f470681eb2fafe445163f501572d6fecade37f96785"
HTTP_CACHE_SEMANTICS_ADVISORY = "GHSA-f27v-pv5m-c5g6"
HTTP_CACHE_SEMANTICS_FIXED_VERSION = "4.3.0"
HTTP_CACHE_SEMANTICS_FIXED_SHA256 = "d75e1e6a11587954da5e2f0e2b5c4b397a16d28cc2f7bdf64e9027fc2fe593ee"
HTTP_CACHE_SEMANTICS_FIXED_INTEGRITY = "sha512-M5t5LlJpS1UHMjvwRQVdFHvPISGeLAxNcrWuJkeGh0KxsqCHZ1O3NXZU/8x7cD0BDcGW8kapxMKTvwlqrNkHkA=="
# December 22 layer: private promzard 3.0.1-caseops.1 security backport
# (GHSA-fc4x-77cm-c82f / CVE-2026-127109 affects <=4.0.0 with no upstream
# patched release) validates ctx property names before vm.runInThisContext().
NPM_DEC21_SHA256 = "70ad7c067c34774bf9dde6cabb15782a981f3ada8a5f905ef9a7b018943ea6f2"
PROMZARD_ADVISORY = "GHSA-fc4x-77cm-c82f"
PROMZARD_CVE = "CVE-2026-127109"
PROMZARD_FIXED_VERSION = "3.0.1-caseops.1"
PROMZARD_ORIG_INDEX_SHA256 = "4d15120547acffc5d1d453e1630167677b9c2d732de4bacc33d902b5242710a0"
PROMZARD_ORIG_MANIFEST_SHA256 = "78bab026504cdf9ac780b3d4ff273733b44cce1f32285f24e97e9e2b1a06bb2f"
INIT_PKG_JSON_ORIG_MANIFEST_SHA256 = "e39660b371cf6899f139fd410ffcc59093a046134d98291b4a9cd08dbaffc249"
PROMZARD_NOTICE = (
    "promzard 3.0.1-caseops.1: private CaseOps security backport, not an upstream release.\n"
    "Origin: promzard@3.0.1 bundled inside npm@11.12.1 (original ISC LICENSE retained unchanged).\n"
    "Advisory: GHSA-fc4x-77cm-c82f / CVE-2026-127109 (CWE-94, affects <=4.0.0 with no upstream fix).\n"
    "Change: lib/index.js validates every own context property name against a strict JavaScript\n"
    "identifier allowlist and rejects reserved parameter keywords before passing the parameter list\n"
    "to vm.runInThisContext(), preventing code injection via crafted ctx keys.\n"
)
PROMZARD_VULN_SNIPPET = (
    "    const body = `(function(${Object.keys(this.#ctx).join(', ')}) { ${files[this.#file]}\\n })`\n"
    "    runInThisContext(body, this.#file).apply(this.#ctx, Object.values(this.#ctx))\n"
)
PROMZARD_FIXED_SNIPPET = (
    "    // CaseOps backport for GHSA-fc4x-77cm-c82f / CVE-2026-127109 (CWE-94):\n"
    "    // Validate every context key before inserting into the generated function\n"
    "    // parameter list so crafted property names cannot inject JavaScript.\n"
    "    const ctxKeys = Object.keys(this.#ctx)\n"
    "    const validIdentifier = /^[A-Za-z_$][A-Za-z0-9_$]*$/\n"
    "    const reservedParamNames = new Set([\n"
    "      'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger',\n"
    "      'default', 'delete', 'do', 'else', 'enum', 'export', 'extends', 'false',\n"
    "      'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof', 'new',\n"
    "      'null', 'return', 'super', 'switch', 'this', 'throw', 'true', 'try',\n"
    "      'typeof', 'var', 'void', 'while', 'with',\n"
    "    ])\n"
    "    for (const key of ctxKeys) {\n"
    "      if (!validIdentifier.test(key) || reservedParamNames.has(key)) {\n"
    "        throw new TypeError(`Invalid promzard context property name: ${JSON.stringify(key)}`)\n"
    "      }\n"
    "    }\n"
    "    const ctxValues = ctxKeys.map((key) => this.#ctx[key])\n"
    "    const body = `(function(${ctxKeys.join(', ')}) { ${files[this.#file]}\\n })`\n"
    "    runInThisContext(body, this.#file).apply(this.#ctx, ctxValues)\n"
)
# December 22b layer: official postcss-selector-parser 7.1.8 (GHSA-67xj-gfww-g738
# affects >=7.0.0 <7.1.8) replaces 7.1.6 over the exact December 22 promzard
# artifact and removes orphaned cssesc 3.0.0 (7.1.8 inlines its linear helper).
NPM_DEC22_PROMZARD_SHA256 = "0c0fe0fd55ff864d8786ce5ab87e841d9ae528a8d8fda026f2642cb6c3ae775e"
POSTCSS_SELECTOR_PARSER_ADVISORY = "GHSA-67xj-gfww-g738"
POSTCSS_SELECTOR_PARSER_FIXED_VERSION = "7.1.8"
POSTCSS_SELECTOR_PARSER_FIXED_SHA256 = "be2f20b744f4324c5b28d83cdc31d1ea3560e9202a14e9e50253d40380d309ff"
POSTCSS_SELECTOR_PARSER_FIXED_INTEGRITY = "sha512-4CrD1SdKVx3bWOXG6Mh5YI9s/NTEgMq4T+O0T4wj2JqGhxbi8BAPc8BJYDVrVOqXBbWGX7YMO3f3ldOSscdCew=="
POSTCSS_SELECTOR_PARSER_ORPHAN_PREFIXES = ("package/node_modules/cssesc/",)
# December 30 layer: official tar 8.2.3 (as private tar 8.2.3-caseops.1 with
# tar-compat/caseops-v7-compat-8.2.3.cjs), official minimatch 11.0.31
# (GHSA-p9q2-3w37-w9wr affects >=11.0.0 <11.0.25), brace-expansion 5.1.6,
# @isaacs/nonrecursive-glob-match 1.1.14, and private glob 14.0.6-caseops.4
# over the exact December 22b artifact.
NPM_DEC22B_SHA256 = "e8ffbf914baef5639b50d3193b618378ab53a255c7f25cba3577b0bb3a15ad17"
TAR_823_UPSTREAM_VERSION = "8.2.3"
TAR_823_UPSTREAM_SHA256 = "6daf1985a393659648aa9a3a7d845fb5157f88cb511437a943008ccecae65ea8"
TAR_823_UPSTREAM_INTEGRITY = "sha512-we+Kl9CewW7UKfWyucbG0RaTM19pAroyV7nb1+/nW39rv04rj3Re08IAdsSACxGDbQLWbwTDuToWT0nWVJHBeQ=="
TAR_823_COMPAT_NAME = "caseops-v7-compat-8.2.3.cjs"
TAR_823_COMPAT_SHA256 = "7c8d38d0b6c3fa45b3b790d27f17789fab5c6399e1a762ae163c1e57c6f2a030"
TAR_823_PRIVATE_VERSION = "8.2.3-caseops.1"
TAR_823_ADVISORIES = (
    "GHSA-2h56-6pjq-xv8m", "GHSA-4fq2-59rh-c7cw", "GHSA-5vw7-xqq4-x9hg",
    "GHSA-9pfw-68pj-348w", "GHSA-h4px-73qx-fmc4", "GHSA-hjrx-998g-jwmr",
    "GHSA-q375-c72j-q2hj", "GHSA-q6pp-gp3x-fc7h", "GHSA-qxp6-2fh7-hvwj",
)
TAR_823_NOTICE = """tar 8.2.3-caseops.1: private CaseOps packaging of tar 8.2.3, not an upstream release.
Original tar 8.2.3: https://registry.npmjs.org/tar/-/tar-8.2.3.tgz
Every file of the original package is retained byte-for-byte, including its
BlueOak-1.0.0 LICENSE.md. package.json changes only "version", "main", the
"." export and the added "caseops" record. The added caseops-v7-compat.cjs
gives npm 11.12.1, pacote 21, node-gyp 12 and libnpmdiff 8 the tar 7 stream
forms of x/extract, t/list and c/create that they call. Archive parsing, path
checks and file system work stay in the unmodified tar 8.2.3 code.

tar 8.0.5 is affected by advisories fixed in tar 8.2.1..8.2.2 (including high
GHSA-qxp6-2fh7-hvwj and GHSA-q6pp-gp3x-fc7h). The private version names modified
packaging, not an upstream fix or a scanner waiver. The advisory inventory
maps it to upstream tar 8.2.3, so advisories for tar 8.2.3 still fail the audit.
"""
MINIMATCH_11031_ADVISORY = "GHSA-p9q2-3w37-w9wr"
MINIMATCH_11031_VERSION = "11.0.31"
MINIMATCH_11031_SHA256 = "fbfb998d076616014b0c0a0c6c5a7ec497cf86e94fbd5d38e5acd7af0a341f6f"
MINIMATCH_11031_INTEGRITY = "sha512-0VVQGntbs5RFfnaw6ANgBB/l2Vxwxah4TK+yhXnTkpSpnQiBksd+msHqiZj3qhn3iTwZpFWTXZPfnOQCMTtcfA=="
BRACE_516_VERSION = "5.1.6"
BRACE_516_SHA256 = "b48af9ac230f8fc465a12e6d71dc825fad1816d006e8bddbb324d96b80ec85d5"
BRACE_516_INTEGRITY = "sha512-5lEFQ+l0ycwynRkc7f9Cny32Pe2tmBvE2G7qtlXR+bFo270j9N0v5pUDuJQDzbzFPwVjEEijs70FMeAnv4bsSw=="
NONRECURSIVE_1114_VERSION = "1.1.14"
NONRECURSIVE_1114_SHA256 = "4af8d31b918f985641bf6defbe90a6985e505e0fd227734827483ba1e5f2d296"
NONRECURSIVE_1114_INTEGRITY = "sha512-eqjzNmPw1AyLqUOgS+CPLPCYk05vmZ1yXZeUg+Mv0Fg2YTCtPWVT87/Mf9Ybmhdvp4MSpUQofsme45w6pj+p9Q=="
GLOB_CASEOPS4_VERSION = "14.0.6-caseops.4"
GLOB_CASEOPS4_SHA256 = "3243ec0598f144c410c6deb8b6e53636b0d5bdd34276aab567394232699ed966"
GLOB_CASEOPS4_PROVENANCE_SHA256 = "7f464698ab56061b9802c5c2e64b9e66761c891c369b7bc7ae6d746e4a84b251"
DEC30_REPLACED = {
    "minimatch": (MINIMATCH_FIXED_VERSION, MINIMATCH_11031_VERSION),
    "brace-expansion": ("5.0.13", BRACE_516_VERSION),
    "@isaacs/nonrecursive-glob-match": ("1.1.0", NONRECURSIVE_1114_VERSION),
    "glob": (GLOB_FIXED_VERSION, GLOB_CASEOPS4_VERSION),
}
# December 31 layer: official glob 15.0.20 (resolving GHSA-c2rc-mfgr-7g6v,
# GHSA-hp5p-9wvv-f553, GHSA-ph72-6qx5-m2gq, GHSA-w4g8-mp59-hhc3) and official
# path-scurry 4.1.8 replace private glob 14.0.6-caseops.4 and path-scurry 3.0.0
# over the exact December 30 artifact.
NPM_DEC30_SHA256 = "bb05356ba11f0af8e72bbeb16c5fafab2dfe4129fb0e98adba935f512fbb2aa8"
GLOB_15_VERSION = "15.0.20"
GLOB_15_SHA256 = "4442bea420c6d7d3cda0c4e24f3a7654b918291a1addfad1cb52e4d0ffa48876"
GLOB_15_INTEGRITY = "sha512-zbhDoU5polLwHCs+HMtGxj9JmcOtIu/hZu1nJ2l5HPpG/63m5/RN+hxbbrkQ482YYTgcOLiU0XL8tTuHACVrzQ=="
PATH_SCURRY_4_VERSION = "4.1.8"
PATH_SCURRY_4_SHA256 = "46668dce4dc7ea28016fb1b759b949ded1fda502e9a6a556aa0b7fc888814bdc"
PATH_SCURRY_4_INTEGRITY = "sha512-Mv6fY5Eyc8PaF4BzBYbAWaTzpcF8nEzFF9O6hRVuiPI7TdJg5HYVtqgkilP8HbGAHpfHzI5jtlaB8GDKFMAr3Q=="
GLOB_15_ADVISORIES = (
    "GHSA-c2rc-mfgr-7g6v",
    "GHSA-hp5p-9wvv-f553",
    "GHSA-ph72-6qx5-m2gq",
    "GHSA-w4g8-mp59-hhc3",
)
GLOB_15_PARENT_EDGES = (
    "package/node_modules/@npmcli/map-workspaces/package.json",
    "package/node_modules/@npmcli/package-json/package.json",
    "package/node_modules/cacache/package.json",
    "package/package.json",
)



def _node_resolves(files, owner, name):
    """Node module resolution from directory `owner` inside the npm package."""
    directory = owner
    while True:
        if directory + "/node_modules/" + name + "/package.json" in files:
            return True
        if directory == "package":
            return False
        directory = directory.rsplit("/", 1)[0]
        if directory.rsplit("/", 1)[-1].startswith("@"):
            directory = directory.rsplit("/", 1)[0]
        if directory.rsplit("/", 1)[-1] == "node_modules":
            directory = directory.rsplit("/", 1)[0]
MEMBERS = {"LICENSE", "README.md", "index.js", "posix.js", "package.json",
           "lib/constants.js", "lib/parse.js", "lib/picomatch.js", "lib/scan.js", "lib/utils.js"}
NOTICE = """picomatch 4.0.7-caseops.1: private CaseOps security backport, not an upstream release.
Original picomatch 4.0.7: https://registry.npmjs.org/picomatch/-/picomatch-4.0.7.tgz
Original MIT licence/copyright in LICENSE is retained byte-for-byte.

GHSA-fc5q-39xc-vjpf / CVE-2026-112366 remains open upstream, with no
published patched version. This package extends the existing repeated-extglob
safety policy: branches containing an unescaped, unquoted glob star outside
character classes, and repeated literal alternatives such as ab|abab, use the
existing literalization path. Common non-overlapping extglobs remain functional.
The backslash-removal helper uses monotonic linear lookahead instead of an
ambiguous unanchored bracket regex. Bracket, escape and line-break output is
preserved. All other runtime files and public APIs are unchanged. The existing explicitly
unsafe maxExtglobRecursion:false opt-out remains for trusted patterns only.
This is not a guarantee that arbitrary user-supplied regex/glob programs are safe.

The distinct private version identifies modified source, not an upstream fix or
a scanner waiver. Retain the original failed audits and bounded native negative
controls. Installation, upstream-input hashes, deterministic rebuilding and
real consumer/runtime regressions are required separately from audit results.
"""
HELPER = r'''// CaseOps backport for GHSA-fc5q-39xc-vjpf. A glob star inside a
// repeated branch nests an unbounded quantifier. Preserve escaped, quoted
// and character-class stars, and the existing extglob-quantifier analysis.
const hasBranchGlobStar = branch => {
  let escaped = false;
  let bracket = 0;
  let quoted = false;
  for (let i = 0; i < branch.length; i++) {
    const ch = branch[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (ch === '"' && bracket === 0) { quoted = !quoted; continue; }
    if (quoted) continue;
    if (ch === '[') { bracket++; continue; }
    if (ch === ']' && bracket > 0) { bracket--; continue; }
    if (bracket === 0 && ch === '*' && branch[i + 1] !== '(') return true;
  }
  return false;
};

'''
OLD_OVERLAP = """      const char = a[0];

      if (!char || a !== char.repeat(a.length) || b !== char.repeat(b.length)) {
        continue;
      }

      if (a === b || a.startsWith(b) || b.startsWith(a)) {
        return true;
      }"""
NEW_OVERLAP = """      const char = a[0];
      if (char && a === char.repeat(a.length) && b === char.repeat(b.length) &&
          (a === b || a.startsWith(b) || b.startsWith(a))) {
        return true;
      }
      // Nonempty words commute exactly when both repeat a common word.
      // This includes non-divisible lengths, such as aa|aaa and abab|ababab.
      if (a.length > 0 && b.length > 0 && a + b === b + a) {
        return true;
      }"""

OLD_REMOVE_BACKSLASHES = r'''exports.removeBackslashes = str => {
  return str.replace(REGEX_REMOVE_BACKSLASH, match => {
    return match === '\\' ? '' : match;
  });
};'''
NEW_REMOVE_BACKSLASHES = r'''exports.removeBackslashes = str => {
  // Monotonic cursors prevent a fresh suffix scan for every unmatched '['.
  // The original dot excludes four line terminators; its final class may
  // consume one immediately before the closing bracket.
  const lineBreak = ch => ch === '\n' || ch === '\r' || ch === '\u2028' || ch === '\u2029';
  let closing = 0;
  let boundary = 0;
  let kept = 0;
  const output = [];
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '[') {
      if (closing < i + 2) {
        closing = i + 2;
        while (closing < str.length && (str[closing] !== ']' || str[closing - 1] === '\\')) closing++;
      }
      if (boundary < i + 1) {
        boundary = i + 1;
        while (boundary < str.length && !lineBreak(str[boundary])) boundary++;
      }
      if (closing < str.length && closing <= boundary + 1) {
        i = closing;
        continue;
      }
    }
    if (str[i] === '\\' && i + 1 < str.length && !lineBreak(str[i + 1])) {
      output.push(str.slice(kept, i));
      kept = i + 1;
    }
  }
  return output.join('') + str.slice(kept);
};'''


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def identity(value):
    # Windows lstat/fstat ctime have different meanings. Retain shared birth
    # time and each observation channel's own exact mutation timestamps.
    fields = ("st_ino", "st_size", "st_mtime_ns", "st_mode", "st_nlink", "st_uid", "st_gid")
    return tuple(getattr(value, key) for key in fields) + (
        getattr(value, "st_birthtime_ns", None),
    )


def metadata(value):
    return identity(value) + (value.st_dev, value.st_ctime_ns)


def read_pinned(path, expected_sha, limit, integrity=None):
    if not path.is_absolute() or path.resolve() != path:
        raise ValueError("CANONICAL_INPUT_REQUIRED")
    with path.open("rb") as source:
        before = os.fstat(source.fileno())
        named = path.lstat()
        if (not stat.S_ISREG(before.st_mode) or stat.S_ISLNK(named.st_mode)
                or identity(before) != identity(named) or before.st_size > limit):
            raise ValueError("PINNED_REGULAR_INPUT_REQUIRED")
        raw = source.read(limit + 1)
        after, final_named = os.fstat(source.fileno()), path.lstat()
        if (metadata(before) != metadata(after) or metadata(named) != metadata(final_named)
                or identity(after) != identity(final_named)
                or digest(raw) != expected_sha
                or (integrity is not None and
                    "sha512-" + base64.b64encode(hashlib.sha512(raw).digest()).decode() != integrity)):
            raise ValueError("PINNED_INPUT_CHANGED")
    return raw


def read_input(path):
    return read_pinned(path, UPSTREAM_SHA256, 262144, UPSTREAM_INTEGRITY)


def pack(files, modes=None):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode="w", format=tarfile.USTAR_FORMAT) as archive:
        for name, body in sorted(files.items()):
            member = tarfile.TarInfo(name)
            member.size, member.mode = len(body), modes[name] if modes else 0o644
            archive.addfile(member, io.BytesIO(body))
    # GzipFile pins OS=255 across Python versions; gzip.compress(mtime=0)
    # could otherwise delegate an OS-dependent header to zlib on Python3.12.
    compressed = io.BytesIO()
    with gzip.GzipFile(filename="", fileobj=compressed, mode="wb", compresslevel=9, mtime=0) as target:
        target.write(output.getvalue())
    return compressed.getvalue()


def build(raw):
    if digest(raw) != UPSTREAM_SHA256:
        raise ValueError("UPSTREAM_HASH_REQUIRED")
    files = {}
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as archive:
        for item in archive:
            if (not item.isfile() or not item.name.startswith("package/")
                    or item.name[8:] not in MEMBERS or item.name[8:] in files
                    or item.size > 65536):
                raise ValueError("EXACT_UPSTREAM_MEMBERS_REQUIRED")
            files[item.name[8:]] = archive.extractfile(item).read(65537)
    if set(files) != MEMBERS:
        raise ValueError("COMPLETE_UPSTREAM_REQUIRED")
    upstream = dict(files)
    source = files["lib/parse.js"].decode("utf-8")
    changes = [(OLD_OVERLAP, NEW_OVERLAP),
               ("const analyzeRepeatedExtglob = (body, options) => {",
                HELPER + "const analyzeRepeatedExtglob = (body, options) => {"),
               ("  const branches = splitTopLevel(body).map(branch => branch.trim());\n\n  if (branches.length > 1) {",
                "  const branches = splitTopLevel(body).map(branch => branch.trim());\n\n  if (branches.some(hasBranchGlobStar)) return { risky: true };\n\n  if (branches.length > 1) {")]
    for old, new in changes:
        if source.count(old) != 1:
            raise ValueError("EXACT_REVIEWED_PATCH_REQUIRED")
        source = source.replace(old, new)
    files["lib/parse.js"] = source.encode()
    utils = files["lib/utils.js"].decode("utf-8")
    if utils.count(OLD_REMOVE_BACKSLASHES) != 1 or utils.count("  REGEX_REMOVE_BACKSLASH,\n") != 1:
        raise ValueError("EXACT_REVIEWED_UTILS_PATCH_REQUIRED")
    files["lib/utils.js"] = utils.replace(OLD_REMOVE_BACKSLASHES, NEW_REMOVE_BACKSLASHES).replace(
        "  REGEX_REMOVE_BACKSLASH,\n", ""
    ).encode()
    metadata = json.loads(files["package.json"])
    metadata.update(version=VERSION, private=True)
    metadata["caseopsBackport"] = {"upstream": "picomatch@4.0.7", "advisory": "GHSA-fc5q-39xc-vjpf",
                                  "notUpstreamRelease": True}
    files["package.json"] = (json.dumps(metadata, indent=2) + "\n").encode()
    files["CASEOPS-BACKPORT-NOTICE.txt"] = NOTICE.encode()
    packed = pack({"package/" + name: body for name, body in files.items()})
    provenance = {"kind": "caseops-picomatch-security-backport-v1", "name": "picomatch",
                  "version": VERSION, "upstreamName": "picomatch", "upstreamVersion": "4.0.7",
                  "upstreamSha256": UPSTREAM_SHA256, "upstreamIntegrity": UPSTREAM_INTEGRITY,
                  "advisory": "GHSA-fc5q-39xc-vjpf", "upstreamPatchedRelease": None,
                  "artifactSha256": digest(packed), "artifactIntegrity": "sha512-" + base64.b64encode(hashlib.sha512(packed).digest()).decode(),
                  "files": {name: {"sha256": digest(body), "upstreamSha256": digest(upstream[name]) if name in upstream else None,
                                   "sizeBytes": len(body)} for name, body in sorted(files.items())}}
    result = {"package/" + name: body for name, body in files.items()}
    result.update({"picomatch-" + VERSION + ".tgz": packed, "LICENSE": upstream["LICENSE"],
                   "MODIFICATIONS.txt": NOTICE.encode(), "provenance.json": (json.dumps(provenance, indent=2) + "\n").encode(),
                   "upstream/picomatch-4.0.7.tgz": raw})
    return result


def build_npm_historical_picopatch(raw, baseline_provenance, backport, arborist_raw):
    """Reproduce the retained pre-November22 layer, not current admission."""
    if digest(raw) != NPM_BASE_SHA256 or digest(baseline_provenance) != NPM_BASE_PROVENANCE_SHA256:
        raise ValueError("EXACT_NPM_BASELINE_REQUIRED")
    if digest(arborist_raw) != ARBORIST_SHA256:
        raise ValueError("EXACT_OFFICIAL_ARBORIST_REQUIRED")
    files, modes = {}, {}
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as archive:
        for item in archive:
            parts = item.name.split("/")
            if (not item.isfile() or parts[0] != "package" or any(p in ("", ".", "..") for p in parts)
                    or item.name in files or len(files) >= 4096 or item.size > 8388608
                    or item.mode not in (0o644, 0o755)):
                raise ValueError("BOUNDED_REGULAR_NPM_MEMBERS_REQUIRED")
            files[item.name], modes[item.name] = archive.extractfile(item).read(8388609), item.mode
            if sum(map(len, files.values())) > 33554432:
                raise ValueError("NPM_BYTES_BOUND")
    if len(files) != 2149:
        raise ValueError("COMPLETE_NPM_BASELINE_REQUIRED")
    original = dict(files)
    arborist_prefix = "package/node_modules/@npmcli/arborist/"
    old_arborist = {name for name in files if name.startswith(arborist_prefix)}
    if not old_arborist:
        raise ValueError("ORIGINAL_ARBORIST_REQUIRED")
    for name in old_arborist:
        del files[name]
        del modes[name]
    arborist_files = {}
    with tarfile.open(fileobj=io.BytesIO(arborist_raw), mode="r:gz") as archive:
        for item in archive:
            parts = item.name.split("/")
            if (not item.isfile() or parts[0] != "package" or any(p in ("", ".", "..") for p in parts)
                    or item.name in arborist_files or len(arborist_files) >= 128
                    or item.size > 1048576 or item.mode not in (0o644, 0o755)):
                raise ValueError("EXACT_OFFICIAL_ARBORIST_MEMBERS_REQUIRED")
            arborist_files[item.name] = archive.extractfile(item).read(1048577)
            target = arborist_prefix + item.name[8:]
            files[target], modes[target] = arborist_files[item.name], item.mode
    if len(arborist_files) != 67:
        raise ValueError("COMPLETE_OFFICIAL_ARBORIST_REQUIRED")
    arborist_manifest_path = arborist_prefix + "package.json"
    arborist_manifest = json.loads(files[arborist_manifest_path])
    if (arborist_manifest["name"] != "@npmcli/arborist" or arborist_manifest["version"] != "9.9.3"
            or arborist_manifest["dependencies"]["minimatch"] != "^10.0.3"):
        raise ValueError("EXACT_ARBORIST_MANIFEST_REQUIRED")
    # Retain the existing rebundle's reviewed minimatch11 compatibility field.
    arborist_manifest["dependencies"]["minimatch"] = "11.0.1"
    files[arborist_manifest_path] = (json.dumps(arborist_manifest, indent=2) + "\n").encode()
    npm_manifest = json.loads(files["package/package.json"])
    old_arborist_range = npm_manifest["dependencies"]["@npmcli/arborist"]
    npm_manifest["dependencies"]["@npmcli/arborist"] = "9.9.3"
    files["package/package.json"] = (json.dumps(npm_manifest, indent=2) + "\n").encode()
    prefix = "package/node_modules/tinyglobby/node_modules/picomatch/"
    removed = {name for name in files if name.startswith(prefix)}
    if len(removed) != 10:
        raise ValueError("EXACT_NPM_PICOMATCH_SCOPE_REQUIRED")
    for name in removed:
        del files[name]
        del modes[name]
    for name, body in backport.items():
        if name.startswith("package/"):
            target = prefix + name[8:]
            files[target], modes[target] = body, 0o644
    manifest_path = "package/node_modules/tinyglobby/package.json"
    manifest = json.loads(files[manifest_path])
    original_range = manifest["dependencies"]["picomatch"]
    if original_range != "^4.0.3":
        raise ValueError("EXACT_NPM_PARENT_RANGE_REQUIRED")
    manifest["dependencies"]["picomatch"] = VERSION
    files[manifest_path] = (json.dumps(manifest, indent=2) + "\n").encode()
    peer_path = "package/node_modules/tinyglobby/node_modules/fdir/package.json"
    peer = json.loads(files[peer_path])
    if peer["name"] != "fdir" or peer["version"] != "6.5.0" or peer["peerDependencies"]["picomatch"] != "^3 || ^4":
        raise ValueError("EXACT_FDIR_PEER_RANGE_REQUIRED")
    # Semver stable-major ranges exclude private prereleases. Admit only this
    # exact backport in addition to the unchanged supported upstream ranges.
    peer["peerDependencies"]["picomatch"] += " || " + VERSION
    files[peer_path] = (json.dumps(peer, indent=2) + "\n").encode()
    changed = sorted(name for name in files if files[name] != original.get(name))
    if any(not name.startswith((prefix, arborist_prefix)) and name not in (manifest_path, peer_path, "package/package.json") for name in changed):
        raise ValueError("NPM_OWN_CODE_CHANGE_REFUSED")
    packed = pack(files, modes)
    artifact_name = "npm-11.12.1-caseops-security.tgz"
    provenance = json.loads(baseline_provenance)
    previous_artifact, previous_proof = provenance["artifact"], provenance.pop("proof")
    provenance["artifact"] = {"file": artifact_name, "sha256": digest(packed), "sizeBytes": len(packed),
                              "integrity": "sha512-" + base64.b64encode(hashlib.sha512(packed).digest()).decode()}
    provenance["securityBackportLayer"] = {"advisory": "GHSA-fc5q-39xc-vjpf", "upstreamPatchedRelease": None,
                                          "previousArtifact": previous_artifact, "previousProof": previous_proof,
                                          "retainedBaseline": "upstream/npm-11.12.1-caseops-security-20261028.tgz",
                                          "backport": "../picomatch-4.0.7-caseops.1/provenance.json",
                                          "workspaceOverrideRepair": {"officialArborist": "9.9.3",
                                                                      "upstreamFix": "https://github.com/npm/cli/pull/9671",
                                                                      "runtimeCodeUnmodified": True,
                                                                      "retainedManifestCompatibility": "dependencies.minimatch=11.0.1"},
                                          "changedMembers": changed, "removedMembers": sorted((removed | old_arborist) - set(files)),
                                          "memberCount": len(files), "npmOwnCodeChanged": False,
                                          "acceptance": "Current native platform, dependency, advisory and consumer verification required separately."}
    provenance["manifestEdits"].append({"path": manifest_path, "field": "dependencies.picomatch",
                                       "from": original_range, "to": manifest["dependencies"]["picomatch"]})
    provenance["manifestEdits"].append({"path": peer_path, "field": "peerDependencies.picomatch",
                                       "from": "^3 || ^4", "to": peer["peerDependencies"]["picomatch"]})
    provenance["manifestEdits"].append({"path": "package/package.json", "field": "dependencies.@npmcli/arborist",
                                       "from": old_arborist_range, "to": "9.9.3"})
    provenance["upstreamInputs"].append({"name": "picomatch", "version": VERSION,
                                         "kind": "verified-local-security-backport", "targetPrefix": prefix,
                                         "localArtifact": "../picomatch-4.0.7-caseops.1/picomatch-" + VERSION + ".tgz",
                                         "archive": {"sha256": digest(backport["picomatch-" + VERSION + ".tgz"]),
                                                     "sizeBytes": len(backport["picomatch-" + VERSION + ".tgz"])}})
    provenance["upstreamInputs"].append({"name": "@npmcli/arborist", "version": "9.9.3", "kind": "official",
                                         "url": "https://registry.npmjs.org/@npmcli/arborist/-/arborist-9.9.3.tgz",
                                         "integrity": ARBORIST_INTEGRITY, "targetPrefix": arborist_prefix,
                                         "archive": {"sha256": ARBORIST_SHA256, "sizeBytes": len(arborist_raw)}})
    catalogue = {"kind": "exact-npm-rebundle-member-catalogue", "artifactSha256": digest(packed),
                 "members": [{"path": name, "sha256": digest(body), "sizeBytes": len(body), "mode": modes[name]}
                             for name, body in sorted(files.items())]}
    readme = """# Native verification npm installer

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
"""
    return {artifact_name: packed, "PROVENANCE.json": (json.dumps(provenance, indent=2) + "\n").encode(),
            "MEMBERS.json": (json.dumps(catalogue, indent=2) + "\n").encode(), "README.md": readme.encode(),
            "upstream/npm-11.12.1-caseops-security-20261028.tgz": raw,
            "upstream/PROVENANCE-20261028.json": baseline_provenance,
            "upstream/arborist-9.9.3.tgz": arborist_raw}


def _regular_package(raw, expected_sha, expected_name, expected_version):
    if digest(raw) != expected_sha:
        raise ValueError("EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED")
    files, modes, size = {}, {}, 0
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as archive:
        for item in archive:
            parts = item.name.split("/")
            if (not item.isfile() or parts[0] != "package" or len(parts) < 2
                    or any(part in ("", ".", "..") for part in parts)
                    or item.name in files or len(files) >= 4096
                    or item.size > 8388608 or item.mode not in (0o644, 0o755)):
                raise ValueError("BOUNDED_REGULAR_DEPENDENCY_MEMBERS_REQUIRED")
            body = archive.extractfile(item).read(8388609)
            size += len(body)
            if len(body) != item.size or size > 33554432:
                raise ValueError("DEPENDENCY_BYTES_BOUND")
            files[item.name], modes[item.name] = body, item.mode
    manifest = json.loads(files["package/package.json"])
    if manifest.get("name") != expected_name or manifest.get("version") != expected_version:
        raise ValueError("EXACT_CURRENT_DEPENDENCY_IDENTITY_REQUIRED")
    return files, modes


def build_npm(raw, baseline_provenance, backport, arborist_raw,
              glob_raw, minimatch_raw, nonrecursive_raw, brace_raw):
    """Compose current explicit inputs over the reproducible historical layer."""
    inputs = [
        ("glob", "14.0.6-caseops.2", glob_raw, GLOB_SECURITY_SHA256),
        ("minimatch", "11.0.8", minimatch_raw, MINIMATCH_SECURITY_SHA256),
        ("@isaacs/nonrecursive-glob-match", "1.1.0", nonrecursive_raw, NONRECURSIVE_SECURITY_SHA256),
        ("brace-expansion", "5.0.13", brace_raw, BRACE_SECURITY_SHA256),
    ]
    # Validate every replacement before constructing or publishing any output.
    replacements = [(name, version, data, sha, *_regular_package(data, sha, name, version))
                    for name, version, data, sha in inputs]
    previous = build_npm_historical_picopatch(raw, baseline_provenance, backport, arborist_raw)
    artifact_name = "npm-11.12.1-caseops-security.tgz"
    files, modes = _regular_package(previous[artifact_name],
                                    "f106297722b91e631bdfe4de9776d3ed1d901764e9371d2f5aa7e506cd22111b",
                                    "npm", "11.12.1")
    original = dict(files)
    prefixes = []
    original_modes = dict(modes)
    for name, version, data, sha, selected, selected_modes in replacements:
        prefix = "package/node_modules/" + name + "/"
        prefixes.append(prefix)
        removed = [member for member in files if member.startswith(prefix)]
        if not removed:
            raise ValueError("CURRENT_DEPENDENCY_PREFIX_REQUIRED")
        for member in removed:
            del files[member]
            del modes[member]
        for member, body in selected.items():
            target = prefix + member[8:]
            files[target], modes[target] = body, selected_modes[member]

    parent_edges = {
        "package/node_modules/@npmcli/arborist/package.json": {"minimatch": "11.0.1"},
        "package/node_modules/@npmcli/map-workspaces/package.json": {
            "glob": "14.0.2-caseops.1", "minimatch": "11.0.1"},
        "package/node_modules/@npmcli/package-json/package.json": {"glob": "14.0.2-caseops.1"},
        "package/node_modules/@tufjs/models/package.json": {"minimatch": "11.0.1"},
        "package/node_modules/cacache/package.json": {"glob": "14.0.2-caseops.1"},
        "package/node_modules/ignore-walk/package.json": {"minimatch": "11.0.1"},
        "package/node_modules/libnpmdiff/package.json": {"minimatch": "11.0.1"},
        "package/package.json": {"glob": "14.0.2-caseops.1", "minimatch": "11.0.1"},
    }
    versions = {name: version for name, version, _, _ in inputs}
    edits = []
    for member, edges in parent_edges.items():
        manifest = json.loads(files[member])
        for name, before in edges.items():
            if manifest["dependencies"].get(name) != before:
                raise ValueError("EXACT_CURRENT_PARENT_RANGE_REQUIRED")
            manifest["dependencies"][name] = versions[name]
            edits.append({"path": member, "field": "dependencies." + name,
                          "from": before, "to": versions[name]})
        files[member] = (json.dumps(manifest, indent=2) + "\n").encode()
    changed = sorted(name for name in files
                     if files[name] != original.get(name) or modes[name] != original_modes.get(name))
    removed = sorted(set(original) - set(files))
    if (any(not name.startswith(tuple(prefixes)) and name not in parent_edges for name in changed)
            or any(not name.startswith(tuple(prefixes)) for name in removed)):
        raise ValueError("NPM_OWN_CODE_CHANGE_REFUSED")
    if len(files) > 4096 or sum(map(len, files.values())) > 33554432:
        raise ValueError("CURRENT_NPM_PAYLOAD_BOUND")
    packed = pack(files, modes)
    provenance = json.loads(previous["PROVENANCE.json"])
    old_artifact = provenance["artifact"]
    provenance["artifact"] = {"file": artifact_name, "sha256": digest(packed), "sizeBytes": len(packed),
                              "integrity": "sha512-" + base64.b64encode(hashlib.sha512(packed).digest()).decode()}
    provenance["dependencySecurityLayer20261122"] = {
        "previousArtifact": old_artifact,
        "historicalReproducer": "build_npm_historical_picopatch",
        "npmOwnCodeChanged": False, "changedMembers": changed, "removedMembers": removed,
        "manifestEdits": edits,
        "memberCount": len(files), "acceptance": "Fresh actual CLI health, audit and native gates required.",
        "inputs": [{"name": name, "version": version, "sha256": sha, "sizeBytes": len(data)}
                   for name, version, data, sha in inputs],
        "previousUpstreamInputs": provenance["upstreamInputs"],
        "supersededCandidate": {
            "sha256": "e11da6ed76a0f7d7b56e9c7c9df991f4949319ff3364fd997eb4532cfe0da62c",
            "sizeBytes": 4120712,
            "reason": "Its brace-expansion5.0.12 supplier is affected by GHSA-6jwq-xf8q-xcwh.",
            "evidenceDisposition": "Retain original candidate/source/reports separately; not verified by this factory.",
            "currentAcceptance": False,
        },
    }
    # Current origins name the current bytes; the historical list remains in
    # the dated layer rather than masquerading as the installed dependency set.
    provenance["upstreamInputs"] = [row for row in provenance["upstreamInputs"]
                                    if row["name"] not in versions]
    for name, version, data, sha in inputs:
        row = {"name": name, "version": version,
               "kind": "verified-local-glob" if name == "glob" else "official",
               "targetPrefix": "package/node_modules/" + name + "/",
               "archive": {"sha256": sha, "sizeBytes": len(data)},
               "integrity": "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode()}
        if name == "glob":
            row["localArtifact"] = "../glob-14.0.6-caseops.2/glob-14.0.6-caseops.2.tgz"
        else:
            leaf = {"minimatch": "minimatch-11.0.8.tgz",
                    "@isaacs/nonrecursive-glob-match": "nonrecursive-glob-match-1.1.0.tgz",
                    "brace-expansion": "brace-expansion-5.0.13.tgz"}[name]
            row["url"] = "https://registry.npmjs.org/" + name + "/-/" + leaf
        provenance["upstreamInputs"].append(row)
    provenance["manifestEdits"].extend(edits)
    catalogue = {"kind": "exact-npm-rebundle-member-catalogue", "artifactSha256": digest(packed),
                 "members": [{"path": name, "sha256": digest(body), "sizeBytes": len(body), "mode": modes[name]}
                             for name, body in sorted(files.items())]}
    result = dict(previous)
    result.update({artifact_name: packed,
                   "PROVENANCE.json": (json.dumps(provenance, indent=2) + "\n").encode(),
                   "MEMBERS.json": (json.dumps(catalogue, indent=2) + "\n").encode(),
                   "upstream/glob-14.0.6-caseops.2.tgz": glob_raw,
                   "upstream/minimatch-11.0.8.tgz": minimatch_raw,
                   "upstream/nonrecursive-glob-match-1.1.0.tgz": nonrecursive_raw,
                   "upstream/brace-expansion-5.0.13.tgz": brace_raw})
    result["README.md"] += b"\nNovember22 successor: exact private Glob14.0.6-caseops.2, official Minimatch11.0.8,\nnonrecursive-glob-match1.1.0 and brace-expansion5.0.13 replace only their four\ndependency prefixes and explicit runtime parent ranges. The earlier e11da6ed\ncandidate retained vulnerable brace5.0.12. Preserve its original evidence/source\nas superseded, not security acceptance. The prior Pico/Arborist layer remains\nreproducible separately. All replacement licence files are preserved in the\npayload. npm's own CLI JavaScript remains unchanged. Fresh health/audits required.\n"
    return result


def build_npm_tar8(previous, tar_raw, compat_raw):
    """Replace tar 7.5.22 and its three orphaned dependencies over the November 22 output."""
    if digest(compat_raw) != TAR_COMPAT_SHA256 or len(compat_raw) > 65536:
        raise ValueError("EXACT_TAR_COMPAT_INPUT_REQUIRED")
    tar_files, tar_modes = _regular_package(tar_raw, TAR_UPSTREAM_SHA256, "tar", "8.0.5")
    artifact_name = "npm-11.12.1-caseops-security.tgz"
    files, modes = _regular_package(previous[artifact_name], NPM_NOV22_SHA256, "npm", "11.12.1")
    original, original_modes = dict(files), dict(modes)
    prefix = "package/node_modules/tar/"
    if json.loads(files[prefix + "package.json"]).get("version") != "7.5.22":
        raise ValueError("EXACT_CURRENT_TAR_REQUIRED")
    for removed_prefix in (prefix,) + TAR_ORPHAN_PREFIXES:
        members = [member for member in files if member.startswith(removed_prefix)]
        if not members:
            raise ValueError("CURRENT_DEPENDENCY_PREFIX_REQUIRED")
        for member in members:
            del files[member]
            del modes[member]
    # Each removed package must have no remaining dependent that resolves to it.
    for member, body in files.items():
        if member.endswith("/package.json") and "/node_modules/" in member and not member.startswith(prefix):
            manifest = json.loads(body)
            if not isinstance(manifest, dict) or "name" not in manifest:
                continue
            owner = member[:-len("/package.json")]
            wanted = {}
            for field in ("dependencies", "optionalDependencies", "peerDependencies"):
                wanted.update(manifest.get(field) or {})
            for name in ("@isaacs/fs-minipass", "chownr", "yallist"):
                if name in wanted and not _node_resolves(files, owner, name):
                    raise ValueError("ORPHAN_DEPENDENT_REFUSED")
    for member, body in tar_files.items():
        files[prefix + member[8:]], modes[prefix + member[8:]] = body, tar_modes[member]
    files[prefix + TAR_COMPAT_ENTRY], modes[prefix + TAR_COMPAT_ENTRY] = compat_raw, 0o644
    files[prefix + "CASEOPS-MODIFICATIONS.txt"] = TAR_NOTICE.encode()
    modes[prefix + "CASEOPS-MODIFICATIONS.txt"] = 0o644
    manifest = json.loads(files[prefix + "package.json"])
    if (manifest.get("main") != "./dist/commonjs/server/index.min.js"
            or set(manifest["exports"]) != {"./package.json", "./core", ".", "./core/raw", "./raw"}):
        raise ValueError("EXACT_TAR_ENTRY_REQUIRED")
    manifest["version"] = TAR_PRIVATE_VERSION
    manifest["main"] = "./" + TAR_COMPAT_ENTRY
    manifest["exports"]["."] = {"types": manifest["exports"]["."]["require"]["types"],
                                "default": "./" + TAR_COMPAT_ENTRY}
    manifest["caseops"] = {"upstream": {"name": "tar", "version": "8.0.5", "sha256": TAR_UPSTREAM_SHA256},
                           "compatEntry": {"path": TAR_COMPAT_ENTRY, "sha256": TAR_COMPAT_SHA256},
                           "notice": "CASEOPS-MODIFICATIONS.txt"}
    files[prefix + "package.json"] = (json.dumps(manifest, indent=2) + "\n").encode()
    edits = []
    for member, before in TAR_PARENT_RANGES.items():
        parent = json.loads(files[member])
        if parent["dependencies"].get("tar") != before:
            raise ValueError("EXACT_CURRENT_PARENT_RANGE_REQUIRED")
        parent["dependencies"]["tar"] = TAR_PRIVATE_VERSION
        edits.append({"path": member, "field": "dependencies.tar", "from": before, "to": TAR_PRIVATE_VERSION})
        files[member] = (json.dumps(parent, indent=2) + "\n").encode()
    changed = sorted(name for name in files
                     if files[name] != original.get(name) or modes[name] != original_modes.get(name))
    removed = sorted(set(original) - set(files))
    if (any(not name.startswith(prefix) and name not in TAR_PARENT_RANGES for name in changed)
            or any(not name.startswith((prefix,) + TAR_ORPHAN_PREFIXES) for name in removed)):
        raise ValueError("NPM_OWN_CODE_CHANGE_REFUSED")
    if len(files) > 4096 or sum(map(len, files.values())) > 33554432:
        raise ValueError("CURRENT_NPM_PAYLOAD_BOUND")
    packed = pack(files, modes)
    provenance = json.loads(previous["PROVENANCE.json"])
    old_artifact = provenance["artifact"]
    provenance["artifact"] = {"file": artifact_name, "sha256": digest(packed), "sizeBytes": len(packed),
                              "integrity": "sha512-" + base64.b64encode(hashlib.sha512(packed).digest()).decode()}
    provenance["dependencySecurityLayer20261202"] = {
        "previousArtifact": old_artifact,
        "previousLayerReproducer": "build_npm",
        "npmOwnCodeChanged": False,
        "dependentCodeChanged": False,
        "changedMembers": changed, "removedMembers": removed, "manifestEdits": edits,
        "memberCount": len(files),
        "replaced": {"name": "tar", "from": "7.5.22", "to": TAR_PRIVATE_VERSION, "upstreamVersion": "8.0.5"},
        "removedOrphans": ["@isaacs/fs-minipass@4.0.1", "chownr@3.0.0", "yallist@5.0.0"],
        "advisoriesResolved": list(TAR_ADVISORIES),
        "compatEntry": {"path": "tar-compat/" + TAR_COMPAT_ENTRY, "sha256": TAR_COMPAT_SHA256,
                        "sizeBytes": len(compat_raw), "packagedAs": prefix + TAR_COMPAT_ENTRY},
        "advisoryMapping": "The audit inventory adds upstream tar 8.0.5 for the private version.",
        "acceptance": "Fresh actual CLI health, audit, install-equivalence and native gates required.",
    }
    provenance["upstreamInputs"].append({
        "name": "tar", "version": "8.0.5", "kind": "official", "privateVersion": TAR_PRIVATE_VERSION,
        "targetPrefix": prefix, "archive": {"sha256": TAR_UPSTREAM_SHA256, "sizeBytes": len(tar_raw)},
        "url": "https://registry.npmjs.org/tar/-/tar-8.0.5.tgz", "integrity": TAR_UPSTREAM_INTEGRITY})
    provenance["manifestEdits"].extend(edits)
    catalogue = {"kind": "exact-npm-rebundle-member-catalogue", "artifactSha256": digest(packed),
                 "members": [{"path": name, "sha256": digest(body), "sizeBytes": len(body), "mode": modes[name]}
                             for name, body in sorted(files.items())]}
    result = dict(previous)
    result.update({artifact_name: packed,
                   "PROVENANCE.json": (json.dumps(provenance, indent=2) + "\n").encode(),
                   "MEMBERS.json": (json.dumps(catalogue, indent=2) + "\n").encode(),
                   "upstream/tar-8.0.5.tgz": tar_raw,
                   "tar-compat/" + TAR_COMPAT_ENTRY: compat_raw})
    result["README.md"] += (
        b"\nDecember2 successor: official tar8.0.5 replaces tar7.5.22 (GHSA advisories fixed\n"
        b"only in tar8) as private tar8.0.5-caseops.1 with tar-compat/caseops-v7-compat.cjs, which\n"
        b"gives npm's unchanged callers the tar7 stream forms. Orphaned @isaacs/fs-minipass,\n"
        b"chownr and yallist are removed. npm's and its dependents' JavaScript is unchanged;\n"
        b"only four parent tar ranges change. The audit maps the private version to tar8.0.5.\n")
    return result


def build_npm_minimatch(previous, minimatch_raw, glob_raw, glob_provenance_raw):
    """Replace minimatch 11.0.8 and private glob 14.0.6-caseops.2 over the December 2 output."""
    if "sha512-" + base64.b64encode(hashlib.sha512(minimatch_raw).digest()).decode() != MINIMATCH_FIXED_INTEGRITY:
        raise ValueError("EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED")
    replacements = {
        "minimatch": _regular_package(minimatch_raw, MINIMATCH_FIXED_SHA256, "minimatch", MINIMATCH_FIXED_VERSION),
        "glob": _regular_package(glob_raw, GLOB_FIXED_SHA256, "glob", GLOB_FIXED_VERSION),
    }
    if digest(glob_provenance_raw) != GLOB_FIXED_PROVENANCE_SHA256:
        raise ValueError("EXACT_GLOB_PROVENANCE_INPUT_REQUIRED")
    glob_record = json.loads(glob_provenance_raw)
    if (glob_record["artifact"]["sha256"] != GLOB_FIXED_SHA256 or glob_record["version"] != GLOB_FIXED_VERSION
            or glob_record["replacedEmbeddedPackage"] != {"name": "minimatch", "from": "11.0.8",
                                                          "to": MINIMATCH_FIXED_VERSION}):
        raise ValueError("EXACT_GLOB_PROVENANCE_INPUT_REQUIRED")
    artifact_name = "npm-11.12.1-caseops-security.tgz"
    files, modes = _regular_package(previous[artifact_name], NPM_DEC02_SHA256, "npm", "11.12.1")
    original, original_modes = dict(files), dict(modes)
    prefixes = tuple("package/node_modules/" + name + "/" for name in MINIMATCH_REPLACED)
    for name, (before, _) in MINIMATCH_REPLACED.items():
        prefix = "package/node_modules/" + name + "/"
        manifest = json.loads(files[prefix + "package.json"])
        if manifest.get("version") != before or any(m.startswith(prefix + "node_modules/") for m in files):
            raise ValueError("EXACT_CURRENT_DEPENDENCY_REQUIRED")
        for member in [m for m in files if m.startswith(prefix)]:
            del files[member]
            del modes[member]
        selected, selected_modes = replacements[name]
        for member, body in selected.items():
            files[prefix + member[8:]], modes[prefix + member[8:]] = body, selected_modes[member]
        # Same dependency ranges, so every existing resolution stays unchanged.
        after = json.loads(files[prefix + "package.json"])
        if any(manifest.get(field) != after.get(field)
               for field in ("dependencies", "optionalDependencies", "peerDependencies")):
            raise ValueError("EXACT_DEPENDENCY_RANGES_REQUIRED")
    edits = []
    for member, name in MINIMATCH_PARENT_EDGES:
        before, after = MINIMATCH_REPLACED[name]
        parent = json.loads(files[member])
        if parent["dependencies"].get(name) != before:
            raise ValueError("EXACT_CURRENT_PARENT_RANGE_REQUIRED")
        parent["dependencies"][name] = after
        edits.append({"path": member, "field": "dependencies." + name, "from": before, "to": after})
        files[member] = (json.dumps(parent, indent=2) + "\n").encode()
    parents = {member for member, _ in MINIMATCH_PARENT_EDGES}
    changed = sorted(name for name in files
                     if files[name] != original.get(name) or modes[name] != original_modes.get(name))
    removed = sorted(set(original) - set(files))
    if (any(not name.startswith(prefixes) and name not in parents for name in changed)
            or any(not name.startswith(prefixes) for name in removed)):
        raise ValueError("NPM_OWN_CODE_CHANGE_REFUSED")
    if len(files) > 4096 or sum(map(len, files.values())) > 33554432:
        raise ValueError("CURRENT_NPM_PAYLOAD_BOUND")
    packed = pack(files, modes)
    provenance = json.loads(previous["PROVENANCE.json"])
    old_artifact = provenance["artifact"]
    provenance["artifact"] = {"file": artifact_name, "sha256": digest(packed), "sizeBytes": len(packed),
                              "integrity": "sha512-" + base64.b64encode(hashlib.sha512(packed).digest()).decode()}
    current_rows = {
        "minimatch": {"name": "minimatch", "version": MINIMATCH_FIXED_VERSION, "kind": "official",
                      "targetPrefix": "package/node_modules/minimatch/",
                      "archive": {"sha256": MINIMATCH_FIXED_SHA256, "sizeBytes": len(minimatch_raw)},
                      "integrity": MINIMATCH_FIXED_INTEGRITY,
                      "url": "https://registry.npmjs.org/minimatch/-/minimatch-" + MINIMATCH_FIXED_VERSION + ".tgz"},
        "glob": {"name": "glob", "version": GLOB_FIXED_VERSION, "kind": "verified-local-glob",
                 "targetPrefix": "package/node_modules/glob/",
                 "archive": {"sha256": GLOB_FIXED_SHA256, "sizeBytes": len(glob_raw)},
                 "integrity": "sha512-" + base64.b64encode(hashlib.sha512(glob_raw).digest()).decode(),
                 "localArtifact": "upstream/glob-" + GLOB_FIXED_VERSION + ".tgz",
                 "provenance": "upstream/glob-" + GLOB_FIXED_VERSION + ".provenance.json",
                 "factory": "scripts/mobile/rebuild-glob-default-bundle.py"},
    }
    replaced_rows = [row for row in provenance["upstreamInputs"] if row["name"] in current_rows]
    if sorted(row["name"] for row in replaced_rows) != ["glob", "minimatch"]:
        raise ValueError("EXACT_CURRENT_UPSTREAM_INPUTS_REQUIRED")
    provenance["upstreamInputs"] = [current_rows.get(row["name"], row) for row in provenance["upstreamInputs"]]
    provenance["dependencySecurityLayer20261206"] = {
        "previousArtifact": old_artifact,
        "previousLayerReproducer": "build_npm_tar8",
        "npmOwnCodeChanged": False,
        "dependentCodeChanged": False,
        "changedMembers": changed, "removedMembers": removed, "manifestEdits": edits,
        "memberCount": len(files),
        "replaced": [{"name": "minimatch", "from": "11.0.8", "to": MINIMATCH_FIXED_VERSION},
                     {"name": "glob", "from": "14.0.6-caseops.2", "to": GLOB_FIXED_VERSION,
                      "embeddedMinimatch": {"from": "11.0.8", "to": MINIMATCH_FIXED_VERSION}}],
        "advisoriesResolved": [MINIMATCH_ADVISORY],
        "replacedUpstreamInputs": replaced_rows,
        "globProvenanceSha256": GLOB_FIXED_PROVENANCE_SHA256,
        "acceptance": "Fresh actual CLI health, audit, install-equivalence and native gates required.",
    }
    provenance["manifestEdits"].extend(edits)
    catalogue = {"kind": "exact-npm-rebundle-member-catalogue", "artifactSha256": digest(packed),
                 "members": [{"path": name, "sha256": digest(body), "sizeBytes": len(body), "mode": modes[name]}
                             for name, body in sorted(files.items())]}
    result = dict(previous)
    result.update({artifact_name: packed,
                   "PROVENANCE.json": (json.dumps(provenance, indent=2) + "\n").encode(),
                   "MEMBERS.json": (json.dumps(catalogue, indent=2) + "\n").encode(),
                   "upstream/minimatch-" + MINIMATCH_FIXED_VERSION + ".tgz": minimatch_raw,
                   "upstream/glob-" + GLOB_FIXED_VERSION + ".tgz": glob_raw,
                   "upstream/glob-" + GLOB_FIXED_VERSION + ".provenance.json": glob_provenance_raw})
    result["README.md"] += (
        b"\nDecember6 successor: official minimatch11.0.10 replaces minimatch11.0.8\n"
        b"(GHSA-3924-r96c-gp9w affects 11.0.6 to 11.0.9), and private glob14.0.6-caseops.3\n"
        b"replaces caseops.2 with minimatch11.0.10 inside its default bundles, rebuilt by\n"
        b"scripts/mobile/rebuild-glob-default-bundle.py. Only ten parent ranges change;\n"
        b"npm's and its dependents' JavaScript is unchanged. The audit sees both copies.\n")
    return result


def build_npm_semver(previous, semver_raw):
    """Replace semver 7.7.4 with official semver 7.8.6 over the December 6 output."""
    if "sha512-" + base64.b64encode(hashlib.sha512(semver_raw).digest()).decode() != SEMVER_FIXED_INTEGRITY:
        raise ValueError("EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED")
    selected, selected_modes = _regular_package(semver_raw, SEMVER_FIXED_SHA256, "semver", SEMVER_FIXED_VERSION)
    artifact_name = "npm-11.12.1-caseops-security.tgz"
    files, modes = _regular_package(previous[artifact_name], NPM_DEC06_SHA256, "npm", "11.12.1")
    original, original_modes = dict(files), dict(modes)
    prefix = "package/node_modules/semver/"
    manifest = json.loads(files[prefix + "package.json"])
    if manifest.get("version") != "7.7.4" or any(m.startswith(prefix + "node_modules/") for m in files):
        raise ValueError("EXACT_CURRENT_DEPENDENCY_REQUIRED")
    for member in [m for m in files if m.startswith(prefix)]:
        del files[member]
        del modes[member]
    for member, body in selected.items():
        files[prefix + member[8:]], modes[prefix + member[8:]] = body, selected_modes[member]
    after = json.loads(files[prefix + "package.json"])
    if any(manifest.get(field) != after.get(field)
           for field in ("dependencies", "optionalDependencies", "peerDependencies")):
        raise ValueError("EXACT_DEPENDENCY_RANGES_REQUIRED")
    changed = sorted(name for name in files
                     if files[name] != original.get(name) or modes[name] != original_modes.get(name))
    removed = sorted(set(original) - set(files))
    if any(not name.startswith(prefix) for name in changed) or any(not name.startswith(prefix) for name in removed):
        raise ValueError("NPM_OWN_CODE_CHANGE_REFUSED")
    if len(files) > 4096 or sum(map(len, files.values())) > 33554432:
        raise ValueError("CURRENT_NPM_PAYLOAD_BOUND")
    packed = pack(files, modes)
    provenance = json.loads(previous["PROVENANCE.json"])
    old_artifact = provenance["artifact"]
    provenance["artifact"] = {"file": artifact_name, "sha256": digest(packed), "sizeBytes": len(packed),
                              "integrity": "sha512-" + base64.b64encode(hashlib.sha512(packed).digest()).decode()}
    semver_input = {
        "name": "semver", "version": SEMVER_FIXED_VERSION, "kind": "official",
        "targetPrefix": prefix,
        "archive": {"sha256": SEMVER_FIXED_SHA256, "sizeBytes": len(semver_raw)},
        "integrity": SEMVER_FIXED_INTEGRITY,
        "url": "https://registry.npmjs.org/semver/-/semver-" + SEMVER_FIXED_VERSION + ".tgz",
    }
    if any(row["name"] == "semver" for row in provenance["upstreamInputs"]):
        raise ValueError("EXACT_CURRENT_UPSTREAM_INPUTS_REQUIRED")
    provenance["upstreamInputs"].append(semver_input)
    provenance["dependencySecurityLayer20261217"] = {
        "previousArtifact": old_artifact,
        "previousLayerReproducer": "build_npm_minimatch",
        "npmOwnCodeChanged": False,
        "dependentCodeChanged": False,
        "changedMembers": changed, "removedMembers": removed, "manifestEdits": [],
        "memberCount": len(files),
        "replaced": [{"name": "semver", "from": "7.7.4", "to": SEMVER_FIXED_VERSION}],
        "advisoriesResolved": [SEMVER_ADVISORY],
        "acceptance": "Fresh actual CLI health, audit, install-equivalence and native gates required.",
    }
    catalogue = {"kind": "exact-npm-rebundle-member-catalogue", "artifactSha256": digest(packed),
                 "members": [{"path": name, "sha256": digest(body), "sizeBytes": len(body), "mode": modes[name]}
                             for name, body in sorted(files.items())]}
    result = dict(previous)
    result.update({artifact_name: packed,
                   "PROVENANCE.json": (json.dumps(provenance, indent=2) + "\n").encode(),
                   "MEMBERS.json": (json.dumps(catalogue, indent=2) + "\n").encode(),
                   "upstream/semver-" + SEMVER_FIXED_VERSION + ".tgz": semver_raw})
    result["README.md"] += (
        b"\nDecember17 successor: official semver7.8.6 replaces semver7.7.4\n"
        b"(GHSA-rfgr-cjwv-66j6 affects >=7.0.0 <7.8.6). All existing ^7.x parent\n"
        b"ranges already admit 7.8.6; npm's and its dependents' JavaScript and\n"
        b"manifests are unchanged.\n")
    return result


def build_npm_http_cache_semantics(previous, http_cache_semantics_raw):
    """Replace http-cache-semantics 4.2.0 with official 4.3.0 over the December 17 output."""
    if "sha512-" + base64.b64encode(hashlib.sha512(http_cache_semantics_raw).digest()).decode() != HTTP_CACHE_SEMANTICS_FIXED_INTEGRITY:
        raise ValueError("EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED")
    selected, selected_modes = _regular_package(
        http_cache_semantics_raw, HTTP_CACHE_SEMANTICS_FIXED_SHA256,
        "http-cache-semantics", HTTP_CACHE_SEMANTICS_FIXED_VERSION)
    artifact_name = "npm-11.12.1-caseops-security.tgz"
    files, modes = _regular_package(previous[artifact_name], NPM_DEC17_SHA256, "npm", "11.12.1")
    original, original_modes = dict(files), dict(modes)
    prefix = "package/node_modules/http-cache-semantics/"
    manifest = json.loads(files[prefix + "package.json"])
    if manifest.get("version") != "4.2.0" or any(m.startswith(prefix + "node_modules/") for m in files):
        raise ValueError("EXACT_CURRENT_DEPENDENCY_REQUIRED")
    for member in [m for m in files if m.startswith(prefix)]:
        del files[member]
        del modes[member]
    for member, body in selected.items():
        files[prefix + member[8:]], modes[prefix + member[8:]] = body, selected_modes[member]
    after = json.loads(files[prefix + "package.json"])
    if any(manifest.get(field) != after.get(field)
           for field in ("dependencies", "optionalDependencies", "peerDependencies")):
        raise ValueError("EXACT_DEPENDENCY_RANGES_REQUIRED")
    changed = sorted(name for name in files
                     if files[name] != original.get(name) or modes[name] != original_modes.get(name))
    removed = sorted(set(original) - set(files))
    if any(not name.startswith(prefix) for name in changed) or any(not name.startswith(prefix) for name in removed):
        raise ValueError("NPM_OWN_CODE_CHANGE_REFUSED")
    if len(files) > 4096 or sum(map(len, files.values())) > 33554432:
        raise ValueError("CURRENT_NPM_PAYLOAD_BOUND")
    packed = pack(files, modes)
    provenance = json.loads(previous["PROVENANCE.json"])
    old_artifact = provenance["artifact"]
    provenance["artifact"] = {"file": artifact_name, "sha256": digest(packed), "sizeBytes": len(packed),
                              "integrity": "sha512-" + base64.b64encode(hashlib.sha512(packed).digest()).decode()}
    hcs_input = {
        "name": "http-cache-semantics", "version": HTTP_CACHE_SEMANTICS_FIXED_VERSION, "kind": "official",
        "targetPrefix": prefix,
        "archive": {"sha256": HTTP_CACHE_SEMANTICS_FIXED_SHA256, "sizeBytes": len(http_cache_semantics_raw)},
        "integrity": HTTP_CACHE_SEMANTICS_FIXED_INTEGRITY,
        "url": "https://registry.npmjs.org/http-cache-semantics/-/http-cache-semantics-" + HTTP_CACHE_SEMANTICS_FIXED_VERSION + ".tgz",
    }
    if any(row["name"] == "http-cache-semantics" for row in provenance["upstreamInputs"]):
        raise ValueError("EXACT_CURRENT_UPSTREAM_INPUTS_REQUIRED")
    provenance["upstreamInputs"].append(hcs_input)
    provenance["dependencySecurityLayer20261221"] = {
        "previousArtifact": old_artifact,
        "previousLayerReproducer": "build_npm_semver",
        "npmOwnCodeChanged": False,
        "dependentCodeChanged": False,
        "changedMembers": changed, "removedMembers": removed, "manifestEdits": [],
        "memberCount": len(files),
        "replaced": [{"name": "http-cache-semantics", "from": "4.2.0", "to": HTTP_CACHE_SEMANTICS_FIXED_VERSION}],
        "advisoriesResolved": [HTTP_CACHE_SEMANTICS_ADVISORY],
        "acceptance": "Fresh actual CLI health, audit, install-equivalence and native gates required.",
    }
    catalogue = {"kind": "exact-npm-rebundle-member-catalogue", "artifactSha256": digest(packed),
                 "members": [{"path": name, "sha256": digest(body), "sizeBytes": len(body), "mode": modes[name]}
                             for name, body in sorted(files.items())]}
    result = dict(previous)
    result.update({artifact_name: packed,
                   "PROVENANCE.json": (json.dumps(provenance, indent=2) + "\n").encode(),
                   "MEMBERS.json": (json.dumps(catalogue, indent=2) + "\n").encode(),
                   "upstream/http-cache-semantics-" + HTTP_CACHE_SEMANTICS_FIXED_VERSION + ".tgz": http_cache_semantics_raw})
    result["README.md"] += (
        b"\nDecember21 successor: official http-cache-semantics 4.3.0 replaces 4.2.0\n"
        b"(GHSA-f27v-pv5m-c5g6 affects <4.3.0). make-fetch-happen's existing ^4.1.1\n"
        b"range already admits 4.3.0; npm's and its dependents' JavaScript and\n"
        b"manifests are unchanged.\n")
    return result


def build_npm_promzard(previous):
    """Apply private promzard 3.0.1-caseops.1 backport (GHSA-fc4x-77cm-c82f) over the December 21 output."""
    artifact_name = "npm-11.12.1-caseops-security.tgz"
    files, modes = _regular_package(previous[artifact_name], NPM_DEC21_SHA256, "npm", "11.12.1")
    original, original_modes = dict(files), dict(modes)
    prefix = "package/node_modules/promzard/"
    index_path = prefix + "lib/index.js"
    manifest_path = prefix + "package.json"
    notice_path = prefix + "CASEOPS-BACKPORT-NOTICE.txt"
    parent_path = "package/node_modules/init-package-json/package.json"
    if (digest(files[index_path]) != PROMZARD_ORIG_INDEX_SHA256
            or digest(files[manifest_path]) != PROMZARD_ORIG_MANIFEST_SHA256
            or digest(files[parent_path]) != INIT_PKG_JSON_ORIG_MANIFEST_SHA256
            or any(m.startswith(prefix + "node_modules/") for m in files)):
        raise ValueError("EXACT_CURRENT_DEPENDENCY_REQUIRED")
    index_text = files[index_path].decode("utf-8")
    if index_text.count(PROMZARD_VULN_SNIPPET) != 1:
        raise ValueError("EXACT_PROMZARD_PATCH_TARGET_REQUIRED")
    files[index_path] = index_text.replace(PROMZARD_VULN_SNIPPET, PROMZARD_FIXED_SNIPPET, 1).encode("utf-8")
    manifest = json.loads(files[manifest_path])
    if manifest.get("name") != "promzard" or manifest.get("version") != "3.0.1":
        raise ValueError("EXACT_CURRENT_DEPENDENCY_REQUIRED")
    manifest["version"] = PROMZARD_FIXED_VERSION
    manifest["private"] = True
    manifest["caseopsBackport"] = {
        "upstream": "promzard@3.0.1",
        "advisory": PROMZARD_ADVISORY,
        "cve": PROMZARD_CVE,
        "notUpstreamRelease": True,
    }
    files[manifest_path] = (json.dumps(manifest, indent=2) + "\n").encode("utf-8")
    files[notice_path] = PROMZARD_NOTICE.encode("utf-8")
    modes[notice_path] = 0o644
    parent_manifest = json.loads(files[parent_path])
    if parent_manifest.get("dependencies", {}).get("promzard") != "^3.0.1":
        raise ValueError("EXACT_DEPENDENCY_RANGES_REQUIRED")
    parent_manifest["dependencies"]["promzard"] = "^3.0.1 || " + PROMZARD_FIXED_VERSION
    files[parent_path] = (json.dumps(parent_manifest, indent=2) + "\n").encode("utf-8")
    allowed = {index_path, manifest_path, notice_path, parent_path}
    changed = sorted(name for name in files
                     if files[name] != original.get(name) or modes[name] != original_modes.get(name))
    removed = sorted(set(original) - set(files))
    if set(changed) != allowed or removed:
        raise ValueError("NPM_OWN_CODE_CHANGE_REFUSED")
    if len(files) > 4096 or sum(map(len, files.values())) > 33554432:
        raise ValueError("CURRENT_NPM_PAYLOAD_BOUND")
    packed = pack(files, modes)
    provenance = json.loads(previous["PROVENANCE.json"])
    old_artifact = provenance["artifact"]
    provenance["artifact"] = {"file": artifact_name, "sha256": digest(packed), "sizeBytes": len(packed),
                              "integrity": "sha512-" + base64.b64encode(hashlib.sha512(packed).digest()).decode()}
    manifest_edits = [{
        "path": parent_path,
        "field": "dependencies.promzard",
        "from": "^3.0.1",
        "to": "^3.0.1 || " + PROMZARD_FIXED_VERSION,
    }]
    provenance["manifestEdits"].extend(manifest_edits)
    provenance["dependencySecurityLayer20261222"] = {
        "previousArtifact": old_artifact,
        "previousLayerReproducer": "build_npm_http_cache_semantics",
        "npmOwnCodeChanged": False,
        "dependentCodeChanged": False,
        "changedMembers": changed, "removedMembers": removed, "manifestEdits": manifest_edits,
        "memberCount": len(files),
        "replaced": [{"name": "promzard", "from": "3.0.1", "to": PROMZARD_FIXED_VERSION}],
        "advisoriesResolved": [PROMZARD_ADVISORY],
        "cvesResolved": [PROMZARD_CVE],
        "acceptance": "Fresh actual CLI health, audit, install-equivalence and native gates required.",
    }
    catalogue = {"kind": "exact-npm-rebundle-member-catalogue", "artifactSha256": digest(packed),
                 "members": [{"path": name, "sha256": digest(body), "sizeBytes": len(body), "mode": modes[name]}
                             for name, body in sorted(files.items())]}
    result = dict(previous)
    result.update({artifact_name: packed,
                   "PROVENANCE.json": (json.dumps(provenance, indent=2) + "\n").encode(),
                   "MEMBERS.json": (json.dumps(catalogue, indent=2) + "\n").encode()})
    result["README.md"] += (
        b"\nDecember22 successor: private promzard 3.0.1-caseops.1 security backport\n"
        b"(GHSA-fc4x-77cm-c82f / CVE-2026-127109 affects <=4.0.0 with no upstream\n"
        b"patched release) validates ctx property names before vm.runInThisContext();\n"
        b"init-package-json admits ^3.0.1 || 3.0.1-caseops.1 and npm's own CLI\n"
        b"JavaScript remains unchanged.\n")
    return result


def build_npm_postcss_selector_parser(previous, postcss_selector_parser_raw):
    """Replace postcss-selector-parser 7.1.6 with official 7.1.8 and prune orphaned cssesc 3.0.0."""
    if ("sha512-" + base64.b64encode(hashlib.sha512(postcss_selector_parser_raw).digest()).decode()
            != POSTCSS_SELECTOR_PARSER_FIXED_INTEGRITY):
        raise ValueError("EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED")
    selected, selected_modes = _regular_package(
        postcss_selector_parser_raw, POSTCSS_SELECTOR_PARSER_FIXED_SHA256,
        "postcss-selector-parser", POSTCSS_SELECTOR_PARSER_FIXED_VERSION)
    artifact_name = "npm-11.12.1-caseops-security.tgz"
    files, modes = _regular_package(previous[artifact_name], NPM_DEC22_PROMZARD_SHA256, "npm", "11.12.1")
    original, original_modes = dict(files), dict(modes)
    prefix = "package/node_modules/postcss-selector-parser/"
    manifest = json.loads(files[prefix + "package.json"])
    if manifest.get("version") != "7.1.6" or any(m.startswith(prefix + "node_modules/") for m in files):
        raise ValueError("EXACT_CURRENT_DEPENDENCY_REQUIRED")
    cssesc_manifest = json.loads(files["package/node_modules/cssesc/package.json"])
    if cssesc_manifest.get("name") != "cssesc" or cssesc_manifest.get("version") != "3.0.0":
        raise ValueError("EXACT_CURRENT_DEPENDENCY_REQUIRED")
    for removed_prefix in (prefix,) + POSTCSS_SELECTOR_PARSER_ORPHAN_PREFIXES:
        members = [member for member in files if member.startswith(removed_prefix)]
        if not members:
            raise ValueError("CURRENT_DEPENDENCY_PREFIX_REQUIRED")
        for member in members:
            del files[member]
            del modes[member]
    for member, body in selected.items():
        files[prefix + member[8:]], modes[prefix + member[8:]] = body, selected_modes[member]
    after = json.loads(files[prefix + "package.json"])
    if (manifest.get("dependencies") != {"cssesc": "^3.0.0", "util-deprecate": "^1.0.2"}
            or after.get("dependencies") != {"util-deprecate": "^1.0.2"}
            or any(manifest.get(field) != after.get(field)
                   for field in ("optionalDependencies", "peerDependencies"))):
        raise ValueError("EXACT_DEPENDENCY_RANGES_REQUIRED")
    # Confirm no remaining package inside npm resolves to the pruned cssesc orphan.
    for member, body in files.items():
        if member.endswith("/package.json") and "/node_modules/" in member:
            pkg = json.loads(body)
            if not isinstance(pkg, dict) or "name" not in pkg:
                continue
            owner = member[:-len("/package.json")]
            wanted = {}
            for field in ("dependencies", "optionalDependencies", "peerDependencies"):
                wanted.update(pkg.get(field) or {})
            if "cssesc" in wanted and not _node_resolves(files, owner, "cssesc"):
                raise ValueError("ORPHAN_DEPENDENT_REFUSED")
    changed = sorted(name for name in files
                     if files[name] != original.get(name) or modes[name] != original_modes.get(name))
    removed = sorted(set(original) - set(files))
    if (any(not name.startswith(prefix) for name in changed)
            or any(not name.startswith((prefix,) + POSTCSS_SELECTOR_PARSER_ORPHAN_PREFIXES) for name in removed)):
        raise ValueError("NPM_OWN_CODE_CHANGE_REFUSED")
    if len(files) > 4096 or sum(map(len, files.values())) > 33554432:
        raise ValueError("CURRENT_NPM_PAYLOAD_BOUND")
    packed = pack(files, modes)
    provenance = json.loads(previous["PROVENANCE.json"])
    old_artifact = provenance["artifact"]
    provenance["artifact"] = {"file": artifact_name, "sha256": digest(packed), "sizeBytes": len(packed),
                              "integrity": "sha512-" + base64.b64encode(hashlib.sha512(packed).digest()).decode()}
    psp_input = {
        "name": "postcss-selector-parser", "version": POSTCSS_SELECTOR_PARSER_FIXED_VERSION, "kind": "official",
        "targetPrefix": prefix,
        "archive": {"sha256": POSTCSS_SELECTOR_PARSER_FIXED_SHA256, "sizeBytes": len(postcss_selector_parser_raw)},
        "integrity": POSTCSS_SELECTOR_PARSER_FIXED_INTEGRITY,
        "url": "https://registry.npmjs.org/postcss-selector-parser/-/postcss-selector-parser-" + POSTCSS_SELECTOR_PARSER_FIXED_VERSION + ".tgz",
    }
    replaced_rows = [row for row in provenance["upstreamInputs"] if row["name"] == "postcss-selector-parser"]
    if len(replaced_rows) != 1 or replaced_rows[0].get("version") != "7.1.6":
        raise ValueError("EXACT_CURRENT_UPSTREAM_INPUTS_REQUIRED")
    provenance["upstreamInputs"] = [
        psp_input if row["name"] == "postcss-selector-parser" else row
        for row in provenance["upstreamInputs"]
    ]
    provenance["dependencySecurityLayer20261222b"] = {
        "previousArtifact": old_artifact,
        "previousLayerReproducer": "build_npm_promzard",
        "npmOwnCodeChanged": False,
        "dependentCodeChanged": False,
        "changedMembers": changed, "removedMembers": removed, "manifestEdits": [],
        "memberCount": len(files),
        "replaced": [{"name": "postcss-selector-parser", "from": "7.1.6", "to": POSTCSS_SELECTOR_PARSER_FIXED_VERSION}],
        "removedOrphans": ["cssesc@3.0.0"],
        "advisoriesResolved": [POSTCSS_SELECTOR_PARSER_ADVISORY],
        "replacedUpstreamInputs": replaced_rows,
        "acceptance": "Fresh actual CLI health, audit, install-equivalence and native gates required.",
    }
    catalogue = {"kind": "exact-npm-rebundle-member-catalogue", "artifactSha256": digest(packed),
                 "members": [{"path": name, "sha256": digest(body), "sizeBytes": len(body), "mode": modes[name]}
                             for name, body in sorted(files.items())]}
    result = dict(previous)
    result.update({artifact_name: packed,
                   "PROVENANCE.json": (json.dumps(provenance, indent=2) + "\n").encode(),
                   "MEMBERS.json": (json.dumps(catalogue, indent=2) + "\n").encode(),
                   "upstream/postcss-selector-parser-" + POSTCSS_SELECTOR_PARSER_FIXED_VERSION + ".tgz": postcss_selector_parser_raw})
    result["README.md"] += (
        b"\nDecember22b successor: official postcss-selector-parser 7.1.8 replaces 7.1.6\n"
        b"(GHSA-67xj-gfww-g738 affects >=7.0.0 <7.1.8) and removes orphaned cssesc 3.0.0\n"
        b"(7.1.8 replaces cssesc with an internal linear copy). @npmcli/query's ^7.0.0\n"
        b"range already admits 7.1.8; npm's and its dependents' JavaScript and manifests\n"
        b"are unchanged.\n")
    return result


def build_npm_tar823_minimatch11031(previous, tar_raw, compat_raw, minimatch_raw, brace_raw,
                                    nonrecursive_raw, glob_raw, glob_provenance_raw):
    """Upgrade tar 8.0.5-caseops.1 -> 8.2.3-caseops.1 and minimatch/glob/brace/nonrecursive over Dec 22b."""
    if digest(compat_raw) != TAR_823_COMPAT_SHA256 or len(compat_raw) > 65536:
        raise ValueError("EXACT_TAR_COMPAT_INPUT_REQUIRED")
    for raw, expected_sri in (
        (tar_raw, TAR_823_UPSTREAM_INTEGRITY),
        (minimatch_raw, MINIMATCH_11031_INTEGRITY),
        (brace_raw, BRACE_516_INTEGRITY),
        (nonrecursive_raw, NONRECURSIVE_1114_INTEGRITY),
    ):
        if "sha512-" + base64.b64encode(hashlib.sha512(raw).digest()).decode() != expected_sri:
            raise ValueError("EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED")
    tar_files, tar_modes = _regular_package(tar_raw, TAR_823_UPSTREAM_SHA256, "tar", TAR_823_UPSTREAM_VERSION)
    replacements = {
        "minimatch": _regular_package(minimatch_raw, MINIMATCH_11031_SHA256, "minimatch", MINIMATCH_11031_VERSION),
        "brace-expansion": _regular_package(brace_raw, BRACE_516_SHA256, "brace-expansion", BRACE_516_VERSION),
        "@isaacs/nonrecursive-glob-match": _regular_package(
            nonrecursive_raw, NONRECURSIVE_1114_SHA256, "@isaacs/nonrecursive-glob-match", NONRECURSIVE_1114_VERSION),
        "glob": _regular_package(glob_raw, GLOB_CASEOPS4_SHA256, "glob", GLOB_CASEOPS4_VERSION),
    }
    if digest(glob_provenance_raw) != GLOB_CASEOPS4_PROVENANCE_SHA256:
        raise ValueError("EXACT_GLOB_PROVENANCE_INPUT_REQUIRED")
    glob_record = json.loads(glob_provenance_raw)
    if (glob_record["artifact"]["sha256"] != GLOB_CASEOPS4_SHA256
            or glob_record["version"] != GLOB_CASEOPS4_VERSION
            or glob_record["replacedEmbeddedPackage"] != {"name": "minimatch", "from": MINIMATCH_FIXED_VERSION,
                                                          "to": MINIMATCH_11031_VERSION}):
        raise ValueError("EXACT_GLOB_PROVENANCE_INPUT_REQUIRED")
    artifact_name = "npm-11.12.1-caseops-security.tgz"
    files, modes = _regular_package(previous[artifact_name], NPM_DEC22B_SHA256, "npm", "11.12.1")
    original, original_modes = dict(files), dict(modes)
    tar_prefix = "package/node_modules/tar/"
    if json.loads(files[tar_prefix + "package.json"]).get("version") != TAR_PRIVATE_VERSION:
        raise ValueError("EXACT_CURRENT_TAR_REQUIRED")
    for member in [m for m in files if m.startswith(tar_prefix)]:
        del files[member]
        del modes[member]
    for member, body in tar_files.items():
        files[tar_prefix + member[8:]], modes[tar_prefix + member[8:]] = body, tar_modes[member]
    files[tar_prefix + TAR_COMPAT_ENTRY], modes[tar_prefix + TAR_COMPAT_ENTRY] = compat_raw, 0o644
    files[tar_prefix + "CASEOPS-MODIFICATIONS.txt"] = TAR_823_NOTICE.encode()
    modes[tar_prefix + "CASEOPS-MODIFICATIONS.txt"] = 0o644
    tar_manifest = json.loads(files[tar_prefix + "package.json"])
    if (tar_manifest.get("main") != "./dist/commonjs/index.min.js"
            or set(tar_manifest["exports"]) != {"./package.json", "./core", ".", "./core/raw", "./raw"}
            or any(tar_manifest.get(field) for field in ("dependencies", "optionalDependencies", "peerDependencies"))):
        raise ValueError("EXACT_TAR_ENTRY_REQUIRED")
    tar_manifest["version"] = TAR_823_PRIVATE_VERSION
    tar_manifest["main"] = "./" + TAR_COMPAT_ENTRY
    tar_manifest["exports"]["."] = {"types": tar_manifest["exports"]["."]["require"]["types"],
                                    "default": "./" + TAR_COMPAT_ENTRY}
    tar_manifest["caseops"] = {"upstream": {"name": "tar", "version": TAR_823_UPSTREAM_VERSION,
                                            "sha256": TAR_823_UPSTREAM_SHA256},
                               "compatEntry": {"path": TAR_COMPAT_ENTRY, "sha256": TAR_823_COMPAT_SHA256},
                               "notice": "CASEOPS-MODIFICATIONS.txt"}
    files[tar_prefix + "package.json"] = (json.dumps(tar_manifest, indent=2) + "\n").encode()
    for name, (before, _) in DEC30_REPLACED.items():
        prefix = "package/node_modules/" + name + "/"
        manifest = json.loads(files[prefix + "package.json"])
        if manifest.get("version") != before or any(m.startswith(prefix + "node_modules/") for m in files):
            raise ValueError("EXACT_CURRENT_DEPENDENCY_REQUIRED")
        for member in [m for m in files if m.startswith(prefix)]:
            del files[member]
            del modes[member]
        selected, selected_modes = replacements[name]
        for member, body in selected.items():
            files[prefix + member[8:]], modes[prefix + member[8:]] = body, selected_modes[member]
        after = json.loads(files[prefix + "package.json"])
        if name == "minimatch":
            if (after.get("dependencies") != {"@isaacs/nonrecursive-glob-match": "^1.1.14", "brace-expansion": "^5.1.6"}
                    or any(manifest.get(field) != after.get(field)
                           for field in ("optionalDependencies", "peerDependencies"))):
                raise ValueError("EXACT_DEPENDENCY_RANGES_REQUIRED")
        elif any(manifest.get(field) != after.get(field)
                 for field in ("dependencies", "optionalDependencies", "peerDependencies")):
            raise ValueError("EXACT_DEPENDENCY_RANGES_REQUIRED")
    edits = []
    for member in TAR_PARENT_RANGES:
        parent = json.loads(files[member])
        if parent["dependencies"].get("tar") != TAR_PRIVATE_VERSION:
            raise ValueError("EXACT_CURRENT_PARENT_RANGE_REQUIRED")
        parent["dependencies"]["tar"] = TAR_823_PRIVATE_VERSION
        edits.append({"path": member, "field": "dependencies.tar", "from": TAR_PRIVATE_VERSION,
                      "to": TAR_823_PRIVATE_VERSION})
        files[member] = (json.dumps(parent, indent=2) + "\n").encode()
    for member, name in MINIMATCH_PARENT_EDGES:
        before, after = DEC30_REPLACED[name]
        parent = json.loads(files[member])
        if parent["dependencies"].get(name) != before:
            raise ValueError("EXACT_CURRENT_PARENT_RANGE_REQUIRED")
        parent["dependencies"][name] = after
        edits.append({"path": member, "field": "dependencies." + name, "from": before, "to": after})
        files[member] = (json.dumps(parent, indent=2) + "\n").encode()
    allowed_prefixes = (tar_prefix,) + tuple("package/node_modules/" + name + "/" for name in DEC30_REPLACED)
    parents = set(TAR_PARENT_RANGES) | {member for member, _ in MINIMATCH_PARENT_EDGES}
    changed = sorted(name for name in files
                     if files[name] != original.get(name) or modes[name] != original_modes.get(name))
    removed = sorted(set(original) - set(files))
    if (any(not name.startswith(allowed_prefixes) and name not in parents for name in changed)
            or any(not name.startswith(allowed_prefixes) for name in removed)):
        raise ValueError("NPM_OWN_CODE_CHANGE_REFUSED")
    if len(files) > 4096 or sum(map(len, files.values())) > 33554432:
        raise ValueError("CURRENT_NPM_PAYLOAD_BOUND")
    packed = pack(files, modes)
    provenance = json.loads(previous["PROVENANCE.json"])
    old_artifact = provenance["artifact"]
    provenance["artifact"] = {"file": artifact_name, "sha256": digest(packed), "sizeBytes": len(packed),
                              "integrity": "sha512-" + base64.b64encode(hashlib.sha512(packed).digest()).decode()}
    current_rows = {
        "tar": {
            "name": "tar", "version": TAR_823_UPSTREAM_VERSION, "kind": "official",
            "privateVersion": TAR_823_PRIVATE_VERSION, "targetPrefix": tar_prefix,
            "archive": {"sha256": TAR_823_UPSTREAM_SHA256, "sizeBytes": len(tar_raw)},
            "url": "https://registry.npmjs.org/tar/-/tar-" + TAR_823_UPSTREAM_VERSION + ".tgz",
            "integrity": TAR_823_UPSTREAM_INTEGRITY,
        },
        "minimatch": {
            "name": "minimatch", "version": MINIMATCH_11031_VERSION, "kind": "official",
            "targetPrefix": "package/node_modules/minimatch/",
            "archive": {"sha256": MINIMATCH_11031_SHA256, "sizeBytes": len(minimatch_raw)},
            "integrity": MINIMATCH_11031_INTEGRITY,
            "url": "https://registry.npmjs.org/minimatch/-/minimatch-" + MINIMATCH_11031_VERSION + ".tgz",
        },
        "brace-expansion": {
            "name": "brace-expansion", "version": BRACE_516_VERSION, "kind": "official",
            "targetPrefix": "package/node_modules/brace-expansion/",
            "archive": {"sha256": BRACE_516_SHA256, "sizeBytes": len(brace_raw)},
            "integrity": BRACE_516_INTEGRITY,
            "url": "https://registry.npmjs.org/brace-expansion/-/brace-expansion-" + BRACE_516_VERSION + ".tgz",
        },
        "@isaacs/nonrecursive-glob-match": {
            "name": "@isaacs/nonrecursive-glob-match", "version": NONRECURSIVE_1114_VERSION, "kind": "official",
            "targetPrefix": "package/node_modules/@isaacs/nonrecursive-glob-match/",
            "archive": {"sha256": NONRECURSIVE_1114_SHA256, "sizeBytes": len(nonrecursive_raw)},
            "integrity": NONRECURSIVE_1114_INTEGRITY,
            "url": "https://registry.npmjs.org/@isaacs/nonrecursive-glob-match/-/nonrecursive-glob-match-" + NONRECURSIVE_1114_VERSION + ".tgz",
        },
        "glob": {
            "name": "glob", "version": GLOB_CASEOPS4_VERSION, "kind": "verified-local-glob",
            "targetPrefix": "package/node_modules/glob/",
            "archive": {"sha256": GLOB_CASEOPS4_SHA256, "sizeBytes": len(glob_raw)},
            "integrity": "sha512-" + base64.b64encode(hashlib.sha512(glob_raw).digest()).decode(),
            "localArtifact": "upstream/glob-" + GLOB_CASEOPS4_VERSION + ".tgz",
            "provenance": "upstream/glob-" + GLOB_CASEOPS4_VERSION + ".provenance.json",
            "factory": "scripts/mobile/rebuild-glob-default-bundle.py",
        },
    }
    def _matches_replaced(row):
        name = row.get("name")
        if name == "tar":
            return row.get("version") == "8.0.5"
        return name in current_rows

    replaced_rows = [row for row in provenance["upstreamInputs"] if _matches_replaced(row)]
    if sorted(row["name"] for row in replaced_rows) != sorted(current_rows):
        raise ValueError("EXACT_CURRENT_UPSTREAM_INPUTS_REQUIRED")
    provenance["upstreamInputs"] = [
        current_rows[row["name"]] if _matches_replaced(row) else row
        for row in provenance["upstreamInputs"]
    ]
    provenance["dependencySecurityLayer20261230"] = {
        "previousArtifact": old_artifact,
        "previousLayerReproducer": "build_npm_postcss_selector_parser",
        "npmOwnCodeChanged": False,
        "dependentCodeChanged": False,
        "changedMembers": changed, "removedMembers": removed, "manifestEdits": edits,
        "memberCount": len(files),
        "replaced": [
            {"name": "tar", "from": TAR_PRIVATE_VERSION, "to": TAR_823_PRIVATE_VERSION,
             "upstreamVersion": TAR_823_UPSTREAM_VERSION},
            {"name": "minimatch", "from": MINIMATCH_FIXED_VERSION, "to": MINIMATCH_11031_VERSION},
            {"name": "brace-expansion", "from": "5.0.13", "to": BRACE_516_VERSION},
            {"name": "@isaacs/nonrecursive-glob-match", "from": "1.1.0", "to": NONRECURSIVE_1114_VERSION},
            {"name": "glob", "from": GLOB_FIXED_VERSION, "to": GLOB_CASEOPS4_VERSION,
             "embeddedMinimatch": {"from": MINIMATCH_FIXED_VERSION, "to": MINIMATCH_11031_VERSION}},
        ],
        "advisoriesResolved": [MINIMATCH_11031_ADVISORY] + list(TAR_823_ADVISORIES),
        "compatEntry": {"path": "tar-compat/" + TAR_823_COMPAT_NAME, "sha256": TAR_823_COMPAT_SHA256,
                        "sizeBytes": len(compat_raw), "packagedAs": tar_prefix + TAR_COMPAT_ENTRY},
        "replacedUpstreamInputs": replaced_rows,
        "globProvenanceSha256": GLOB_CASEOPS4_PROVENANCE_SHA256,
        "advisoryMapping": "The audit inventory adds upstream tar 8.2.3 for the private version.",
        "acceptance": "Fresh actual CLI health, audit, install-equivalence and native gates required.",
    }
    provenance["manifestEdits"].extend(edits)
    catalogue = {"kind": "exact-npm-rebundle-member-catalogue", "artifactSha256": digest(packed),
                 "members": [{"path": name, "sha256": digest(body), "sizeBytes": len(body), "mode": modes[name]}
                             for name, body in sorted(files.items())]}
    result = dict(previous)
    result.update({
        artifact_name: packed,
        "PROVENANCE.json": (json.dumps(provenance, indent=2) + "\n").encode(),
        "MEMBERS.json": (json.dumps(catalogue, indent=2) + "\n").encode(),
        "upstream/tar-" + TAR_823_UPSTREAM_VERSION + ".tgz": tar_raw,
        "tar-compat/" + TAR_823_COMPAT_NAME: compat_raw,
        "upstream/minimatch-" + MINIMATCH_11031_VERSION + ".tgz": minimatch_raw,
        "upstream/brace-expansion-" + BRACE_516_VERSION + ".tgz": brace_raw,
        "upstream/nonrecursive-glob-match-" + NONRECURSIVE_1114_VERSION + ".tgz": nonrecursive_raw,
        "upstream/glob-" + GLOB_CASEOPS4_VERSION + ".tgz": glob_raw,
        "upstream/glob-" + GLOB_CASEOPS4_VERSION + ".provenance.json": glob_provenance_raw,
    })
    result["README.md"] += (
        b"\nDecember30 successor: official tar 8.2.3 (as private tar 8.2.3-caseops.1 with\n"
        b"tar-compat/caseops-v7-compat-8.2.3.cjs) replaces tar 8.0.5-caseops.1\n"
        b"(GHSA-qxp6-2fh7-hvwj, GHSA-q6pp-gp3x-fc7h, GHSA-4fq2-59rh-c7cw,\n"
        b"GHSA-5vw7-xqq4-x9hg, GHSA-9pfw-68pj-348w, GHSA-hjrx-998g-jwmr,\n"
        b"GHSA-2h56-6pjq-xv8m, GHSA-q375-c72j-q2hj, GHSA-h4px-73qx-fmc4),\n"
        b"official minimatch 11.0.31 (GHSA-p9q2-3w37-w9wr), brace-expansion 5.1.6,\n"
        b"@isaacs/nonrecursive-glob-match 1.1.14 and private glob 14.0.6-caseops.4\n"
        b"replace their predecessors. Only fourteen parent ranges change; npm's and\n"
        b"its dependents' JavaScript remain unchanged.\n")
    return result


def build_npm_glob15(previous, glob_15_raw, path_scurry_4_raw):
    """Replace private glob 14.0.6-caseops.4 and path-scurry 3.0.0 with official 15.0.20 / 4.1.8."""
    for raw, expected_sri in (
        (glob_15_raw, GLOB_15_INTEGRITY),
        (path_scurry_4_raw, PATH_SCURRY_4_INTEGRITY),
    ):
        if "sha512-" + base64.b64encode(hashlib.sha512(raw).digest()).decode() != expected_sri:
            raise ValueError("EXACT_CURRENT_NPM_DEPENDENCY_INPUT_REQUIRED")
    glob_files, glob_modes = _regular_package(glob_15_raw, GLOB_15_SHA256, "glob", GLOB_15_VERSION)
    scurry_files, scurry_modes = _regular_package(
        path_scurry_4_raw, PATH_SCURRY_4_SHA256, "path-scurry", PATH_SCURRY_4_VERSION
    )
    artifact_name = "npm-11.12.1-caseops-security.tgz"
    files, modes = _regular_package(previous[artifact_name], NPM_DEC30_SHA256, "npm", "11.12.1")
    original, original_modes = dict(files), dict(modes)
    replacements = {
        "glob": (GLOB_CASEOPS4_VERSION, glob_files, glob_modes),
        "path-scurry": ("3.0.0", scurry_files, scurry_modes),
    }
    for name, (before, selected, selected_modes) in replacements.items():
        prefix = "package/node_modules/" + name + "/"
        manifest = json.loads(files[prefix + "package.json"])
        if manifest.get("version") != before or any(m.startswith(prefix + "node_modules/") for m in files):
            raise ValueError("EXACT_CURRENT_DEPENDENCY_REQUIRED")
        for member in [m for m in files if m.startswith(prefix)]:
            del files[member]
            del modes[member]
        for member, body in selected.items():
            files[prefix + member[8:]], modes[prefix + member[8:]] = body, selected_modes[member]
        after = json.loads(files[prefix + "package.json"])
        if name == "glob":
            if (after.get("dependencies") != {"minimatch": "^11.0.31", "path-scurry": "^4.1.8"}
                    or any(after.get(field) for field in ("optionalDependencies", "peerDependencies"))):
                raise ValueError("EXACT_DEPENDENCY_RANGES_REQUIRED")
        elif any(after.get(field) for field in ("dependencies", "optionalDependencies", "peerDependencies")):
            raise ValueError("EXACT_DEPENDENCY_RANGES_REQUIRED")
    edits = []
    for member in GLOB_15_PARENT_EDGES:
        parent = json.loads(files[member])
        if parent["dependencies"].get("glob") != GLOB_CASEOPS4_VERSION:
            raise ValueError("EXACT_CURRENT_PARENT_RANGE_REQUIRED")
        parent["dependencies"]["glob"] = GLOB_15_VERSION
        edits.append({"path": member, "field": "dependencies.glob",
                      "from": GLOB_CASEOPS4_VERSION, "to": GLOB_15_VERSION})
        files[member] = (json.dumps(parent, indent=2) + "\n").encode()
    allowed_prefixes = ("package/node_modules/glob/", "package/node_modules/path-scurry/")
    parents = set(GLOB_15_PARENT_EDGES)
    changed = sorted(name for name in files
                     if files[name] != original.get(name) or modes[name] != original_modes.get(name))
    removed = sorted(set(original) - set(files))
    if (any(not name.startswith(allowed_prefixes) and name not in parents for name in changed)
            or any(not name.startswith(allowed_prefixes) for name in removed)):
        raise ValueError("NPM_OWN_CODE_CHANGE_REFUSED")
    if len(files) > 4096 or sum(map(len, files.values())) > 33554432:
        raise ValueError("CURRENT_NPM_PAYLOAD_BOUND")
    packed = pack(files, modes)
    provenance = json.loads(previous["PROVENANCE.json"])
    old_artifact = provenance["artifact"]
    provenance["artifact"] = {"file": artifact_name, "sha256": digest(packed), "sizeBytes": len(packed),
                              "integrity": "sha512-" + base64.b64encode(hashlib.sha512(packed).digest()).decode()}
    current_rows = {
        "glob": {
            "name": "glob", "version": GLOB_15_VERSION, "kind": "official",
            "targetPrefix": "package/node_modules/glob/",
            "archive": {"sha256": GLOB_15_SHA256, "sizeBytes": len(glob_15_raw)},
            "integrity": GLOB_15_INTEGRITY,
            "url": "https://registry.npmjs.org/glob/-/glob-" + GLOB_15_VERSION + ".tgz",
        },
        "path-scurry": {
            "name": "path-scurry", "version": PATH_SCURRY_4_VERSION, "kind": "official",
            "targetPrefix": "package/node_modules/path-scurry/",
            "archive": {"sha256": PATH_SCURRY_4_SHA256, "sizeBytes": len(path_scurry_4_raw)},
            "integrity": PATH_SCURRY_4_INTEGRITY,
            "url": "https://registry.npmjs.org/path-scurry/-/path-scurry-" + PATH_SCURRY_4_VERSION + ".tgz",
        },
    }
    replaced_rows = [row for row in provenance["upstreamInputs"] if row.get("name") in current_rows]
    if sorted(row["name"] for row in replaced_rows) != sorted(current_rows):
        raise ValueError("EXACT_CURRENT_UPSTREAM_INPUTS_REQUIRED")
    provenance["upstreamInputs"] = [
        current_rows[row["name"]] if row.get("name") in current_rows else row
        for row in provenance["upstreamInputs"]
    ]
    provenance["dependencySecurityLayer20261231"] = {
        "previousArtifact": old_artifact,
        "previousLayerReproducer": "build_npm_tar823_minimatch11031",
        "npmOwnCodeChanged": False,
        "dependentCodeChanged": False,
        "changedMembers": changed, "removedMembers": removed, "manifestEdits": edits,
        "memberCount": len(files),
        "replaced": [
            {"name": "glob", "from": GLOB_CASEOPS4_VERSION, "to": GLOB_15_VERSION},
            {"name": "path-scurry", "from": "3.0.0", "to": PATH_SCURRY_4_VERSION},
        ],
        "advisoriesResolved": list(GLOB_15_ADVISORIES),
        "replacedUpstreamInputs": replaced_rows,
        "acceptance": "Fresh actual CLI health, audit, install-equivalence and native gates required.",
    }
    provenance["manifestEdits"].extend(edits)
    catalogue = {"kind": "exact-npm-rebundle-member-catalogue", "artifactSha256": digest(packed),
                 "members": [{"path": name, "sha256": digest(body), "sizeBytes": len(body), "mode": modes[name]}
                             for name, body in sorted(files.items())]}
    result = dict(previous)
    result.update({
        artifact_name: packed,
        "PROVENANCE.json": (json.dumps(provenance, indent=2) + "\n").encode(),
        "MEMBERS.json": (json.dumps(catalogue, indent=2) + "\n").encode(),
        "upstream/glob-" + GLOB_15_VERSION + ".tgz": glob_15_raw,
        "upstream/path-scurry-" + PATH_SCURRY_4_VERSION + ".tgz": path_scurry_4_raw,
    })
    result["README.md"] += (
        b"\nDecember31 successor: official glob 15.0.20 (resolving GHSA-c2rc-mfgr-7g6v,\n"
        b"GHSA-hp5p-9wvv-f553, GHSA-ph72-6qx5-m2gq, GHSA-w4g8-mp59-hhc3) and official\n"
        b"path-scurry 4.1.8 replace private glob 14.0.6-caseops.4 and path-scurry 3.0.0.\n"
        b"Only four parent glob ranges change; npm's and its dependents' JavaScript remain unchanged.\n")
    return result



def verify_output(root, expected, deadline):
    expected_entries = {"."} | set(expected)
    for name in expected:
        expected_entries.update(parent.as_posix() for parent in Path(name).parents if parent != Path("."))

    def check():
        if time.monotonic() >= deadline:
            raise ValueError("OUTPUT_VERIFICATION_DEADLINE")

    def snapshot():
        pending, rows, payloads, charged = [root], {}, {}, 0
        while pending:
            check()
            path = pending.pop()
            charged += 1
            if charged > 128 or path.resolve() != path:
                raise ValueError("BOUNDED_PHYSICAL_OUTPUT_REQUIRED")
            named = path.lstat()
            if stat.S_ISLNK(named.st_mode):
                raise ValueError("OUTPUT_LINK_REFUSED")
            relative = path.relative_to(root).as_posix()
            if stat.S_ISDIR(named.st_mode):
                if relative not in expected_entries:
                    raise ValueError("EXACT_OUTPUT_DIRECTORY_REQUIRED")
                children = []
                with os.scandir(path) as stream:
                    for item in stream:
                        check()
                        if len(children) >= 128:
                            raise ValueError("OUTPUT_ENTRY_BOUND")
                        children.append(item.name)
                rows[relative] = (metadata(named), tuple(sorted(children)))
                pending.extend(path / name for name in sorted(children))
            else:
                if relative not in expected or not stat.S_ISREG(named.st_mode):
                    raise ValueError("EXACT_OUTPUT_FILE_REQUIRED")
                with path.open("rb") as source:
                    descriptor = os.fstat(source.fileno())
                    if identity(descriptor) != identity(named):
                        raise ValueError("OUTPUT_IDENTITY_CHANGED")
                    raw = source.read(len(expected[relative]) + 1)
                    after, final = os.fstat(source.fileno()), path.lstat()
                    if (raw != expected[relative] or metadata(descriptor) != metadata(after)
                            or metadata(named) != metadata(final) or identity(after) != identity(final)):
                        raise ValueError("OUTPUT_BYTES_CHANGED")
                rows[relative], payloads[relative] = metadata(named), raw
            if metadata(path.lstat()) != metadata(named):
                raise ValueError("OUTPUT_PATH_CHANGED")
        if payloads != expected or set(rows) != expected_entries:
            raise ValueError("COMPLETE_GENERATED_OUTPUT_REQUIRED")
        check()
        return rows

    before, after = snapshot(), snapshot()
    if before != after:
        raise ValueError("OUTPUT_RECONCILIATION_CHANGED")
    for relative, row in after.items():
        check()
        path = root if relative == "." else root / relative
        value = path.lstat()
        expected_metadata = row[0] if stat.S_ISDIR(value.st_mode) else row
        if metadata(value) != expected_metadata or path.resolve() != path:
            raise ValueError("FINAL_OUTPUT_CHANGED")
        if stat.S_ISDIR(value.st_mode):
            children = []
            with os.scandir(path) as stream:
                for child in stream:
                    check()
                    if len(children) >= 128:
                        raise ValueError("OUTPUT_ENTRY_BOUND")
                    children.append(child.name)
            if tuple(sorted(children)) != row[1] or metadata(path.lstat()) != metadata(value):
                raise ValueError("FINAL_OUTPUT_CHILDREN_CHANGED")
    check()
    return {"observations": 2, "files": len(expected), "rootPresent": "." in after}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--upstream-tarball", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--npm-baseline", type=Path)
    parser.add_argument("--npm-provenance", type=Path)
    parser.add_argument("--arborist-tarball", type=Path)
    parser.add_argument("--glob-tarball", type=Path)
    parser.add_argument("--minimatch-tarball", type=Path)
    parser.add_argument("--nonrecursive-tarball", type=Path)
    parser.add_argument("--brace-tarball", type=Path)
    parser.add_argument("--tar-tarball", type=Path)
    parser.add_argument("--tar-compat", type=Path)
    parser.add_argument("--minimatch-fixed-tarball", type=Path)
    parser.add_argument("--glob-fixed-tarball", type=Path)
    parser.add_argument("--glob-fixed-provenance", type=Path)
    parser.add_argument("--semver-fixed-tarball", type=Path)
    parser.add_argument("--http-cache-semantics-fixed-tarball", type=Path)
    parser.add_argument("--postcss-selector-parser-fixed-tarball", type=Path)
    parser.add_argument("--tar-823-tarball", type=Path)
    parser.add_argument("--tar-823-compat", type=Path)
    parser.add_argument("--minimatch-11031-tarball", type=Path)
    parser.add_argument("--brace-516-tarball", type=Path)
    parser.add_argument("--nonrecursive-1114-tarball", type=Path)
    parser.add_argument("--glob-caseops4-tarball", type=Path)
    parser.add_argument("--glob-caseops4-provenance", type=Path)
    parser.add_argument("--glob-15-tarball", type=Path)
    parser.add_argument("--path-scurry-4-tarball", type=Path)
    args = parser.parse_args()
    npm_flags = (
        args.npm_provenance, args.arborist_tarball, args.glob_tarball, args.minimatch_tarball,
        args.nonrecursive_tarball, args.brace_tarball, args.tar_tarball, args.tar_compat,
        args.minimatch_fixed_tarball, args.glob_fixed_tarball, args.glob_fixed_provenance,
        args.semver_fixed_tarball, args.http_cache_semantics_fixed_tarball,
        args.postcss_selector_parser_fixed_tarball, args.tar_823_tarball, args.tar_823_compat,
        args.minimatch_11031_tarball, args.brace_516_tarball, args.nonrecursive_1114_tarball,
        args.glob_caseops4_tarball, args.glob_caseops4_provenance,
        args.glob_15_tarball, args.path_scurry_4_tarball,
    )
    if any((args.npm_baseline is None) != (flag is None) for flag in npm_flags):
        raise ValueError("COMPLETE_NPM_INPUT_DOMAIN_REQUIRED")
    if not args.output.is_absolute() or args.output.parent.resolve() != args.output.parent:
        raise ValueError("NEW_CANONICAL_OUTPUT_REQUIRED")
    files = build(read_input(args.upstream_tarball))
    artifact_name = "picomatch-" + VERSION + ".tgz"
    if args.npm_baseline is not None:
        files = build_npm(read_pinned(args.npm_baseline, NPM_BASE_SHA256, 8388608),
                          read_pinned(args.npm_provenance, NPM_BASE_PROVENANCE_SHA256, 65536), files,
                          read_pinned(args.arborist_tarball, ARBORIST_SHA256, 262144, ARBORIST_INTEGRITY),
                          read_pinned(args.glob_tarball, GLOB_SECURITY_SHA256, 2097152),
                          read_pinned(args.minimatch_tarball, MINIMATCH_SECURITY_SHA256, 1048576),
                          read_pinned(args.nonrecursive_tarball, NONRECURSIVE_SECURITY_SHA256, 1048576),
                          read_pinned(args.brace_tarball, BRACE_SECURITY_SHA256, 1048576))
        files = build_npm_tar8(files, read_pinned(args.tar_tarball, TAR_UPSTREAM_SHA256, 2097152, TAR_UPSTREAM_INTEGRITY),
                               read_pinned(args.tar_compat, TAR_COMPAT_SHA256, 65536))
        files = build_npm_minimatch(
            files, read_pinned(args.minimatch_fixed_tarball, MINIMATCH_FIXED_SHA256, 1048576, MINIMATCH_FIXED_INTEGRITY),
            read_pinned(args.glob_fixed_tarball, GLOB_FIXED_SHA256, 2097152),
            read_pinned(args.glob_fixed_provenance, GLOB_FIXED_PROVENANCE_SHA256, 65536))
        files = build_npm_semver(
            files, read_pinned(args.semver_fixed_tarball, SEMVER_FIXED_SHA256, 1048576, SEMVER_FIXED_INTEGRITY))
        files = build_npm_http_cache_semantics(
            files, read_pinned(args.http_cache_semantics_fixed_tarball, HTTP_CACHE_SEMANTICS_FIXED_SHA256, 1048576, HTTP_CACHE_SEMANTICS_FIXED_INTEGRITY))
        files = build_npm_promzard(files)
        files = build_npm_postcss_selector_parser(
            files, read_pinned(
                args.postcss_selector_parser_fixed_tarball,
                POSTCSS_SELECTOR_PARSER_FIXED_SHA256, 1048576, POSTCSS_SELECTOR_PARSER_FIXED_INTEGRITY))
        files = build_npm_tar823_minimatch11031(
            files,
            read_pinned(args.tar_823_tarball, TAR_823_UPSTREAM_SHA256, 2097152, TAR_823_UPSTREAM_INTEGRITY),
            read_pinned(args.tar_823_compat, TAR_823_COMPAT_SHA256, 65536),
            read_pinned(args.minimatch_11031_tarball, MINIMATCH_11031_SHA256, 1048576, MINIMATCH_11031_INTEGRITY),
            read_pinned(args.brace_516_tarball, BRACE_516_SHA256, 1048576, BRACE_516_INTEGRITY),
            read_pinned(args.nonrecursive_1114_tarball, NONRECURSIVE_1114_SHA256, 1048576, NONRECURSIVE_1114_INTEGRITY),
            read_pinned(args.glob_caseops4_tarball, GLOB_CASEOPS4_SHA256, 2097152),
            read_pinned(args.glob_caseops4_provenance, GLOB_CASEOPS4_PROVENANCE_SHA256, 65536),
        )
        files = build_npm_glob15(
            files,
            read_pinned(args.glob_15_tarball, GLOB_15_SHA256, 1048576, GLOB_15_INTEGRITY),
            read_pinned(args.path_scurry_4_tarball, PATH_SCURRY_4_SHA256, 1048576, PATH_SCURRY_4_INTEGRITY),
        )
        artifact_name = "npm-11.12.1-caseops-security.tgz"
    deadline = time.monotonic() + 5
    args.output.mkdir()
    for name, body in sorted(files.items()):
        if time.monotonic() >= deadline:
            raise ValueError("OUTPUT_VERIFICATION_DEADLINE")
        target = args.output / name
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.parent.resolve() != target.parent:
            raise ValueError("PHYSICAL_OUTPUT_PARENT_REQUIRED")
        with target.open("xb") as output:
            output.write(body)
    verification = verify_output(args.output, files, deadline)
    print(json.dumps({"reproduced": True, "files": len(files), "networkActions": 0,
                      "packageScriptsRun": 0, "outputVerification": verification,
                      "artifactSha256": digest(files[artifact_name])}))


if __name__ == "__main__":
    main()
