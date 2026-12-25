<!-- Repository copy of the 2026-12-24 production UX audit. Screenshots and metrics.json were kept outside the source tree as review evidence. -->

# CaseOps UI/UX simplification report

Checked on **24 Dec 2026** against production `https://caseops.ai` (release `295cc98`). I signed in as the `test-legal` tester and only looked: nothing was clicked, saved or changed. Screens were captured at a laptop size (1366×768) and a phone size (390×844), together with the code that draws them.

> [!IMPORTANT]
> **The verdict.** CaseOps does a lot, and almost all of it is visible all of the time. The problem is not the colours or the fonts. It is three things:
> 1. **Too many places to go.** There are 54 links in the sidebar, 19 tabs on a matter, and up to 5 stacked menus on the IP pages.
> 2. **Too many choices before the first result.** Research asks for 6 settings before the first query. Notices shows 11 filters before its first row.
> 3. **The same thing under different names.** For example, "IP docket" opens a page titled "Trademark docket", and Home and Today show the same five numbers.
>
> The fix is to **remove and merge, not restyle**.

---

## 1. What I measured

| Screen (laptop) | Clickable things in the page | Before the first scroll | Page length (screens) | Phone length (screens) |
|---|---:|---:|---:|---:|
| Notices | 652 | 15 | **19.6** | **53.2** |
| Case tracking | 208 | 15 | 13.3 | 17.5 |
| IP (Trademark docket) | 181 | 18 | 11.0 | 19.6 |
| Matters | 218 | 33 | 4.7 | **28.5** |
| Calendar | 148 | 31 | 5.0 | 10.3 |
| Contracts | 104 | 16 | 4.4 | 21.9 |
| Clients | 56 | 10 | 5.2 | 16.4 |
| Home | 109 | 16 | 5.2 | 7.8 |
| Research | 24 | 24 *(before typing anything)* | 1.1 | 1.7 |

How the product is organised (from the code):

| Thing | Count today |
|---|---:|
| Sidebar destinations ([PRODUCT_GUIDE_CATALOG.json](../docs/ip-implementation/PRODUCT_GUIDE_CATALOG.json)) | **54**: 8 daily, 12 IP, 22 "More", 12 Admin |
| Signed-in pages (`apps/web/app/app/**/page.tsx`) | 118 |
| Tabs on a matter ([MatterCockpitNav.tsx](../apps/web/components/app/MatterCockpitNav.tsx)) | **19**: 6 shown, 13 under "More" |
| Fields in "New matter" | 23: 9 shown, 3 of them for the client alone |
| Sidebar menus in "More" | 4 nested sub-menus, so a menu inside a menu |

> [!NOTE]
> The December 2026 UX rework already did good work: closed sidebar groups, plain words for stored codes, empty states, and a Filters button on phones. This report builds on it. The one thing that rework planned and never did was the **five-task test with three lawyers new to the product** (NFT-028). That test is the cheapest way to prove any of the changes below. I recommend running it before and after Phase 1.

---

## 2. Top findings, ranked by how much they slow a lawyer down

### F1. 54 destinations, and "More" is a junk drawer
The sidebar shows 8 daily links and three closed groups. Those groups hold 46 more links, and "More" holds four sub-menus of its own. Some examples of what is buried there:
- Hearings and Cause list, which are already tabs of Calendar;
- Statutes and Courts, which belong to Research;
- Notifications and User guide, which are personal settings and help.

Admin lists 12 links that repeat the cards on the Admin page itself.

**Simplify:**
- Have **7 links and no hidden groups** (section 3).
- Put IP behind one link, shown only to firms that use IP.
- Have one **Settings** entry.
- Move personal items (notifications, guide, sign-out) into the avatar menu.
- No page is deleted. Each one becomes a tab, a view or a redirect.

### F2. Home and Today are the same page twice
Both open with Hearings 5 · Tasks 24 · Deadlines 4 · Drafts 1 · Overdue invoices 4.

