# CaseOps UX rework plan — 2026-12-04

Status: Phase 0 in progress. Rules, PRD entry, label inventory and page review
are in this branch; the baseline test with lawyers is not done. No application
code has changed. See section 8.
Successor to `docs/UX_REVIEW_2026-08-16.md`.

Goal: a lawyer who has never seen CaseOps can find a matter, add a hearing,
start a draft, log a notice and raise an invoice without help, on a laptop and
on a phone.

Basis: live walk of caseops.ai on 2026-12-04 (release 7414aad96), signed in to
the QA workspace, at 1440, 1024 and 375 px. Read-only.

Walked later the same day and recorded in Appendix A: sign-in, tablet width,
Contracts, Mailbox, Drive, Clients, Outside counsel, Billing. Still not
walked: client and counsel portals, first run in an empty workspace, and the
new-workspace sign-up.

---

## 1. Binding rules for this rework

These four rules override the current design guide for every change in this
plan. Phase 0 writes them into the guide so they are not a side agreement.
A change that breaks one of them is not done.

### R1. Dense data, sparse choices
Replaces "Dense by default" in `.impeccable.md`.

- Tables and records may stay dense. Choices may not.
- At most 9 links visible in the sidebar, 7 tabs on a record page, 5 required
  fields in a create form, 1 primary button per screen.
- Everything else is reachable in one more step: a "More" menu, a "More
  details" section, or search.
- No route is deleted. Every existing page stays reachable and linkable.

### R2. Plain language
Replaces the blanket ban on a "friendly" tone. Cute copy stays banned.

- Every label, status, empty state and error is written so a junior clerk
  understands it on first read.
- Never shown to a user: raw enum values (`matter_updated`, `high_court`,
  `delete_pending`), environment variable names, identifiers, or pipeline
  terms (chunks, embedded, ingested, Layer-2, cursor, server-authoritative).
- A status is a state ("Disposed"), an action is a verb ("Dispose"). They are
  never drawn the same way.
- An error says what happened and what to do next.

### R3. Say what works; state limits once
Replaces the per-card caveat habit on product and public pages.

- A page leads with what the user can do now.
- Unavailable, planned and provider-gated items appear in one place per
  surface: Admin > Setup inside the app, the Trust section on the public site.
- No "planned / disabled / pending provider approval" panels at the top of a
  working page.

Boundary of R3, kept on purpose: review-required notices on AI-generated legal
output (drafts, research answers, compliance items, recommendations) stay next
to that output. Those are legal-safety controls, not marketing caveats. R3
removes repetition; it does not remove a limit a user needs at the moment of
relying on something.

### R4. The PRD changes with the product
The "no random work" rule stands. This rework changes documented journeys, so
each phase updates `docs/PRD_CODEX_2026-04-23.md` in the same pull request.

### Build, not override
The guide already promises a keyboard-first command bar in the top bar. It
does not exist in the product. Phase 2 builds it.

---

## 2. Earlier decisions this plan reverses

Stated here so nobody discovers them mid-build.

| Earlier decision | Where | What this plan does |
|---|---|---|
| Every sidebar group starts expanded so no destination disappears | `Sidebar.tsx`, 24 Nov workbook row 3 | Sidebar shows 9 links. Every destination stays reachable through More, search and the command bar. The tester's complaint (could not find a page) is answered by search, and re-tested with that tester. |
| All navigation destinations preserved as sidebar links | `UX_REVIEW_2026-08-16.md` item 4 | Routes preserved; links grouped. |
| Temporary E-Case number on the create form | PRD J03, `RAM05-ECASE` | Kept on create, under "More details". Create, edit, bulk import and search still round-trip it. |
| Home and Today as two pages | catalog `overview` group | Today becomes the landing page. `/app` redirects to it. |

---

## 3. Constraints found in the code

- The sidebar is generated from `docs/ip-implementation/PRODUCT_GUIDE_CATALOG.json`
  (46 commands, 6 groups). `scripts/product_guide_catalog.py validate` is a
  required CI gate and rejects hand-maintained sidebars. Navigation changes are
  catalog changes, rendered into both generated JSON files.
