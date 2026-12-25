---
name: caseops-design
description: CaseOps's binding design skill for every signed-in product screen, the mobile app's shared wording, and public pages. Simple by default - one job per screen, results before options, hard limits on links, tabs, fields and buttons, one name per thing, plain words, and phone layouts that adapt instead of shrink. Use before building, changing or reviewing any page, dialog, form, list, navigation item, label or empty state.
version: 1.0.0
user-invocable: true
argument-hint: "[review <route>|build <feature>]"
---

# CaseOps design: simple by default

Adopted 2026-12-24 by the product owner. This replaces the design rules that
were in `.impeccable.md` and the requirement to follow the vendored
`impeccable` skill. If an older rule conflicts with this file, this file wins.
`.codex/skills/impeccable/` stays in the repository as optional craft reference
only (type, colour and motion background); its "bold, unforgettable, vary
every project" direction does **not** apply to CaseOps.

The evidence behind these rules is the 2026-12-24 production audit, summarised
in `docs/UX_SIMPLIFICATION_2026-12-24.md`.

## Who we design for

- An Indian litigation lawyer or clerk, between hearings, on a shared Windows
  PC, a laptop at night, or a phone in a court corridor.
- A general counsel or legal-ops lead who opens CaseOps a few times a week.
- Neither of them will read instructions. If a screen needs a sentence of
  explanation, the screen is wrong; fix the screen, not the sentence.

The test for every change: **could a junior clerk on their first day do this
job on this screen without asking anyone?**

## The eight rules

### 1. One job per screen

- Every screen has one job, and its single filled (primary) button names it:
  "New matter", "Add hearing", "Send notice".
- At most **3 visible header buttons**: one primary plus two plain. Everything
  else goes into one "More actions" (`⋯`) menu with an accessible name.
- Setup actions (import, invite, connect calendar) live in a dismissible
  "Finish setup" checklist, not as permanent buttons on a working page.

### 2. Results before options

- A list page shows its **rows on the first screen** at 1366×768 and 390×844.
- Filters sit behind **one** "Filters" button, apply at once, and show as
  removable chips with a count on the button. No "Apply" button.
- **One search box per list.** Never two search inputs for the same rows.
- A search page shows **one box first**. Detect citations, "X v. Y" party
  searches and section references from what is typed; offer filters next to
  the results, not before the first query.
- Counters show business numbers ("Received 728"), never paging state
  ("Shown in the list 100"). Paging state is one quiet line at the foot.

### 3. Hard limits

| Surface | Limit |
| --- | --- |
| Sidebar links | 7 daily links, plus one link per enabled module (for example IP) and one Settings link. No nested menus. |
| Tabs on a record page | 7, no "More" tab |
| Navigation layers on one page | 2 (sidebar plus one tab row) |
| Visible fields in a create form | 5; the rest go under "More details" |
| Visible header buttons | 3 (exactly 1 primary) |
| Controls on a list row | 0 mutating controls; the row opens the record |

Beyond a limit: a "More actions" menu, a "More details" section, a tab, or
search. **No route is deleted to meet a limit.** A moved page keeps its
address working through a redirect to its new tab or view.

### 4. One name per thing

- The sidebar link, the page title, the browser tab title, buttons that open
  the page and the help text use the **same words**. "Matters" opens
  "Matters", not "Matter portfolio".
- No small-capitals label above a page title ("MATTERS", "WORKSPACE"). The
  sidebar already says where the user is.
- A page description is optional. Keep it only if it tells the user
  something they cannot already see, and keep it to one line.
- One concept, one place: Calendar, Hearings and Cause list are views of one
  schedule; Home and Today are one landing page; "Search clients" and "Link an
  existing client" are one client box.

### 5. Plain words, no system words

- Every label, status, empty state and error reads clearly to a junior clerk
  on first read. Write in **sentence case** (`display-labels.ts:sentenceCase()`,
  reaffirmed by the owner on 2026-12-18); never apply CSS `capitalize` to an
  already formatted label.
- Never on screen: raw enum values, record IDs, environment variable names,
  provider/adapter names and health ("ecourtsindia · degraded"), internal
  costs ("Refresh cost INR 0.60"), pipeline words (catalog, ingest, chunk,
  embedded, Layer-2, cursor, durable, normalized, workflow unlock), and
  "Never" used as a timestamp.
- A status is one plain sentence a person can act on: "Not checked yet. Add
  the CNR to start tracking." Diagnostics belong on the admin page that owns
  the provider.
- A status is a state ("Disposed"); an action is a verb ("Dispose"). They are
  never drawn the same way.
- An error says what happened and what to do next. A disabled button says
  why, next to the button ("Add a title and a court to create the matter").
- Limits, planned features and provider gates are stated once per surface
  (Settings > Setup), never as a panel at the top of a working page.
- **Exception, never removed:** review-required notices beside AI-generated
  legal output (drafts, research answers, recommendations, compliance items)
  stay next to that output. They are legal-safety controls, not clutter.

### 6. No decisions on every row

- Clicking a row opens the record. Status changes, dispose, delete and
  similar actions happen in the record's own menu, or for many rows through
  checkboxes and a bulk-action bar.
- Destructive actions confirm once, clearly, with the record named. Prefer
  undo to a confirmation where the action is reversible.
- Empty cells show "—", not a call-to-action link repeated on every row.

### 7. Adapt for the phone, don't shrink

