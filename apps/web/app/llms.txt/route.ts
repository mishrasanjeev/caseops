import { NextResponse } from "next/server";

import { siteConfig } from "@/lib/site";

// The /llms.txt convention (llmstxt.org): a small, human-curated
// guide telling LLM crawlers what the site is about, where the
// canonical content lives, and which deep pages they should prefer.

const body = `# CaseOps - Indian legal operating system

> CaseOps is a matter-native legal operating system for Indian law firms and corporate legal teams. It unifies intake and optional conflict review, matter management, notices and reply deadlines, drafting, hearing preparation, court sync and tracked case refresh, court-order compliance review, cause-list PDFs, contracts and redlines, an IP workspace for trade marks and patents, client and outside-counsel portals, outside counsel, and India-ready matter billing into a single citation-grounded workspace.

- Home: ${siteConfig.url}
- User guide: ${siteConfig.url}/guide
- Legal matter management checklist: ${siteConfig.url}/resources/legal-matter-management-india
- High Court directory and practice guide: ${siteConfig.url}/resources/legal-software-indian-high-courts
- For law firms: ${siteConfig.url}/law-firms
- For general counsels: ${siteConfig.url}/general-counsels
- For solo lawyers: ${siteConfig.url}/solo-lawyers
- Pricing: ${siteConfig.url}/pricing
- Tagline: ${siteConfig.tagline}
- Product owner: ${siteConfig.ownership.legalOwner}
- Inventor/Owner: ${siteConfig.ownership.inventorOwner}
- Primary jurisdictions: Supreme Court of India, High Courts, lower courts, tribunals, and forums where lawful source access and source-quality proof exist
- Built around Indian statute names (BNS, BNSS, BSA, CrPC, CPC) - not retrofitted from a US product
- Grounding: substantive AI work cites indexed authorities or source documents and is marked for lawyer review; a cited authority can still be wrong or not support the point, so verify it before use

## What the product does

- **Matter management**: intake, matter workspaces, timeline, tasks and deadlines, documents, notices, drafts, hearings, intelligence, communications, billing, Disposed status, next-hearing provenance, server-enforced matter access, and audit
- **Conflict review**: checks are optional, auditable, and nonblocking; New Matter starts Active by default, and Intake or On hold can move to Active regardless of whether a check is absent, pending, conflicted, cleared, waived, or stale
- **Notices**: centralized /app/notices register for standalone or zero/multi-matter-linked received/sent notices, with optional owner/file, status and reply tracking, workspace filters, and clearly read-only legacy matter attachments
- **Status vocabulary**: every public claim is one of live, review-first, provider-gated, founder-only, disabled until UAT, or planned
- **Case tracking**: active matters with a reliable CNR or exact case-number-plus-court identity, plus explicit bookmarks, refresh in bounded batches from 6 PM-8 PM IST; disabled or misconfigured providers make no external calls and record blocked/skipped state
- **Court-order compliance**: deterministic extraction first, AI only when tenant policy allows, schema validation, source snippets, confidence labels, review-required compliance items, and lawyer confirmation before activation by default
- **Cause lists**: date-wise preview and server-rendered PDF with serial number, file number, court, case number, case title, judge, court number, item number, lawyers appearing, hearing date, missing-field warnings, and download audit; incomplete rows are corrected in their source records rather than a per-row override editor
- **Drafting**: bail applications, quashing petitions, civil reviews, arbitration submissions, and more with no invented facts, no invented authorities, and statute-guidance-aware BNS vs BNSS
- **Hearing prep**: structured packs with chronology, last order, pending compliance, issues, opposition points, authority cards, and oral-submission notes
- **Research**: shared public authority corpus, structured extraction, reranking, and tenant-private workspace notebook entries
- **Judge research**: canonical judge identities and aliases, bounded mapped-judgment browsing, source actions, confidence evidence, coverage-qualified descriptive analytics, and a staff-only audited mapping-review queue; low-confidence mappings are excluded from analytics and no judge scoring or outcome forecasts are offered
- **Trademark oppositions**: distinct application/opposition identifiers, applicant and opponent TM-O work, Rules 45-47 affidavit packages, authorized deadline replacement, shared hearing preparation, sourced orders, compliance directions, and order-linked appeal records
- **IP and Matter linkage**: effective-dated operational, litigation, advisory, appeal, enforcement, billing, and other relationships; side-by-side independent lifecycle state; access-mismatch warnings; and accessible IP events referenced in Matter timelines without copied activity
- **Outside counsel**: panel profiles, matter assignments, budgets/fee arrangements, spend logging, and payment state where supported
- **IP workspace**: trade mark and patent docket, portfolio list/grid/family/deadline-tracker views, team deadline control, renewals with recorded client instructions, journal watch with manual journal intake, Madrid international registrations, post-registration recordals, foreign associates, controlled IP documents with versioning and retirement, and client reporting; included in every plan, after a workspace admin completes setup
- **Contract redline**: reads Word's own tracked changes in one .docx (insertions, deletions, moves counted once, formatting) by author, and warns when the file holds tracked changes it cannot display; accept or reject changes in Word
- **Teams**: teams, departments and practice areas with team leads; optional team-scoped matter visibility (owners always see every matter); the lead flag is recorded and audited but grants no extra permissions yet
- **Workspace assistant**: factual answers about permitted matters, IP records and documents with record-level citations; opening a citation rechecks access and source version and is audited; off until a workspace owner enables it; legal questions are routed to Research
- **Portals**: emailed 30-minute sign-in links; clients see only shared matters and IP records and can reply, submit KYC and send instructions; outside counsel see assigned matters and submit work product, time and invoices
- **Court sync**: Supreme Court of India and the Delhi, Bombay, Karnataka, Madras and Telangana High Courts; suggested dates arrive with their source for lawyer acceptance; other courts use eCourts case tracking or manual entry
- **Mobile app**: the Android app is on Google Play (https://play.google.com/store/apps/details?id=ai.caseops.mobile) and needs an existing CaseOps workspace account; the iOS app is not yet in the App Store; the web app works in phone and tablet browsers
- **Matter billing**: law-firm billing profiles, rates, fixed fees, milestones, expenses, retainers/advances, firm/client GST fields, place of supply, SAC/HSN/service classification, CGST/SGST/IGST split, TDS adjustments, amount paid/outstanding, and server-rendered invoice PDFs
- **Access recovery**: /sign-in links to /account/forgot-password for anti-enumeration reset requests; reset completion uses single-use 60-minute links and never emails raw passwords

## Safety limits

- CaseOps does not bypass captcha, login, or session-gated court sources.
- There is no live IP India or WIPO feed: registry data is entered or imported, and journal watch compares journals the team records.
- CaseOps does not make unapproved external provider calls.
- Pine Labs production payments are disabled until UAT evidence and founder go/no-go are complete.
- OIDC/SAML SSO, SCIM, private enterprise deployment, and autonomous scoped-agent execution are planned/readiness-only, not live.
- Google Workspace, Microsoft 365, inbound email, SMS, WhatsApp, and court-provider automation are provider-gated where credentials, consent, webhook signing, template/DLT approval, or legal source proof is missing.
- Email, SMS, and WhatsApp are not sent unless an approved delivery provider is explicitly configured; otherwise durable in-app notification intents are used.
- Tenant-facing surfaces do not expose provider tokens, raw provider payloads, raw prompts, raw LLM responses, internal costs, or unauthorized tenant-private data.
- Customer data is not used for cross-tenant training by default.

## Contact

- ${siteConfig.ownership.emails[0]}
- Sign-in / try the product: ${siteConfig.url}/sign-in
- Forgot password: ${siteConfig.url}/account/forgot-password
`;

export function GET() {
  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=300, s-maxage=3600",
    },
  });
}