- `MatterCockpitNav.tsx` holds the 17 matter tabs as a flat list.
- `Topbar.tsx` holds the authorities-only search.
- `NewMatterDialog.tsx` holds the 18-field create form. Bulk import is a
  second writer of the same record and must keep accepting everything the
  form accepts.
- Browser specs click sidebar labels by name, including production-only specs
  that never run in pull-request CI. Every renamed or moved label needs a
  search across `tests/e2e` before the change, not after.
- The Android app has its own navigation. It is out of scope, but shared
  status wording (R2) must match.

---

## 4. Phases

Each phase is one or more pull requests that can ship alone. Order is fixed.
A phase is closed only when its acceptance checks pass on the deployed build
at 1440, 768 and 375 px.

### Phase 0 — Rules, baseline, gaps
Journeys: all. Modules: all.

1. Rewrite `.impeccable.md` with R1–R3; add R1–R4 to the UX rules in the PRD
   skill and `CODEX.md`.
2. Add a PRD entry "December 4 — UX rework" listing journeys, modules, user
   stories and test IDs for Phases 1–6.
3. Walk the surfaces not yet seen (list at top) and append findings here.
4. Record a baseline: five tasks, three lawyers who have not used CaseOps,
   time and wrong clicks per task. Tasks: find a matter, add a hearing date,
   start a draft, log a received notice, raise an invoice.
5. Inventory every sidebar and tab label used by a browser spec.

Done when: guide and PRD merged; baseline numbers recorded in this file.

### Phase 1 — Language and safety
Journeys J03, J08, J14. Modules M02, M08, M13/M14. Rule R2.

1. One display-label map for every status and event type, used by every page.
   No page formats an enum itself.
2. A test that renders each app page with fixture data and fails if visible
   text contains a snake_case token, an ALL_CAPS_WITH_UNDERSCORES token, or a
   banned pipeline term.
3. Status shows as a state. "Dispose" badge becomes "Disposed".
4. Matters table: the per-row Intake / Active / On hold / Dispose buttons
   become one "Change status" menu. Dispose asks once for confirmation.
5. Hearing times: show the date only unless a time was entered. Today shows
   "Dec 08, 2026, 05:30 AM" for a date-only hearing. Treat as a bug under the
   bug-fixing protocol: reproduce, fix, verdict.
6. Calendar sync messages name the right provider and say what to do.
   Today: "Google Calendar sync failed" under a "Sync to Outlook" button.
7. Rewrite the copy on: Notices counters, bench strategy empty state,
   suggested counsel ("3 pts"), recent activity lines, Home counters.

Done when: the leak test passes on every page; items 3–6 verified on the
deployed build on desktop and phone.

### Phase 2 — Navigation and search
Journeys J01, J03, J05, J08. Modules M02, M04, M08, M14. Rule R1.

1. Sidebar, 9 links: Today, Matters, Calendar, Notices, Research, Drafting,
   Clients, Intellectual property, More.
   - Calendar holds Hearings and Cause list as views of one page.
   - Intellectual property is one link; its 12 pages become sub-navigation
     inside the IP area.
   - More holds Intake, Mailbox, Drive, Contracts, Outside counsel, Import
     activity, Portfolio, Courts, Statutes, Case tracking, Recommendations,
     Ask Workspace, User guide.
   - Admin and Notifications move to the user menu.
   - Capability checks stay exactly as they are.
2. Today becomes the landing page. Home's four counters go; "Authorities
   indexed" moves to Research.
3. Top bar becomes one search over matters, clients, documents, notices and
   authorities, with results grouped by type. Tenant, matter-access and
   ethical-wall rules apply to every result; a restricted record never
   appears, not even by name.
4. Ctrl+K / Cmd+K opens the same box as a command bar: go to any page, open
   any matter, start New matter / New hearing / New draft / New notice.
5. Catalog: add a `placement` field (sidebar, more, user menu, area) to each
   command; extend the validator so a command can never have no placement.

