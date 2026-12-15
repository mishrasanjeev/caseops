# Brutal Root-Cause Analysis & Permanent Learnings — Uday & Aishwarya Bug Lists (2026-12-14)

**Source Workbooks**:
- `Uday  BugList caseOps (1).xlsx` (10 items: 4 new 2026-12-14 rows + 6 legacy 2026-12-02/03 rows pasted at rows 60–65)
- `Aishwarya bug list .xlsx` (12 items: `BUG-001`–`BUG-012`, all 2026-12-14)
- **Baseline audited**: `main` @ `4877d89d9` + live Cloud Run services/jobs (`caseops-api`, `caseops-ai-jobs`) and Cloud Logging on `perfect-period-305406` (`asia-south1`).

---

## Brutal Diagnosis: Where We Went Wrong

### 1. Shipping Retired AI Model Pins Behind a Mock-Only `prod-verify` Blindspot (`AISH-08` / `BUG-008`)
- **What actually happened**: OpenAI retired `gpt-5-mini` on December 11, 2026. Production `caseops-api`, `caseops-ai-jobs`, `scripts/deploy-prod.sh`, and `infra/cloudrun/scheduler-inventory.json` still pinned `CASEOPS_LLM_MODEL_RECOMMENDATIONS=gpt-5-mini`. Every real-tenant Intelligence Review (and Matter Recommendation, Litigation Strategy, and Contract Playbook Compare) hit live `HTTP/1.1 404 Not Found` from OpenAI (`2026-12-14T09:41:54Z`, `11:54:59Z`, `11:55:32Z`, `11:58:57Z`).
- **Why we missed it**:
  1. `OpenAIProvider._raise_call_error` discarded the HTTP 404 status, model name, and `error.code` (`model_not_found`) with `raise LLMProviderError(...) from None`, turning an actionable config failure into an opaque `provider_unavailable` string with zero diagnostic logging and zero fallback to `settings.llm_model`.
  2. `tests/e2e/iplf-063b-intelligent-review-2026-08-28-prod.spec.ts` runs as `caseops-ip-qa`, which is in `CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS` and always routes to `MockProvider`. Passing `prod-verify` gave false green confidence while real paying/QA tenants (`nova-legal`, `uday-legal`) were 100% broken.
  3. `intelligent_reviews.py` discarded `detail` when `state == "failed"` (`"abstention_reason": detail if state == "abstained" else None`) and `reviews/page.tsx` offered no Retry button.
- **Secondary trap caught before shipping**: `ai_money_budget.py::_price` fails closed unless `"{provider}:{model}"` exists in the production DB table `ai_provider_spend_months.pricing_json`. Switching to any unreconciled model string would immediately break live production with `AiMoneyBudgetError`; switching to already-reconciled, live-verified `gpt-5.1` avoids that trap completely.
- **Permanent Fix & Guard**:
  - Replace all `gpt-5-mini` pins with active, pricing-reconciled `gpt-5.1`.
  - Add `RETIRED_OPENAI_MODELS` CI guards in `test_deploy_prod_hardening.py` and `test_scheduler_inventory.py`.
  - Log content-free `model`, `status_code`, and `error_code` on every provider call failure; when a per-purpose override model returns 404 `model_not_found`, automatically fall back to reconciled `settings.llm_model` instead of bricking the feature.
  - Surface user-safe failure details and a **Retry review** action on `/app/research/reviews`.

### 2. Shipping a Nullable Language Filter Without Running the Backfill, Index, or Multilingual Retrieval Audit (`AISH-09` / `BUG-009`)
- **What actually happened**: Five compounding bugs guaranteed 0 search results for every non-English language across all 6 search modes (`keyword`, `contextual`, `exact_citation`, `party`, `court`, `act_section`):
  1. Migration `20261209_0001_authority_document_language.py` added `authority_documents.language NULL` with **no index** and left `backfill_authority_language.py --apply` as a manual runbook step that **never ran in production** (`WHERE language = 'hin'` matched 0 rows!).
  2. Even after backfill, `_pg_prefilter_document_hits` runs global HNSW (`ef_search=200`) across 5.3M mostly-English chunks and post-filters `d.language = :lang` -> returns `[]` -> `if not merged_ids: return []` hard short-circuits to 0!
  3. `rank_candidates` (`services/retrieval.py:153-154`) dropped every cross-lingual vector match (`if not exact_hits and not semantic_hits: continue`) **before** computing `vector_component`!
  4. Structured modes (`exact_citation`, `party`, `court`, `act_section`) and `_build_contextual_query_plan` ran English-only `ILIKE` with no Indic numeral normalization (`१३८` -> `138`) and no cross-script query translation, and `_contextual_coverage_notice` omitted `payload.language`.
  5. `is_low_quality_ocr_text` (`retrieval.py:22, 252-254`) rejected Indic Zero-Width Joiners (`\u200d` / `\u200c`, Unicode `Cf` — mandatory in Malayalam, Marathi, Hindi, Bengali, Kannada, Telugu, Urdu) and `[` `]` `"` as "dirty tokens", causing live `raw_candidates=50 returned=0 outcome=unreadable_filtered`!
