# Public home page: proposed wording

Date: 5 December 2026. Status: **draft for the owner's approval. Nothing on the
site has been changed.**

This is the wording the UX rework plan asks for on `caseops.ai/`
(`docs/UX_REWORK_PLAN_2026-12-04.md`, Phase 6, journey J19): one benefit
sentence, six features grouped by the job they do, limits stated once, and
about half the length. It was held back for approval because the page makes
claims about a legal product and about 1,270 lines of browser spec assert its
present wording.

## 1. What changes, in one table

| | Today | Proposed |
|---|---|---|
| Length | About 3,800 words (850 of them FAQ answers) | About 1,000 words on screen: some 710 of new wording, plus the request form and footer as they are now. Five of the six FAQ answers are folded |
| Hero | Headline, a 60-word paragraph, an ownership line, two buttons, an Android link, five proof points, a product picture | Headline, one supporting sentence, two buttons, the Android link, the product picture |
| Features | 15 cards, several carrying their own caveat | 6 cards grouped by job, no caveats in the cards |
| "IP domain availability" grid | 12 rows, most reading "Intake only" or "Unavailable" | Removed |
| Limits and cautions | Spread across the hero, 6 feature cards, the gallery, Security and the FAQ | One Trust section, plus the FAQ |
| Workflows | 3 persona cards, 9 bullets | 3 lines, each linking to its own page |
| Security | 6 cards and an AI paragraph | One section: what is in place, what a lawyer still checks, what is not live |
| Pricing | 3 tier cards, 13 bullets, no prices | 2 sentences and a link to the pricing page |
| FAQ | 15 questions | 6 questions; the other 9 move to the user guide |
| Request form | As now | Unchanged |
| Footer, ownership notice | As now | Unchanged (the ownership line leaves the hero; it is already in the footer and the notice) |

Every limit the PRD requires to be public stays public, and all but one stay
on this page: section 4 below lists them one by one and where each goes. The
one that is in the user guide today, and not on the home page, stays there.

## 2. The proposed page

Wording to approve is in quote blocks. Notes to the owner are in italics.

### Hero

> # Every matter, hearing and deadline in one place.
>
> CaseOps is practice software for Indian law firms and legal teams. Matters,
> court dates, drafts, contracts, trade mark and patent dockets and bills sit
> together, and AI helps with research and first drafts, with source links for
> a lawyer to check.
>
> **Request a demo** · **See the product**
>
> CaseOps for Android is now on Google Play

*Headline alternatives, if you prefer one:*

- *B. "Run your practice from one matter workspace."*
- *C. Keep "The operating system for legal work." It names a category and not
  a benefit, which is why the plan asks for a change; it is also the wording
  the page title and the share image use.*

*The sentence about AI is worded as a description of what the product shows,
not as a promise that the output is right. If you would rather the hero made no
AI statement at all, end the paragraph at "sit together."*

*Removed from the hero: the five proof points (the six cards follow
immediately), "Review the cited sources and verify any legal conclusion before
use" (it moves to Trust, where all such statements now live), "now in early
access" (say if you want it kept), and "Owned by Orchestrum Technologies LLP ·
Inventor/Owner: Sanjeev Kumar" (it stays in the footer and in the ownership
notice under the page).*

### What you can do (six cards)

> ## One system for the work of a legal practice.
>
> **Matters.** One page for each matter: parties, documents, tasks, deadlines,
> notices and history.
> - Intake, with a conflict check when you want one
> - Notices with a reply owner and a due date
> - A record of who did what
>
> **Hearings and court dates.** Know what is listed, and walk in prepared.
> - Hearing packs and date-wise cause-list PDFs
> - Court sync that suggests dates for a lawyer to accept
> - Directions in an order become tasks and deadlines once a lawyer confirms them
>
> **Research and drafting.** Find the authority, then draft from the matter's
> own facts.
> - Search judgments, statutes and your own precedents
> - First drafts from templates, with citations and reviewer approval
> - Ask this Workspace for facts from the records you are allowed to see
>
> **Contracts and IP.** Keep agreements and registrations with the matters
> they belong to.
> - Clause extraction, playbook comparison and obligations
> - A redline view of Word tracked changes
> - Trade mark and patent dockets, renewals and client reports
>
> **Clients, counsel and billing.** Share what a client should see, and bill
> for the work.
> - Client and outside-counsel portals
> - A counsel panel with budgets and logged spend
> - Invoices with GST split, fixed fees, expenses and TDS
>
> **Access and audit.** Decide who sees what, and keep a record of it.
> - Matter-level access and ethical walls
> - Teams, with matters limited to a team when you need that
> - An audit trail of material actions