Done when: sidebar fits without scrolling at 1024 x 768; every one of the 46
catalog destinations is reached in at most two steps and by search; tenant
leakage and ethical-wall tests cover search; the phone drawer shows the same
9 links.

### Phase 3 — The matter page
Journeys J03, J07, J08, J09, J11. Modules M02, M06, M08, M10. Rule R1.

1. Tabs, 6 plus More: Overview, Hearings, Documents, Drafts, Tasks, Billing.
   - Notices and Communications join under "Correspondence" in More.
   - AI Recommendations, Strategy Plan, Predictive Intelligence, Intelligence
     Review and Knowledge Graph become one "Analysis" tab with sections.
   - Timeline, Statutes, Research and Matter audit go under More.
   - All existing URLs keep working.
2. Header: one primary action that follows the matter's state — "Prepare for
   hearing on 8 Dec" when a hearing is near, "Add next hearing date" when
   there is none.
3. Overview shows, in this order: next hearing, open tasks and deadlines,
   latest documents, summary. Conflict check, bench strategy and suggested
   counsel move below or into Analysis.
4. "Dispose matter" leaves the summary card and goes into a matter menu.
5. Phone: the five header tiles collapse into one two-line strip.
6. Hearings tab: the list of hearings comes first; court sync, tracking,
   date history and practice sessions come after it.

Done when: no horizontal scrollbar on tabs at 1024 px; Billing is visible
without scrolling; old tab URLs resolve; screen readers reach every tab.

### Phase 4 — Forms and lists
Journeys J02, J03, J07, J08. Modules M02, M06, M08. Rules R1, R2.

1. New matter: Title, Client, Court are the only fields shown. Matter code is
   generated and editable. Everything else sits under "More details". Pasting
   a CNR fills what it can.
   - The server accepts exactly what it accepts today. Bulk import is tested
     in both directions against the new form.
   - Every dropdown offers only values the validator accepts.
2. List pages (Matters, Notices, Hearings, Intake): results first, one search
   box, filters behind a "Filters" button showing a count of active filters.
   Bulk tagging appears only after rows are selected.
3. Phone lists: two lines per row — title and status; court and next hearing.
   Tap opens the record.
4. Drafting: the page lists recent drafts and has "New draft"; choosing the
   matter is the first step inside that flow.
5. Ask Workspace: the question box is ready on arrival with "Whole workspace"
   as the default scope; narrowing is optional. Archived test conversations
   collapse under "Earlier".
6. Cause list: opens with tomorrow's list already shown.
7. Admin: the first screen is People, Roles and Teams. Audit export, storage
   and readiness move to their own pages under Admin (R3).
8. Calendar: provider status moves to Admin > Setup (R3).

Done when: a new matter is created in three fields on desktop and phone; the
first screen of every list shows rows; bulk import parity tests pass.

### Phase 5 — First run and public site
Journeys J01, J19. Modules M14, M21. Rules R2, R3.

1. Empty workspace: Today shows three steps — add a matter, add a hearing
   date, upload a document — and nothing else until one is done.
2. Each empty page states what appears there and gives the one button that
   fills it.
3. Public home page:
   - Hero: one sentence of benefit, one line of support, two buttons.
   - Ownership line moves to the footer.
   - 15 feature cards become 6 grouped by job.
   - The "Intake only" grid is removed.
   - Cautions live in the Trust section and FAQ.
   - Target: half the current length (about 1,940 words, 25 phone screens).
4. Marketing claims are checked against the existing claim rules; R3 changes
   where a limit is stated, not whether it is true.

Done when: a fresh tenant reaches a first matter with a hearing date without
leaving Today; the home page is under 1,000 words and 12 phone screens.

### Phase 6 — Proof
1. Repeat the five-task test with three new lawyers. Target: every task
   finished unaided, wrong clicks down by half against the Phase 0 baseline.
2. Accessibility pass: WCAG 2.1 AA, keyboard path for every primary action,
   200% zoom, touch targets of at least 44 px on phone.
