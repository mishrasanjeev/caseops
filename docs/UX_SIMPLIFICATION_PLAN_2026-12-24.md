<!-- Repository copy of the 2026-12-24 simplification plan (web and mobile), Option A decided by the product owner. -->

# CaseOps simplification: full plan for web and the mobile app

**Date:** 24 Dec 2026
**Based on:** the [UX simplification report](UX_SIMPLIFICATION_2026-12-24.md) and your **Option A** decision.
**Rules:** [caseops-design SKILL.md](../.codex/skills/caseops-design/SKILL.md), rule 8 (Option A).

> [!IMPORTANT]
> **What does not change:**
> - No API or data change.
> - No page is deleted: every old web address redirects to its new place.
> - Review notices beside AI legal output stay where they are.
> - The public website keeps its own look.
> - Permissions, ethical walls and audit stay exactly as they are.

---

## 1. Where we start (measured)

| | Web (`apps/web`) | Mobile app (`apps/mobile`) |
|---|---|---|
| Fonts in product UI | Geist, Newsreader (21 files), JetBrains Mono (94 files) | Geist, Newsreader (title, reading text, monogram), JetBrains Mono (`styles.mono` 84 uses, `fonts.mono*` 42 uses) |
| ALL-CAPS labels | `uppercase` in 99 files | `sectionLabel` is upper-case, 82 uses |
| Tiny text | 10–11px in 75 files | sizes like 12.5 and 13.5 in theme |
| Hard-coded colours | 601 raw palette uses in 72 files | hex values in theme only (good) |
| Side-stripe borders | 22 files | 3 alert styles (3.5px left stripe) |
| Brand colours | paper `#f9f8f4`, indigo `#1d3d95`, navy `#0f192c`, brass | **different**: cool `#F5F6FA`, indigo `#2E3B8E`, navy `#1B2344`, amber accent used both for hearings and for warnings |
| Navigation | 54 sidebar links in 4 groups; 19 matter tabs | 5 bottom tabs: Today, Matters, Calendar, **Work**, **Workspace** (a hub of 22 tiles in Title Case, with sales-style subtitles such as "25 legal agents") |
| Tests | 513 unit tests, 286 browser specs | 77 test files |

The web and the app also look like two different products: different background, different indigo, different navy. Part of this plan is giving both **one shared set of tokens**.

---

## 2. Target

| | Web | Mobile |
|---|---|---|
| Typeface | Geist only, with numbers that line up | Geist only, with numbers that line up |
| Sizes | 13 · 14 · 16 · 20 · 28 px, minimum 12 | 13 · 15 · 17 · 20 · 26, minimum 12 |
| Colour | paper, white, ink, navy sidebar, indigo for actions; red, amber, green for status; grey for done | same values |
| Navigation | Today, Matters, Calendar, Notices, Research, Documents, Clients, plus IP (if used) and Settings | Today, Matters, Calendar, **Tasks**, **More**. "More" is organised exactly like the web: Notices, Research, Documents, Clients, IP, Settings |
| Matter | 7 tabs: Overview, Hearings, Documents, Tasks, Billing, Insights, Activity | same 7 sections |
| Lists | rows first, one search box, one Filters button, no buttons on rows | two-line rows, one search box, filter sheet |

```mermaid
flowchart LR
  T["Shared tokens (one JSON file)"] --> W["Web: globals.css variables"]
  T --> M["Mobile: theme.ts"]
  T --> G["Guard tests: same values on both"]
```

---

## 3. Workstreams

### WS0. Foundations: before anything is visible
1. **Shared token file.** Create one design token file (`packages/design-tokens/tokens.json`) holding colours, type sizes, radii and spacing. Generate the web CSS variables and mobile `theme.ts` from it, and add a test that fails if either drifts.
   - Fallback if a new package is too heavy for the mobile build: keep the two files hand-edited, plus a parity test that compares them.