*The fifteen present cards map onto these six as follows. Matters: Matter
Cockpit, Intake & Conflict Checks, Notices & Response Deadlines. Hearings and
court dates: Hearing Prep & Cause Lists, Court-Order Compliance, Case Tracking
& Ops. Research and drafting: Research & Citations, Ask this Workspace,
Drafting Studio. Contracts and IP: Contract & Playbooks, IP Workspace.
Clients, counsel and billing: Outside Counsel & Spend, Client & Counsel
Portals, Matter Billing India. Access and audit: Trust Plane.*

### Inside the product

> ## See it on a real matter.
>
> The same documents, parties and history sit behind every screen.
>
> Tabs: **Matter page** · **Drafting** · **Hearings**

*The three product pictures stay. Their captions shorten to one line each, and
the picture of the matter page should show the six tabs the product now has
(Overview, Hearings, Documents, Drafts, Tasks & Deadlines, Billing); today it
shows the old ones. The sentence "Check proposed citations and facts before
use." stays on the drafting picture: it is a review notice beside AI output,
which the rules keep in place.*

### Who it is for

> ## Built for how your practice runs.
>
> **Law firms.** Hearings, drafting, team review and billing across the firm.
> [For law firms]
>
> **General counsel.** Contracts, outside counsel, spend and the trade mark
> portfolio. [For general counsels]
>
> **Solo advocates.** Matters, dates, drafts and invoices in one workspace.
> [For solo lawyers]

*The nine bullets on the present cards are already on those three pages.*

### Android

> ## Your matters, between court and chambers.
>
> The Android app is on Google Play. Sign in with your existing CaseOps
> account for today's hearings and tasks, matters and notes, saved drafts and
> file upload, within your role. On iPhone and iPad, use the web app in the
> browser.
>
> [Get it on Google Play] · QR code on desktop

### Trust

> ## What is in place, and what a lawyer still checks.
>
> Each firm's data is kept apart from every other firm's. Restrictions on a
> matter override a person's role (the workspace owner sees every matter),
> and material actions are recorded. Your data is not used to train models
> across firms unless you opt in.
>
> **AI output is a draft.** Retrieval, citation checks and refusals support
> review; they cannot detect every unsupported claim. Source links do not
> guarantee correctness or complete coverage. Verify generated text against
> the source and current law before use.
>
> **Not live today**
> - There is no live IP India or WIPO feed. Registry data is entered or
>   imported.
> - Court sync covers the Supreme Court and the Delhi, Bombay, Karnataka,
>   Madras and Telangana High Courts. Other courts use eCourts tracking
>   through a paid data provider, or dates entered by hand.
> - The redline view reads one Word file's tracked changes. It does not
>   compare two files.
> - Ask this Workspace is off until a workspace owner turns it on.
> - Single sign-on, private deployment and autonomous agents are planned.
> - The iOS app is not in the App Store.

