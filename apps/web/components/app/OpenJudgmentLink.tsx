import { FileText } from "lucide-react";
import Link from "next/link";

import { authorityViewerHref } from "@/lib/safe-href";

/**
 * Opens one authority in the in-app judgment viewer (Aishwarya 2026-12-03
 * row 5). Built from the authority id only; a stored source reference never
 * becomes this link's target. Callers render it only for readers who hold
 * authorities:search, the capability the viewer route requires.
 */
export function OpenJudgmentLink({
  authorityId,
  title,
  from,
}: {
  authorityId: string;
  title: string;
  /** The in-app page the viewer's Back link returns to. */
  from: string;
}) {
  return (
    <Link
      href={authorityViewerHref(authorityId, from)}
      aria-label={`Source document: ${title}`}
      className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-xs font-medium text-[var(--color-ink)] hover:border-[var(--color-brand-500)] hover:text-[var(--color-brand-700)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
    >
      <FileText className="h-3.5 w-3.5" aria-hidden /> Source document
    </Link>
  );
}
