import { ArrowRight } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { FragmentAnchor } from "@/components/ui/FragmentAnchor";
import { siteConfig } from "@/lib/site";

const proofPoints = [
  "Citation-grounded AI",
  "Optional conflict review",
  "Notice reply tracking",
  "Review-first court-order compliance",
  "India-ready matter billing",
];

export function Hero() {
  return (
    <section className="pb-14 pt-14 md:pb-20 md:pt-[5.5rem]">
      {/* From a laptop up the headline holds the left and the pitch and the
          action sit beside it; below that they stack in reading order. */}
      <Container className="grid gap-x-20 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <p className="mb-7 flex items-center gap-2 text-[0.8125rem] font-medium text-[var(--color-ink-2)] lg:col-span-2">
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-[var(--color-success-500)]" />
          India-first legal OS, now in early access
        </p>

        <h1 className="font-display text-balance text-[clamp(2.75rem,1rem+4.6vw,4.875rem)] font-normal leading-[1.02] tracking-[-0.028em] text-[var(--color-ink)]">
          The operating system for{" "}
          <em className="italic text-[var(--color-brand-700)]">legal work</em>.
        </h1>

        <div className="mt-6 lg:mt-2">
          <p className="text-pretty text-[1.0625rem] leading-[1.55] text-[var(--color-ink-2)]">
            Run intake and optional conflict review, every matter and notice, tracked case update,
            court-order compliance item, cause-list PDF, drafting pass, hearing, contract,
            trade mark and patent docket, invoice, and review queue from one matter-graph
            workspace. Grounded in statutes,
            orders, affidavits, judgments, and your own precedents. Review the cited
            sources and verify any legal conclusion before use.
          </p>

          <p className="mt-4 text-[0.8125rem] text-[var(--color-mute)]">
            Owned by {siteConfig.ownership.legalOwner} · Inventor/Owner:{" "}
            {siteConfig.ownership.inventorOwner}
          </p>

          <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button href="#cta" size="lg">
              Request a demo
              <ArrowRight className="h-4 w-4" />
            </Button>
            <Button href="#product" variant="outline" size="lg">
              See the product
            </Button>
          </div>

          <FragmentAnchor
            href="#mobile"
            className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-[var(--color-brand-700)] underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--color-brand-700)]"
          >
            CaseOps for Android is now on Google Play
            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </FragmentAnchor>
        </div>

        <ul className="mt-10 flex flex-wrap gap-x-6 gap-y-2 border-t border-[var(--color-line)] pt-4 text-sm text-[var(--color-mute)] lg:col-span-2 lg:mt-16 lg:justify-between">
          {proofPoints.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      </Container>

      <Container className="mt-12 md:mt-16">
        <HeroPreview />
      </Container>
    </section>
  );
}

/** A drawn matter screen, staged large on a tinted panel that crops its foot. */
function HeroPreview() {
  return (
    <div className="overflow-hidden rounded-[var(--radius-xl)] bg-[var(--color-bg-3)] px-5 pt-5 md:px-14 md:pt-14">
      <div className="overflow-hidden rounded-t-[var(--radius-xl)] border border-b-0 border-[var(--color-rule)] bg-[var(--color-surface)] shadow-[var(--shadow-lifted)]">
        <div className="border-b border-[var(--color-line)] px-5 py-2.5 text-left font-mono text-xs text-[var(--color-mute)]">
          caseops.ai / app / matters / arbitral-award-challenge
        </div>

        <div className="grid grid-cols-12">
          <aside className="hidden bg-[var(--color-side)] p-4 md:col-span-3 md:block">
            <div className="text-xs font-medium text-[var(--color-side-mute)]">Matters</div>
            <ul className="mt-3 space-y-1 text-sm">
              {[
                "Arbitral award challenge",
                "Trademark infringement",
                "Shareholder dispute",
                "Commercial suit — Delhi HC",
                "NCLT insolvency petition",
              ].map((m, i) => (
                <li
                  key={m}
                  className={`rounded-[var(--radius-sm)] px-2.5 py-2 ${
                    i === 0
                      ? "bg-[var(--color-side-2)] font-medium text-white"
                      : "text-[var(--color-side-text)]"
                  }`}
                >
                  {m}
                </li>
              ))}
            </ul>
          </aside>

          <div className="col-span-12 p-5 md:col-span-9 md:p-6">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-mute)]">
              <span className="rounded-[var(--radius-xs)] border border-[var(--color-line)] px-1.5 py-0.5 font-medium text-[var(--color-ink-2)]">
                Arbitration
              </span>
              <span>Delhi High Court • OMP (COMM) 314/2025</span>
              <span className="ml-auto text-[var(--color-ink-2)]">
                Next hearing — 22 Apr · source: tracked case
              </span>
            </div>

            <h3 className="font-display mt-3 text-2xl font-normal leading-tight tracking-[-0.015em] text-[var(--color-ink)]">
              Compliance review — directions from last order
            </h3>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--color-mute)]">
              Three source-backed directions were extracted from the order. Review required
              before tasks or deadlines become active.
            </p>

            <div className="mt-5 grid gap-x-5 gap-y-4 md:grid-cols-3">
              {[
                {
                  title: "Reply due",
                  note: "Source snippet: respondents to file reply within 10 days",
                  confidence: "High",
                },
                {
                  title: "Rejoinder",
                  note: "Depends on reply filing date; deadline needs review",
                  confidence: "Medium",
                },
                {
                  title: "Next listing",
                  note: "Court 7, item 14 imported into cause-list preview",
                  confidence: "High",
                },
              ].map((opt) => (
                <div key={opt.title} className="border-t border-[var(--color-line)] pt-3">
                  <div className="flex items-center justify-between">
                    <div className="text-sm font-semibold text-[var(--color-ink)]">
                      {opt.title}
                    </div>
                    <span className="text-[11px] font-medium text-[var(--color-mute-2)]">
                      {opt.confidence}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[var(--color-mute)]">
                    {opt.note}
                  </p>
                </div>
              ))}
            </div>

            <div className="mt-5 border-t border-[var(--color-line)] pb-2 pt-3 text-xs text-[var(--color-mute)]">
              <span className="font-semibold text-[var(--color-ink-2)]">Review controls</span>{" "}
              — confirm, edit, reject, waive, or create draft task/deadline with audit.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