3. Re-test with the testers whose reports the reversed decisions came from.
4. Release sign-off under the existing protocol, with verdict.

---

## 5. Order and size

| Phase | Depends on | Rough size |
|---|---|---|
| 0 Rules and baseline | — | 2–3 days |
| 1 Language and safety | 0 | 1 week |
| 2 Navigation and search | 0 | 2 weeks (search is the large part) |
| 3 Matter page | 2 | 1–2 weeks |
| 4 Forms and lists | 1 | 2 weeks |
| 5 First run and public site | 2, 4 | 1 week |
| 6 Proof | all | 1 week |

Sizes are estimates, not measurements. Phases 1 and 2 can run side by side;
they touch different files apart from the catalog.

## 6. Out of scope

- New features, new modules, new AI behaviour.
- Visual restyle: fonts, colour and spacing tokens stay as they are.
- Android app screens, client portal and counsel portal layouts (reviewed in
  Phase 0, planned separately if needed).
- Dark theme.

## 7. Verification that applies to every phase

- Unit tests for each changed component; browser specs at desktop and phone.
- Tenant isolation and matter-access tests wherever a list, search or picker
  changes.
- New tests must fail on the commit before the change.
- Search `tests/e2e` for every label or role name touched, including
  production-only specs.
- Deployed-build check at three widths before a phase is called done.

---

## 8. Phase 0 record

| Item | State on 2026-12-04 |
|---|---|
| Rules R1–R3 in `.impeccable.md` | Done in this branch |
| Rules R1–R4 in `CODEX.md` and the PRD execution skill | Done in this branch |
| PRD entry with story and test IDs | Done in this branch (US-076 to US-082, FT-137 to FT-145, NFT-027, NFT-028, SEC-036, SEC-037) |
| Label inventory | Done, Appendix B |
| Walk of pages not yet reviewed | Done except three surfaces, Appendix A |
| Baseline with three lawyers | Not done. Needs three lawyers who have not used CaseOps. Script in Appendix C |

Frontend rules on `main` live in `CODEX.md`, not `AGENTS.md`; the rules were
added there.

## Appendix A — Findings from the remaining pages

Walked on the deployed build, signed in to the QA workspace, read-only.

| Surface | Finding | Lands in |
|---|---|---|
| Tablet, 768 px | The sidebar stays fully open and takes about a third of the screen. | Phase 2: sidebar becomes a drawer below 1024 px |
| Tablet, 768 px, matter page | The five header tiles shrink until the code reads "3…", the forum "H…" and the hearing date "D…". The date of the next hearing cannot be read. | Phase 3: one two-line strip at tablet and phone widths |
| Tablet, 768 px, Matters | The table falls back to the nine-row stacked card. | Phase 4: two-line rows at tablet width too |
| Sign-in | The first field is "Company slug". A lawyer does not know that word. The page also shows to a user who is already signed in. | Phase 5: work email first; workspace is asked only when the email belongs to more than one. The lookup must not reveal whether an email is registered. |
| Mailbox | The sidebar says "Mailbox", the page says "Review queue — Gmail and Outlook metadata candidates". Status filter lists "Dead letter" and "Import requested". The matter picker comes before the messages. | Phase 1 wording; Phase 4 rows first |
| Drive | Same pattern: "Document review queue", "candidates", picker before files. | Phase 1 wording; Phase 4 rows first |
| Clients | A card grid with archived clients mixed in with active ones, and no search on the first screen. | Phase 4: table, active first, one search box |
| Contracts | The clearest list in the product: search, table, one button. Type shows raw values ("msa", "agreement") beside proper ones ("Master services agreement"). | Phase 1 label map. Use this page as the pattern for other lists |
| Outside counsel | Clear. Inactive entries list first. | Phase 4: active first |
| Matter > Billing | Clear. "Billable minutes" should be hours; "No resolved rates yet" is internal wording. | Phase 1 |
| Admin > Matter billing | One form of more than 16 fields. Tax rates are asked in "bps". | Phase 4: percent; group into Firm details, Tax, Numbering |

Still not walked, with the reason:

