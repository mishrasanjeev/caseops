# CaseOps UX rework plan — 2026-12-04

Status: all six phases, the owner-approved follow-ups (section 15) and the
closing items (section 16) are built and in pull requests; none is merged or
deployed. Section 16 has the current status of every item and where the work
is. The baseline test with lawyers is not done.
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
| Every sidebar group starts expanded so no destination disappears | `Sidebar.tsx`, 24 Nov workbook row 3 | Sidebar shows 9 links. Every destination stays reachable through More, search and the command bar. The tester's complaint (could not find a page) is answered by search, and re-tested with that tester. As built: eight links and three groups that start closed (section 10). The re-test with that tester has not happened. |
| All navigation destinations preserved as sidebar links | `UX_REVIEW_2026-08-16.md` item 4 | Routes preserved; links grouped. |
| Temporary E-Case number on the create form | PRD J03, `RAM05-ECASE` | Kept on create, under "More details". Create, edit, bulk import and search still round-trip it. |
| A completed matter labelled "Dispose" | GBA Law Office PRD, June 2026 | The status reads "Disposed"; the action stays "Dispose". Owner decision, 4 December 2026. |
| Home and Today as two pages | catalog `overview` group | Today becomes the landing page. `/app` redirects to it. **Not reversed after all: see Correction 3 in section 10.** |
| Temporary E-Case number shown on the create form without a click | `RAM05-ECASE`, asserted in production | Under More details, as the row above says. The production check opens More details first (section 12). |
| The six Matters filters on screen at desktop, tablet and phone widths | 11 August 2026 workbook, BUG-001, asserted in production | Below 1024 px they open from a Filters button that must itself be on screen; at 1024 px and wider they are as they were. Owner decision, 5 December 2026 (section 15). |
| Setting names shown on the Calendar page when a calendar is not set up | 8 June and 17 October 2026 workbooks, asserted in production | The page says setup is not finished and where an admin can see what is missing. The names stay on Admin, Integrations. Owner decision, 5 December 2026. |
| Ask Workspace lists every conversation, archived ones included, in one list | 2 December 2026 workbook, Bug-006, asserted in production | Two lists, in use and Earlier conversations. Every conversation stays reachable and counted. Owner decision, 5 December 2026. |
| A client is named to everyone who may open Clients | `test_client_matter_links.py`; section 10 | An ethical wall also hides the client from a person who can open none of its matters. Owner decision, 5 December 2026. |
| "Dispose matter" on the Overview's summary card | Correction 9 in section 11 | In Matter actions in the matter header. Owner decision, 5 December 2026. |
| Audit trail export, storage and enterprise readiness on the Admin page | The Admin page since April 2026 | Pages of their own under Admin; Admin opens on people, roles and teams. Owner decision, 5 December 2026. |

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
   **Done by owner decision of 4 December 2026.** "Dispose" was a customer
   requirement, not drift; see section 9.
4. ~~Matters table: the per-row Intake / Active / On hold / Dispose buttons
   become one "Change status" menu. Dispose asks once for confirmation.~~
   **Withdrawn: the review misread the screen.** The row already has one
   status dropdown and a separate Dispose button that opens a dialog asking
   for a reason. See section 9.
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
- Visual restyle: fonts, colour and spacing tokens stay as they are. This
  held for the six phases. The owner then asked for the look itself to change
  and approved a restyle on 10 December; it is separate work, recorded in the
  PRD entry of that date and in `.impeccable.md` under "Visual system".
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

## 9. Phase 1 record

### Slice 1 (branch `feat/ux-phase1-language-20261204`)

| Plan item | State | Evidence |
|---|---|---|
| 1 Shared label helper | Done on every area of the app (slices 1 and 2) | `apps/web/lib/display-labels.ts` |
| 2 Leak test | Done as a source audit, with a recorded baseline | `apps/web/lib/raw-code-display-audit.test.ts` |
| 3 "Disposed" as a state | Done, by owner decision; not deployed | below |
| 4 Row status menu | Withdrawn, no change needed | below |
| 5 Hearing time | Fixed in code, not deployed | `matters/[id]/page.test.tsx`, `lib/dates.test.ts`, browser spec below |
| 6 Calendar sync under the right calendar | Fixed in code, not deployed | `matters/[id]/hearings/page.test.tsx`, browser spec below |
| 7 Wording | Done for the listed screens | Notices, bench strategy, suggested counsel, Home, Mailbox, Drive, matter billing, top bar, IP docket, Ask Workspace |

### Correction 1: "Dispose" is a customer requirement

The plan called the "Dispose" badge drift and said it should read "Disposed".
It is not drift. `docs/PRD_GBA_LAW_OFFICE_REQUIREMENTS_2026-06-06.md` says
(lines 26, 93, 284-293) that GBA Law Office wants the label to be exactly
"Dispose", not "Close" or "Closed", and the June 27 audit aligned every
surface to that word. The same PRD lists, as a question still open with GBA,
whether "Disposed" is acceptable in badges and reports. No answer is recorded.

A house rule does not outrank a customer's stated words, so slice 1 changed
nothing and put the wording in one constant, `DISPOSED_MATTER_LABEL`.

**Decision, 4 December 2026.** The owner chose "Disposed" for the status. The
badge, the status filters on Matters and Cause list, the user guide and the
public product description now read "Disposed". The action (the button and
its dialog) stays "Dispose", and the stored value stays `disposed`. The GBA
requirement document carries a dated note rather than being rewritten. GBA
has not been asked; telling them is the owner's call.

The two browser specs that check New matter offers no such status
(`ram-2026-07-15-bugs.spec.ts`, and the production-only
`ram-2026-07-15-prod.spec.ts`) match the option by a case-insensitive
substring, so they still guard both spellings and were left as they are.

### Correction 2: the Matters row was already right

The review said every Matters row carried four live buttons. That was a
misreading of the page text. The row has one dropdown (Intake, Active, On
hold) and, for users who may dispose, a separate Dispose button. Dispose opens
a dialog that requires a written reason before "Confirm disposal". Reopen
works the same way and returns the matter to Intake. This already meets the
repo's lifecycle rules, so FT-138 needs no code.

### What the audit covers and what it does not

The audit reads every shipped component and fails when a status, type,
source, priority or similar field is printed as a page child without passing
through a function. It also counts hand-written underscore replacement per
file; a count may only go down.

Its first run on 4 December found 214 raw sites, far more than the eight
seen by eye. In its final form it also reads text props and calls that hand a
value back unchanged. The state below is after slice 1 only; slice 2, further
down, brings the pending count to 6.

- 78 uses of `codeLabel` in 40 files replace raw prints on lawyer-facing and
  portal pages.
- 11 are reviewed exceptions, shown exactly as stored on purpose: the matter
  audit trail's action and target (the audit export filters on them); notice
  type and role on a matter (text a person typed); playbook clause type (a
  rule matches only on the exact value); the source paragraph of a
  translation (document text); the recommended next action (a sentence); and
  one button label built from a local value.
- 137 remained pending in 43 files after slice 1: 135 on IP workspace, Admin
  and platform-admin pages, 1 on the matter Hearings tab and 1 on Intake.
- 168 hand-written underscore replacements in 84 files are recorded and
  capped. They print words already, so they are a consistency debt, not a
  leak.

The audit matches on a field's name and reads source, not rendered pages. It
does not see a bare variable, a field whose name is not on its list, or text
that arrives from the server already composed, such as the configuration
names on the Calendar setup panel. That panel moves to Admin in Phase 4,
item 8.

### What the independent review changed

An independent review of the whole diff ran before the first commit and
found defects the green unit run had not. All were fixed before commit.

- The label helper capitalised any single lower-case word, and the scripted
  conversion had applied it to fields that hold typed text and document
  text: "gst" read "Gst", and a translation's source paragraph was trimmed
  and re-cased. The helper now rewrites only codes that contain an
  underscore or have an entry in a label map, and those fields are reviewed
  exceptions instead.
- "Sync to Outlook" was still offered for a disconnected Outlook account,
  where the server refuses it. The row now uses the same test as the
  Calendar page: provider is Outlook and status is connected.
- A production-only spec asserts the lower-case badge "new" on the calendar
  conflicts page. With the corrected helper that text is unchanged.
- The hold reason of a suggested hearing date and research result sources
  such as `ecourts-hc` were still printed as stored. Both now have labels.
- A label map lookup could read an inherited key (`constructor`). It now
  reads own entries only.
- The Mailbox status filter and row badge used different words for the same
  status. The badge now uses the filter's words.

### The two defects

**Hearing shown at 05:30 AM.** Root cause: the matter overview formatted
`hearing_on`, a calendar day, as an instant. Midnight UTC reads as 05:30 AM
in India. The Hearings tab was fixed for the same fault on 18 April 2026
(commit 94d06a95); the overview card kept the old path. Fix: a calendar day
never gains a time of day; the time is shown only when the hearing records
one, through the same helper the Calendar uses. Verdict: `Inconclusive`. The
unit tests and the browser spec fail on the old code and pass on the new, but
nothing has run against a deployed build.

**Google status under the Outlook button.** Root cause: a sync record names
its connection but not its calendar, and the page keyed records by hearing
alone and treated any connection as Outlook. Fix: each record is shown under
its own calendar's name, in words, with a link to Calendar when it needs
attention. The Outlook button is offered only when an Outlook connection
exists. Verdict: `Inconclusive`, for the same reason.

### Browser spec

`tests/e2e/ux-rework-2026-12-04-hearings.spec.ts` proves both fixes in a real
browser on the loopback stack, with the browser set to India time and the
calendar providers played by the repository's emulator. Three desktop cases
and one phone case; each creates its own tenant, so all four are local-only.

| Case | On the unfixed build | On the fixed build |
|---|---|---|
| A hearing entered with only a date | Fails: the overview card reads "18 Dec 2026, 05:30 am" | Passes: the date alone; a recorded time shows as "10:30 Asia/Kolkata" |
| A Google Calendar record | Fails: "Sync to Outlook" is offered over the Google record | Passes: "Google Calendar: Synced", then "Waiting to be removed from the calendar" after disconnecting; Outlook offers Connect |
| Outlook connected, then disconnected | Fails: "Sync to Outlook" is still offered after disconnecting | Passes: Sync works while connected; Connect replaces it afterwards |
| Phone | Fails as the Google case | Passes, with no sideways scroll |

Both runs were local, on 4 December 2026: the fixed build from this branch
and the unfixed build from `main` at `7414aad96`. The spec is registered in
the app configuration and pinned in the three spec inventories; the app
projects now list 847 desktop and 88 phone cases.

### Slice 2 (branch `feat/ux-phase1-ip-admin-labels-20261204`)

Slice 2 converts the IP workspace, Admin and platform-admin pages. Each of the
135 pending sites was classified first, by reading the field's type on both
sides and who writes it: a closed set the system writes, text a person typed,
or text that must be shown exactly.

- 115 of those sites, plus 17 more that wider field patterns found, now go
  through the label helper.
