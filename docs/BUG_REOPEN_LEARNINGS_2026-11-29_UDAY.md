# Uday workbook 2026-11-29: findings and why CaseOps bugs keep reopening

Workbook: `Uday  BugList caseOps.xlsx` (5 rows, reported 28-29 Nov 2026 on
caseops.ai by the uday-legal and nova-legal testers). Branch
`fix/uday-bugs-20261129`. PRD owners: J03/M02 for the Matter portfolio and
intake queue (US-004/005; LW-007, LW-012, LW-013, US-LW-006, US-LW-007,
FT-LW-007, FT-LW-008; intake BG-025), J01/M14 for workspace navigation and
the product guide (section 9.2, IPLF-061), and J19/M21 for public discovery
(US-063, FT-094..096).

## Row classification

| Row | Report | Class | Layer that misbehaved |
| --- | --- | --- | --- |
| 1 | Sidebar "User guide" leaves the workspace for public /guide | Valid bug | Product-guide catalog: the command href was `/guide`; no in-app route existed |
| 2 | Promote to Matter shown for a Rejected intake | Valid bug | Web only: the row checked "no linked matter" and ignored status; the server already refused rejected and completed requests with 409 |
| 3 | Matters Tag filter shows no options | Valid bug (missing feature) | Web: no screen could create a tag or attach one to a matter. The filter read an always-empty list |
| 4 | No way to add or update a claim | Valid bug (missing feature) | Web: no form had a claim input, although the API had stored, filtered and audited claims since May |
| 5 | Location and High Court search visibility | Valid enhancement | Public site: no page served High Court / city intent; the existing policy correctly forbade thin city-swap pages |

## What was wrong, brutally

1. **We marked features implemented when users could not use them.** The
   PRD rows LW-007, LW-012 and LW-013 said "Implemented in LW-S1" on
   2026-05-05. What existed was the API, the list column and the filter. No
   form created a tag, attached one, or entered a claim. For six months every
   tenant's Tag dropdown was empty and every Claim cell was a dash. Rows 3
   and 4 are one defect: a slice shipped without its write path.
2. **Our tests could not see it.** Every tag and claim test seeded data
   through the API and then asserted the read path. The only browser checks
   were "the Tag filter exists" and "is within the viewport". A test that
   creates the state the user cannot create proves nothing about the user.
3. **The same shape exists elsewhere.** A static sweep of all 567 mutating
   route/method pairs found about 70 user-facing routes with no web or mobile
   caller and several fields that screens display but no form writes: client
   PAN/GSTIN, contract value/status, the responsible lawyer the IP portfolio
   reports, the contract tenant-playbook dropdown (always empty), tag rename
   and delete. Nov 27's client-to-matter links were the same pattern. We had
   fixed each instance as a single row, never the mechanism.
4. **The UI re-derived part of a server rule.** Row 2: the server refused
   promotion for linked, completed and rejected requests; the screen checked
   only "linked". The picker/validator learning of 2026-08-14 already said a
   control must never offer what the validator refuses. It was applied to
   dropdowns, not to action buttons.
5. **A test froze the bug.** The production sidebar spec asserted that
   "User guide" pointed to `/guide`. It passed every release because it pinned
   the current value, not the user's contract ("stay in the workspace").
6. **Validation that 500s.** While fixing row 3 the new list filter's
   validation raised inside a FastAPI `Depends()` model and returned a 500.
   The test caught it; a happy-path test would not have.

7. **Our own first fix was shallow too, until an independent review.** A
   reviewer who saw only the reports and the diff found nine problems: tags
   still unusable by non-admin members, a renamed tag silently emptying the
   filter, a misleading error after create-then-attach, a missing Kolhapur
   bench, a "former member" label on a network error, an unaudited PAN change,
   a contract value capped at Rs 2.15 crore by a 32-bit column, and a ratchet
   that would have passed on the old code. All were fixed except the contract
   column width (needs a migration; values above the cap now get a clear 422;
   since fixed in code by migration `20261129_0001`, awaiting release)
   and a responsible-lawyer picker that still lists members the server will
   refuse (the server refusal is tested).