*This replaces the six Security cards and the "AI with source-review checks"
block. Two of the present cards ("Agent trust readiness", "Notification
guardrails") describe internal readiness and would be dropped from the home
page; they remain in the user guide. The four badges ("Citation verification",
"Hallucination checks", "Prompt-injection tests", "Tenant-data leak red-team")
are dropped: a badge reads as a certification, and none is one.*

### Pricing

> ## Plans for solo practice, firms and legal teams.
>
> Rates, GST treatment and what each plan includes are on the pricing page.
> The IP workspace is included in every plan.
>
> **See pricing**

*Two things in the present Pricing block need your eye whatever you decide
here. It says "Plans are activated by the CaseOps team, with a 14-day trial to
start", while the pricing review of 4 November records that web sign-up starts
the trial itself. And the Firm tier carries a "Most popular" badge with no
figure behind it. The proposed wording makes neither statement.*

### Questions

> ## Answers before you book a call.
>
> 1. Is CaseOps another chatbot for lawyers?
> 2. How does CaseOps avoid hallucinated citations?
> 3. How is tenant data isolated?
> 4. Does the IP workspace connect to IP India or WIPO?
> 5. Which courts does court sync cover?
> 6. Is there a mobile app?
>
> More answers are in the [user guide].

*The answers keep their present wording. The nine questions that leave the
home page (conflict checks, notices, case tracking, court-order compliance,
deadline calculation, matter billing, bench-aware drafting, private
deployment, model training) move to the user guide with their answers
unchanged. Question 2 stays second, where the release checks expect it.*

### Request a conversation

*Unchanged: heading, paragraph, form, privacy notice and messages.*

### Footer and ownership notice

*Unchanged.*

## 3. Page title and description

*Proposed: leave both as they are for now.* The title, "CaseOps — The
matter-native legal operating system.", uses a term ("matter-native") no
lawyer uses, but it is what search engines have indexed and the release checks
assert it. If you want it changed, a plain version is "CaseOps: practice
management software for Indian law firms and legal teams", and that should be
decided with the search plan, not in passing.

## 4. Where each required public limit goes

The PRD entry of 22 November lists limits that must stay public. None is
dropped.

| Limit | Today | Proposed |
|---|---|---|
| No live IP India or WIPO feed | IP Workspace card, FAQ | Trust, FAQ |
| Court sync covers the Supreme Court and five High Courts only | Case Tracking card, FAQ | Trust, FAQ |
| The redline view does not compare two files | Contract card (as "reads Word's own tracked changes") | Trust, stated outright |
| Ask this Workspace is off until the owner enables it | Ask this Workspace card | Trust |
| A team lead gets no extra permissions | Not on the home page today (user guide) | User guide, as now |
| Android on Google Play; iOS not in the App Store | Android section, FAQ | Android section, Trust, FAQ |
| AI output can be wrong; verify it | Hero, Research card, gallery, Security, FAQ | Trust, the drafting picture, FAQ |
| No autonomous agents; SSO and private deployment planned | Trust Plane card, Security, Pricing, FAQ | Trust |
| The IP workspace is included in every plan | IP Workspace card, FAQ | Pricing, FAQ |

## 5. Decisions for you

1. The headline: A (proposed), B, or C.
2. Whether the hero says anything about AI.
3. Whether limits may leave the feature cards for the Trust section. The
   release checks today look for four of them inside the Product section.
4. Removing the IP domain availability grid.
5. Which six questions stay on the home page.
6. The Pricing block: two sentences and a link, and whether the trial
   sentence and the "Most popular" badge on the present block are right.
7. Whether "now in early access" stays in the hero.
8. Whether the home page should mention the Founding Firm Programme. It is
   not on the site today. If it goes on, it needs a date after which it comes
   off again.

## 6. What building it would touch

For sizing only; none of this is done.

| Check | What it pins today | What would change |
|---|---|---|
| `tests/e2e/product-ownership-2026-08-29.spec.ts` | The exact ownership line in the hero | Looks for it in the footer |
| `tests/e2e/iplf-079b-domain-availability-2026-09-06.spec.ts` | The 12-row grid on the home page; its patent sign-in helper waits for a row of it | The grid's checks move to wherever it lives after sign-in, and the helper waits for something else |
| `apps/web/app/page.test.tsx`, `tests/e2e/public-content.spec.ts` | Seven card headings; four limit sentences inside the Product section; the Android section | New headings; limits looked for in Trust |
| `tests/e2e/marketing.spec.ts` | The H1 matching "operating system for"; four card headings; the FAQ panel order | New H1 if A or B is chosen; new headings |
| `tests/e2e/seo_demo_20261009.spec.ts`, `apps/web/lib/seo_demo_20261009.test.ts` | Four review sentences that must stay in named source files | The same sentences, looked for where they now are |
| Home page FAQ and its structured data | 15 questions, identical in both | 6, identical in both |
| User guide | | Gains the nine questions |

The production release gate runs the public-content, SEO and marketing specs,
so the change would ship as one piece with those specs updated in the same
change.