- 17 were added to the reviewed list, shown as stored on purpose: Madrid WIPO
  and national status, filing kind, hearing source, number source, rate
  source and template kind (typed by a person); an import's column headers
  and an evidence label (document text); a provider's own event name; a
  public lead's entry-point key; and three values shown as an upper-case
  word or kept for an operator to correct.
- 6 remained pending when this phase ended, each listed in the audit by its
  own expression. (None remains: section 16.)
  - the reminder channel on the IP docket page, which a unit test, a browser
    spec and the production-only `ram-2026-08-10-prod.spec.ts` assert as
    `in_app`;
  - two sites in the IP setup card, which the queued IP pull requests also
    change;
  - the credit-ledger event type on Admin billing, which mirrors the ledger
    CSV and should change together with that export;
  - the compliance-run skip reason on the matter Hearings tab, asserted by
    `tests/e2e/hari-2026-06-08-bugs.spec.ts`;
  - the Intake priority badge, where any edit to the file trips the
    data-governance change check on a variable named `requests`.

The helper gained a second form, `enumLabel`, for closed sets only: it also
capitalises a single word, so a status column reads "Queued", "Sent", "Will
retry" in one case. It is used where no test pins the lower-case word.
Notification states and channels, IP cost states, Madrid authorities and
journal hand-off targets have their own label maps, and known abbreviations
inside a code are written in capitals ("IP registry link").

The audit now lists pending sites by expression, so swapping one raw print for
another in the same file is caught, and it also matches fields ending in
`_state`, `_class`, `_classification` and `_phase`.

An independent review of the slice 2 diff found no blocking defect. Its
findings were fixed before commit: mixed capitals within one status column,
two places where a proper label map already existed, the public lead key that
was not a closed code, three expressions the script had collapsed onto one
line, and the audit gaps above. Known and left as they are: registry badges
keep lower-case single words because a browser spec asserts them, so "Never
succeeded" and "No change" read in a different case from their neighbours.

### Still to do in Phase 1

- A pass on the deployed build. The browser spec's cases are local-only, so
  proof on production needs a production role in the release verification.
- The 6 pending sites listed under slice 2, each with the test or export
  that has to change with it.
- The Drive row badge still builds its words by hand; a browser spec asserts
  the current text, so it changes together with that spec.

## 10. Phase 2 record

Branch `feat/ux-phase2-navigation-20261205`, stacked on the Phase 1 slice 2
branch. Local only: not pushed, not deployed.

### What a user sees

- **Sidebar.** Eight daily links are always in view, with no header: Home,
  Today, Matters, Calendar, Notices, Research, Drafting, Clients. Under them
  are three groups that start closed: Intellectual property (12 pages), More
  (16) and Admin (10). A group a person opens stays open in that browser. The
  group that holds the page being read shows open while the person is on that
  page and closes again on leaving, so arriving somewhere by a link or by
  search never leaves a long list open for good. The phone drawer is the same
  list.
- **User menu.** Notifications, User guide, and Admin for a person who can
  open Admin. Each is also in the sidebar under the same name.