2. **Guard tests that stop backsliding,** run in normal CI over product code:
   - no `font-mono`, `font-display` or serif in product code;
   - no `uppercase`, `tracking-[…]` or `text-[10px]`/`text-[11px]`;
   - no raw palette utilities or hex values outside the token file;
   - no `border-l-2/3/4` side stripes;
   - the same checks on mobile for `fonts.mono`, `fonts.serif*`, `textTransform: "uppercase"` and `borderLeftWidth > 1`.

   Existing offenders are tracked in a shrinking allow-list that must reach zero by slice R2/R3.
3. **Baseline evidence.**
   - Before and after screenshots of the 18 audited pages at 1366×768 and 390×844, using the same capture script as the audit.
   - The five-task test with three new lawyers, before work starts (the NFT-028 script already exists).

### WS1. Web visual system (Option A)
- **`globals.css`:**
  - product `--font-serif` and `--font-mono` point to Geist;
  - add `tabular-nums` utilities;
  - a five-step type scale;
  - remove the brass accent tokens;
  - status tokens become exactly red, amber, green and grey;
  - a new grey disabled button token.
- **`layout.tsx`:** the product stops loading Newsreader and JetBrains Mono. Newsreader stays loaded for public pages only. JetBrains Mono is removed completely if no public page uses it, which needs checking.
- **Primitives first** (everything else inherits from them):
  - `PageHeader`: Geist title, no small-capital label, at most 3 buttons plus "⋯".
  - `Dialog` title, `Button` (disabled state with a reason slot), `Badge`, `StatusBadge`.
  - `DataTable`: sentence-case column headings in normal weight; phone rows become two lines.
  - `Tabs`, `Card`, `SectionHeader`.
- **Mechanical sweep with codemods,** reviewed by hand:

  | Change | Files |
  |---|---:|
  | Mono → Geist with tabular numbers | 94 |
  | Remove upper-case labels | 99 |
  | Tiny text → 12/13px | 75 |
  | Raw colours → tokens | 72 |
  | Side stripes → full borders, background tints or no indicator | 22 |
  | Serif titles → Geist | 21 |

- **Specific screens:**
  - Calendar legend: 8 colours → colour by urgency, with an icon per type.
  - Today overdue items: pink boxes → a red marker and red text.
  - Case tracking chips: amber chips → one plain line.
- **Font-pack rule from AGENTS.md:**
  - update `public/third-party-notices` and `notices.json`;
  - update `license-policy/reviewed-packages.json` and the JS licence coverage test;
  - update `package.json` and the lockfile;
  - update upload inventories, build fingerprints and every governance, PDF or public-notice consumer;
  - check that PDF export does not depend on the removed faces.

### WS2. Mobile visual system (Option A)
- **`theme.ts`:**
  - colours take the shared web values (warm paper, the web indigo and navy);
  - `accent` is dropped, and hearings use icons instead;
  - `warning`, `danger` and `success` match the web;
  - `sectionLabel` becomes sentence case at 13px semibold;
  - `mono` becomes Geist with `tabular-nums`;
  - `editorialTitle`, `readingBody` and `monogramText` become Geist (long judgment reading uses Geist 16/26);
  - the alert styles lose the left stripe and keep a full hairline border and tint.
- **Font files:**
  - remove the Newsreader and JetBrains Mono `.ttf` files;
  - update `brand-fonts.ts`, `font-notices.ts`, `PROVENANCE.json` and `OFL-LICENSES.txt`;
  - update the `native-modules.test.tsx` font assertions and `e2e/ios-files` expectations;
  - check the app-size change on a fresh APK.
- **Screens:** sweep the 26 screen files that use `sectionLabel`, `styles.mono` or the serif styles.
- **Wording:** make the Workspace hub titles sentence case ("Cause list", not "Cause List"), and remove the sales-style subtitles ("9-signal citator", "25 legal agents", "26 Indian precedents").