## Why cases reopen (pattern across workbooks)

The dated learning documents since April record the same causes repeatedly:

- **Proxy proof instead of the reported journey**: mocked wrappers, one
  viewport, an API call, an identical fixture, or the newest dirty source
  instead of the serving release (2026-04-26, 2026-07-29, 2026-11-25).
- **The fix lands on one writer or one screen**: bulk/import, update,
  read-path and other screens keep the old behaviour (2026-08-14 two-path
  parity, 2026-11-27 six rules enforced in one place).
- **Fixtures that route around the defect**: API seeding (this workbook),
  shaped fixtures that avoid a guard, retained production rows that satisfy a
  stale assertion.
- **Closing rows instead of mechanisms**: no sweep for the same shape and no
  automated ratchet, so the next tester finds the sibling.

## What changed permanently

- `scripts/api_ui_caller_inventory.py --check` and
  `apps/api/tests/test_api_ui_caller_inventory.py`: any new mutating route
  without a web/mobile caller fails CI unless
  `docs/quality/API_ROUTES_WITHOUT_UI_CALLER.json` carries a reviewed waiver
  (class, reason, ledger item). Waivers for routes that gain a caller must be
  deleted, so the list only shrinks.
- Intake records publish `promotable` from the same function the promote
  endpoint enforces; the queue shows Promote exactly when it would succeed.
- Five permanent learnings at the top of `AGENTS.md` "Permanent regression
  learnings".
- PRD rows LW-007, LW-012 and LW-013 corrected to Stale-doc with the date the
  UI actually landed.
- Regression coverage that fails on the old code: pytest
  `test_uday_2026_11_29.py` (5 of 6 fail on `3cd7da027`; the sixth pins the
  already-correct claim API), the page-level vitest cases (9 of 9 fail on
  `3cd7da027`), and the browser specs `tests/e2e/uday-2026-11-29-bugs.spec.ts`,
  `uday-2026-11-29-guide.spec.ts` and `uday-2026-11-29-api-only-fields.spec.ts`
  selected by both the local app config and the production config.

## Production verification

Released in batch #692, live as f43742e8e since 2026-12-01. prod-verify
46531760492 passed every suite; the uday-nov29 job ran desktop 8/8 and
mobile 3/3 as the test-legal tester, bound to the exact release (the same
11/11 first passed on 8a8f5932d, run 46432026007). Rows 1-4 are Properly
fixed on that representative account. Row 5 is Inconclusive: the pages are
live and verified, but visibility can only be measured in Search Console.
The responsible-lawyer picker now lists only members the save accepts
(`responsible-lawyer-candidates`) and shipped in the same release.

## Still open (tracked, not hidden)

The remaining user-facing API-only routes are listed with their class and
ledger item in `docs/quality/API_ROUTES_WITHOUT_UI_CALLER.json` and
`docs/STRICT_ENTERPRISE_GAP_TASKLIST.md` (EH-UI-PARITY-01). Also open:

- Bulk import and bulk update: claim amount, currency and notes are fixed in
  #705 (awaiting release); tag columns stay open pending a product decision.
- Contract value cap: Fixed in code, awaiting release (was Partially fixed).
  Migration `20261129_0001` widens `contracts.total_value_minor` from a 32-bit
  column (cap Rs 2,14,74,836.47) to BIGINT; the API and both contract screens
  accept up to 9,007,199,254,740,991 paise, the Matter claim bound. Production
  proof is the updated `uday-2026-11-29-api-only-fields.spec.ts` saving about
  Rs 5,000 crore after release.
- Whether a PAN/GSTIN change should reopen KYC verification is a product
  decision; the change is now audited with masked before/after values.
- The route ratchet is route-level: a field that a called route accepts but
  no form sends cannot be detected by it.
