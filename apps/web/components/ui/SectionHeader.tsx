import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

type SectionHeaderProps = {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  className?: string;
};

/** The head of a section on a public page: a quiet label, a large headline in
 * the display face, and one short paragraph, all set from the left edge. */
export function SectionHeader({ eyebrow, title, description, className }: SectionHeaderProps) {
  return (
    <div className={cn("flex max-w-3xl flex-col items-start gap-3.5 text-left", className)}>
      {eyebrow ? (
        <span className="text-[0.8125rem] font-medium text-[var(--color-mute)]">{eyebrow}</span>
      ) : null}
      <h2 className="font-display max-w-[20ch] text-balance text-[clamp(2rem,1.2rem+2.6vw,3.25rem)] font-normal leading-[1.05] tracking-[-0.024em] text-[var(--color-ink)]">
        {title}
      </h2>
      {description ? (
        <p className="max-w-[56ch] text-pretty text-[1.0625rem] leading-relaxed text-[var(--color-ink-2)]">
          {description}
        </p>
      ) : null}
    </div>
  );
}
