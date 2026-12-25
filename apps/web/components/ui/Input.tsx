"use client";

import { forwardRef } from "react";
import type { InputHTMLAttributes } from "react";

import { DateInput, DateTimeInput } from "@/components/ui/DateInput";
import { cn } from "@/lib/cn";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, type = "text", ...props }, ref) {
    if (type === "date") {
      return <DateInput ref={ref} className={className} {...props} />;
    }
    if (type === "datetime-local") {
      return <DateTimeInput ref={ref} className={className} {...props} />;
    }
    return (
      <input
        ref={ref}
        type={type}
        className={cn(
          "flex h-10 w-full rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-mute-2)] transition-colors hover:border-[var(--color-rule)] file:border-0 file:bg-transparent file:text-sm file:font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]",
          className,
        )}
        {...props}
      />
    );
  },
);
