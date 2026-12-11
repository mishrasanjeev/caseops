"use client";

import { Minus, Plus } from "lucide-react";
import { useState } from "react";

import { Container } from "@/components/ui/Container";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { marketingFaqs } from "@/lib/marketing-content";
import { siteConfig } from "@/lib/site";

export function FAQ() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section id="faq" className="bg-[var(--color-bg-2)] py-20 md:py-28">
      <Container>
        <SectionHeader
          eyebrow="FAQ"
          title="Answers before you book a call."
          description={`For questions not covered here, contact ${siteConfig.contact.email}. Response timing depends on availability.`}
        />

        <ul className="mt-12 divide-y divide-[var(--color-line)] border-y border-[var(--color-line)]">
          {marketingFaqs.map((item, idx) => {
            const isOpen = open === idx;
            return (
              <li key={item.q}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={`faq-panel-${idx}`}
                  onClick={() => setOpen(isOpen ? null : idx)}
                  className="flex w-full items-center justify-between gap-6 py-5 text-left text-[var(--color-ink)] transition-colors hover:text-[var(--color-ink-3)]"
                >
                  <span className="text-[1.0625rem] font-medium">{item.q}</span>
                  <span aria-hidden className="shrink-0 text-[var(--color-ink-3)]">
                    {isOpen ? <Minus className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                  </span>
                </button>
                <div
                  id={`faq-panel-${idx}`}
                  hidden={!isOpen}
                  className="max-w-[75ch] pb-6 text-sm leading-relaxed text-[var(--color-mute)]"
                >
                  {item.a}
                </div>
              </li>
            );
          })}
        </ul>
      </Container>
    </section>
  );
}
