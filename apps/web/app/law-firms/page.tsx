import type { Metadata } from "next";
import {
  BadgeCheck,
  BarChart3,
  BookOpen,
  Briefcase,
  Building2,
  Clock3,
  FileChartColumn,
  FileSignature,
  FileText,
  Gavel,
  GitBranch,
  Globe2,
  Landmark,
  Link2,
  Lock,
  PanelsTopLeft,
  Radar,
  Scale,
  ScanSearch,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
  Wallet,
} from "lucide-react";

import { Logo } from "@/components/marketing/Logo";
import { PitchCard, ReviewRow, Slide } from "@/components/marketing/pitch/primitives";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { SkipLink } from "@/components/ui/SkipLink";
import { siteConfig } from "@/lib/site";

export const metadata: Metadata = {
  title: "Matter management software for Indian law firms",
  description:
    "See how Indian law firms can connect matters, hearings, IP dockets, source-backed drafting, team review, and billing in one CaseOps workspace.",
  alternates: { canonical: "/law-firms" },
  openGraph: {
    type: "website",
    url: `${siteConfig.url}/law-firms`,
    title: `Matter management software for Indian law firms - ${siteConfig.name}`,
    description:
      "See how CaseOps connects matter management, drafting, hearing prep, billing and control into one operating system for law firms.",
  },
};

const slides = [
  { id: "cover", label: "Cover" },
  { id: "problem", label: "Problem" },
  { id: "matter-os", label: "Matter OS" },
  { id: "drafting", label: "Drafting" },
  { id: "hearings", label: "Hearings" },
  { id: "platform", label: "Platform" },
  { id: "billing", label: "Billing" },
  { id: "control", label: "Control" },
  { id: "ai-angle", label: "AI angle" },
  { id: "contact", label: "Contact" },
] as const;

const fracturePoints = [
  {
    title: "Matters live in one place, the actual work in five others.",
    body: "Case files, research notes, orders, draft versions, calendars and billing systems drift apart the moment a matter becomes active.",
  },
  {
    title: "Partners review without a clean operational spine.",
    body: "The draft sits in one tool, authorities in another, and the hearing note in a chat thread. Review quality depends on who remembers what.",
  },
  {
    title: "Institutional memory disappears between matters.",
    body: "The firm's strongest arguments, prior positions and practical playbooks are rarely structured enough to be reused on demand.",
  },
  {
    title: "Revenue systems do not reflect the legal workflow.",
    body: "Time, invoices and collections usually sit outside the matter, so real profitability and team discipline arrive late.",
  },
] as const;

const matterCapabilities = [
  "Parties, forum, stage and next hearing in one cockpit",
  "Documents, drafts and hearing packs tied to the same record",
  "Team scoping, ethical walls and audit at matter level",
  "Research, recommendations and billing anchored to live facts",
] as const;

const draftingFlow = [
  "Start from the matter record, not a blank document.",
  "Retrieve statutes, judgments and internal precedents against the issue.",
  "Generate a first draft with inline citations, assumptions and missing facts.",
  "Route it through reviewer sign-off before it becomes operational output.",
] as const;

const hearingFlow = [
  "Chronology assembled from the matter timeline",
  "Last effective order surfaced without manual digging",
  "Proceeding-sheet directions converted into review-required tasks and deadlines",
  "Affidavit question bank, mock hearing, and transcript-first coach feeding oral prep",
  "Source-backed bench context and calibrated historical patterns shown with limitations",
] as const;

