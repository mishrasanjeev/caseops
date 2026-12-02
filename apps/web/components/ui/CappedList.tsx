"use client";

import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

/**
 * Renders the first `cap` items of a list, states how many exist, and offers
 * a control that reveals the rest. A list is never cut short without saying so.
 *
 * `serverLimit` is the most rows the endpoint returns. When a response reaches
 * it, more rows may exist on the server, so the count says "latest" instead
 * of implying the list is complete. A list the server orders by something
 * other than recency passes `limitNote` to say what was left out.
 */
export function CappedList<T>({
  items,
  cap,
  noun,
  serverLimit,
  limitNote,
  testId,
  className,
  children,
}: {
  items: readonly T[];
  cap: number;
  /** Plural noun for the rows, e.g. "entries". */
  noun: string;
  serverLimit?: number;
  limitNote?: string;
  testId?: string;
  className?: string;
  children: (visible: readonly T[]) => ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const capped = items.length > cap;
  const visible = capped && !expanded ? items.slice(0, cap) : items;
  const atServerLimit = serverLimit !== undefined && items.length >= serverLimit;
  const latest = atServerLimit && !limitNote;
  return (
    <>
      {children(visible)}
      {capped ? (
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-mute)]",
            className,
          )}
          data-testid={testId}
        >
          <span data-testid={testId ? `${testId}-count` : undefined}>
            Showing {visible.length} of {latest ? "the latest " : ""}
            {items.length} {noun}.
            {latest ? ` Older ${noun} are not listed.` : ""}
            {atServerLimit && limitNote ? ` ${limitNote}` : ""}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? "Show fewer" : `Show all ${items.length}`}
          </Button>
        </div>
      ) : null}
    </>
  );
}