- **Schedule switcher.** Calendar, Hearings and Cause list each carry the same
  three links, so the two pages under More are one click from Calendar. Below
  768 px the Calendar's switcher sits close to the title and the title's
  one-line description is left out (section 15, "What the first full browser
  run changed").
- **Home.** The four counters are gone. Home leads with the work waiting for
  the person: Hearings this week, Tasks due or overdue, Deadlines due or
  overdue and Drafts to review, plus IP deadlines and Overdue invoices only
  when there
  are some. Each tile opens the page with the detail. The matter counts moved
  into one line under the greeting. "Authorities indexed" is not shown on
  Home; Research already states how many judgments it searches.
- **Search.** The box in the top bar lists matching pages, matters and clients
  as the person types, then "Search judgments and statutes" last. Enter with
  nothing picked opens Research with the typed words, as before. The arrow
  keys pick a result; Ctrl+K or Cmd+K puts the cursor in the box.

### Corrections to the plan

**Correction 3: Home stays the landing page.** The plan made Today the landing
page. A redirect from Home to Today was added and removed twice in May 2026
after the owner reported that Home never loaded and sign-in felt slow, and the
production-only `pg-004-today-cockpit-2026-05-01-prod.spec.ts` now fails any
build where `/app` leaves the dashboard. About seventeen specs wait for `/app`
or for the Home greeting after sign-in. Home therefore stays at `/app` and in
the sidebar, Today stays its own page, and Home shows a summary of the Today
feed instead. The daily list is eight links, not seven.

**Correction 4: Intellectual property and Admin stay sidebar groups.** The
plan made Intellectual property one link with its twelve pages as navigation
inside the IP area, and moved Admin to the user menu only. Both would have
taken pages out of the shared navigation that tester reports put there: the
July 2026 report that Judge aliases could not be found in the navigation, and
the IP specs that read the current page from the sidebar. As closed groups
they add two headers, not twenty-two links, and no proof is lost. Admin is in
the user menu as well.

**Correction 5: the catalog has no `placement` field.** A command's group is
its placement. The catalog validator now refuses a daily group of more than
eight commands, which is the rule the field was meant to carry.

**Correction 6: Hearings and Cause list are not merged into Calendar.** They
remain three pages joined by the switcher. Merging them would change three
pages with their own production proofs for no gain a user would see.

### Not built in this phase

As this phase ended. New matter was added in section 15, and notices and New
notice in section 16, which has the current status of each row.

| Plan item | Status | Why |
|---|---|---|
| Search over documents and notices | `Missing` | No endpoint searches documents across matters, and a notice has no page of its own to open. Both need server work, with its own access tests. |
| Command-bar actions: New matter, New hearing, New draft, New notice | `Missing` | No page opens its create form from a link today. They belong with the form work in Phase 4. |
| Today as the landing page | Replaced | Correction 3. |

### Proof

| What | Where |
|---|---|
| Daily links, closed groups, remembered groups, the current page's group | `components/app/Sidebar.test.tsx` |
| Daily group never grows past eight; every command keeps a group | `scripts/product_guide_catalog.py`, `apps/api/tests/test_product_guide_catalog_gate.py` |
| User menu links and the admin-only link | `components/app/Topbar.test.tsx` |
| Schedule switcher | `components/app/ScheduleViews.test.tsx` |
| Home tiles, a capped feed shown as "25+", the failure state, no redirect | `app/app/page.test.tsx` |
| Search: results by group, keyboard, capability filter, failure, a capped group says so, every page found by its own name, Enter opens Research | `components/app/WorkspaceSearch.test.tsx` |
| The matter search never returns a walled, ungranted or other-tenant matter; the client list stops at the firm | `apps/api/tests/test_workspace_search_sources_20261205.py` |
| All of the above in a browser, desktop and phone, including a walled member whose search responses are read off the wire | `tests/e2e/ux-rework-2026-12-05-navigation.spec.ts` |

The browser spec has five desktop cases and one phone case; each creates its
own tenant, so all six are local-only. It is registered in the app
configuration and pinned in the spec inventories; the app projects list 852
desktop and 89 phone cases.

Existing specs that reached a link now inside a closed group open the group
first through one helper, `tests/e2e/support/sidebar.ts`. Twelve existing spec files
changed, three of them production-only. On 5 December 2026 the changed cases
ran on the loopback stack from this branch and passed, including the
production-only drawer walk (`ram-2026-08-16-prod.spec.ts`) in its
local-bootstrap mode. The two production-only Judge aliases specs sign in to
the production workspace and could not be run locally; their local twins,
which carry the same edit, passed.

### What the independent review changed

An independent review of the Phase 2 diff, run after the unit tests and the
browser cases were green, found ten defects. All were fixed before commit.

- **Search picked a row by its position.** Matters arrive after clients and
  are listed above them, so Enter could open a different row from the one
  highlighted, and a row picked before typing on could be opened for the new
  words. The pick is now held by the result's own identity and dropped
  whenever the words change, and resting the pointer on a row no longer picks
  it. Three unit tests pin this.
- **Two specs still asserted Home's old counter text**: `personas.spec.ts`,
  which runs in the app CI job, and `ram-2026-09-20-bugs.spec.ts`. Both now
  assert the new line and tiles.
- **The new browser spec could pass a "nothing found" check too early**, on
  the previous search's rows or before the server answered. The panel now
  names the words it is showing and says while it is waiting; the spec waits
  on both, and on the server's answer to those exact words.
- **The security wording claimed more than is true for clients.** See "Found,
  not changed" below. The code comment, the API test's stated scope and the
  PRD now say exactly what is hidden.
- **A sidebar unit test had become hollow.** It checked that a person without
  Admin has no Admin link, which is now true of everyone while the group is
  closed. It asserts instead that the group and its link are not rendered.
- **The list of results held its own status messages**, which a list of
  options may not. They moved to a live region beside the list, and the
  picked row is scrolled into view.
- **Home's deadline tile said "this week"** although the feed also carries
  deadlines missed in the last two weeks. It reads "Deadlines due or overdue"
  and counts the overdue ones. A stream that stopped at its cap no longer
  states an overdue count taken from the capped rows.
- **Phone sizes.** Switcher links and result rows are 44 px tall on a phone.
  The result panel hangs from the top bar and is shorter, so it clears the
  on-screen keyboard.
- **Ctrl+K** ignores a key event with no key (browser autofill), does not open
  the panel while a dialog holds the focus, and leaves the arrow keys to an
  input method that is composing a character.
- **Names.** The user-menu links use the sidebar's names, Notifications and
  Admin. The box's messages do not mention clients to a person who cannot
  open Clients.

Another existing case, a sidebar walk in `app-spine.spec.ts` driven by a list
of labels, was missed by the search for link names and failed on the first
local run. It now opens the group that holds each page.

The full unit run then failed two of the repository's own audits on the new
code, both rightly. The search box cut each group to five rows without saying
so; each group now states "First 5 of 12 shown" (for matters, where the
server gives no total, "First 5 shown") and asks for more words. The schedule
switcher's fixed list of three paths is entered in the stored-link audit as a
reviewed exception.

### Found, not changed

- **Client names and ethical walls.** A client is a firm-wide record. The
  Clients page lists every client by name to anyone who may open Clients and
  hides only the matters behind a wall or a restriction
  (`test_client_matter_links.py`). A person walled from a client's only matter
  therefore still sees that client's name on the Clients page, and in search
  as well, since search shows the same list. Whether a wall should also hide
  the client is a decision for the owner; search will follow whatever the
  Clients list returns. **Decided on 5 December 2026: a wall hides the client
  too. See section 15.**
- **Client search runs in the browser** over the full list the Clients page
  loads. A firm with a very large client list would need a server-side client
  search.
- **The Notifications page is headed "Preferences"** while every link to it
  says Notifications. Left for the wording work in Phase 5.
- `ram-2026-08-16-prod.spec.ts` keeps its own list of sidebar pages, which was
  out of step with the catalog before this change: Forum aliases is missing
  and IP client portal is listed under a different capability. It passes for
  the production tester, who holds neither.


### Done-when check

| Plan condition | Result |
|---|---|
| Sidebar fits 1024 x 768 without scrolling | Met with groups closed; asserted in the browser spec. An opened group can scroll. |
| Every destination in at most two steps | Met: open the group, open the page. |
| Every destination by search | Met for pages a person may open: a page is found by its name or its keywords. |
| Tenant and ethical-wall tests cover search | Met: API tests and a browser case. |
| The phone drawer shows the same links | Met. |

### Still to do in Phase 2

- Proof on a deployed build, at three widths.
- The two `Missing` rows above.

## 11. Phase 3 record

Branch `feat/ux-phase3-matter-page-20261205`, stacked on the Phase 2 branch.
Local only: not pushed, not deployed.

### What a user sees

- **Tabs.** A matter shows six tabs and More instead of seventeen tabs in a
  strip that scrolled sideways: Overview, Hearings, Documents, Drafts, Tasks &
  Deadlines, Billing. More opens a panel with the other eleven, grouped:
  Correspondence (Notices, Communications), Analysis (AI Recommendations,
  Strategy Plan, Predictive Intelligence, Intelligence Review, Knowledge
  Graph) and Record (Timeline, Statutes, Research, Matter Audit). More stays
  closed until it is opened; on one of its pages that page shows as a seventh
  tab. On a laptop the tabs are one row; on a tablet or phone they wrap, so
  none is ever off screen. Every page keeps its address.
- **Overview.** The working cards come first: Upcoming hearings, Open tasks
  and Last court order. The summary, clients, forum, bench strategy, suggested
  counsel, activity and notes follow.
- **Hearings tab.** Upcoming and Completed hearings come first; court sync,
  case tracking, date history and the practice tools follow.
- **Header on a phone or tablet.** The five facts share one card, two to a
  row, in place of five stacked tiles that pushed the tabs a full screen down
  on a phone and five squeezed tiles on a tablet. From a laptop up the tiles
  are unchanged.

### Corrections to the plan

**Correction 7: Analysis is a group under More, not one merged tab.** The plan
merged five pages into one Analysis tab with sections. Each of the five has
its own address, its own data loading and its own tests, some of them
production-only. Grouping them under one heading in More cuts the choices in
view by the same amount and deletes no page.

**Correction 8: the matter already has its next action.** The plan added one
primary action to the header that follows the matter's state. That exists:
the Next action card at the top of the Overview shows the single most urgent
item for the matter, and the server decides it using the firm's own day. A
second one worked out in the browser would need its own clock, and "Add next
hearing date" would nag on every matter that is not litigation. Nothing was
added to the header.

**Correction 9: Dispose stays on the summary card.** The plan moved it into a
matter menu. Twenty-four browser specs click it where it is, twelve of them
in production, most as the step that retires the matters those specs create;
a mistake there would leave test matters in the production workspace. It is
already an outline button, not the primary one.

**Correction 10: the phone facts are three short rows, not a two-line strip.**
Five labelled facts do not fit two lines at 360 px without hiding one. The
same card is used on a tablet.

**Not built: a "latest documents" card on the Overview.** There is none today;
it would need its own data and tests. `Missing`. (Built on 6 December from
the documents the page already loads: section 16.)

The tab keeps the name "Tasks & Deadlines"; the six tabs and More fit one row
at 1024 px with it, which the browser spec asserts.

### Proof

| What | Where |
|---|---|
| Six tabs and More; the groups; More closed on its own pages with that page as a seventh tab; every link in the nav whether More is open or not | `components/app/MatterCockpitNav.test.tsx` |
| One row at 1024 px with nothing off screen; Billing in view; More opens and closes; a More page shows as the current tab | `tests/e2e/ux-rework-2026-12-05-matter.spec.ts` |
| All sixteen earlier tab addresses open their page and mark exactly one visible tab | same spec |
| Working cards before the summary; the hearings card's width; hearings before court sync and case tracking | same spec, `matters/[id]/page.test.tsx` |
| Phone: compact facts card, all seven tab controls on screen and 44 px tall, the tabs a few rows tall on a More page | same spec, phone case |

The spec has three desktop cases and one phone case, all local-only, pinned
in the spec inventories; the app projects list 855 desktop and 90 phone
cases. Four existing specs that click a tab now under More open More first
through `tests/e2e/support/matter-tabs.ts`. One of them,
`hari-2026-07-02-prod.spec.ts`, is production-only and could not be run
locally; its local twin with the same edit passed. On 5 December 2026 the
matter-page cases of eleven existing spec files ran on the loopback stack
from this branch and passed.

### What the independent review changed

An independent review of the Phase 3 diff, run after the unit tests and the
browser cases were green, found nine defects. All were fixed before commit.

- **A missed spec that also runs in production.**
  `research-answer-2026-11-26.spec.ts` clicks the matter's Research link, which
  moved under More. It would have failed in the app CI job and then hung in
  production verification. It now opens More first.
- **More was open on every one of its own pages.** On a phone that put eleven
  44 px rows above the page, so Notices or Timeline began more than a screen
  down, on every visit. More now stays closed until it is opened, also on its
  own pages, and the page being read shows as a seventh tab. That tab is the
  link marked as the current page, which also answers the review's point that
  a closed More left nothing marked current for a screen reader.
- **The header change was not confined to phones.** A class added to the
  tiles' icons took up to 20 px from the values on tablets and small laptops.
  It is removed. The compact card now runs up to laptop width, because the
  remaining finding from the page review was that five tiles beside the
  sidebar cut their values off on a tablet; from a laptop up the tiles are
  exactly as before. Values in the compact card wrap instead of being cut.
- **Checks in the new spec that could not fail, and one that could fail
  falsely.** The workspace shell clips sideways overflow, so comparing the
  page's scroll width with the window proves nothing; the spec now reads the
  boxes of the tabs, the More panel and the facts card themselves
  (`tests/e2e/support/overflow.ts`). The same weak check in the Phase 1 and
  Phase 2 specs was replaced. Card positions are read in one pass after the
  later cards have loaded, so a card arriving late cannot shift one
  measurement and not another.
- **A disposed matter led with a prompt it could not act on.** With the
  hearings card first, a finished matter opened on "add one" with no button.
  It now reads "No hearings are scheduled on this matter."
- **Group labels in More were below the contrast floor** (4.39:1 for 10 px
  text). They use the darker muted colour (5.91:1); the search box's group
  labels were changed the same way.
- **On a tablet the More panel's names overran their columns.** The panel is
  two columns until laptop width and three from there.
- **The user guide still described one strip of sixteen tabs**, and a second
  guide told people to scroll the strip sideways. Both describe the six tabs
  and More.
- **The More button shared its name with the sidebar's More group.** Its
  visible word is still "More"; its full name is "More matter pages".

Helper clicks are now bounded, so a click that cannot land fails the attempt
instead of waiting out a configuration with no action timeout. Unit tests
were added for the hearings card's width and the disposed-matter wording.

### Found, not changed

- **`expectNoPageOverflow` in `tests/e2e/support/ram-bugs4.ts`** compares the
  page's scroll width with the window. Inside the workspace shell that is
  always true, for the reason above, so the specs that rely on it for a
  workspace page are not proving what they say. It is shared by tester
  specs that run in production and was left alone; it should be replaced by
  a check that reads element boxes.
- **`components/marketing/ProductGallery.tsx`** draws a mock matter page with
  the old first six tabs. It is a picture on the public site, not the app.
- **Cancelled hearings** stay below court sync on the Hearings tab; only the
  upcoming and completed lists moved up.


### Done-when check

| Plan condition | Result |
|---|---|
| No horizontal scrollbar on tabs at 1024 px | Met: one row, asserted. |
| Billing visible without scrolling | Met. |
| Old tab URLs resolve | Met: all sixteen, asserted. |
| Screen readers reach every tab | Built to the pattern: a button named "More matter pages" that states whether it is open, links grouped by name, and a link marked as the current page on every page. Not checked with a screen reader on a device. |

### Still to do in Phase 3

- Proof on a deployed build, at three widths.
- A pass with a screen reader.

## 12. Phase 4 record

Branch `feat/ux-phase4-forms-20261205`, stacked on the Phase 3 branch. Local
only: not pushed, not deployed.

### What a user sees

- **New matter.** The form shows what every matter needs: Title, Matter code,
  Practice area, Client name, Opposing party, the link to an existing client,
  and the court. The eight optional fields (Temporary E-Case number, Case
  number, CNR number, Next hearing date, Claim amount, Claim currency, Status,
  Description) are under More details, which starts closed. What is typed
  there is saved exactly as before, also when the section is closed again,
  and a mistake in one of those fields opens the section.
- **Cause list.** The page opens with tomorrow's list already shown. Changing
  a filter clears it and waits for Preview, as before.
- **Admin matter billing.** CGST, SGST and IGST are typed as percentages
  ("9", "12.5") instead of basis points ("900"). They are stored as before.
- **Ask Workspace.** "Use the whole workspace" starts a conversation over
  every record the person may see, in one click. It runs the same
  permitted-record search and the same start as the three manual steps, so
  the server still decides whether that scope is offered.

### The rule used for what was not built

Section 2 lists the earlier decisions the owner agreed to reverse. A plan item
that would undo a tester-verified behaviour which is not in that table was not
built; it is listed below as a decision for the owner. Each such behaviour is
asserted by a spec that runs in production.

### Not built in this phase

| Plan item | Status | Why |
|---|---|---|
| New matter from three fields with a generated matter code | `Partially implemented` | The server requires Matter code and Practice area and the plan forbids changing what it accepts. No endpoint suggests a code for a new matter. The form shows five fields and the court. |
| Pasting a CNR fills what it can | `Missing` | Needs a lookup against the court provider, which costs money per call. |
| Lists: results first, filters behind a Filters button | Owner decision | The six Matters filters on screen at three widths is a tester-verified layout (11 August 2026, asserted in production). Notices filters are asserted in production too. |
| Bulk tagging only after rows are selected | `Missing` | The table has no row selection. |
| Phone lists: two lines per row | No change needed | Matters already stacks into labelled cards below 640 px; Notices, Hearings and Intake are cards or rows at every width. |
| Drafting lists recent drafts with New draft | `Missing` | No endpoint lists drafts across matters. |
| Ask Workspace: question box ready on arrival with a default scope | `Partially implemented` | One click instead of three. A conversation is created with its scope on the server, and seventeen specs, four production-only, drive the explicit flow. |
| Ask Workspace: archived conversations under "Earlier" | Owner decision | A spec that runs in production asserts the list shows every conversation the server counts, archived ones included. |
| Admin opens on People, Roles and Teams; audit export, storage and readiness on their own pages | Owner decision | The Admin page's links and cards are asserted by production-only specs. |
| Calendar provider status moves to Admin | Owner decision | The names of the missing settings shown on Calendar are asserted in production (17 October 2026). Rule R2 says a setting's name does not belong on a lawyer's screen; the two conflict. |

### Proof

| What | Where |
|---|---|
| The short form; the optional fields hidden from the keyboard and a screen reader until opened; saved when closed again; a mistake opens the section; the next opening starts short | `components/app/NewMatterDialog.test.tsx` |
| Cause list opens on tomorrow with the list loading, then shown; a filter change still clears it | `app/app/cause-list/page.test.tsx` |
| Percentages shown for stored basis points; a typed percentage sent as basis points; an unchanged rate sent as nothing; a value that is not a percentage refused on its field | `app/app/admin/matter-billing/page.test.tsx` |
| One-click start through the server's own scope search; nothing started when that scope is not offered | `components/assistant/WorkspaceAssistant.test.tsx` |
| All four in a browser, with the saved matter read back through the edit form and the stored rates read back after a reload; New matter on a phone | `tests/e2e/ux-rework-2026-12-05-forms.spec.ts` |

The spec has four desktop cases and one phone case, all local-only, pinned
in the spec inventories; the app projects list 859 desktop and 91 phone
cases. Eight existing specs that fill an optional New matter field open More
details first through `tests/e2e/support/new-matter.ts`. One of them,
`ram-2026-07-15-prod.spec.ts`, is production-only and could not be run
locally; its local twin with the same edit passed. On 5 December 2026 the
cases of fourteen existing spec files that touch these four screens ran on
the loopback stack from this branch and passed.

Bulk import was not changed and neither was the server, and the form sends
the same record for the same input (the unit test compares the whole
request), so the existing import tests still describe both writers.

### What the independent review changed

An independent review of the Phase 4 diff, run after the unit tests and the
browser cases were green, found seven defects. All were fixed before commit.

- **A spec that runs in production could latch onto the wrong answer.** The
  Cause list now asks for tomorrow's list by itself on arrival. The cause
  list journey in `ram-2026-12-02-cause-list.spec.ts` waited for the first
  preview response of any kind after clicking Preview, so it could read
  tomorrow's rows instead of its own day's; `all-modules-regression.spec.ts`
  had the same loose wait. Both now wait for the answer to the request they
  make.
- **Optional values from an abandoned attempt were saved unseen.** Closing
  New matter with Escape or a click outside keeps what was typed. With the
  optional fields hidden, the next attempt could save an earlier CNR, status
  or hearing date that was never on screen. The section now starts open
  whenever one of its fields holds anything other than its starting value.
- **A second refused save left Create doing nothing.** The section opened on
  the first mistake only. It now opens on every refused save, and the cursor
  goes to the first field that needs fixing.
- **In development the Cause list stuck on "Loading the list…".** React's
  development mode mounts a page twice; the request started by the first
  mount was left with nothing listening. The arrival request is now made a
  moment after mounting and withdrawn if the page unmounts first. Production
  builds were not affected.
- **The Ask Workspace wording pointed "beside" a panel that is above it** on
  anything narrower than a large laptop, and gave no reason when the
  assistant is turned off. It now says "the search on this page" and says so
  when the workspace has not enabled the assistant.
- **The shortcut could replace scopes already picked.** It is now offered
  only until something has been picked by hand.
- **The user guide still described the old screens.** It now describes More
  details, the Cause list opening on tomorrow, and the one-click start.

Smaller points fixed: the Cause list no longer reads "0 rows" while loading;
the two new controls are 44 px tall at every width; the new spec no longer
builds a date that does not exist on 29 February.

### Found, not changed

- **The Cause list's tomorrow is the device's day.** The Hearings page uses
  the workspace's day from the server. For a person outside India the two
  can differ around midnight. The Cause list has always read the device's
  date; making it the workspace's day needs that day from the server.
- **The user guide says the Cause list has no per-row editor.** It has had
  one since the 2 December fix. Not part of this change.


### Done-when check

| Plan condition | Result |
|---|---|
| A new matter is created in three fields on desktop and phone | Not met as written: five fields and the court, on both. See the first row above. |
| The first screen of every list shows rows | Not changed. Owner decision. |
| Bulk import parity tests pass | Unchanged writers; existing tests apply. |

## 13. Phase 5 record

Branch `feat/ux-phase5-first-run-20261205`, stacked on the Phase 4 branch.
Local only: not pushed, not deployed.

### What a user sees

- **First steps.** The owner of a workspace with no matter lands on Home and
  sees three steps (create a matter, add its next hearing date, upload its
  first document) and one button. The button opens New matter directly. The
  work tiles show beside the steps only when something is waiting that hangs
  off no matter, such as an IP deadline. Once there is a matter the steps are
  gone.
- **Sign-in.** The work email comes first. "Company slug" and "Workspace
  slug" read "Workspace address" on sign-in, forgot password and new
  workspace, with an example and where to get it. The messages for an empty
  or taken address use the same words.

### Corrections to the plan

**Correction 11: the first steps are on Home, not Today.** Home is the landing
page (Correction 3), so that is where a new owner arrives.

**Correction 12: only the owner is shown the first steps.** Walls,
restrictions and team scoping hide matters from everyone except the owner. A
new associate in a firm with three hundred matters can see none of them; that
person is told "No matters assigned to you yet. Ask an admin to add you to a
matter.", which is what the Matters page already says, and is not told the
workspace is empty.

### Not built in this phase

| Plan item | Status | Why |
|---|---|---|
| Public home page: one benefit sentence, six grouped features, half the length | Owner decision | The page states claims about a legal product under the existing claim rules, and about 1,270 lines of browser spec assert its present wording and structure. New public wording should be read by the owner before it is built. |
| Every empty page states what appears there and gives one button | `Partially implemented` | Home only. The other pages keep their present empty states. |
| Sign-in asks for the workspace only when the email belongs to more than one | `Missing` | Needs the server to look up workspaces by email without revealing whether an email is registered. The form still asks for both. |
| Steps two and three guided after the first matter | `Missing` | The card goes once a matter exists; the matter's own Overview asks for a hearing. |

### Proof

| What | Where |
|---|---|
| Three steps and one button for an owner; neither tiles nor steps until the count is known; nothing claimed when the count failed; an admin, member or viewer who sees no matter is not told the workspace is empty; work that hangs off no matter still shown | `app/app/page.test.tsx` |
| New matter opens once from its link and takes the marker out of the address | `components/app/NewMatterDialog.test.tsx` |
| The label, order and messages on the three forms | `sign-in/SignInForm.test.tsx`, `sign-in/NewWorkspaceForm.test.tsx`, `account/forgot-password/page.test.tsx` |
| A fresh workspace reaches its first matter from the steps; a reload does not reopen the form; a colleague who can see no matter is not shown the steps; the three forms in a browser | `tests/e2e/ux-rework-2026-12-05-first-run.spec.ts` |

### What the independent review changed

An independent review of the Phase 5 diff found seven defects. All were fixed
before commit.

- **"Sees no matter" was treated as "the workspace has none".** See
  Correction 12. The first version would have told a walled or unassigned
  colleague "Your workspace is ready. It has no matters yet." and hidden any
  IP work waiting for them.
- **A sentence on sign-in was false.** It said the workspace address is in
  the invite email. The invite email does not contain it. It now says the
  firm chose it when it set up CaseOps and to ask the workspace admin.
- **"Slug" still reached the screen** in the message for an empty address and
  in the server's message for a taken one. Both now say "workspace address".
- **A new workspace flashed the work tiles before the steps,** and after the
  first matter the steps came back for a moment from a remembered count. The
  page now shows a neutral loading row until the count is known and fresh.
- **When the count failed the page still said "No matters yet".** It now
  shows the error and claims nothing.
- **The address was cleaned in a way the router did not see,** so the marker
  could come back. It is now replaced the way the framework documents.
- **The spec claimed more than it proves.** Its header now says what the
  accessibility sweep covers and what it does not.

## 14. Phase 6 record and close

### Accessibility

`tests/e2e/ux-rework-2026-12-05-first-run.spec.ts` runs the automated WCAG 2.1
A and AA rules over every surface this rework changed, with its menus open:
sign-in, Home with the first steps, New matter short and with More details
open, Home with every sidebar group open, the search box with results listed
and one picked, the user menu, a matter with More closed and open, the matter
Hearings tab, the Cause list, Hearings, Ask Workspace before a conversation
and Admin matter billing; and on a phone the first steps, the drawer with
every group open and a matter with More open. It fails on any serious or
critical finding.

The first run found four, all fixed:

- Small muted text on the tinted background was 4.39:1. This hit the sidebar
  group headers while hovered, the Home tile labels while hovered, and the
  bench strategy notice, which is a legal caution. They use the darker muted
  colour (5.91:1).
- The matter header's list of facts nested each term and value one level too
  deep for a list of terms. The icon now sits inside the term.
- With the user menu open the rest of the page was marked hidden from
  assistive technology while its links could still take focus. That menu is
  no longer modal.

A later run, on 5 December 2026, met one more after an audit export: the text
of the green notice was 4.26:1 on its tint. The fault was not that page's. It
was in every coloured notice in the product, because notices are drawn by a
library (sonner) in the library's own colours. The numbers are worked out
from its stylesheet; the automated rule's own readings in a browser, on a
local build, agree to within 0.01 before and after:

| Notice | Text on its tint, before | After | Border against the page, before | After |
|---|---|---|---|---|
| Success | 4.26:1 | 7.41:1 | 1.11:1 | 4.40:1 |
| Information | 4.35:1 | 7.98:1 | 1.19:1 | 4.24:1 |
| Warning | 3.08:1 | 6.08:1 | 1.12:1 | 4.77:1 |
| Error | 4.35:1 | 7.62:1 | 1.18:1 | 5.03:1 |
| Plain | 17.93:1 | not changed | 1.12:1 | not changed |

The floor is 4.5:1 for text. The close button takes the same two colours as
the text, and a description takes the title's colour, so each has the same
reading; under the pointer the close button turns near-white and reads
6.07:1 to 8.23:1. An action button inside a notice keeps the library's white
on near-black, 17.93:1. The app raises only success and error notices today
(340 and 366 call sites); no screen raises a warning, an information or a
plain notice.

Fixed on branch `fix/notice-contrast-20261205`, stacked on the follow-ups
branch of section 15, local only. One rule in `app/globals.css` gives each type house colours: its
lightest tint, its 700 shade for text, and the lightest shade that keeps the
border at 3:1 against the page (success 500, information brand 500, warning
600, error 500). Information uses the brand scale because the theme has one
information shade and no tint for it. No colour was added. The rule sits
outside the stylesheet layers and is more specific than the library's own,
because the library adds its stylesheet to the page after ours. The notice
list names the light theme outright, which is the library's default, so the
library's dark colours cannot replace these.

Proof: `lib/toast-contrast.test.ts` reads the installed library's stylesheet
and our rule, computes every ratio above and fails on the library's colours.
`tests/e2e/ux-rework-2026-12-05-toast-contrast.spec.ts` raises a success and
an error notice from Notification preferences on the loopback stack, holds
each fully shown, and requires the automated contrast rule to pass it and
its colours to be the house colours; it shows the three kinds no screen
raises by changing the type on the live notice. The border's ratio is
computed; the browser check confirms its colour. Not checked: a notice with a
description in a browser, a title that wraps onto a second line (the rule
gives no verdict on one), a phone, and the deployed build. The plain notice
keeps the library's neutral colours and its 1.12:1 border; nothing raises
one.

The review of that fix found one more fault, in keyboard focus. The library
removes the outline from a notice and from an action button inside one, and
its stylesheet outranks the product's own focus outline. What it leaves is a
ring of 20% black around the notice, 1.59:1 to 1.61:1 against the page, and
one of 40% black around the button, 2.80:1 to 2.85:1 against the notice. A
focus indicator needs 3:1. In a browser, reached with the keyboard alone, the
notice and the action button showed no outline; the close button already
showed the product's.

Fixed on the same branch by a second rule in `app/globals.css` that restores
the product's outline on both (2 px, `--color-brand-500`, 2 px clear of the
edge): 3.99:1 to 4.43:1 against the page and 4.04:1 to 4.43:1 against every
notice colour. The library's ring stays, between the edge and the outline.
`lib/toast-contrast.test.ts` holds the rule to the same two values as the
product's own focus rule and computes those ratios. A second case in the
browser spec raises a notice with Enter on Save, goes to it with Alt+T and
Tab, and requires the notice, its close button and an action button to show
exactly the outline Save showed. The action button in that case is added to
the live notice: the one screen that raises a notice with an action button
(a hearing's Outlook sync, refused) needs a connected Outlook account to
reach. Not checked: that real notice, any browser but Chromium, a phone, a
screen reader, the deployed build.

Left as the library has them: the list that holds the notices takes focus on
Alt+T and shows nothing itself (the notices open out when it does); a fourth
and later notice can be reached with Tab while it is hidden behind the first
three; and reaching a notice with Tab alone, without Alt+T, does not stop
its four-second clock.

Also checked by test in earlier phases: every new control is reachable and
operable by keyboard (the search box, the sidebar groups, More on a matter,
More details on New matter), and each is at least 44 px tall on a phone.

Not done: a pass at 200% zoom, a pass with a screen reader on a device, and
any check on the deployed build.

### What needs people, and was not done

| Item | State |
|---|---|
| Five-task test with three lawyers new to the product (NFT-028) | Not done. Appendix C is the script. There is no Phase 0 baseline either, so "wrong clicks down by half" cannot be measured yet. |
| Re-test with the testers whose earlier reports this plan reverses | Not done. |
| Proof on the deployed build at three widths (NFT-027) | Not done. Nothing in this rework is deployed. |
| Release sign-off | Not started. No verdict is issued, because there has been no release. |
| Telling the GBA Law Office that a completed matter now reads "Disposed" | Not done. Owner's call. |

### Decisions for the owner

Each of these would change something a tester verified, or is a product
choice. None was built in Phases 1 to 6. **The owner decided all seven on
5 December 2026; section 15 records what was built.**

1. Collapse the Matters and Notices filters behind a Filters button
   (section 12).
2. Move audit export, storage and readiness off the Admin page, and open
   Admin on People, Roles and Teams (section 12).
3. Take the names of missing settings off the Calendar page (section 12; rule
   R2 says they should go, a production check says they stay).
4. Collapse archived Ask Workspace conversations under "Earlier"
   (section 12).
5. Rewrite the public home page (section 13).
6. Whether an ethical wall should also hide the client's name from the walled
   person on the Clients page and in search (section 10).
7. Whether to move Dispose into a matter menu, accepting an edit to
   twenty-four specs, twelve of them production cleanup paths (section 11).

### Where the work is

As the follow-ups ended, before the stack was rebased. Section 16 has the
current branches and pull requests.

Ten commits on stacked branches in one worktree, none merged:

| Branch | Commit | Holds |
|---|---|---|
| `docs/ux-rework-phase0-20261204` | `653f2416` | Phase 0. Pushed; draft pull request 728. |
| `feat/ux-phase1-language-20261204` | `12c8e586`, `3c856651`, `e4b06d29` | Phase 1 slice 1. First commit pushed (draft pull request 730); the other two local. |
| `feat/ux-phase1-ip-admin-labels-20261204` | `3571d252` | Phase 1 slice 2. Local. |
| `feat/ux-phase2-navigation-20261205` | `75627287` | Phase 2. Local. |
| `feat/ux-phase3-matter-page-20261205` | `a2c937cd` | Phase 3. Local. |
| `feat/ux-phase4-forms-20261205` | `e04c2ab9` | Phase 4. Local. |
| `feat/ux-phase5-first-run-20261205` | `ef6631cd` | Phases 5 and 6. Local. |
| `feat/ux-followups-20261205` | this commit | The follow-ups of section 15. Local. |

Pushes are held until the release in progress on `main` closes, because
pull-request checks and production verification share the same runners.
After that: rebase onto `main`, recount the spec inventory from a real
listing, push, and run the full checks. The long evidence test and the full
unit run were last run whole at Phase 2; later phases ran the affected
suites, the audits and the inventory.

## 15. Follow-ups record (owner decisions of 5 December 2026)

Branch `feat/ux-followups-20261205`, stacked on the Phase 5 branch. Local only:
not pushed, not deployed.

### The decisions

On 5 December 2026 the owner decided all seven items listed at the end of
section 14.

| Item | Decision |
|---|---|
| Matters and Notices filters behind a Filters button | Build it, on a phone and a tablet; a laptop stays as it is. |
| Admin opens on People, Roles and Teams | Build it. |
| Setting names off the Calendar page | Build it. |
| Archived Ask Workspace conversations under "Earlier" | Build it. |
| Public home page | Draft the wording for approval first; change nothing on the site. |
| A wall also hides the client | Build it. |
| Dispose into a matter menu | Build it, accepting the edits to specs that run in production. |

### What a user sees

- **A wall also hides the client.** A person who is walled from at least one
  of a client's matters, and can open none of that client's matters, is not
  shown the client: not on Clients, not in search, not in a picker, a tag
  suggestion or Ask Workspace, and not at the client's own address, which
  answers as if the client did not exist. A person who can open another
  matter of that client already knows the client and still sees it. A client
  whose matters are only restricted or team-scoped, with no wall, is still
  listed. The owner sees every client. A conflict check still finds such a
  client, and any matter the reader cannot open: the reader is told that a
  record they cannot open matched, the check stays pending, and only someone
  who can see every match can decide it.
- **The IP portfolio and a matter's client, lawyer and team.** A person may
  be allowed to open an IP record whose linked matter they cannot open. The
  trademark portfolio names that matter's client, responsible lawyer and team
  only to a person who can open the matter. For anyone else the record stays
  in the portfolio without them: the Client, Responsible lawyer and Team
  columns read "Not linked", "Not assigned" and "Firm-wide", as for a matter
  that has none; the client, lawyer and team filters and the search box do
  not find the record by them; the export leaves those cells empty; and
  Client families counts the record among the ungrouped applications. This
  is the matter's own rule, so it holds for a matter that is walled,
  restricted or team-scoped against the reader, and for the older typed
  client name that has no client record. The owner sees everything. Built on
  branch `fix/ip-portfolio-client-wall-20261205`, stacked on this one.
- **Calendar.** When Outlook, Google Calendar or Gmail is not set up the page
  says so in a sentence and says where an admin can see what is missing
  (Admin, Integrations). It names no setting.
- **Ask Workspace.** "Recent conversations" lists the conversations in use.
  The ones a person cleared sit under "Earlier conversations", closed on
  arrival, counted, and paged to the end. An earlier conversation opens to
  read, download or delete. It shows no question box, no Apply scope and no
  action buttons, because the server refuses all three on a cleared
  conversation; it offers "Start a new conversation" with the same records
  and the same name.
- **Matters and Notices on a phone or tablet.** Below 1024 px the list comes
  first. On Matters the filters open from "Filters", which counts the filters
  in force, and close again on Apply or Reset; the list's own search box
  stays on screen. On Notices the Search field stays and the other five
  filters open from "Filters". At 1024 px and wider both pages are unchanged.
- **Search.** Typing "new matter" (or "create", "add", "matter") lists a
  "New matter" action first, for a person who may create matters. It opens
  the form, also when the Matters page is already on screen.
- **Matter actions.** "Dispose matter", and "Reopen matter" once it is
  disposed, are in a "Matter actions" menu in the matter header, on every
  matter page. They are no longer on the Overview's summary card. An edit
  left open on the Overview ends when the matter is disposed. The Matters
  list keeps the Dispose or Reopen button on each row.
- **Admin.** The page opens on People, roles and teams: Employees, Roles and
  Manage teams. Below them the other admin pages are grouped as Records and
  audit, Connections and messages, and Reference and feedback, each with one
  line on what it is for. Audit trail export, Storage and Enterprise
  readiness are pages of their own under Admin. External portal access,
  ethical walls and the AI controls stay on the Admin page.
- **Two more places read in words.** The firm billing ledger's event, and
  the reason an order was not read for things to comply with.

### A defect this work found and fixed

**The default audit trail export could not be saved from the browser.** The
download helper introduced on 2 December 2026 refuses a file name whose
extension is not on its list, and ".jsonl" was not on it. JSONL is the
export's default format, so the request succeeded and the page then showed
'Download name "audit-export.jsonl" has no file extension.' CSV worked. No
test saved a JSONL file, and no browser spec pressed the button. Found when
the new browser spec pressed it on the moved page.

- Root cause: an allow-list of extensions with one produced format missing.
- Fix: ".jsonl" is on the list, and the export's content type maps to it.
- Adjacent paths checked: every other name the app builds for a download
  ends in an extension on the list; the matter audit export is a plain link
  the browser saves under the server's name and never used the helper.
- Regression proof: `lib/download.test.ts` (the server's `.jsonl` name is
  kept and saved), `admin/audit-export/page.test.tsx` (a file is handed to
  the browser for JSONL and for CSV, and no error is shown), and the browser
  spec below (a download with a `.jsonl` name).
- Verdict: `Inconclusive`. It is proven on the loopback stack only. Exporting
  is owner-only, so the deployed build needs a run signed in as a workspace
  owner. Until this ships, the JSONL export on the deployed build fails in
  the browser and the CSV export works.

### Two defects fixed on the stacked branch

Branch `fix/ip-portfolio-client-wall-20261205`, stacked on this one. Local
only: not pushed, not deployed.

**The IP portfolio named a matter's client to a person who could not open the
matter.** A person may hold an IP record whose linked matter is walled or
restricted against them. The portfolio gave that person the matter's client in
each row, in Client families, through the client filter and the search box
(which confirmed a name by returning the record) and in the export.

- Root cause: IP docket access does not inherit matter access, and the
  portfolio read the linked matter's client with a firm check only, in every
  place that reads it.
- Fix: one gate, the matter rule itself (`visible_matters_filter`), on each
  of those reads. The export takes its client from the same rows.
- What the reader sees instead: the record stays in the portfolio with no
  client, exactly as a record that never had one. Client families counts it
  among the ungrouped applications, so every record is in one family or in
  that count, and the count is the same on every page of the list.
- Extended on 6 December 2026 at the owner's request: the matter's
  responsible lawyer and team gave away who runs the matter in the same
  places (rows, export, register report, the lawyer and team filters, and
  search). They go through the same gate, built once per statement, and read
  as a matter that has none. The page then says "Not assigned" and
  "Firm-wide", its words for a matter with no lawyer or team; for a matter
  hidden by team scoping "Firm-wide" is not true. Changing those words would
  tell the reader which matters are closed to them, which the client rule
  avoids, so it is left for the owner.
- Wider than the wall: the gate is the matter rule, so it also holds for a
  matter that is only restricted or team-scoped against the reader. Such a
  client is still listed on Clients; the portfolio does not say which record
  is theirs.
- Limit, for the owner: this hides the matter's client record, not what the
  IP record itself says. A mark's proprietor or applicant is often the
  client, and a person allowed to open the IP record reads it there. Keeping
  the client from that person needs a wall on the IP record as well.
- Adjacent paths checked: the portfolio register report is built from the
  same rows, so it carries the same client or none (tested); a saved view
  stores the filter text its author typed and reads no client; the page
  already shows a record without a client and a count of ungrouped
  applications, so no screen changed; no browser spec reads the Client column
  or Client families as anyone but the owner, so none was edited.
- Regression proof: `test_ip_portfolio_client_wall_20261205.py`, on SQLite
  and on PostgreSQL. Every case that reads as the walled person fails on the
  code before the fix. It covers a wall, a restriction, team scoping, the
  typed client name, a client with one matter open and one walled, the client
  returning when the wall goes, and the list and the families agreeing under
  seven filters; and, for the lawyer and team, the rows, the register report,
  both filters, search by either name, the export, team scoping, and their
  return when the wall goes.
- Independent review: a second reading of the whole change found no way left
  for the walled person to learn or confirm the client, and no error in the
  families view. It led to one gate and one client lookup per record in the
  grouped view where there were several, to no extra query when rows are
  loaded, to the cases for team scoping, for two families that share a name,
  for the register report and for the list and the families agreeing, and to
  corrected numbers in the plan test.
- Verdict: `Inconclusive`. Proven at the API on SQLite and on PostgreSQL.
  There is no browser case and nothing has run on the deployed build.

**Client families read the whole portfolio once per record.** Found by the new
PostgreSQL plan test, for the owner as well as for a walled person, so it
predates this work. The client-families plans had never been checked: the
earlier plan tests read the families grouped by mark.

- Root cause: the client a record is grouped under is worked out per record,
  so PostgreSQL has no statistics for a test on it. It expected "has no
  client" and "belongs to this one family" to match about one record, and
  with that estimate joined the applications and marks by a sequential scan
  per record. On 1,000 records the ungrouped count read the applications
  table 100 times for the owner and 550 times for the walled admin. This is
  the failure behind the portfolio timeouts of 6 November 2026, on a path
  that fix did not cover.
- Fix: each record's client family is worked out once in a materialised step
  and read as a plain column; every later join is by primary key. Mark
  families are unchanged.
- Regression proof: `test_ip_portfolio_client_wall_postgres_20261205.py`.
  Its plan check fails on the earlier shape and passes on this one.
- Still true: Client families looks up the client of every record in scope on
  each request, which grows with the portfolio in a straight line. That
  lookup predates this work and now runs once per record for each of the
  view's three reads.
- Verdict: `Inconclusive`. Measured on a local PostgreSQL 17 only.

### Corrections to the plan

**Correction 13: Dispose moves on the matter page only.** The Matters list
keeps its row button. Removing it would take the one-step route away from the
page where several matters are closed in a sitting, and the plan item named
the summary card.

**Correction 14: on Notices the Search field stays out from behind the
button.** The plan asks for "one search box, filters behind a Filters
button". Notices has one search field and it is the control most used on a
phone, so it stays on screen.

**Correction 15: the moved Admin cards are not in the sidebar or the search
box.** Both are generated from the catalog, and a production check compares
the whole sidebar with a fixed list. The three pages are reached from the
Admin page.

**Correction 16: the matter code is not generated.** The only source for a
suggestion is the code of another matter with its number raised by one. That
is a guess placed in a required reference field, and a firm that numbers by
court or by year would get codes from the wrong series without noticing.
Suggesting a code needs the firm's own numbering rule, which is a product
decision.

**Correction 17: a conflict check keeps scanning the whole firm.** Hiding
walled clients and matters from the scan would let a real conflict pass
unseen. The rule is applied to what a reader is shown and to who may decide
the check, not to what the scan compares.

### Not built

As the follow-ups ended. Section 16 closes each of these rows: the stored
codes, the Hearings and Intake filters, notices in search and New notice are
built there; the home page and the matter code are closed by decision.

| Item | Status | Why |
|---|---|---|
| Public home page | Draft for approval | `docs/marketing/HOME_PAGE_WORDING_DRAFT_2026-12-05.md`: the proposed wording, where each required public limit goes, eight decisions for the owner, and the checks a build would touch. |
| A generated matter code on New matter | `Missing` | Correction 16. |
| Notices and documents in the search box | `Missing` | A notice has no page of its own to open, and no endpoint searches documents across matters. |
| New hearing, New draft and New notice from the search box | `Missing` | None of those forms opens from a link yet. New matter does, and is offered. |
| Four stored codes still shown: three on the IP page, and the priority of an intake request | `Partially implemented` | The IP page was changing in the release this work waited behind. Any edit to the Intake page must come with a data-map update under the data-governance gate, which a one-word label does not justify on its own. `raw-code-display-audit.test.ts` lists the four. |
| Filters button on Hearings and Intake | `Missing` | The decision covered Matters and Notices. |
| Bulk tagging only after rows are selected | `Missing` | The Matters table has no row selection. |
| The client of a linked matter in the IP portfolio | Built after this table was written | Branch `fix/ip-portfolio-client-wall-20261205`, stacked on this one; see "What a user sees" and "Proof". |
| The responsible lawyer and team of a linked matter in the IP portfolio | Built after this table was written | Same branch and gate as the client; see "Two defects fixed on the stacked branch". The row still carries the linked matter's id, which is the IP record's own link. |
| A taken client name | Known limit | A walled person who tries to create a client under a hidden client's exact name is told the name is in use. Allowing the duplicate would give the firm two records for one client. Pinned by a test named as a limit. |

### Specs that run in production and were edited

Each was changed to follow the new screen and nothing else, and its twin that
runs on the loopback stack was changed the same way and run.

| Spec | Why |
|---|---|
| `ram-2026-08-11-bugs.spec.ts` (BUG-001) | At 390 px it now requires the Filters button on screen, opens the filters, and checks every filter on screen as before. It also reopens through Matter actions. |
| `ram-2026-09-05-bugs.spec.ts`, `ram-2026-09-10-hearings.spec.ts`, `ram-2026-09-04-bugs.spec.ts` | Open the filters before searching by matter code at 393 and 768 px. |
| `uday-2026-11-29-bugs.spec.ts` | Opens the filters before the tag menu at 390 px. |
| `ram-2026-12-02-assistant-conversations.spec.ts` (Bug-006) | "Every conversation is reachable" now means both lists: each is paged to the end and held to the server's count for it, and the two counts must add up to the server's total. |
| `ram-2026-10-17-calendar-readiness.spec.ts`, `hari-2026-06-08-bugs.spec.ts` | The plain sentences; no setting name anywhere on the page. |
| `ram-2026-07-15-prod.spec.ts`, `ram-2026-07-22-prod.spec.ts` and thirteen specs or helpers that retire their own test matters | Dispose and Reopen through Matter actions (`support/matter-menu.ts`). |
| `ram-2026-08-16-prod.spec.ts` | Its block on writes lets the Cause list's opening preview through. It has no twin; run by hand on the loopback stack in its local-bootstrap mode, the walk passes with the allowance and fails without it. |

`ram-2026-07-29-prod.spec.ts` checks eight Admin links by name and address at
360 px. It was not edited: the eight keep their names and addresses.

### Proof

| What | Where |
|---|---|
| The client rule: who loses which client, the 404 that matches a client that does not exist, linking, unlinking and naming on a new matter, pickers, tag suggestions, Ask Workspace, conflict checks cut to what the reader may open and decidable only by someone who sees every match, a patent family keeping its own client, the client returning when a matter opens or the wall goes, another firm, every module that reads clients with its reason, and how many times each composes the rule | `apps/api/tests/test_client_wall_visibility_20261205.py` |
| The portfolio's client, responsible lawyer and team for a walled admin and for the owner: rows, Client families and their paging and counts, the client, lawyer and team filters, search, the export and register report, their return when the wall goes, the typed client name, a restricted and a team-scoped matter, and where the portfolio composes the matter rule | `apps/api/tests/test_ip_portfolio_client_wall_20261205.py` |
| The same portfolio reads planned on PostgreSQL for a walled admin and for the owner: 1,000 records, 858 linked to 200 matters of 50 clients, 100 matters walled, with retained revoked walls and grants; no read rescans the portfolio per record, and each family is the size that reader may see | `apps/api/tests/test_ip_portfolio_client_wall_postgres_20261205.py` |
| A hidden conflict match drawn as one plain line, with no decision offered | `components/matters/ConflictCheckCard.test.tsx` |
| Earlier conversations: the two lists, counts, paging, clearing, read-only view, starting anew, deleting, a failed read said out loud | `components/assistant/WorkspaceAssistant.test.tsx` |
| The Filters button: classes that hide and show, the count, closing on Apply and Reset, staying open on a refused range | `matters/page.test.tsx`, `notices/page.test.tsx` |
| The New matter action and the form answering its link on an open page | `components/app/WorkspaceSearch.test.tsx`, `components/app/NewMatterDialog.test.tsx` |
| Matter actions: one item, the reasoned confirmation, both lists refreshed, focus returned, no menu without the capability | `components/matters/MatterActionsMenu.test.tsx` |
| Admin: the four groups in order, every link's name and address, a group dropped when empty, the three moved cards gone and their requests not made | `admin/page.test.tsx` |
| The three moved pages, each with the tests written for its card | `admin/audit-export/page.test.tsx`, `admin/storage/page.test.tsx`, `admin/storage/page.list-caps.test.tsx`, `admin/readiness/page.test.tsx` |
| The JSONL download | `lib/download.test.ts` |
| All of it in a browser: the walled colleague on Clients, in search, at the client's address and on a conflict check, with the owner reading the same check whole; Earlier conversations; Filters on a tablet and a phone and absent on a laptop; the search action; Matter actions by keyboard; the Admin pages and the saved export; no serious accessibility finding on the new surfaces | `tests/e2e/ux-rework-2026-12-05-followups.spec.ts` |

Not run locally: the PostgreSQL-only API tests (the client rule is plain SQL
with no database-specific construct, but it has not been run on PostgreSQL,
and the retrieval path that composes it runs only there), and the specs that
need Docker, among them twelve statute-catalog cases in
`ram-2026-09-05-bugs.spec.ts` whose catalog is seeded only in that stack.
Every browser case for the client rule is local; nothing here has run on the
deployed build. The portfolio change has no browser case: the page already
shows a record without a client, and it is proven at the API on SQLite and
planned on PostgreSQL.

### What the independent review changed

An independent review of the whole diff, made after the tests were green,
reported nineteen findings. It found no fault in the client rule's own query.
What it changed:

- **Conflict checks named the hidden client, and walled matters too.** The
  scan compares a matter's parties with every client and matter of the firm,
  and showed every match to whoever ran it or later opened the matter. The
  scan still covers the whole firm, because missing a real conflict is the
  failure the screen exists to prevent. What a reader is shown is now cut to
  what they may open: every match they cannot see becomes one line, "A record
  you cannot open", with no name, kind, count or closeness, and the check
  stays pending. A person who cannot see every match cannot clear, waive or
  mark it, and is offered no button to try.
- **A patent family could not be corrected by a writer later walled from its
  client.** The family record already shows that client to anyone who can
  open it. Its own client is accepted again; a different hidden client is
  still refused like one that does not exist.
- **The list of client readers proved too little.** It checked that a module
  mentions the rule, not how often. It now holds the number of places each
  module composes it, and there are tests for unlinking a hidden client, for
  naming one on a new matter, and for the patent family case.
- **Earlier conversations could be lost without a word** when a conversation
  was started before that list had loaded, and a conversation cleared in
  another tab left a row behind after it was deleted here. Both fixed. The
  note about an unread list is no longer shown when the assistant is switched
  off.
- **Focus was dropped when the Matters filters closed.** It goes to the
  Filters button.
- **Three sentences said something untrue or pointed at nothing.** "The
  document's text is still being read" was also shown for a scan that needs
  OCR and for a file with too little text; it now reads "No readable text has
  been found in this document yet". "Automatic Gmail import is off until that
  setup is finished" could appear with no setup named above it; it now stands
  on its own. The recorded reason "Clear scope" needs no confirmation said the
  conversation stays in the list; it now says where it goes.
- **A capability name was still on the Admin page** ("portal:invite"), the
  Storage page skipped a heading level, and the line under Data governance
  left out export trials.
- **The home page draft** said every required limit stays on the page, which
  is true of all but the one that is in the user guide today, and stated that
  restrictions override a person's role without the owner's exception.
- **A check in the Bug-006 production spec could pass before the list had
  loaded.** It now waits for the list's own response.

Recorded and not changed, each for the owner:

- **The IP portfolio could name a walled client.** It showed the client of
  the matter an IP docket is linked to, in its rows, its group-by-client view,
  its client filter, its search and its export, to anyone who may open the
  docket, including a person walled from that matter. Settled after this
  review on branch `fix/ip-portfolio-client-wall-20261205`: the portfolio
  names a matter's client only to a person who can open that matter, and the
  plans were checked on PostgreSQL. SEC-038 stays `Partially implemented`
  because none of it is deployed.
- **An IP control review filtered by team counts the matters a reviewer
  cannot open.** Creating a review with a team filter keeps the reviewer's
  IP records whose linked matter is in that team, read with a firm check
  only, so the size of the sample can show that a hidden matter is in the
  team. Leaving those records out would also leave them out of the review,
  so this is for the owner; not changed (`ip_operations.py`,
  `_apply_control_review_filters`).
- **Four smaller things in the portfolio, found by the same work and not
  changed.** An export a person made before a wall went up stays theirs to
  download. A saved view shared with a team shows its members the client name
  or search text its author typed. A row names only the client marked
  primary, while Client families falls back to the oldest linked client and
  the filter matches any linked client, so a matter with no primary client is
  grouped under a client its row does not show. Two typed client names that
  differ only in capitals share one family key and are listed as two
  families.
- **A taken name is still refused.** A walled person who tries to create a
  client under a hidden client's exact name is told the name is in use.
  Allowing the duplicate would give the firm two records for one client. The
  behaviour is pinned by a test named as a known limit.
- **A communication can be saved against any client id.** The id is not
  checked against the firm or against the rule. This is on `main` today and is
  a defect of its own, not part of this change.
- **Every success notice was 4.26:1 on its tint,** under the 4.5:1 the product
  holds small text to. The accessibility sweep met it after the audit export.
  Fixed for every kind of notice on branch `fix/notice-contrast-20261205`;
  section 14 has the numbers and the proof. The audit export page is now
  checked with the notice on screen.
- **The Admin page has two top-level headings,** its own and the "More admin
  controls on the way" panel's, and that panel still announces work to come.
- **Other pages still name machinery:** the matter Documents page says
  "Google Drive OAuth is not configured", and the user guide still calls the
  ethical-walls card on the Admin page "Coming soon".
- **On a phone or tablet, bulk tagging and Manage tags sit behind the button
  named Filters,** because they share its panel.

### What the first full browser run changed

The app suite did not start on this branch until ten hours after the push,
behind a long queue. It then failed three cases, each a fault of this work.
A read of every spec that runs only in production followed, because no
workflow runs those before a deploy; it found one stale expectation and one
defect in the product. A case of this branch's own then failed once on a
pull request stacked on it.

- **The guide's date.** The Product Guide catalog moved to 5 December 2026.
  `public-content.spec.ts` kept "2 December 2026" as a literal and failed. It
  expects the new date, and the guide's unit test now checks that the page
  shows the catalog's date and that the browser spec expects that same date,
  so the next catalog edit fails in seconds.
- **A status in words.** The outside-counsel portal shows an invoice as
  "Needs review"; `oc-portal.spec.ts` looked for `needs_review` and failed. It
  expects the words and checks the code is not on the page.
- **Year view on a phone.** The schedule switcher is one more row above the
  Calendar. At 375 by 812 px, right after tapping Year, January was under the
  half on screen that the Year view journey requires (ENH-017), and the phone
  run failed. Below 768 px the switcher now sits close to the title and the
  title's one-line description is left out, which moves the grid up 48 px.
  With that, January measures 66% on screen. Take the 48 px away again and it
  is 49%; on `main`, without the switcher, the same sum gives 75%. Wider
  screens are unchanged.
- **A refused save lost its reason.** An edit left open is closed when the
  matter becomes disposed, because Dispose moved to the matter's menu. The
  same rule fired when a save was refused as stale and the reload showed that
  someone else had disposed the matter: "This matter changed in another
  session" appeared and went with the form a moment later. The edit now stays
  open while that message is shown, and on a disposed matter the message no
  longer says to reopen the editor, which is not offered there. Two unit
  tests cover the rule, which had none; the second fails on the earlier code.
- **The Cause list's opening preview read as a write.**
  `ram-2026-08-16-prod.spec.ts` blocks and counts every request that is not a
  GET while it walks the sidebar at 360 px. The Cause list now asks for
  tomorrow's list as it opens, with a POST that carries the filters, so that
  walk would have failed after deploy. The block lets that one request
  through. Run on the loopback stack in its local-bootstrap mode, the walk
  passes with the allowance and fails without it, naming that one request.
  The server only reads for it, and
  `test_cause_list_matter_fields_20261202.py` watches that it writes no audit
  entry.
- **A race in this branch's own search case.**
  `ux-rework-2026-12-05-followups.spec.ts` closes the New matter form and
  types in the search box at once. A closed form hands focus back to its
  button a moment later; if that lands after the typing, the box loses focus
  and its results close. The case failed once in CI, on a pull request stacked
  on this branch, at the first expectation after the typing. It did not fail
  as written in 25 local runs. With the hand-back delayed 100 ms it failed 4
  of 4 at that expectation, and passed 4 of 4 once the case waited for the
  button to have focus, which it now does. That shows the hazard and its
  cure, not what happened in CI.

- **A scan taken while a button was still brightening.** The accessibility
  case in `ux-rework-2026-12-05-first-run.spec.ts` scans the New matter form
  as soon as the forum default appears. The form's submit button is disabled,
  and dimmed, until then, and takes a moment to brighten once it is enabled. A
  scan inside that moment reads the dimmed colours on an enabled button and
  reports a contrast failure. It failed once in CI, on the closing branch, on
  that button, and passed 8 of 8 locally. With the button held dim for 1.2
  seconds after it is enabled, the case failed 3 of 3 with that same report,
  and passed 3 of 3 once the scan waited for animations that end to end,
  which this branch's two scans now do. The page is unchanged: a disabled
  control's dimmed look is outside the contrast rule, and the brightening
  lasts a fraction of a second.

Not settled by reading, so still open until a run on the deployed build:

- `smoke/prod.spec.ts` runs the accessibility rules and the 360 px overflow
  check on Home, Calendar and the sign-in page, all of which this work
  changed. Reading the source cannot say whether they still pass.
- `ram-2026-11-07-assistant.spec.ts` needs two retained conversations in the
  production workspace to be listed. Cleared conversations now sit under
  "Earlier conversations"; whether those two were ever cleared is production
  data.

Found on the way, on `main` today and not caused by this work:

- The sidebar list inside `ram-2026-08-16-prod.spec.ts` gives "IP client
  portal" a different capability from the Product Guide catalog and has no
  entry for "Forum aliases". It matters only to a user whose capabilities
  differ on those two.
- `hari-2026-07-02-prod.spec.ts` and its loopback twin accept `needs_ocr` as
  a state of a matter's notice row. The row shows that state as "needs ocr",
  so the alternative cannot match. It matters only when an uploaded notice
  needs OCR.

## 16. Closing record (6 December 2026)

Branch `feat/ux-closing-20261206`, stacked on the follow-ups branch. Not
deployed.

### The owner's decisions

Asked on 6 December 2026 how to close the rework, the owner decided:

| Question | Decision |
|---|---|
| How far to take the landing | Pull requests are opened and their checks made green; the owner merges. (By the owner's separate decision recorded on pull request 733, the release owner's session does the merges, sets their order and runs the next deploy.) |
| What else to build | Three groups and nothing beyond them: the remaining labels and filters, search and actions, and empty states with the documents card. |
| Public home page | Leave the site as it is. The wording draft stays a document. |
| A matter code filled in for the lawyer | No. It stays typed by hand. |

### What a user sees

- **Stored codes read as words.** The audit's list of sites still to do is
  empty. The last four were: on the IP page a provider's legal coverage, a
  self-test's result with its failure reason, and a reminder's channel
  ("In-app", not "in_app"); on Intake a request's priority. Three more on the
  IP page were outside what the audit reads and are also in words: the
  channels in the reminder preview and on a saved hearing, and the notice
  shown after a self-test.
- **Hearings and Intake on a phone or tablet.** Below 1024 px the hearings
  come first and the date filter opens from "Filters". On Intake the queue
  comes first and the status tiles open from "Filters"; choosing a status
  closes them and is counted on the button. At 1024 px and wider Intake is
  unchanged. On Hearings the total, with its cut-off notice, moved from
  inside the date-filter card to the line below it, at every width.
- **Notices in the search box.** A fourth group, after Clients, lists the
  notices that match, each with Received or Sent and its matter code. Picking
  one opens the Notices page on that notice: its own tab, the notice first
  and marked "Opened from search", the register searched by its subject. It
  works when the Notices page is already open, and Back then returns to
  where the person was.
- **New notice from the search box,** for a person who may add one. It opens
  the form.
- **Empty pages.** Hearings, Calendar, Drafting, Recommendations and
  Portfolio each say in one sentence what appears there and give one button
  to a person who may add the first one. A person who cannot create a matter
  is told whom to ask and is offered no button. Contracts and Outside counsel
  say theirs in one sentence.
- **Latest documents on a matter.** The Overview shows the three most recent
  documents, each opening the document, with a link to the rest. A matter
  with no documents shows no card.

### Found and fixed on the way

- **The Intake "All" tile counted the list as filtered.** Choosing a status
  made "All" read that status's count. It counts the whole queue.
- **Three access messages named a capability** ("intake:submit",
  "authorities:search", "teams:manage"). They say what to ask for in words.
- **The Calendar's empty state had two links to the same page.** It has one.

### Corrections to the plan

**Correction 18: a notice is opened through the register, by its id.** The
plan assumed a notice needs a page of its own before search can list it. The
Notices page is sent the notice's id, reads that notice, and shows it first
with its own actions. The id travels in the address; the subject, which can
be confidential, does not.

**Correction 19: no New hearing or New draft action.** Both are made on a
matter, so neither has a form that a link can open on its own. The search box
offers New matter and New notice.

**Correction 20: on Intake the counts are behind the button on a narrow
screen.** The status tiles are the page's filters and its counts at once.
Below 1024 px they open from "Filters"; the queue itself, which is what a
person on a phone came for, is on the first screen.

**Correction 21: the Notices empty state keeps "Create notice".** The header
button says "New notice". Renaming the empty-state button would put two
buttons with one name on the page.

**Correction 22: the Portfolio and the matter lists do not say the firm has
no matters.** They show the matters a person can open. The empty state says
"No matters to show".

**Correction 23: the audit of stored codes does not see everything.** It
reads the expressions a page renders. A list joined into text, and a notice
(toast), are outside it. The three such sites the review found on the IP page
are fixed; others of that kind may remain, so FT-137 stays `Partially
implemented`.

### Closed without building

Every item still open in sections 9 to 15 is closed here, built or not.

| Item | Closed as | Why |
|---|---|---|
| Public home page rewrite | Not built, by decision | The owner left the site as it is. `docs/marketing/HOME_PAGE_WORDING_DRAFT_2026-12-05.md` is kept. |
| A generated matter code | Not built, by decision | The owner keeps it typed by hand. |
| Documents and drafts in the search box; a Drafting page that lists drafts across matters | `Missing` | Each needs a new endpoint that searches across matters, with its own access tests. Not part of a wording and layout rework. |
| Pasting a CNR fills the form | `Missing` | It needs a paid court-data lookup on every paste. |
| Bulk tagging only after rows are selected | `Missing` | The Matters table has no row selection. |
| Sign-in asks for the workspace only when the email belongs to more than one | `Missing` | It changes how sign-in works on the server and must not reveal whether an email is registered. It needs its own design and review. |
| Steps two and three guided after the first matter | `Missing` | The matter's own Overview already asks for a hearing. |
| Ask Workspace ready on arrival with a default scope | `Partially implemented`, kept | One click starts a whole-workspace conversation. A conversation's scope is set when it is created on the server. |
| The client of a linked matter in the IP portfolio | Separate pull request | Fixed in draft pull request 740 (`fix/ip-portfolio-client-wall-20261205`), stacked on this work. |
| The contrast of notices (toasts) | Separate pull request | Fixed in draft pull request 742 (`fix/notice-contrast-20261205`), stacked on this work. |
| A taken client name when its client is hidden | Known limit | Section 15. |

### Proof

| What | Where |
|---|---|
| No raw stored code in a rendered expression on any application page | `lib/raw-code-display-audit.test.ts` (its pending list is empty) |
| The IP page: coverage, self-test result and notice, channels, reminder rows | `app/app/ip/page.test.tsx`; `tests/e2e/iplf-025b-calendar-workflow-2026-08-10.spec.ts`; in production verification `tests/e2e/ram-2026-08-10-prod.spec.ts` |
| Intake: the All count, priority in words, the Filters button | `app/app/intake/page.test.tsx` |
| Hearings: the Filters button, the total outside the filter card, the empty state | `app/app/hearings/page.test.tsx` |
| Notices in search, group order, the New notice action, failed searches said out loud, a same-page pick | `components/app/WorkspaceSearch.test.tsx` |
| The Notices page answers `?find=` and `?new=1` once each, shows the picked notice first among others of its subject and when the search misses it, refuses a value that is not an id, and says so when a notice cannot be found | `app/app/notices/page.test.tsx` |
| Empty states | `app/app/portfolio/page.test.tsx`, `app/app/drafting/page.test.tsx`, `app/app/recommendations/page.test.tsx`, `components/app/MatterHubList.test.tsx`, `app/app/calendar/page.test.tsx` |
| The latest-documents card | `app/app/matters/[id]/page.test.tsx`; its entry in `lib/list-cap-audit.test.ts` |
| All of it in a browser, with the accessibility rules run on each new surface; a notice on a walled matter is absent from search, never reaches the browser and cannot be opened by its id | `tests/e2e/ux-rework-2026-12-06-closing.spec.ts` |

The data-governance map carries a note for the Intake page change, as its
gate requires for any edit to that page; the generated view and the
data-class projection were regenerated from it.

### What the independent review changed

An independent review read the whole change and reported twelve findings. Each
was acted on.

- **A list-cap audit entry was missing** for the three-document card. The web
  unit run would have failed. Added.
- **A production-only spec still expected the old reminder text**
  (`tests/e2e/ram-2026-08-10-prod.spec.ts`). It runs only in production
  verification, so the pull-request checks would have passed and the release
  would have failed. It changed with the page.
- **Three stored codes that the audit cannot see** were still printed on the
  IP page: the channels in the reminder preview and on a saved hearing
  ("email, in_app"), and the notice after a self-test ("source_open failed:
  provider_terms_not_accepted"). All three read in words, and a self-test is
  named as its button is. A reminder's status is capitalised like the channel
  beside it ("Email · Queued").
- **A notice picked in search was searched for, not shown.** Two notices with
  one subject looked alike, and a subject the server's search does not match
  to itself gave "No notices match these filters". The notice is read by its
  id, shown first, marked "Opened from search", and refreshed with the
  register. Editing a filter or changing the tab drops the mark.
- **On a narrow screen the Hearings total and its cut-off notice sat inside
  the closed filter card.** They are below the card, at every width.
- **`?new=1` opened a form the server would refuse** for a person who may
  edit notices but not add one. The form opens only for a person who may add
  one.
- **A `?find=` value not shaped like an id was sent to the server,** where it
  could name another address under the same path. The page refuses it.
- **A pick that led to the page already open left two identical history
  entries,** so the first Back seemed to do nothing. Such a pick replaces the
  entry, and an earlier pick that answers late cannot overtake a later one.
- **A notice search that has been typed past is dropped,** not left to
  finish. Whether a dropped read frees its server instance sooner has not
  been measured.
- **Wording.** "No matters are assigned to you yet" was untrue in a workspace
  with no matters, and "No matters yet" was untrue for a person who can open
  none of a firm's many. Both say what is true in either case. Three failed
  searches read "matters, clients or notices". The Teams page no longer names
  a capability.
- **Tests that could not fail were rewritten.** Absence is checked against a
  notice on the same tab. Group order is tested with every group present.
  The link tests run with each effect doubled. A browser case proves that a
  notice on a walled matter is absent from search, never reaches the browser,
  and answers "Notice not found." by its id. Recommendations' empty states
  and the self-test result have tests.
- **The plan and the PRD carried the old statuses.** This section and the
  notes added to sections 9, 10, 11 and 15 bring them up to date.

### After the first full browser run

The follow-ups branch under this one failed three browser cases once its app
suite ran, and a read of the specs that run only in production found more
(section 15, "What the first full browser run changed"). Those fixes are
merged here. Two points are this branch's own:

- **The Calendar's empty-state sentence.**
  `ram-batch-2026-04-26-prod.spec.ts` expected "calendar populates from
  hearings" in two cases. This branch reworded that sentence, so the spec
  expects "recorded on your matters appear here". It runs only in production,
  so nothing has run this edit.
- **Year view on a phone.** This branch's shorter empty state had hidden the
  fault: at 375 by 812 px January was 55% on screen here, against 49% on the
  follow-ups branch. With the fix it is 72%.

This branch's own app suite then ran for the first time, on the merged
head, and failed one spec in two cases:

- **Channels on a saved IP hearing.** `ram-2026-10-17-ip-reminders.spec.ts`
  builds the line it expects from the saved policy's channel codes
  ("Channels: in_app"). The card shows the words since this branch
  ("Channels: In-app"), so the spec turns the codes into the same words
  before it looks. A search for a code written out in a spec could not find
  this one, because the code is not written there. Every other case in the
  four app projects passed on that head.

On the next head, with `main` merged in, the same project failed one case of
the follow-ups branch's own: an accessibility scan taken while the New matter
form's submit button was still brightening (section 15 has the proof and the
wait that cures it). This branch's closing spec scans the same way, so its
scan waits too.

### Where the work is now

This replaces the table in section 14. The stack was rebased onto `main`
after release `016c57e7a` closed. Nothing is merged or deployed.

| Pull request | Branch | Holds |
|---|---|---|
| 739 (draft) | `feat/ux-followups-20261205` | Phases 0 to 6 and the follow-ups of section 15: one branch, ten commits. It supersedes pull requests 728 and 730, which were closed on 6 December. |
| The closing pull request (draft) | `feat/ux-closing-20261206` | This section: one commit on top of 739. |
| 738 | `fix/audit-export-jsonl-20261206` | The default audit export could not be saved (section 15). Independent of the stack. |
| 740 (draft) | `fix/ip-portfolio-client-wall-20261205` | The IP portfolio and a walled matter's client. On top of 739. |
| 742 (draft) | `fix/notice-contrast-20261205` | The contrast and keyboard focus of notices (toasts). On top of 739. |

Each branch is brought up to date by merging `main` into it, as the release
owner asked on pull request 733; none is rebased or force-pushed once pushed.

### What still needs people

Unchanged from section 14: the five-task test with three lawyers, proof on
the deployed build, the release sign-off, and telling the GBA Law Office that
a completed matter reads "Disposed". Nothing in this rework is deployed.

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
