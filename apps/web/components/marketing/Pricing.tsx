import { Check } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { cn } from "@/lib/cn";

const tiers = [
  {
    name: "Solo",
    priceLabel: "Current catalog",
    priceNote: "versioned rates and GST treatment",
    description: "For solo practitioners who want one tool that actually runs the practice.",
    features: [
      "Matter, hearing, and drafting workspace",
      "Tracked case diary and cause-list PDFs",
      "Matter invoice PDFs and payment adjustments",
      "E-mail + knowledge base support",
    ],
    cta: { label: "View rate card", href: "/pricing" },
    highlighted: false,
  },
  {
    name: "Firm",
    priceLabel: "Current catalog",
    priceNote: "versioned rates and usage controls",
    description: "For mid-sized and litigation-heavy Indian law firms.",
    features: [
      "Everything in Solo, for the whole firm",
      "Compliance review, recommendations, authorities, and playbooks",
      "Matter-level access controls and audit",
      "Admin matter billing profiles and rate cards",
      "Priority support with a named owner",
    ],
    cta: { label: "View rate card", href: "/pricing" },
    highlighted: true,
  },
  {
    name: "Enterprise",
    priceLabel: "Custom",
    priceNote: "annual contract",
    description: "For corporate legal teams and firms that need dedicated posture.",
    features: [
      "Private VPC or on-prem inference readiness planning",
      "OIDC / SAML SSO and SCIM readiness scaffolding (planned)",
      "Provider-gated adapters and connectors after UAT",
      "Quarterly evaluation and tuning evidence",
    ],
    cta: { label: "View enterprise plans", href: "/pricing" },
    highlighted: false,
  },
] as const;

export function Pricing() {
  return (
    <section
      id="pricing"
      tabIndex={-1}
      className="scroll-mt-20 border-t border-[var(--color-line-2)] py-20 focus:outline-none md:py-28"
    >
      <Container>
        <SectionHeader
          eyebrow="Pricing"
          title="One versioned rate card."
          description="The pricing page is the canonical plan catalog for solos, firms, and legal teams. Plans are activated by the CaseOps team, with a 14-day trial to start."
        />

        {/* One ruled table of three plans. The plan most firms take is marked
            by a tint, an ink rule along its head and the only filled button. */}
        <div className="mt-12 grid overflow-hidden rounded-[var(--radius-xl)] border border-[var(--color-line)] md:grid-cols-3">
          {tiers.map((tier) => (
            <article
              key={tier.name}
              className={cn(
                "relative flex flex-col border-b border-[var(--color-line)] p-7 last:border-b-0 md:border-b-0 md:border-l md:first:border-l-0",
                tier.highlighted &&
                  "bg-[var(--color-bg-2)] shadow-[inset_0_2px_0_0_var(--color-ink)]",
              )}
            >
              <div className="flex items-baseline justify-between gap-3">
                <div className="text-sm font-semibold tracking-tight text-[var(--color-ink)]">
                  {tier.name}
                </div>
                {tier.highlighted ? (
                  <span className="text-xs font-medium text-[var(--color-ink-2)]">Most popular</span>
                ) : null}
              </div>

              <div className="font-display mt-4 text-3xl font-normal tracking-[-0.02em] text-[var(--color-ink)]">
                {tier.priceLabel}
              </div>
              <div className="text-xs text-[var(--color-mute-2)]">{tier.priceNote}</div>

              <p className="mt-4 text-sm leading-relaxed text-[var(--color-mute)]">
                {tier.description}
              </p>

              <ul className="mt-6 flex-1 space-y-3 text-sm">
                {tier.features.map((f) => (
                  <li key={f} className="flex gap-2.5">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-ink-3)]" aria-hidden />
                    <span className="text-[var(--color-ink-2)]">{f}</span>
                  </li>
                ))}
              </ul>

              <div className="mt-8">
                <Button
                  href={tier.cta.href}
                  variant={tier.highlighted ? "primary" : "outline"}
                  className="w-full"
                >
                  {tier.cta.label}
                </Button>
              </div>
            </article>
          ))}
        </div>
      </Container>
    </section>
  );
}
