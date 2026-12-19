import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

/** The page title face and size, for the few pages that lay out their own
 * header (a calendar toolbar, a matter's facts) around the same title. */
export const pageTitleClass =
  "font-display text-[1.625rem] font-medium leading-tight tracking-[-0.02em] text-[var(--color-ink)] md:text-[1.875rem]";

type PageHeaderProps = {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
};

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  className,
}: PageHeaderProps) {
  return (
    <header
      className={cn(
        "rule-double flex flex-col gap-3 pb-4 md:flex-row md:items-end md:justify-between md:gap-8",
        className,
      )}
    >
      <div className="flex min-w-0 flex-col gap-1">
        {eyebrow ? (
          <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--color-mute)]">
            {eyebrow}
          </span>
        ) : null}
        <h1 className={pageTitleClass}>
          {title}
        </h1>
        {description ? (
          <p className="max-w-2xl text-sm leading-relaxed text-[var(--color-mute)]">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex min-w-0 w-full flex-wrap items-center gap-2 md:w-auto">
          {actions}
        </div>
      ) : null}
    </header>
  );
}