### WS3. Web navigation and structure
- **Catalog** (`docs/ip-implementation/PRODUCT_GUIDE_CATALOG.json` plus generated files, validated by `scripts/product_guide_catalog.py`). The new groups are 7 daily links, `ip` (one link, only when the IP module is enabled) and `settings` (one link).
- **Sidebar:** no nested menus. An avatar menu holds Notifications, User guide and Sign out. **Ask Workspace** becomes a top-bar button beside search.
- **Merges, each with redirects:**
  - Hearings and Cause list → Calendar views.
  - Statutes, Point-in-time, Courts and Litigation analytics → Research tabs.
  - Contracts, Vaults, Clause library, Drive and Shared spaces → a Documents hub with tabs.
  - Outside counsel → Clients.
  - Intake, Portfolio health, Case tracking and Import activity → Matters views.
  - Mailbox → Notices.
  - Workflows and the Admin pages → the Settings hub.
- **IP:** one link and one tab row (Overview, Trademarks, Patents, Deadlines, Renewals, Watch, Reports). The sidebar sub-links and the row of extra links go away. Page titles match the tabs.
- **Search and command bar:** still find every moved page by its old name and its new one.

### WS4. Mobile navigation and structure
- **Bottom tabs:** Today, Matters, Calendar, **Tasks** (was "Work"), **More** (was "Workspace").
- **More** is grouped like the web: Notices, Research, Documents, Clients, IP and Settings. Account and help move to the profile.
- **Matter screen:** the same 7 sections as the web.
- **Deep links and saved routes** (`source-navigation`, `tab-selection`, `cursor-history`) keep working through a route-key mapping. Old keys open their new place.

### WS5. Web page simplification
| Page | Changes |
|---|---|
| **Matters** | one "New matter" button plus "⋯"; one search box; Filters button with chips that applies at once; **no status dropdown or Dispose button on rows** (bulk bar and matter menu instead); "—" instead of "Add court details" |
| **New matter** | one Client box (find or create); one Court box (type "Delhi HC"); 5 visible fields; required fields marked; reason shown beside Create; no "Loading forum catalog" notice. Bulk import keeps accepting every field |
| **Today / Home** | one landing page (decision pending), counts then lists, recently opened at the side, a "Finish setup" checklist that disappears when done |
| **Notices** | Received / Sent tabs with counts; one search box; Filters; list first; page numbers |
| **Research** | one search box with an "answer / authorities" switch; recognises citations, "X v. Y" and sections; filters beside results |
| **Calendar** | Agenda / Week / Month; one date control; "Show: All / Hearings / Deadlines / Tasks"; legend folded in |
| **Case tracking** (in Matters) | one plain status line per case; provider health and cost go to Settings |
| **Drafting** (in Documents) | "New draft" → matter → template; the list shows drafts, not matters |
| **Matter** | 7 tabs; Insights merges the 5 AI views; Activity merges timeline, communications, notices and audit; Research and Statutes become Overview actions |
| **All pages** | titles match links; no small-capital labels; description only where it helps |

### WS6. Mobile screen simplification
- **Today:** counts as one sideways-scrolling strip, then hearings, then deadlines.
- **Matters:** two-line rows, one search box, a filter sheet.
- **Matter:** 7 sections, matching the web.
- **Research:** one box, with the same detection rules as the web.
- **Calendar:** Agenda by default.
- **Case tracking:** plain status line.
- **Hub tiles:** one line each, with no sales-style subtitles.

### WS7. Wording, documentation and help
- **One shared word list** for web and mobile (page names, statuses, empty states, disabled reasons), with a test that both apps use it.
- **PRD:** `docs/PRD_CODEX_2026-04-23.md` journeys updated in the same pull request as each change (R4 rule).
- **Help:** the in-app User guide (`GuideContent.tsx`) and the public guide get new names and screenshots.
- **Learnings:** each slice adds its lessons to `AGENTS.md`.