- **Permanent Fix & Guard**:
  - Add partial B-tree index `ix_authority_documents_language` and run `backfill_authority_language --apply` in production (including script-detection fallback for untagged regional High Court judgments).
  - Add language-scoped vector retrieval fallback when global HNSW returns insufficient matches, and remove the premature `merged_ids == []` short-circuit for language-filtered searches.
  - Compute `vector_component` before the lexical gate in `rank_candidates` so high-confidence cross-lingual Voyage embeddings survive.
  - Normalize Indic numerals to ASCII digits, bridge cross-script queries (cached Google Translate / legal-term glossary fallback) across all 6 modes, preserve language-aware `coverage_notice` in `contextual` mode, and allow `\u200c`/`\u200d`/`\u0970`/`[`/`]`/`"` in Indic readability checks.

### 3. Fixing Only Default Display Formatting Instead of Global Date Standardization (`AISH-02` / `BUG-002`)
- **What actually happened**: BUG-044 updated `formatLegalDate()` defaults but never touched **147 native `<input type="date">` / `<input type="datetime-local">` controls** (which Chromium renders as `MM-DD-YYYY` under `en-US` OS locale regardless of `<html lang>`), left **83 direct `toLocaleDateString`/`toLocaleString`/`Intl.DateTimeFormat` date sites**, **8 `{ month: "short" }` overrides**, `formatTimestamp()`, **~35 raw ISO `YYYY-MM-DD` JSX/export sites**, and **9 backend export/notification services** outputting inconsistent formats.
- **Permanent Fix & Guard**:
  - Enforce `DD-MM-YYYY` at the single shared `<Input>` choke point via `<DateInput>` / `<DateTimeInput>` (visible `DD-MM-YYYY` / `DD-MM-YYYY HH:MM` with accessible calendar popover, dual-format `DD-MM-YYYY` + `YYYY-MM-DD` parser preserving canonical ISO external values and existing E2E `.fill("2026-...")` compatibility).
  - Migrate all 6 `react-hook-form` `register()` date files to `<Controller>` and replace the single raw `<input type="date">`.
  - Standardize `formatTimestamp()`, remove all `{ month: "short" }` overrides, sweep every remaining web display & backend export date site, and enforce a permanent CI static audit (`apps/web/lib/date-format-audit.test.ts`).

### 4. Allowlist-Only "Spot Fixes" Instead of Default-Deny Coverage (`UDAY-03`/`AISH-12`, `UDAY-04`, `AISH-04`)
- **Drafting templates (`UDAY-03` & `AISH-12`)**: We validated ~12 Affidavit-style roles and returned `None` (no validation!) for the remaining **256 of 363 string/text fields (70.5%)** and **11 of 12 number fields** across the 46 templates — so Uday's exact `civil_suit` fields (`facts_brief`, `relief_sought`, `suit_valuation_inr`) accepted `@@@###`, `123456`, and `-500`, while `"   "` bypassed every required text field! Meanwhile `transfer_petition.case_number_in_transferor_court` was misrouted into `ctx.court_name` by token-order precedence.
- **New Workspace (`UDAY-04`)**: Frontend password symbol regex `[^A-Za-z0-9]` accepted spaces while backend `password_policy.py` rejected spaces and required ASCII punctuation — letting `"StrongPass123 "` pass Step 1 OTP and fail after verification at Step 2! Meanwhile Step 2 `TrialStartRequest` and `BootstrapCompanyRequest` lacked the Step 1 name/strict-slug validators.
- **Automated overdue task reassignment (`AISH-04`)**: Reassigned to **creator** instead of **Admin** (hiding the defect in tests where Owner created the task!), skipped employee-created and source-backed tasks, and only ran lazily on ONE endpoint (`GET .../tasks/managed`) with zero scheduled background execution!
- **Permanent Fix & Guard**:
  - Default-deny semantic classification across 100% of drafting template fields (with exact numeric bounds from `*Facts` and whitespace-only rejection), verified by a parametrized test over all 46 templates.
  - Exact frontend/backend validator parity across Step 1 + Step 2 workspace registration and sibling org/user schemas.
  - Reassign overdue incomplete tasks to an active Admin/Owner (never completed tasks), run via both the 5-minute scheduled worker (`send_hearing_reminders.py`) and task-read endpoints (`list_managed_matter_tasks` + `list_matter_tasks`), and eliminate `matter.company` lazy loads (`raiseload`-safe).