**Simplify:**
- Have **one landing page called "Today"**: counts on top, then the lists.
- Show "Recently opened" as a side list.
- Move the setup buttons ("Import", "Invite team", "Connect calendar") into a "Finish setup" checklist that goes away once it is done.

### F3. The Matters list asks for decisions on every row

What the page shows today:
- 5 buttons in the header.
- Two search boxes (the filter "Search" and a second "Search matters…").
- Six filters plus an "Apply" button.
- On **every row**: a live status dropdown, a "Dispose" button and an "Add court details" link. That is 150 controls for 50 rows.
- On a phone, 50 matters take **28 screens** to scroll through.

**Simplify:**
- **One** "New matter" button. Put the bulk upload/update, report and related-matters tools in a "⋯" menu.
- **One** search box.
- Filters behind one "Filters" button that applies at once, shown as removable chips.
- Clicking a row opens the matter. Status changes and Dispose move to row checkboxes and a bulk bar, or into the matter's menu, which already exists.
- On a phone, show each matter as a compact two-line row.

### F4. "New matter" has three client fields and three court fields

What the form shows today:
- Three client fields: "Client name", "Search clients" and "Or link an existing client".
- Three court fields: "Forum hierarchy", "State" and "Exact court".
- A system notice: "Loading forum catalog before matter creation".
- A greyed-out **Create matter** button that never says what is missing.

**Simplify:**
- **One** "Client" box: type to find an existing client, or create a new one.
- **One** "Court" box: type "Delhi HC" and pick from the list.
- Mark the required fields, and say next to the button what is still needed.
- That leaves 5 fields on screen: Title, Client, Court, Practice area and Matter code. Everything else stays under "More details".

### F5. Research asks six questions before the first search

Before typing anything, the user has to choose among 2 tabs, 2 sources and 7 search types, plus Forum, Court, Document type, Act/section, Language and a "judgments under 3,000 characters" switch.

**Simplify:**
- Show **one search box** with one switch: "Get a cited answer" or "List authorities".
- Recognise the search type from what is typed: a citation, "X v. Y", or "s. 138 NI Act".
- Show the filters and source choice **after** results, beside them.
- Move the short-judgments switch into "More filters".

### F6. Notices shows 11 controls before its first notice

Problems on the page:
- Four counters, two of which are page counters ("Matching your filters", "Shown in the list").
- A Received/Sent switch **and** a "Filter by direction" dropdown that does the same thing.
- Two ways to pick a matter, with their own "Load more".
- Two date fields and a second search box.
- The page is 19.6 screens long on a laptop and 53 on a phone.

**Simplify:**
- Use **Received (728) | Sent (111)** tabs, one search box and one Filters button.
- Show the list first.
- Use page numbers instead of an endless list.

### F7. The IP area has five navigation layers stacked on top of each other

The layers, from the outside in:
1. Sidebar IP group (12 links).
2. Page tabs (8).
3. A row of links (3).
4. Docket/Documents/Domain tabs (3).
5. Record tabs (4).

On top of that, the sidebar says "IP docket" but the page title says "Trademark docket".

**Simplify:**
- **One** sidebar link, "IP".
- **One** row of tabs: Overview, Trademarks, Patents, Deadlines, Renewals, Watch, Reports.
- Put associates, registry, Madrid and the client portal inside those tabs or under Settings.
- Make every page title match the link that opens it.

### F8. Calendar has 25 controls before the month grid
What sits above the grid today:
- 3 schedule tabs (Calendar, Hearings, Cause list).
- 5 view modes and 5 quick-range chips, with "Today" appearing twice.
- Export, Daily briefing, Availability and Filters.
- An 8-colour legend.

**Simplify:**
- Offer three views, **Agenda · Week · Month**, with Agenda as the default on a phone.
- Use one date control.
- Make Hearings and Cause list choices inside "Show: All / Hearings / Deadlines / Tasks", not separate pages.
- Fold the legend into that "Show" filter.

