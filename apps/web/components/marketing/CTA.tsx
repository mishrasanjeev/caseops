import { DemoRequestForm } from "@/components/marketing/DemoRequestForm";
import { Container } from "@/components/ui/Container";

export function CTA() {
  return <section id="cta" tabIndex={-1} className="scroll-mt-20 py-20 focus:outline-none md:py-28">
    <Container><div className="grid items-start gap-10 md:grid-cols-2">
      <div>
        <h2 className="font-display text-balance text-[clamp(1.75rem,1.3rem+1.4vw,2.5rem)] font-normal leading-[1.1] tracking-[-0.022em] text-[var(--color-ink)]">Discuss CaseOps for your practice.</h2>
        <p className="mt-4 max-w-lg text-[1.0625rem] leading-relaxed text-[var(--color-ink-2)]">
          Request a walkthrough using non-confidential examples. We can discuss supported workflows,
          court and provider coverage, plan limits and a possible pilot. A request does not activate a plan
          or guarantee a response time, pilot duration or price.
        </p>
      </div>
      <div className="rounded-[var(--radius-xl)] border border-[var(--color-line)] bg-[var(--color-surface)] p-6 shadow-[var(--shadow-soft)] transition-shadow duration-300 md:p-8 [[data-fragment-highlight=true]_&]:ring-2 [[data-fragment-highlight=true]_&]:ring-[var(--color-ink)] [[data-fragment-highlight=true]_&]:ring-offset-2">
        <DemoRequestForm source="homepage" />
      </div>
    </div></Container>
  </section>;
}