### 5. Proxy Queries, Swallowed `AttributeError`s, and UX Leaks (`AISH-01`, `UDAY-01`, `AISH-05`, `AISH-06`, `AISH-07`, `UDAY-10`)
- **`AISH-01`**: `"Recently opened"` literally sorted by `Matter.created_at.desc()`. Opening or editing an older matter could never move it into the top 5. Fixed with a dedicated per-membership `user_matter_recent_views` table (avoiding `Matter.updated_at` optimistic-concurrency side effects) and `POST /api/matters/{id}/recent-view`.
- **`UDAY-01`**: Mailbox attachments rendered as non-clickable `<span>`s with no download/preview endpoint, AND `gmail_sync.py:1812` had a live `AttributeError` (`c.provider_attachment_id` instead of `c.provider_attachment_ref_hash`) silently swallowed by `except Exception`! Sibling Matter Communications attachment chip was also non-clickable.
- **`AISH-05`**: Completed Hearings card still rendered `Edit`, and `PATCH .../hearings/{id}/details` did not enforce closed-record immutability (`409 Conflict`).
- **`AISH-06`**: `TenantContractPlaybook` is intentionally company-wide (ADP-14), not a cross-contract data leak — but placing `Manage playbooks` solely inside a contract's Clauses tab, auto-selecting `playbooks[0]` without a workspace-scope banner, and ignoring the existing `contract_type_key` DB column misled users. Fixed with explicit workspace-scope copy, link to the contract-specific Playbook tab, and optional `contract_type_key` scoping.
- **`AISH-07`**: Exposed raw internal UUIDs (`Run {data.run_id}` and sibling `Snapshot {signal.aggregate_snapshot_id}`) in end-user Predictive Intelligence UI.
- **`UDAY-10`**: Already implemented in Dec 3–4, but adding `outside_counsel_task_reference_docs` and `outside_counsel_task_files` to `CITING_FOREIGN_KEYS` without adding queries in `_dependencies()` omitted Outside Counsel warnings from the deletion preview and left a raw `matter_attachment_id` on removed files.

### 6. Unbounded CPU Cross-Encoder Reranking & Uncached Analytics (`AISH-10` / `BUG-010`)
- **What actually happened**: Measured live prod latencies reached **10.7–25.6s** on `/api/authorities/search` (exceeding the 20s web AbortController timeout!), **41–106.5s + 120s 504** on drafting/court-profile switching, **52–57s + cold start** on Research Answers, **11.6s** on recommendations retrieval, and **6.3–10.5s** on Court Profiles.
- **Root causes**: Feeding 150–180 candidates (1,500 chars each) into a 2-vCPU cross-encoder to render 10 cards; zero embedding/search pagination caching; running 3–9 sequential reranked searches PLUS a 2nd full rerank during drafting; re-running full corpus search on court-profile switch; and uncached `COUNT(*)` + 500-row regex passes on every court profile view.
- **Permanent Fix & Guard**: Tightly bound CPU cross-encoder candidate & character budgets, add bounded TTL+LRU caches for read-only global query embeddings, search pagination, and global court analytics (keeping tenant counts live), batch-embed multi-query fan-outs with single-pass reranking, reuse `source_manifest_json` on court-profile switch, bound intelligent review source prompt budgets cleanly, and surface granular live stage progress in Research/Review UIs.

### 7. Post-Deploy `prod-verify.yml` Reconciliation (`486f7f9c`, Run `49403396133`)
- **What broke on first prod deploy**: Even though PR `#796` passed 100% of PR CI (`8/8` API shards, `16/16` Postgres shards, `4/4` Playwright shards), `prod-verify.yml` caught 1 real UI edge case and 4 production-only test reconciliations:
  1. `reviewProgressLabel` in `apps/web/app/app/research/reviews/page.tsx` rendered inherited terminal `progress_message` strings (`"Abstained"`, `"Failed"`, `"Completed"`) when a review object transitioned or was stubbed as `"running"` (`iplf-063b-intelligent-review-2026-08-28-prod.spec.ts`). Fixed to ignore terminal status strings while `state` is `"queued"` or `"running"`, with a Vitest regression test.
  2. Strict read-only production route guards (`ram-2026-10-22-drafting.prod.spec.ts`, `draft_pdf_production_policy_20261111.ts`) aborted the new `POST /api/matters/{id}/recent-view` navigation telemetry fired by `MatterCockpitLayout` as a prohibited write. Fixed to intercept exact-target `/recent-view` telemetry in-browser with `204` so read-only prod suites remain zero-write without false mutation flags.
  3. `ram-2026-08-16-prod.spec.ts` `acknowledgementLabel` still asserted legacy `en-IN` `20 Aug 2026` instead of global `DD-MM-YYYY` (`20-08-2026`).
  4. `ram-2026-10-31-invoice-pdf.spec.ts` `STATUS_DOCUMENT` lacked `paid`/`partially_paid`/`overdue` when a human tester marked a reported `test-legal` invoice `paid`, and `ram-2026-12-02-cause-list.spec.ts` raced with the initial auto-preview on `Apply to this list` by not filtering `postDataJSON().overrides`.
