import { DemoRequestForm } from "@/components/marketing/DemoRequestForm";
import { Container } from "@/components/ui/Container";

export function CTA() {
  return <section id="cta" className="py-20 md:py-28">
    <Container><div className="grid gap-10 md:grid-cols-2">
      <div>
        <h2 className="font-display text-balance text-[clamp(1.75rem,1.3rem+1.4vw,2.5rem)] font-normal leading-[1.1] tracking-[-0.022em] text-[var(--color-ink)]">Discuss CaseOps for your practice.</h2>
        <p className="mt-4 max-w-lg text-[1.0625rem] leading-relaxed text-[var(--color-ink-2)]">
          Request a walkthrough using non-confidential examples. We can discuss supported workflows,
          court and provider coverage, plan limits and a possible pilot. A request does not activate a plan
          or guarantee a response time, pilot duration or price.
        </p>
      </div>
      <DemoRequestForm source="homepage" />
    </div></Container>
  </section>;
}
