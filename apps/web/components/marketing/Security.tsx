import { Fingerprint, KeyRound, Lock, ScrollText, Server, ShieldCheck } from "lucide-react";

import { Container } from "@/components/ui/Container";
import { SectionHeader } from "@/components/ui/SectionHeader";

const pillars = [
  {
    icon: ShieldCheck,
    title: "Tenant isolation by default",
    body: "Every tenant-owned row, document, vector, and audit event is isolated from other tenants. Shared public authorities remain separate from tenant-private material, and matter access restrictions override broad role access.",
  },
  {
    icon: KeyRound,
    title: "Agent trust readiness",
    body: "Agent grants, budgets, revocation, and execution audit records exist as readiness scaffolding. Autonomous provider or tool execution remains planned until tenant policy, UAT evidence, and founder go/no-go are complete.",
  },
  {
    icon: ScrollText,
    title: "Audit by default",
    body: "Actor, tenant, matter, action, target, result, invoice export, compliance review, and scheduled-job state recorded for material events.",
  },
  {
    icon: Lock,
    title: "Customer data stays private",
    body: "No cross-tenant training without explicit opt-in. Raw prompts, raw LLM responses, provider payloads, tokens, and internal costs stay out of tenant-facing views.",
  },
  {
    icon: Fingerprint,
    title: "Notification guardrails",
    body: "Job failures and review events create durable in-app notification intents. External email, SMS, and WhatsApp delivery stays provider-gated until configuration, template/DLT approval, and UAT evidence are complete.",
  },
  {
    icon: Server,
    title: "Private inference planning",
    body: "Shared SaaS is the live path today. Dedicated, VPC, and on-prem inference are planned enterprise deployment options that require separate security and implementation signoff.",
  },
] as const;

export function Security() {
  return (
    // The one dark band on the page: `surface-ink` turns the same tokens light on ink.
    <section
      id="security"
      tabIndex={-1}
      className="surface-ink scroll-mt-20 py-20 focus:outline-none md:py-28"
    >
      <Container>
        <SectionHeader
          eyebrow="Trust"
          title="Built to pass a vendor security review."
          description="CaseOps is enterprise-shaped from day one. Multi-tenant, auditable, and explicit about which controls are live, review-first, provider-gated, or planned."
        />

        <div className="mt-12 grid gap-x-10 md:grid-cols-2 lg:grid-cols-3">
          {pillars.map((pillar) => (
            <article key={pillar.title} className="border-t border-[var(--color-line)] pb-9 pt-5">
              <h3 className="flex items-center gap-2.5 text-[1.0625rem] font-medium tracking-[-0.012em] text-[var(--color-ink)]">
                <pillar.icon className="h-4 w-4 shrink-0 text-[var(--color-ink-3)]" aria-hidden />
                {pillar.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--color-mute)]">{pillar.body}</p>
            </article>
          ))}
        </div>

        <div className="mt-6 rounded-[var(--radius-xl)] border border-[var(--color-line)] p-6 md:p-8">
          <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
            <div>
              <h3 className="text-[1.0625rem] font-medium tracking-[-0.012em] text-[var(--color-ink)]">
                AI with source-review checks.
              </h3>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--color-mute)]">
                Retrieval, citation checks and refusal paths support review but
                cannot detect every unsupported claim. Verify generated text against the
                source and current law. Court-order compliance candidates retain review state and audit evidence;
                schema validation alone does not establish legal or factual accuracy.
              </p>
            </div>
            <ul className="grid shrink-0 grid-cols-2 gap-x-6 gap-y-2.5 text-xs font-medium text-[var(--color-ink-2)] md:grid-cols-1">
              {[
                "Citation verification",
                "Hallucination checks",
                "Prompt-injection tests",
                "Tenant-data leak red-team",
              ].map((item) => (
                <li key={item} className="flex items-center gap-2">
                  <span aria-hidden className="h-1 w-1 shrink-0 rounded-full bg-[var(--color-ink-3)]" />
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Container>
    </section>
  );
}
