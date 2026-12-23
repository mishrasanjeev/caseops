import type { HTMLAttributes, ReactNode } from "react";

import { cn } from "@/lib/cn";

type BadgeProps = Omit<HTMLAttributes<HTMLSpanElement>, "children"> & {
  tone?: "neutral" | "brand" | "success" | "warning";
  className?: string;
  children: ReactNode;
};

const tones: Record<NonNullable<BadgeProps["tone"]>, string> = {
  neutral: "bg-[var(--color-bg-2)] text-[var(--color-ink-2)] border-[var(--color-line)]",
  brand: "bg-[var(--color-brand-50)] text-[var(--color-brand-700)] border-[var(--color-brand-100)]",
  success: "bg-[var(--color-success-50)] text-[var(--color-success-700)] border-[var(--color-success-300)]",
  warning: "bg-[var(--color-warning-50)] text-[var(--color-warning-700)] border-[var(--color-warning-300)]",
};

export function Badge({ tone = "neutral", className, children, ...rest }: BadgeProps) {
  return (
    <span
      {...rest}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-[var(--badge-radius)] border px-[var(--badge-px)] py-[var(--badge-py)] text-xs font-medium tracking-tight",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