const platformMoves = [
  {
    icon: Lock,
    title: "IP workspace availability",
    body: "The IP workspace is included in every CaseOps plan; a workspace admin completes its setup. Registry data is entered or imported by your team with its evidence. There is no live IP India or WIPO feed.",
  },
  {
    icon: Gavel,
    title: "IP hearing docket",
    body: "Record exact, session-based or unpublished hearing times without hidden defaults; inspect recipient/channel outcomes and the reminder generation replaced by every reschedule or later time confirmation.",
  },
  {
    icon: Clock3,
    title: "Governed IP deadlines",
    body: "Calculate against versioned rules and working calendars, confirm with named coverage, inspect source-linked provenance, supersede rather than overwrite, and distinguish filing dates from internal targets and renewals.",
  },
  {
    icon: PanelsTopLeft,
    title: "Trademark portfolio",
    body: "Search distinct application and opposition numbers. Run applicant and opponent TM-O work, Rules 45-47 evidence packages, governed extensions, shared hearing preparation, orders, compliance directions and order-linked appeals with source evidence, immutable history and dual deadline ownership.",
  },
  {
    icon: ShieldCheck,
    title: "Registry reconciliation",
    body: "Match an application or proceeding to its office identity, open the official source, preserve immutable raw and normalized snapshots, and review each field change. High-risk canonical and mapped fields require explicit approval, stale reviews cannot overwrite newer accepted state, and deadline changes enter a governed calculation queue; failed and no-change checks remain visible without rewriting legal state.",
  },
  {
    icon: Radar,
    title: "Trademark journal watch",
    body: "Configure word, phonetic, device, class, proprietor and jurisdiction watches with named recipients, frequency and cost controls. Record each journal entry you want compared through manual intake, then review source-linked hits with advisory similarity evidence, preserve correction and re-advertisement lineage, and send a confirmed hit into opposition, enforcement, task, deadline or client-report work without re-entering the evidence. Live provider polling stays fail-closed until licensing and credentials are approved.",
  },
  {
    icon: Globe2,
    title: "Madrid international portfolio",
    body: "Docket an Indian basic mark, international registration and each original or subsequent designation without collapsing their legal states. Track WIPO and national-office snapshots as source-linked candidates, reconcile them explicitly, and connect versioned transactions to the right deadline, document, fee and local agent. WIPO automation remains fail-closed; the shipped workspace is manual sourced evidence, not a claim of live provider sync.",
  },
  {
    icon: GitBranch,
    title: "Post-registration recordals and title",
    body: "Prepare assignment, transmission, registered-user, licence, name/address, association, division, limitation, disclaimer, certified-copy and well-known-mark recordals from the affected right, parties, dates, scope and canonical instruments. Preserve review, filing, defect, correction and Registry acceptance as separate transactions, then compare Registry-recorded and effective or pending title in a source-qualified dated report. Renewals and cancellation proceedings retain their own canonical workflows.",
  },
  {
    icon: Globe2,
    title: "Foreign-associate filing control",
    body: "Coordinate jurisdiction-specific instructions through approved associates and Matter assignments with explicit client authority, selected docket documents, estimate, currency, tax and budget evidence. Keep dispatch, delivery and independent acknowledgement separate; escalate unanswered work; preserve queries, lawyer-approved responses, fee changes and refusal reassignment; and close only after independently verified filing evidence, paid associate spend and matched client billing.",
  },
  {
    icon: Scale,
    title: "Post-registration trademark proceedings",
    body: "Docket rectification, cancellation and non-use removal separately from opposition. Record challenged classes, grounds, forum, form, fee, service and counsel-confirmed rule mappings; link parallel proceedings, enforce sourced stays, and review type-matched disposition candidates without automatically changing the registration.",
  },
  {
    icon: FileSignature,
    title: "Trademark pleading studio",
    body: "Draft opposition notices, counterstatements and evidence affidavits from side-and-stage-aware templates. Before approval and filing, CaseOps rechecks current identifiers, dates, authority citations, document-version hashes, source and exhibit anchors, and unresolved placeholders. Compare immutable revisions, export a registry-formatted filing bundle, and record filing, rejection, correction and service as separate human events.",
  },
  {
    icon: Link2,
    title: "IP and Matter relationships",
    body: "Link one IP docket to operational, litigation, advisory, appeal, enforcement or billing Matters with effective-dated history. Each workspace shows both lifecycle states, access-policy mismatches and source-linked IP events without closing or copying the other record.",
  },
  {
    icon: Clock3,
    title: "Trademark renewal control",
    body: "Track each verified renewal term from client instruction and fee evidence through filing, registry acceptance, certificate and the next confirmed term. Date-derived grace and overdue queues remain distinct from recorded legal state, with responsibility-based notifications and source citations.",
  },
  {
    icon: FileChartColumn,
    title: "IP operational reports",
    body: "Generate permission-scoped snapshots for portfolio, application, opposition, deadline, renewal, workload, data quality and integration freshness. Review the exact snapshot hash, then publish or schedule a client-safe artifact only to selected active IP grants; delivery and access remain auditable and version-invalidated data is withheld.",
  },
  {
    icon: FileText,
    title: "Controlled IP documents",
    body: "Upload IP documents under a previewed controlled name with confidentiality and privilege, move them through review, approval, filing and service, and add versions beside the original instead of overwriting it. Retiring a document keeps its file, versions and audit trail; CaseOps first lists every record that still relies on it.",
  },
  {
    icon: Sparkles,
    title: "Ask this Workspace",
    body: "Select the exact clients, matters, dockets, IP rights, proceedings and documents an answer may use. CaseOps retrieves only permitted verified records, returns record-level citations and source links, rechecks access before display, and abstains when the evidence is insufficient. Users can rate or report an answer into a governed tenant-admin review queue. Proposed tasks, review-required drafts and allowlisted Matter changes show exact before-and-after details and require a separate, expiring confirmation before CaseOps writes anything. Opening a citation rechecks access and source version and is recorded in the audit log. The assistant is off until a workspace owner enables it.",
  },
  {
    icon: FileText,
    title: "Contracts and playbooks",
    body: "Extract clauses and obligations, compare against a playbook, and read a counterparty's Word mark-up in the redline viewer: insertions, deletions, moves counted once and formatting changes by author, with a warning when the file holds tracked changes it cannot display. Accept or reject changes in Word.",
  },
  {
    icon: Search,
    title: "Research and knowledge reuse",
    body: "Search the public corpus and tenant-private annotations without leaving the operating workflow.",
  },
  {
    icon: ScanSearch,
    title: "Source-bounded intelligent review",
    body: "Turn a frozen research report into a Matter- or IP-docket review that separates supporting and contrary passages, provisions, analogies, gaps, conflicts and lawyer checks. Each authority retains its source URL and frozen version; permission-checked links reopen the exact review, citation removal blocks finalization, and only an authorized lawyer can publish the approved result into the existing Matter Draft or selected opposition pleading lifecycle.",
  },
  {
    icon: Gavel,
    title: "Litigation Intelligence",
    body: "Review proceeding signals, affidavit gaps, mock-hearing feedback, source-backed bench context, calibrated patterns, and graph links from one matter queue.",
  },
  {
    icon: Landmark,
    title: "Court sync for six courts",
    body: "Run court sync for the Supreme Court of India and the Delhi, Bombay, Karnataka, Madras and Telangana High Courts. Suggested hearing dates arrive with their source for a lawyer to accept or reject; other courts use eCourts case tracking or manual entry.",
  },
  {
    icon: Briefcase,
    title: "Outside counsel coordination + portal — shipped",
    body: "Keep the counsel panel, budgets and logged spend on the same matter portfolio. Briefed counsel sign in to their own portal with an emailed link to see assigned matters, upload work product, submit invoices and log time. Their files are scanned before the firm sees them, and every action is audited.",
  },
  {
    icon: ShieldCheck,
    title: "Client portal + KYC — shipped",
    body: "Each client gets one magic-link /portal identity for expressly granted Matters and IP dockets. Clients see approved status, identifiers, events, dates, reports and documents, then submit structured proceed, do-not-proceed or renewal instructions for firm acknowledgement. Expiry, revocation, delivery and every access are audited.",
  },
  {
    icon: Users,
    title: "Teams and matter visibility",
    body: "Group people into teams, departments or practice areas and mark team leads. With team-scoped visibility on, colleagues see their teams' matters plus firm-wide matters; owners always see everything. The lead flag is recorded and audited but does not yet grant extra permissions.",
  },
  {
    icon: BookOpen,
    title: "Institutional memory",
    body: "Strong prior arguments, preferred clauses and review patterns become reusable assets, not tribal knowledge.",
  },
  {
    icon: Smartphone,
    title: "Android app on Google Play",
    body: "The Android app is on Google Play for today's work, calendar, matters, notes, tasks and file upload, within each person's role. The iOS app is not yet in the App Store; the web app works in a phone or tablet browser.",
  },
  {
    icon: Building2,
    title: "Firm-wide operating discipline",
    body: "The product is designed to run across litigation, advisory, contract and portfolio workflows without changing systems.",
  },
] as const;