- Client portal and outside-counsel portal: need portal accounts.
- First run in an empty workspace: needs a new workspace.
- "New workspace" sign-up: would create a real workspace.

These three need an owner decision on which accounts to use.

## Appendix B — Labels used by tests

Generated on 2026-12-04 from `docs/ip-implementation/PRODUCT_GUIDE_CATALOG.json`,
`apps/web/components/app/MatterCockpitNav.tsx`, `tests/e2e` and the web unit
tests. A file counts when it contains the label as a quoted string or regular
expression. "Production-only" means the file name contains `prod`; those specs
do not run in pull-request CI.

Reading it: the count is an upper bound. A label such as "Notices" or
"Documents" is also a page heading, so not every hit is a sidebar or tab click.
Each hit is checked by hand in the phase that touches the label.

Sidebar labels: 46. Matter tabs: 17. Browser spec files scanned: 330. Web unit test files scanned: 413.

| Kind | Label | Group | Browser specs | of which production-only | Web unit tests |
|---|---|---|---|---|---|
| Sidebar | Home | Overview | 5 | 1 | 0 |
| Sidebar | Today | Overview | 5 | 2 | 1 |
| Sidebar | Matters | Casework | 5 | 1 | 2 |
| Sidebar | Import activity | Casework | 2 | 1 | 1 |
| Sidebar | IP docket | Intellectual property | 7 | 2 | 5 |
| Sidebar | Patent intake | Intellectual property | 2 | 1 | 1 |
| Sidebar | Trademark portfolio | Intellectual property | 3 | 1 | 1 |
| Sidebar | Deadline control | Intellectual property | 3 | 3 | 1 |
| Sidebar | Trademark renewals | Intellectual property | 4 | 2 | 1 |
| Sidebar | Madrid portfolio | Intellectual property | 3 | 2 | 3 |
| Sidebar | Post-registration | Intellectual property | 4 | 2 | 1 |
| Sidebar | Foreign associates | Intellectual property | 4 | 2 | 0 |
| Sidebar | Registry reconciliation | Intellectual property | 1 | 1 | 2 |
| Sidebar | Journal watch | Intellectual property | 1 | 1 | 1 |
| Sidebar | IP reports | Intellectual property | 2 | 1 | 0 |
| Sidebar | IP client portal | Intellectual property | 2 | 1 | 1 |
| Sidebar | Notices | Casework | 8 | 4 | 2 |
| Sidebar | Intake | Casework | 2 | 1 | 0 |
| Sidebar | Hearings | Schedule | 4 | 1 | 1 |
| Sidebar | Cause list | Schedule | 2 | 1 | 0 |
| Sidebar | Calendar | Schedule | 2 | 1 | 1 |
| Sidebar | Mailbox | Casework | 1 | 1 | 1 |
| Sidebar | Drive | Casework | 1 | 1 | 2 |
| Sidebar | Ask Workspace | Intelligence | 1 | 1 | 0 |
| Sidebar | Research | Intelligence | 3 | 2 | 2 |
| Sidebar | Drafting | Intelligence | 2 | 1 | 0 |
| Sidebar | Recommendations | Intelligence | 3 | 1 | 1 |
| Sidebar | Contracts | Casework | 2 | 1 | 1 |
| Sidebar | Clients | Casework | 1 | 1 | 1 |
| Sidebar | Outside Counsel | Casework | 3 | 1 | 0 |
| Sidebar | Portfolio | Intelligence | 3 | 1 | 1 |
| Sidebar | Courts | Intelligence | 2 | 1 | 1 |
| Sidebar | Statutes | Intelligence | 1 | 1 | 0 |
| Sidebar | Case tracking | Intelligence | 1 | 1 | 1 |
| Sidebar | Admin | Workspace | 2 | 1 | 1 |
| Sidebar | Billing | Workspace | 2 | 1 | 1 |
| Sidebar | Integrations | Workspace | 7 | 3 | 1 |
| Sidebar | Microsoft 365 | Workspace | 2 | 1 | 1 |
| Sidebar | Inbound email | Workspace | 2 | 1 | 1 |
| Sidebar | Matter billing | Workspace | 2 | 1 | 0 |
| Sidebar | Judge aliases | Workspace | 5 | 3 | 2 |
| Sidebar | Platform admin | Workspace | 3 | 3 | 2 |
| Sidebar | Forum aliases | Workspace | 1 | 0 | 0 |
| Sidebar | Platform costs | Workspace | 1 | 1 | 0 |
| Sidebar | Notifications | Workspace | 3 | 2 | 1 |
| Sidebar | User guide | Workspace | 2 | 1 | 2 |
| Tab | Overview | Matter page | 9 | 3 | 4 |
| Tab | Timeline | Matter page | 0 | 0 | 0 |
| Tab | Tasks & Deadlines | Matter page | 0 | 0 | 1 |
| Tab | Documents | Matter page | 13 | 0 | 4 |
| Tab | Notices | Matter page | 8 | 4 | 2 |
| Tab | Drafts | Matter page | 1 | 0 | 0 |
| Tab | Hearings | Matter page | 4 | 1 | 1 |
| Tab | AI Recommendations | Matter page | 2 | 0 | 2 |
| Tab | Research | Matter page | 3 | 2 | 2 |
| Tab | Strategy Plan | Matter page | 1 | 0 | 2 |
| Tab | Predictive Intelligence | Matter page | 0 | 0 | 1 |
| Tab | Intelligence Review | Matter page | 0 | 0 | 1 |
| Tab | Knowledge Graph | Matter page | 0 | 0 | 1 |
| Tab | Statutes | Matter page | 1 | 1 | 0 |
| Tab | Communications | Matter page | 1 | 0 | 0 |
| Tab | Billing | Matter page | 2 | 1 | 1 |
| Tab | Matter Audit | Matter page | 1 | 0 | 1 |

