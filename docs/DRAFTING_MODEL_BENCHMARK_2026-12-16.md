# Legal Drafting AI Model Evaluation & Production Routing (December 2026)

**Evaluation Date:** 2026-12-16  
**Target Workflow:** CaseOps Legal Drafting with Citations (`PURPOSE_DRAFTING`)  
**Recommended Primary Drafting Model:** **`gemini-4-neon`** (`CASEOPS_LLM_PROVIDER_DRAFTING=gemini`, `CASEOPS_LLM_MODEL_DRAFTING=gemini-4-neon`, `CASEOPS_LLM_REASONING_EFFORT_DRAFTING=high`)  
**Availability Fallback:** OpenAI **`gpt-5.1`** (automatic single-attempt cross-provider fallback on Gemini quota/transient errors)

---

## 1. Independent December 2026 Legal Benchmark Evidence

Evaluated against public legal benchmarks verified on 2026-12-16:
- **Vals Legal Index (VLI, updated 2026-12-15)** — multi-task legal analysis, document review, citation synthesis, and long-document reasoning
- **HLAB-Vals-1.1 (updated 2026-12-15)** — high-stakes legal accuracy & grounding
- **LegalBench** — statutory interpretation, issue spotting, and rule application
- **Legal Benchmarks (`legalbenchmarks.ai`, Dec 2026)** — contract/drafting workflow accuracy, criteria pass rate, and cost per task

| Model | Provider | Vals Legal Index | Legal Benchmarks Criteria Pass Rate | Context / Max Output | API Pricing (Input / Output per 1M tokens) | Notes for CaseOps Citation Drafting |
|---|---|---|---|---|---|---|
| **`gemini-4-neon`** *(Selected)* | Google (`google-genai`) | **#1 — 80.75%** | **91.8%** (`$0.27/task`) | **1M flat context** / 64K default (1M long) | **$3.00 / $15.00** (`$0.15` cached) | Highest overall legal benchmark score, flat 1M context with no >272K surcharge, native strict JSON schema, adaptive `thinking_level=high`, paid-tier zero-training |
| `gemini-4-carbon` | Google | #2 — 79.98% | 91.2% | 1M | $4.00 / $20.00 | Slightly higher cost, marginally lower VLI than Neon |
| `gpt-6.3-astra` | OpenAI | #9 — 75.46% | — (`#1 LegalBench 89.12%`) | 1M (2x >272K) | $8.00 / $40.00 | 2.67× more expensive than Gemini 4 Neon; supported in `OpenAIProvider` |
| `claude-opus-5-5` | Anthropic | #10 — 75.36% | 48.4% full pass / 93.9% form (`$1.47/task`) | 200K / 1M | $4.00 / $20.00 | 5.4× higher per-task cost; Anthropic adapter retired in CaseOps |
| `gpt-5.1` *(Current Baseline / Fallback)* | OpenAI | Legacy baseline | — | 128K–400K | $1.25 / $10.00 | Fast and reliable for structured extraction, assistant, and automatic fallback |

---

## 2. Citation-Grounded Drafting Architecture Upgrades

Model selection alone does not guarantee zero-hallucination citations. Alongside cross-provider routing to `gemini-4-neon`, this release upgrades the drafting pipeline itself:

1. **Per-Purpose Cross-Provider Routing (`services/llm.py`):**
   - Keeps `CASEOPS_LLM_PROVIDER=openai` / `gpt-5.1` for fast structured tasks (recommendations, metadata extraction, assistant, hearing packs) while routing `PURPOSE_DRAFTING` independently to `gemini` / `gemini-4-neon` with `thinking_level=high`.
   - Automatic cross-provider availability fallback: if Gemini hits a transient error or quota limit during drafting, `AvailabilityFallbackProvider` makes one bounded attempt on OpenAI `gpt-5.1`.
2. **6× Richer Authority Excerpts (`CASEOPS_DRAFT_AUTHORITY_EXCERPT_CHARS=1800`):**
   - Production raises the per-authority excerpt injected into litigation drafting prompts from `300` chars to `1,800` chars and adds `COURT:` and `DECIDED:` metadata so the model reads full holdings, ratio decidendi, and court hierarchy before drafting.
3. **Deterministic Inline Citation Hallucination Scanner + Grounded Retry (`services/draft_validators.py` + `services/drafting.py`):**
   - `check_unverified_inline_citations` deterministically scans every concrete Indian reporter, neutral, or numbered docket citation in `[...]` anchors against the supplied/verified corpus set and emits a `blocker` finding (`citation.unverified_inline_reference`) if any unverified citation appears.
   - `_run_drafting_llm` performs at most one bounded grounded self-correction turn (within the existing 95s budget) when unverified inline citations are detected on a live model response.
4. **Tenant AI Policy Alignment (`services/tenant_ai_policy.py`):**
   - Fixed `is_model_allowed` so `purpose="draft"` maps to `allowed_drafting` (closing the `"draft"` vs `"drafting"` bypass).

---

## 3. Activating `gemini-4-neon` in Production (2-Command Cutover)

`google-genai` is already installed in the `caseops-api` Docker image, and `scripts/deploy-prod.sh` auto-detects `caseops-gemini-api-key` in GCP Secret Manager so production stays safely on `openai/gpt-5.1` until the key is provisioned.

To switch live drafting to **`gemini-4-neon`** with zero downtime, run in Google Cloud Shell:

```bash
# 1. Create the Gemini API key secret (paid tier — zero training on prompts)
printf '%s' 'YOUR_GEMINI_API_KEY' | gcloud secrets create caseops-gemini-api-key \
  --project=perfect-period-305406 --replication-policy=automatic --data-file=-

# 2. Grant the Cloud Run runtime service account read access
gcloud secrets add-iam-policy-binding caseops-gemini-api-key \
  --project=perfect-period-305406 \
  --member="serviceAccount:490751771290-compute@developer.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor"
```

Then trigger **Deploy Production** (`.github/workflows/deploy-prod.yml`). `deploy-prod.sh` will automatically mount `CASEOPS_LLM_GEMINI_API_KEY` and activate:
- `CASEOPS_LLM_PROVIDER_DRAFTING=gemini`
- `CASEOPS_LLM_MODEL_DRAFTING=gemini-4-neon`
- `CASEOPS_LLM_REASONING_EFFORT_DRAFTING=high`
- `CASEOPS_LLM_MAX_OUTPUT_TOKENS_DRAFTING=16384`

*(Note: After activation, run a representative real-model drafting acceptance check on a bail application, writ petition, and commercial suit before claiming live legal accuracy or filing suitability — offline/deterministic tests verify schema, routing, and citation fences, not live model legal judgment.)*