### F9. Internal system words show up in front of users
- **Case tracking cards** show: "provider-normalized", "durable in-app notifications", "ecourtsindia · degraded", "never succeeded", "Attempted Never · Last good Never · Next Never" and "Refresh cost INR 0.60".
- **New matter** shows: "Loading forum catalog".
- **Matter page** shows: "unlock the hearing-pack workflow".

**Simplify:** each card gets **one plain status line**, for example "Not checked yet. Add the CNR to start tracking." or "Checked today, no change". Costs and provider health go to Settings, where admins look.

### F10. A matter has 19 tabs
Six tabs are shown. The other 13 sit under "More", including five AI tabs that overlap: AI recommendations, Strategy plan, Predictive intelligence, Intelligence review and Knowledge graph.

**Simplify:** **7 tabs, with no "More"**:
- Overview
- Hearings
- Documents (drafts included)
- Tasks
- Billing
- **Insights**: the five AI views as sections of one page
- **Activity**: timeline, communications, notices and audit

Research and Statutes become actions on the Overview.

### F11. Page titles don't match the links that open them

| Sidebar link | Page title today | Proposed title |
|---|---|---|
| Matters | Matter portfolio | Matters |
| Notices | Notice management | Notices |
| Research | Grounded legal research | Research |
| Drafting | Drafting studio | Drafts |
| Clients | Clients & engagements | Clients |
| Case tracking | CNR and case-number tracking | Court tracking |
| Hearings | Hearings across your portfolio | (a Calendar view) |
| IP docket | Trademark docket | IP |

On top of the title, every page also has a small label in capitals ("MATTERS", "WORKSPACE") and a sentence describing the page. **Remove the label, and keep the description only where it tells the user something they can't already see.**

### F12. Drafting has no "New draft" button
The Drafting page is a second list of matters, including disposed ones, and offers no way to start a draft directly.

**Simplify:**
- A **New draft** button that asks for the matter and then the template.
- Below it, list *drafts*: mine, waiting for my review, and recent.

### F13. Phone layouts shrink the laptop page instead of adapting it
- The Matters header stacks 5 buttons before the first row.
- Each table row becomes a 7-field card.
- Home puts 5 counters before the hearings list.

**Simplify:**
- Use one "⋯" menu for the header buttons.
- Show two-line rows on a phone.
- Show the counters as one scrollable strip.
- Make the bottom of the screen the place for the main action.

### F14. Every page has a different header layout
Pages arrange their header controls in different ways. Some of these are mixed in one header: tabs above the title, buttons to the right, and outline buttons wrapping onto two lines (Matters).

**Simplify:** use one header pattern everywhere:
- the title;
- at most one filled button;
- at most two plain buttons;
- a "⋯" menu for anything else.

---

## 3. Proposed structure

```mermaid
flowchart LR
  subgraph Before["Today: 54 sidebar links"]
    B1["Daily work: 8"] --- B2["Intellectual property: 12"]
    B2 --- B3["More: 22 in 4 sub-menus"]
    B3 --- B4["Admin: 12"]
  end
  subgraph After["Proposed: 7 links plus IP and Settings"]
    A1["Today (Home + Today)"]
    A2["Matters (+ Intake, Portfolio health, Court tracking, Imports)"]
    A3["Calendar (Agenda / Week / Month; Hearings, Cause list as filters)"]
    A4["Notices (+ Mailbox)"]
    A5["Research (+ Statutes, Courts, Analytics, Point-in-time)"]
    A6["Documents (Drafts, Contracts, Clauses, Vaults, Drive, Shared spaces)"]
    A7["Clients (+ Outside counsel, Billing)"]
    A8["IP (only when the firm uses IP)"]
    A9["Settings (Admin hub, integrations, people, billing setup)"]
  end
  Before --> After
```

- **Ask Workspace** becomes a button in the top bar, next to search: available on every page and not taking a link slot.
- **Recommendations** appear inside matters (Insights) and as a card on Today.
- **Workflows** move to Settings (automation).
- **Notifications, User guide and sign-out** go in the avatar menu.
- **Platform admin** stays visible only to platform operators, as today.
- **Every old address keeps working.** It redirects to its new tab or view, so bookmarks, e-mails and tests do not break.