- Tables become **two-line rows** (title on line one, the two most useful
  facts on line two), not one labelled card per column.
- Header buttons collapse to the primary button plus "More actions".
- Counter strips scroll sideways instead of stacking.
- Calendar defaults to Agenda on a phone.
- No feature is removed on a phone; only its arrangement changes.
- Touch targets are at least 44px; nothing important hides behind hover.

### 8. One quiet visual system (owner decision, Option A, 2026-12-24)

The same tokens drive the web product and the mobile app. Until the shared
token source exists, `apps/web/app/globals.css` and
`apps/mobile/src/components/theme.ts` must carry the same values, guarded by
`apps/web/lib/design-tokens.test.ts`, `apps/web/lib/visual-system.test.ts`
and the mobile theme tests.

- **One typeface.** Geist for everything in the signed-in product and the
  mobile app: titles, text, labels, codes, dates and money. Numbers that sit
  in columns use tabular figures (`font-variant-numeric: tabular-nums` on web,
  `fontVariant: ["tabular-nums"]` on mobile). No serif and no monospace in
  product UI. Fonts stay vendored; no runtime font fetch.
- **Five sizes.** 13, 14, 16, 20 and 28 px (mobile body may use 15/16 for
  touch reading). Nothing below 12 px anywhere. Weight and size carry
  hierarchy; never letter-spacing.
- **No tracked capitals.** No `uppercase` labels, eyebrows above titles,
  small-capital table heads or upper-case group names. Sentence case only.
- **Colour.** Warm paper page, white surfaces for forms and menus, ink text,
  one navy sidebar (web) / header (mobile), and **one** action colour
  (indigo) for the primary button, links and the selected state. Status uses
  exactly **three** colours: red (overdue, error), amber (due soon, warning),
  green (done, active), plus grey for finished or neutral. Colour shows
  urgency; an icon shows the type (hearing, filing, task, renewal). No brass,
  purple, teal or per-type colour legends. Every colour comes from a theme
  token; no hard-coded palette utilities or hex values in components.
- **Quiet alerts.** An overdue or warning item is a normal row with a
  coloured square marker and coloured text, not a filled pink or amber box
  and never a thick side stripe.
- **Honest disabled state.** A disabled button is grey with grey text at
  4.5:1 or better, and the reason is shown beside it.
- **Shapes.** Rows separated by hairlines; a box only for a form, a menu, a
  dialog or a clickable tile. `StatusBadge` is a square marker plus a word,
  never colour alone. Tabs are a text row with an underline. No gradients,
  glow, glass or blur.
- **Public pages** keep their 2026-12-10 editorial look (Newsreader
  headlines, Geist body, one ink button) under
  `body:not(:has([data-product-surface]))`. Option A applies to the product.
- **Tone.** Calm and direct. No emoji, playful copy, illustrations in empty
  states, or bouncing animation.
- A typeface or font-file change also updates the third-party notices,
  licence review, upload inventories and every governance or PDF consumer of
  the font pack in the same pull request.

## Accessibility floor (unchanged, non-negotiable)

- WCAG 2.1 AA, visible focus on every control, no colour-only signal,
  `prefers-reduced-motion` respected.
- Every input has a label; every dialog and every `⋯` menu has an accessible
  name; icon-only buttons have `aria-label`.
- Every primary action has a keyboard path; the top-bar search and command bar
  reach every destination, including moved ones.
- Fragment and in-page navigation move keyboard focus to the target, not just
  scroll.
- Established operational controls stay in the desktop viewport; optional or
  reference content goes after the main workflow.

## How to apply this skill

### `review <route>`

1. Open the real page (local Docker build or production with tester
   credentials from environment variables) at 1366×768 and 390×844.
2. Count, and write down: sidebar links in view, navigation layers, header
   buttons, filled buttons, visible create-form fields, controls per list row,
   search boxes, and whether the first row/result is on the first screen.
3. List every system word, mismatched title and duplicated concept.
4. Report each breach against the rule number above with a concrete removal
   or merge, before proposing any restyle.

### `build <feature>`

1. Name the screen's one job and its primary button before writing code.
2. Reuse existing primitives (`PageHeader`, `DataTable`, `Card`,
   `StatusBadge`, `EmptyState`, `Button`); do not invent a new header,
   table or badge.
3. Start with the fewest fields and controls that finish the job; put the rest
   behind "More details", "Filters" or "More actions".
4. Check the limits table and the plain-words list before opening a pull
   request.

### Changing navigation or labels

Navigation is generated from
`docs/ip-implementation/PRODUCT_GUIDE_CATALOG.json` and validated by
`scripts/product_guide_catalog.py validate`. A moved or renamed link or title
must, in the same pull request:

- update the catalog and its generated files;
- add a redirect for any old address;
- update every browser spec that clicks it by name, **including
  production-only specs** (for example `tests/e2e/ram-2026-08-16-prod.spec.ts`),
  `tests/e2e/support/sidebar.ts`, and the Vitest `Sidebar.test.tsx`,
  icon-only-control and table-row-reach audits;
- update `docs/PRD_CODEX_2026-04-23.md` if a documented journey changes;
- replay the changed journeys in a real browser at desktop and phone widths
  before claiming the change works. Never weaken a viewport or accessibility
  assertion to make a test pass.

## Done when

A screen is done when a first-time user can find it from the sidebar or
search, sees its result before its options, finds exactly one filled button
naming its job, reads no system words, and can do the same job on a phone.
