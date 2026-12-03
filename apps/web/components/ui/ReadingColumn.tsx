import type { HTMLAttributes } from "react";

import { cn } from "@/lib/cn";

/**
 * The one column for long-form research documents inside the app shell.
 *
 * BUG-002 (Ram, 2026-12-02): the earlier 70ch centred column left wide empty
 * margins on both sides of the answer while the question card above it used
 * the full width. The column now fills `<main>`'s content box, so its two
 * edges are the question card's and the page header's edges at every width.
 * Line length is kept readable inside the document instead: on wide screens
 * the answer sets its prose beside the authorities rail (ResearchAnswerView).
 * Children share the column's edges; do not give a child its own `max-w-*`.
 */
export function ReadingColumn({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("w-full min-w-0 text-base", className)} {...props} />;
}
