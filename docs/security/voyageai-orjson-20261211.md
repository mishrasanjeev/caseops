# VoyageAI contextualized chunking dependency

The API lock and installed Linux dependency inventory selected orjson 3.11.8
through VoyageAI's LangChain and LangSmith dependencies. A fresh OSV audit
returned CVE-2026-111182, CVE-2026-111189 and CVE-2026-120506. The upstream
advisory ranges all include orjson 3.13.0, the highest published release at
the time of verification. The API imports VoyageAI for ordinary text embedding
and tokenization.

The original VoyageAI 0.3.7 wheel loads LangChain at import time even when the
caller uses only the text embeddings client. The CaseOps rebuild makes the
existing LangChain requirement available via the SDK's
`contextualized-chunking` extra and moves the import into that chunker. Custom
chunk functions, the HTTP transport, the embed client and the tokenizer retain
their original implementation. The API uses the base wheel without the extra.
The API lock removes the ten packages that were reachable only through that
dependency while declaring `httpx[zstd]==0.28.1` explicitly so `zstandard`
remains locked for eCourtsIndia CDN `Content-Encoding: zstd` responses. The
remaining external package versions and source pins match the baseline.

The rebuild requires the official VoyageAI 0.3.7 wheel at SHA-256
`909f6c033001e5a3b3caf970525bf3614a1bfef9003cf3c3b68207dfdb53e86d`.
The [rebuild script](../../apps/api/vendor/rebuild_voyageai.py) verifies its
complete wheel inventory and records every changed and retained member in the
[provenance manifest](../../apps/api/vendor/voyageai-0.3.7-1caseops1.json). The
wheel preserves the full upstream MIT license and original copyright notice.
Both the wheel and provenance manifest are copied into the API image before
the locked dependency install.

A LangSmith upgrade was evaluated separately. Its first resolution selected
affected HTTPX2 releases. The corrected Python lock audit passed. MeteorJSON's
published build script still selected yyjson source containing the affected
code. That finding ruled out the LangSmith upgrade for this release.
[yyjson maintainer advisory](https://github.com/ibireme/yyjson/security/advisories/GHSA-f4vc-345x-4mvm)

The replacement's whole Python lock plus baseline pip audit covered 153
identities with zero advisories. The macOS CPython 3.13.18 environment passed
the native dependency check and the audit of all 149 installed identities.
Offline tests cover the stock SDK embedding wire format, decoded vectors,
tokenization through the native tokenizer's local cache, the optional chunker,
provider spending guards and the API packaging inputs. Linux image inventory,
CI and deployed workflow acceptance remain pending.
