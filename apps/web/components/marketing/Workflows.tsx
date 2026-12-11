import { Container } from "@/components/ui/Container";
import { SectionHeader } from "@/components/ui/SectionHeader";

const flows = [
  {
    persona: "Litigation partner",
    headline: "From tracked update to reviewed compliance in an afternoon.",
    bullets: [
      "Eligible and explicitly tracked cases refresh from 6 PM IST with blocked/skipped reasons visible to admins.",
      "Court orders create source-backed, review-required compliance items before tasks or deadlines become active.",
      "Received notices create a reply queue and linked deadlines; replies and supporting files stay attached to the matter.",
    ],
  },
  {
    persona: "General Counsel",
    headline: "Control the portfolio, not the paperwork.",
    bullets: [
      "Structured intake keeps pre-engagement work organized while optional conflict review remains available and auditable without blocking Active status.",
      "Contract repository with clause extraction, obligation tracking and a redline viewer for counterparty Word mark-ups.",
      "Matter intelligence review, outside-counsel budgets and logged spend, and audited provider operations in one workspace.",
    ],
  },
  {
    persona: "Solo advocate",
    headline: "Run a solo practice from one matter workspace.",
    bullets: [
      "One app for matters, notices, drafts, hearings, litigation intelligence, cause lists, billing, and payment adjustments.",
      "India-ready matter invoices with firm/client GST fields, SAC/HSN, GST split, TDS recording, amount paid, and outstanding.",
      "Dispose completed matters without losing audit history or next-hearing provenance.",
    ],
  },
] as const;

export function Workflows() {
  return (
    <section id="workflows" className="border-t border-[var(--color-line-2)] py-20 md:py-28">
      <Container>
        <SectionHeader
          eyebrow="Workflows"
          title="Designed for how legal teams actually work."
          description="Pick the shape that fits your practice. The same matter graph powers all of them."
        />

        {/* Three ruled columns from a laptop up, a ruled stack below it. */}
        <div className="mt-12 grid border-t border-[var(--color-line)] lg:grid-cols-3">
          {flows.map((flow, idx) => (
            <article
              key={flow.persona}
              className="border-b border-[var(--color-line)] py-7 lg:border-b-0 lg:border-l lg:px-7 lg:first:border-l-0 lg:first:pl-0 lg:last:pr-0"
            >
              <div className="flex items-center gap-3 text-[0.8125rem] font-medium text-[var(--color-mute)]">
                <span className="tabular">{idx + 1}</span>
                <span>{flow.persona}</span>
              </div>
              <h3 className="font-display mt-4 text-[1.625rem] font-normal leading-[1.15] tracking-[-0.018em] text-[var(--color-ink)]">
                {flow.headline}
              </h3>
              <ul className="mt-5 space-y-3 text-sm text-[var(--color-ink-2)]">
                {flow.bullets.map((b) => (
                  <li key={b} className="flex gap-3">
                    <span
                      aria-hidden
                      className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-[var(--color-ink-3)]"
                    />
                    <span className="leading-relaxed">{b}</span>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </Container>
    </section>
  );
}
