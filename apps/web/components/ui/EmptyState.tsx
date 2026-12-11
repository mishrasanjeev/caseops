import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

type EmptyStateProps = {
  icon?: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
};

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-[var(--radius-lg)] border border-dashed border-[var(--color-rule)] px-6 py-9 text-center",
        className,
      )}
    >
      {Icon ? (
        <Icon className="h-5 w-5 text-[var(--color-mute)]" aria-hidden />
      ) : null}
      <h3 className="text-[0.9375rem] font-semibold tracking-tight text-[var(--color-ink)]">{title}</h3>
      {description ? (
        <p className="max-w-md text-sm leading-relaxed text-[var(--color-mute)]">{description}</p>
      ) : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