const trustLayers = [
  "Tenant isolation at query and storage layer",
  "Matter-level ethical walls that override broad role access",
  "Teams with optional team-scoped matter visibility",
  "Audit on sensitive actions, exports and AI runs",
  "Scoped, source-backed review workflows for legal output",
  "Deterministic AI safety release gates and governed human feedback",
  "Signed access patterns for private documents and attachments",
  "Configurable workspace contact, ownership and oversight",
] as const;

export default function LawFirmPitchPage() {
  return (
    <>
      <SkipLink />
      <PitchHeader />
      <main id="main" tabIndex={-1} className="focus:outline-none">
        <Slide
          id="cover"
          headingLevel={1}
          index="01"
          tone="ink"
          eyebrow="CaseOps for law firms"
          title="The operating system for litigation-heavy law firms."
          description="CaseOps turns scattered files, research tabs, draft folders, hearing notes and billing workflows into one matter-native system of work."
        >
          <div className="grid gap-8 lg:grid-cols-[1.15fr_0.85fr] lg:items-end">
            <div className="max-w-2xl">
              <div className="flex flex-wrap gap-3">
                <Badge>Built for Indian legal workflows</Badge>
                <Badge>Live at caseops.ai</Badge>
              </div>
              <p className="mt-6 max-w-xl text-[1.0625rem] leading-relaxed text-[var(--color-ink-2)]">
                One workspace for matters, research, drafting, hearing preparation, contracts,
                trade mark and patent dockets, outside counsel and billing, with control
                surfaces that legal teams can trust.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Button href="/demo/law-firms" size="lg">
                  Contact Sanjeev
                </Button>
                <Button
                  href={siteConfig.url}
                  size="lg"
                  variant="outline"
                  target="_blank"
                  rel="noreferrer"
                >
                  Open live site
                </Button>
              </div>
              <div className="mt-10 grid gap-x-6 gap-y-4 sm:grid-cols-3">
                <MetricCard label="System" value="Matter-native" />
                <MetricCard label="Output" value="Cited legal work" />
                <MetricCard label="Control" value="Audit + review" />
              </div>
            </div>

            <div className="grid gap-x-8 md:grid-cols-2">
              <PitchCard
                icon={Scale}
                title="Matter cockpit"
                body="Parties, forum, stage, documents, deadlines and the next hearing in one operating view."
              />
              <PitchCard
                icon={Sparkles}
                title="Drafting studio"
                body="Grounded first drafts with inline citations, assumptions and missing-fact placeholders."
              />
              <PitchCard
                icon={Gavel}
                title="Hearing pack"
                body="Chronology, last order, bench brief and oral points assembled from the matter record."
              />
              <PitchCard
                icon={Wallet}
                title="Billing and recovery"
                body="Time, invoice approval, payment state, and provider-gated payment readiness tied back to the same matter economics."
              />
            </div>
          </div>
        </Slide>

        <Slide
          id="problem"
          index="02"
          tone="light"
          eyebrow="The problem"
          title="Most firms do not have a legal stack. They have fragments."
          description="The issue is not a lack of tools. It is that the tools do not share the same operational truth."
        >
          <div className="grid gap-8 lg:grid-cols-[1.1fr_0.9fr]">
            <div className="grid content-start gap-x-8 md:grid-cols-2">
              {fracturePoints.map((point) => (
                <PitchCard key={point.title} title={point.title} body={point.body} />
              ))}
            </div>
            <div className="surface-ink self-start rounded-2xl p-8">
              <div className="text-[0.8125rem] font-medium text-[var(--color-mute)]">
                What firms pay for
              </div>
              <div className="mt-6 grid gap-4">
                <ReviewRow
                  icon={Clock3}
                  title="Context switching"
                  body="Associates rebuild the state of the matter every time they change workflows."
                />
                <ReviewRow
                  icon={BadgeCheck}
                  title="Review friction"
                  body="Partners review a draft without the whole chain of facts, authorities and hearing context."
                />
                <ReviewRow
                  icon={Landmark}
                  title="Deadline risk"
                  body="Orders, listings and team ownership fall through gaps between systems."
                />
                <ReviewRow
                  icon={Wallet}
                  title="Late commercial visibility"
                  body="Revenue tracking arrives after legal work, instead of guiding it in real time."
                />
              </div>
            </div>
          </div>
        </Slide>

        <Slide
          id="matter-os"
          index="03"
          tone="brand"
          eyebrow="The operating spine"
          title="Everything hangs off the matter."
          description="CaseOps uses the matter as the unit of legal work, so documents, drafts, hearings, teams and billing stay attached to one live record."
        >
          <div className="grid gap-8 lg:grid-cols-[0.95fr_1.05fr] lg:items-start">
            <div className="grid content-start gap-x-8 sm:grid-cols-2">
              <MatterNode title="Parties" body="Claimants, respondents, counsel and role context." />
              <MatterNode title="Documents" body="Orders, pleadings, annexures and evidence with indexing state." />
              <MatterNode title="Hearings" body="Listings, chronology, last order and hearing packs." />
              <MatterNode title="Billing" body="Time entries, invoices, collections and payment state." />
            </div>
            <div className="rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] p-8">
              <div className="text-[0.8125rem] font-medium text-[var(--color-mute)]">
                Matter cockpit
              </div>
              <h3 className="font-display mt-3 text-[1.75rem] font-normal leading-tight tracking-[-0.018em] text-[var(--color-ink)]">
                The same record powers every workflow.
              </h3>
              <div className="mt-6 grid gap-x-6 md:grid-cols-2">
                {matterCapabilities.map((capability) => (
                  <div
                    key={capability}
                    className="border-t border-[var(--color-line)] py-3.5 text-sm leading-relaxed text-[var(--color-ink-2)]"
                  >
                    {capability}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </Slide>

        <Slide
          id="drafting"
          index="04"
          tone="light"
          eyebrow="Research + drafting"
          title="Draft faster without giving up accountability."
          description="The goal is not to produce unverifiable text faster. The goal is to produce reviewable legal work anchored to sources and the matter record."
        >
          <div className="grid gap-8 lg:grid-cols-[0.9fr_1.1fr]">
            <div className="surface-ink self-start rounded-2xl p-8">
              <div className="text-[0.8125rem] font-medium text-[var(--color-mute)]">
                How the drafting loop works
              </div>
              <div className="mt-6 space-y-4">
                {draftingFlow.map((step, index) => (
                  <div
                    key={step}
                    className="flex gap-4 border-t border-[var(--color-line)] pt-4"
                  >
                    <span className="tabular w-4 shrink-0 text-sm font-medium text-[var(--color-mute)]">
                      {index + 1}
                    </span>
                    <p className="text-sm leading-relaxed text-[var(--color-ink-2)]">{step}</p>
                  </div>
                ))}
              </div>
            </div>
            <div className="grid content-start gap-x-8 md:grid-cols-2">
              <div className="border-t border-[var(--color-line)] pb-6 pt-5 md:col-span-2">
                <h3 className="text-[1.0625rem] font-medium tracking-[-0.012em] text-[var(--color-ink)]">
                  Source-backed judge research
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--color-mute)]">
                  Browse canonical judge identities and mapped judgments with court,
                  citation, date, source action, confidence evidence, bounded filters, and
                  honest corpus-coverage states. Low-confidence mappings stay visible for
                  review and out of analytics; CaseOps does not score judges or forecast
                  outcomes.
                </p>
              </div>
              <PitchCard
                icon={BookOpen}
                title="Review proposed authorities"
                body="Inspect available statutes, judgments and internal precedents alongside generated text. Proposed citations can be wrong or incomplete; verify their support and current legal relevance."
              />
              <PitchCard
                icon={BadgeCheck}
                title="Reviewer-first design"
                body="Assumptions, missing facts and citation trails are visible so senior lawyers can judge output quickly and defensibly."
              />
              <PitchCard
                icon={Sparkles}
                title="Bench-aware appeal drafting — shipped"
                body="When the matter has an upcoming listing, the appeal-memorandum draft pulls authorities authored by that bench (court-scoped via the resolver) and prefers ones aligned with the matter's practice area. It is citation selection with visible source context, not an outcome forecast."
              />
              <PitchCard
                icon={BookOpen}
                title="Licensed-source controls"
                body="Licensed Indian Kanoon research and eCourts case tracking require current provider, terms, credential, support and verified-cost gates. Human requests and eligible scheduled refreshes share one INR 1,000 monthly account budget by default. Billing distinguishes recorded spend, unconfirmed reservations and remaining budget. Automated tests cannot consume credits; credentials alone do not establish provider availability."
              />
              <PitchCard
                icon={Lock}
                title="Refusal over fabrication"
                body="Insufficient source context may trigger a refusal or placeholders. Review remaining gaps, citations and potential errors before approval."
              />
            </div>
          </div>
        </Slide>

        <Slide
          id="hearings"
          index="05"
          tone="brand"
          eyebrow="Hearing readiness"
          title="Turn hearing preparation into a repeatable system."
          description="The team should not rebuild chronology, last order context and oral points by hand on the morning of a listing."
        >
          <div className="grid gap-6 lg:grid-cols-[1.05fr_0.95fr]">
            <div className="grid content-start border-b border-[var(--color-line)]">
              {hearingFlow.map((item) => (
                <div
                  key={item}
                  className="border-t border-[var(--color-line)] py-4 text-sm leading-relaxed text-[var(--color-ink-2)]"
                >
                  {item}
                </div>
              ))}
            </div>
            <div className="surface-ink self-start rounded-2xl p-8">
              <div className="text-[0.8125rem] font-medium text-[var(--color-mute)]">
                What the team walks into court with
              </div>
              <div className="mt-6 space-y-4">
                <ReviewRow
                  icon={Gavel}
                  title="Litigation intelligence brief"
                  body="Current posture, proceeding directions, affidavit prep, source-backed bench context and review-required items."
                />
                <ReviewRow
                  icon={FileText}
                  title="Chronology"
                  body="A defensible timeline assembled from filings, orders and matter activity."
                />
                <ReviewRow
                  icon={Scale}
                  title="Oral points"
                  body="The key propositions and supporting authorities, assembled into a usable hearing pack."
                />
              </div>
            </div>
          </div>
        </Slide>

        <Slide
          id="platform"
          index="06"
          tone="light"
          eyebrow="Platform breadth"
          title="Run more of the practice in the same system."
          description="CaseOps is designed to keep adjacent legal workflows attached to the matter graph instead of forcing the firm back into disconnected tools."
        >
          <div className="grid gap-x-10 md:grid-cols-2 xl:grid-cols-3">
            {platformMoves.map((item) => (
              <PitchCard
                key={item.title}
                icon={item.icon}
                title={item.title}
                body={item.body}
              />
            ))}
          </div>
        </Slide>

        <Slide
          id="billing"
          index="07"
          tone="ink"
          eyebrow="Commercial discipline"
          title="Work and revenue live together."
          description="Legal teams should not finish the work and only then discover whether the matter was properly captured, billed and collected."
        >
          <div className="grid gap-8 lg:grid-cols-[1fr_1fr]">
            <div className="rounded-2xl border border-[var(--color-line)] p-8">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-[0.8125rem] font-medium text-[var(--color-mute)]">
                    Billing path
                  </div>
                  <h3 className="font-display mt-3 text-[1.75rem] font-normal leading-tight tracking-[-0.018em] text-[var(--color-ink)]">
                    Time -&gt; invoice -&gt; payment state -&gt; recovery
                  </h3>
                </div>
                <Wallet className="h-6 w-6 shrink-0 text-[var(--color-ink-3)]" />
              </div>
              <div className="mt-8 grid gap-4 md:grid-cols-3">
                <MetricCard label="Capture" value="Time + expense" />
                <MetricCard label="Dispatch" value="Invoice workflow" />
                <MetricCard label="Settlement" value="UAT gated" />
              </div>
            </div>
            <div className="grid content-start">
              <PitchCard
                icon={Clock3}
                title="Timekeeping inside the matter"
                body="Capture effort where work actually happens, instead of asking the team to reconstruct it later."
              />
              <PitchCard
                icon={FileText}
                title="Invoice approval and dispatch"
                body="Billing states are visible, traceable and auditable from the same record used for legal work."
              />
              <PitchCard
                icon={Wallet}
                title="Collections visibility"
                body="Payment state, partial recovery and write-off posture are visible without leaving the platform."
              />
              <PitchCard
                icon={BarChart3}
                title="Provider spend by workspace"
                body="Indian Kanoon and eCourts usage is attributed separately against one shared monthly account budget, with spend, remaining budget, and explicit unlimited status visible to the workspace."
              />
            </div>
          </div>
        </Slide>

        <Slide
          id="control"
          index="08"
          tone="brand"
          eyebrow="Trust and control"
          title="Control is built in, not bolted on."
          description="For law firms, product quality is not only speed. It is whether the system preserves boundaries, ownership and reviewer accountability."
        >
          <div className="grid gap-8 lg:grid-cols-[0.95fr_1.05fr] lg:items-start">
            <div className="grid content-start border-b border-[var(--color-line)]">
              {trustLayers.map((layer) => (
                <div
                  key={layer}
                  className="border-t border-[var(--color-line)] py-3.5 text-sm leading-relaxed text-[var(--color-ink-2)]"
                >
                  {layer}
                </div>
              ))}
            </div>
            <div className="surface-ink self-start rounded-2xl p-8">
              <div className="text-[0.8125rem] font-medium text-[var(--color-mute)]">
                Review-required legal AI
              </div>
              <div className="mt-6 grid gap-4">
                <ReviewRow
                  icon={ShieldCheck}
                  title="Scoped access"
                  body="The system acts inside tenant and matter boundaries, not with broad, invisible privilege."
                />
                <ReviewRow
                  icon={BadgeCheck}
                  title="Acceptances are explicit"
                  body="Recommendations and draft approvals are tracked actions with ownership, not silent automation."
                />
                <ReviewRow
                  icon={Lock}
                  title="Legal outputs stay accountable"
                  body="The workflow is designed so a firm can justify what was used, what was reviewed and who accepted it."
                />
              </div>
            </div>
          </div>
        </Slide>

        <Slide
          id="ai-angle"
          index="09"
          tone="light"
          eyebrow="The AI angle"
          title="AI as associate leverage, not as an autopilot."
          description="AI supports the matter workflow using available source context and review checks. Generated output can contain legal or factual errors. Check cited authorities, statute attribution and the current law before use; a refusal or placeholder is not a guarantee that all errors were detected."
        >
          <div className="grid gap-x-8 md:grid-cols-2 xl:grid-cols-4">
            <PitchCard
              icon={Sparkles}
              title="Drafting Studio"
              body="Prepare a first draft from the available matter record and proposed source references. Verify any proposed citations against the sources before use."
            />
            <PitchCard
              icon={Search}
              title="Grounded research"
              body="voyage-4-large embeddings + HNSW + cross-encoder reranker return results with source links and cosine-strength."
            />
            <PitchCard
              icon={BadgeCheck}
              title="Explainable recommendations"
              body="Forum, authorities and next-best-action come with rationale, assumptions, missing facts, and a confidence label."
            />
            <PitchCard
              icon={Lock}
              title="Release-gated legal AI"
              body="Eight legal-workflow surfaces are checked in CI for grounding, permissions, abstention, prompt injection, statute confusion, fabrication and data exfiltration."
            />
          </div>

          <div className="mt-4 rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] p-6 md:p-8">
            <div className="grid gap-5 md:grid-cols-[1.1fr_0.9fr] md:items-center">
              <div>
                <div className="text-[0.8125rem] font-medium text-[var(--color-mute)]">
                  The partner's payoff
                </div>
                <p className="mt-3 text-[15.5px] leading-relaxed text-[var(--color-ink-2)]">
                  CaseOps assembles the matter record, draft structure and named sources
                  into one review path. The partner's review stays focused on the legal
                  work instead of rebuilding context across tools. Reviewer findings cover
                  selected statute and citation checks, not every factual or legal error.
                  Verify unsupported claims and remaining fact gaps before the draft leaves
                  chambers.
                </p>
              </div>
              <div className="border-t border-[var(--color-line)] pt-4 text-[13.5px] leading-relaxed text-[var(--color-mute)] md:border-l md:border-t-0 md:pl-6 md:pt-0">
                <span className="font-medium text-[var(--color-ink-2)]">Agentic scope:</span>{" "}
                today, four narrow agents — cause-list watcher, corpus ingest, structured
                extraction, document retry. Agent grant, revocation, budget, and execution-audit
                records are readiness-only; Temporal-durable filing-deadline, obligation, and
                intake-triage execution remains planned until UAT and founder go/no-go.
                Substantive legal judgment is always a human step. Outbound actions
                (filings, payments, client communications) require human approval.
              </div>
            </div>
          </div>
        </Slide>

        <Slide
          id="contact"
          index="10"
          tone="ink"
          eyebrow="Contact"
          title="If the goal is to run the whole firm on one system, start here."
          description="Founder-led conversations for law firm pilots, strategic walkthroughs and deployment planning."
          className="border-b-0"
        >
          <div className="grid gap-6 lg:grid-cols-[1.05fr_0.95fr] lg:items-end">
            <div className="rounded-2xl border border-[var(--color-line)] p-8">
              <div className="text-[0.8125rem] font-medium text-[var(--color-mute)]">
                Direct contact
              </div>
              <a
                href="/demo/law-firms"
                className="font-display mt-4 inline-block text-[2.25rem] font-normal leading-[1.05] tracking-[-0.022em] text-[var(--color-ink)] hover:text-[var(--color-ink-2)] md:text-[3rem]"
              >
                Request a conversation
              </a>
              <p className="mt-4 max-w-xl text-base leading-relaxed text-[var(--color-ink-2)]">
                Request a walkthrough or discuss a law-firm pilot. Scheduling, supported
                workflows and commercial terms require separate confirmation.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Button href="/demo/law-firms" size="lg">
                  Contact us
                </Button>
                <Button
                  href={siteConfig.url}
                  size="lg"
                  variant="outline"
                  target="_blank"
                  rel="noreferrer"
                >
                  Visit caseops.ai
                </Button>
              </div>
            </div>

            <div className="grid content-start">
              <PitchCard
                icon={Users}
                title="For litigation-heavy firms"
                body="A stronger operating system for firms where matters, hearings and drafting drive the workload."
              />
              <PitchCard
                icon={Landmark}
                title="For growth-stage partnerships"
                body="Get operational visibility without turning legal work into generic workflow software."
              />
              <PitchCard
                icon={ShieldCheck}
                title="For teams that need control"
                body="Review, audit and access boundaries remain visible even as the product becomes more capable."
              />
            </div>
          </div>
        </Slide>
      </main>
    </>
  );
}

function PitchHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-[var(--color-line)] bg-[var(--color-bg)]">
      <Container className="flex min-h-16 items-center justify-between gap-6 py-3">
        <div className="flex min-w-0 items-center gap-4">
          <Logo />
          <span className="hidden text-sm text-[var(--color-mute)] md:inline">
            Law firm pitch
          </span>
        </div>

        <nav aria-label="Pitch sections" className="hidden items-center gap-5 lg:flex">
          {slides.map((slide) => (
            <a
              key={slide.id}
              href={`#${slide.id}`}
              className="text-sm text-[var(--color-mute)] transition-colors hover:text-[var(--color-ink)]"
            >
              {slide.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <Button href="/" variant="ghost" size="sm">
            Home
          </Button>
          <Button href="/demo/law-firms" size="sm">
            Contact us
          </Button>
        </div>
      </Container>
    </header>
  );
}

function MatterNode({ title, body }: { title: string; body: string }) {
  return (
    <div className="border-t border-[var(--color-line)] pb-6 pt-4">
      <div className="text-[0.9375rem] font-medium text-[var(--color-ink)]">{title}</div>
      <p className="mt-2 text-sm leading-relaxed text-[var(--color-mute)]">{body}</p>
    </div>
  );
}

function MetricCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="border-t border-[var(--color-line)] pt-3">
      <div className="text-xs font-medium text-[var(--color-mute-2)]">{label}</div>
      <div className="mt-1.5 text-lg font-medium tracking-[-0.012em] text-[var(--color-ink)]">{value}</div>
    </div>
  );
}