What this means for the phases:

- Every sidebar label is referenced by at least one browser spec, and all but
  one by a production-only spec. Phase 2 cannot rename or hide a label without
  editing those specs in the same pull request.
- Labels with the most references: Notices (8 specs, 4 production-only),
  IP docket (7), Integrations (7), Home (5), Today (5), Matters (5),
  Judge aliases (5).
- Removing "Home" touches 5 specs, one production-only.
- Matter tabs Timeline, Tasks & Deadlines, Predictive Intelligence,
  Intelligence Review and Knowledge Graph have no browser spec. Phase 3 adds
  coverage before moving them.
- "Documents" (13 specs) and "Overview" (9) stay as tabs with the same names.

## Appendix C — Baseline test script

Purpose: a number to compare against in Phase 6. Run once before Phase 1
ships, and again after Phase 5.

Who: three practising lawyers or clerks who have never used CaseOps. One
person at a time, about 30 minutes each.

Setup:

- A workspace with about 20 realistic matters, no test-named records.
- Laptop at normal zoom. Repeat tasks 1 and 2 on a phone.
- Screen recording on, with the person's consent. No help during a task.

Say this, then nothing else: "Please do each task the way you would on your
own. Say what you are thinking. I cannot help until the task ends."

| # | Task as read to the person | Counts as done when | Give up after |
|---|---|---|---|
| 1 | "Find the matter for [party name] and tell me its next hearing date." | They say the correct date | 3 min |
| 2 | "The court has given a new date, [date], in that matter. Record it." | The hearing shows on the matter | 4 min |
| 3 | "Start a draft reply in that matter." | A draft screen for that matter is open | 4 min |
| 4 | "A legal notice arrived today from [sender]. Log it with a reply due in 15 days." | The notice appears in the list with the due date | 5 min |
| 5 | "Raise an invoice of ₹25,000 on that matter." | A draft invoice exists for the amount | 5 min |

Record for each person and task:

| Person | Task | Done unaided (yes/no) | Seconds | Wrong clicks | Words they did not understand |
|---|---|---|---|---|---|
| | | | | | |

A wrong click is any click or tap that does not move toward the goal,
including opening the wrong page or menu.

Baseline results: not yet recorded.