### WS8. Tests that must change with each slice
- **Unit:** `Sidebar.test.tsx`, `MatterCockpitNav.test.tsx`, `visual-system.test.ts(x)`, `design-tokens.test.ts`, `public-look.test.ts`, the third-party-notices test, the icon-only-control and table-row-reach audits, and every page test that asserts a title. About 45 files mention the old page titles.
- **Browser specs:**
  - `tests/e2e/support/sidebar.ts`, `mobile-responsive`, `ux-rework-2026-12-05-navigation`, `app-spine` and `uday-2026-11-29-guide`;
  - the matter specs (`nova-2026-11-27-matter` and others);
  - the **production-only** `ram-2026-08-16-prod.spec.ts` and the other prod specs in `prod-verify.yml`.
- **Mobile:** `core-screens`, `deep-screens`, `parity-screens`, `wave5-virtualization-ipad`, `native-modules`, plus the Android and iOS e2e scripts.
- **Rule:** never weaken a viewport or accessibility check to get a pass. Run with `--retries=0`.

---

## 4. Release slices (each one ships alone)

| # | Slice | Web | Mobile | Effort | Risk |
|---|---|---|---|---|---|
| **R1** | Shared tokens, guard tests and baseline screenshots | ✔ | ✔ | 2–3 days | Low |
| **R2** | Option A on web: Geist only, type scale, colours, no capitals, quiet alerts, disabled reason | ✔ | | 4–5 days | Medium (wide visual diff, font notices) |
| **R3** | Option A on mobile: theme, fonts removed, capitals, alerts, sentence-case hub | | ✔ | 3–4 days | Medium (APK and font assets) |
| **R4** | Titles match links, page header pattern, system-word cleanup (Case tracking and others) | ✔ | ✔ | 3 days | Low to medium (title assertions) |
| **R5** | Navigation: 7 links, IP and Settings, avatar menu, Ask in top bar, redirects; mobile Tasks and More regroup | ✔ | ✔ | 1–1.5 weeks | **High** (every navigation spec, production specs) |
| **R6** | Matters list and New matter | ✔ | ✔ | 1 week | High (shared with bulk import; per-row actions) |
| **R7** | Notices, Calendar, Case tracking | ✔ | ✔ | 1 week | Medium |
| **R8** | Research search box and New draft flow | ✔ | ✔ | 1 week | Medium (results must not change) |
| **R9** | Matter: 7 tabs with Insights and Activity | ✔ | ✔ | 1 week | Medium to high |
| **R10** | Today merge, phone polish, guide and screenshots, five-task test again | ✔ | ✔ | 4–5 days | Low |

**Total: about 7–9 weeks for one engineer,** less if web and mobile slices run in parallel.

**Every slice:**
1. Branch, then the full lint and type checks, then the affected unit and audit tests.
2. Local Docker build and Playwright runs of every changed journey at desktop and phone widths, including production-only specs replayed locally.
3. Pull request with complete green CI.
4. Merge and deploy to production through `deploy-prod.yml`.
5. Live Playwright as `test-legal` at both widths, plus `prod-verify.yml`.
6. For mobile: a fresh APK to the Play **internal testing** track, then smoke-tested.
7. Before and after screenshots attached to the pull request.

---

## 5. Decisions still needed

1. **Approve the 7-link structure,** including the Documents hub and Clients absorbing Outside counsel. This blocks R5.
2. **Merge Home into Today.** This reverses the December decision. Blocks R10.
3. **Remove the status dropdown and Dispose button from Matters rows.** Testers asked for them earlier; they would move to bulk actions and the matter menu. Blocks R6.
4. **Make the mobile colours match the web** (warm paper, web indigo and navy). Recommended: yes.
5. **Long judgment reading in Geist,** both web and mobile, as Option A implies. Recommended: yes, at a larger size.
6. **Release pace:** deploy each slice to production as it lands (recommended), or batch them. For mobile: internal track only, or also production rollout.

> [!TIP]
> R1–R4 need none of these decisions. If you approve, I'll start R1 now and keep going through R4 while you decide on items 1–6.