- **Permanent Lesson**: Whenever adding layout-level navigation telemetry (`POST /recent-view`), audit ALL `blockedbyclient` read-only production specs; whenever adding a new DTO field (`progress_message`), ensure active-state renderers guard against stale terminal strings!

### 8. Post-Deploy Multi-Variant Regional Vector TOAST Amplification (`c74dc899a`)
- **What broke on live prod**: After deploying the `lang_docs` CTE and backfilling `87,850` regional judgments, Hindi keyword search (`"चेक बाउंस जमानत"`) returned `8/8` genuine Hindi results on live prod, **but took `21.5s–28.2s`** — exceeding the browser's hardcoded `20s` `AbortController` timeout (`apps/web/lib/api/endpoints-research.ts:1387`) and tripping `bugs8` live Playwright Test 5 (`15s` wait).
- **Root cause**: `search_authority_catalog` looped `for query_vector in query_vectors:` (3–4 expanded variants for Indic keyword queries) and executed the regional `lang_docs` CTE (`LIMIT 1500` documents joined to **all** chunks per document) on **every** variant — triggering `~45,000–60,000` random PostgreSQL TOAST vector blob reads per search!
- **Permanent Fix & Guard**:
  1. Run the regional `lang_docs` fallback CTE **at most once** per search (`allow_language_fallback=(query_index == 0)`).
  2. Cap `lang_docs` to `350` recent language-matched documents and filter `chunks.c.chunk_index < 3` so PostgreSQL uses the existing composite unique B-tree index `uq_authority_document_chunk_index (authority_document_id, chunk_index)` (`<= 1,050` indexed chunk reads instead of `~60,000` TOAST reads).
  3. Raise browser `searchAuthorities` `AbortController` headroom from `20s` to `35s` so cold disk reads never abort a healthy response.

---

## Permanent Engineering Checklist (Enforced Going Forward)
1. **Model lifecycle & budget reconciliation**: Ban retired OpenAI model IDs in CI deploy/scheduler tests, verify `ai_provider_spend_months` pricing reconciliation before changing any prod model, log structured content-free status/error codes on provider failures, and fall back to reconciled `settings.llm_model` on 404 purpose-override errors.
2. **Backfill-complete migrations**: Never ship a UI filter over a nullable backfilled column without an index, executed prod backfill, HNSW post-filter fallback, cross-lingual vector survival, and Indic ZWJ/ZWNJ readability support.
3. **Global date choke point + static audit**: All UI date inputs go through `<DateInput>`/`<DateTimeInput>` (`DD-MM-YYYY`), all display dates use `formatLegalDate`/`formatLegalDateTime`, and `date-format-audit.test.ts` fails CI on regressions.
4. **Default-deny template & form validation**: Every schema field in all 46 drafting templates gets a semantic or bounded-numeric role plus whitespace-only rejection; Step 1 and Step 2 registration endpoints share identical strict validators; JS and Python password policies match byte-for-byte.
5. **Automated background + read-time escalations**: Time-based workflow transitions (overdue task reassignment to Admin) run in both the scheduled worker and read paths, using `company_today(company)` (never `date.today()`).
6. **Honest naming & zero raw internal UUIDs**: Never back "Recently opened" with `created_at DESC`, never render raw internal run/snapshot UUIDs in user-facing UI, never render `Edit` on closed/completed hearings, and always query every `CITING_FOREIGN_KEYS` entry inside `matter_document_removal._dependencies()`.
7. **Bounded CPU reranking & zero double-reranks**: Keep CPU cross-encoder candidate counts `<= 30`, batch-embed multi-query searches, and cache read-only global embeddings and court profile analytics with bounded TTLs.
8. **Production-only test parity**: Every layout-level request, display date change, or new DTO progress field must be reconciled against `tests/e2e/*prod*.spec.ts` and `draft_pdf_production_policy_20261111.ts` before merge.
9. **Variant-loop DB scan guard**: Any fallback CTE or vector scan inside a multi-variant query loop must execute at most once on the primary vector and filter by an indexed chunk cap (`chunk_index < 3`) so cold TOAST reads stay bounded (`<= ~1,050` chunks) well beneath the browser abort timeout.