---

## 4. New design rules

These rules replace the old style guide. They are now binding in [`.codex/skills/caseops-design/SKILL.md`](../.codex/skills/caseops-design/SKILL.md).

1. **One job per screen.** It has one filled button, and that button names the job ("New matter").
2. **Show the result first.** Lists show rows on the first screen; filters sit behind one button; searches show results before options.
3. **Hard limits.** 7 sidebar links, 7 tabs, 5 visible fields in a create form, 3 header buttons. Anything beyond the limit goes in a "⋯" menu or "More details".
4. **One name per thing.** The link, the page title, the button and the help text all use the same word.
5. **No system words on screen.** No provider names, costs, "never", record IDs or pipeline terms. Each status is one plain sentence.
6. **No actions on every row.** Row click opens; changes happen in bulk or inside the record. Destructive actions confirm once.
7. **Adapt for the phone.** Two-line rows, one action menu, and the main action within thumb reach. No feature removed.
8. **Keep what already works.** Keep the paper-and-ink palette, the fonts, sentence case, accessibility (WCAG 2.1 AA, keyboard path, focus moves) and the review notices beside AI legal output.

---

## 5. Roadmap

| Phase | What changes | Effort | Risk |
|---|---|---|---|
| **1. Quick wins** (no structural changes) | Titles match links (F11) and the small capitals labels go. Matters header and Notices toolbar use "⋯" and Filters (F3, F6). Plain status line on Case tracking (F9). "Create matter" says what's missing (F4). The duplicate "Today" chip on Calendar goes. | 2–3 days | Low; label changes need test updates |
| **2. Fewer places** | New 7-link sidebar, IP as one link, Settings hub, avatar menu, redirects (F1, F7). Home and Today merged (F2). Ask in the top bar. | 1 week | Medium; every navigation test, including the production-only ones |
| **3. Simpler records** | 7 matter tabs with Insights and Activity (F10). New matter with one Client box and one Court box (F4). No actions on every row (F3). New draft flow (F12). | 1–2 weeks | Medium to high; the matter form is shared with bulk import |
| **4. Search-first Research and Calendar** | One search box that recognises the search type (F5). Agenda/Week/Month calendar (F8). Phone rows (F13). | 1–2 weeks | Medium; results must stay exactly the same |
| **Proof** | Five-task test with 3 new lawyers before Phase 1 and after Phase 4. Live Playwright runs on desktop and phone. | 2 days | — |

**Tests that every navigation change must update:**
- [Sidebar.test.tsx](../apps/web/components/app/Sidebar.test.tsx) and [sidebar.ts](../tests/e2e/support/sidebar.ts)
- `mobile-responsive`, `ux-rework-2026-12-05-navigation` and `app-spine`
- the production-only [ram-2026-08-16-prod.spec.ts](../tests/e2e/ram-2026-08-16-prod.spec.ts)
- the catalog gate `scripts/product_guide_catalog.py validate`

---

## 6. Decisions I need from you

1. **Approve the 7-link structure** in section 3, or tell me which links you want different.
2. **Merge Home into Today?** In December the owner chose to keep both pages (Correction 3).
3. **Remove per-row Status and Dispose from the Matters list?** Testers asked for them earlier; they would move into bulk actions and the matter menu.
4. **Suggest a matter code automatically?** On 6 Dec 2026 the owner chose "typed by hand". I would leave it typed by hand unless you say otherwise.
5. **Capitals:** I've kept **sentence case** ("New matter", not "New Matter"). The owner confirmed it on 18 Dec, and it is easier to read.
6. **Which phase first?** I suggest Phase 1 now: it is low risk and visible within days.

Evidence: laptop (1366x768) and phone (390x844) screenshots plus metrics.json were captured read-only from production and retained outside the repository.
