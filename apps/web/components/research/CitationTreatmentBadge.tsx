"use client";

import Link from "next/link";

import {
  CITATION_SIGNAL_SPECS,
  type CitationSignalColor,
  signalColorForTreatment,
  summarizeMixedSignals,
  treatmentLabelForCode,
} from "@/lib/citation-treatment";
import { internalAppHref } from "@/lib/safe-href";

export type CitationTreatmentBadgeProps = {
  /** Pre-computed signal colour from the backend (preferred when available). */
  signalColor?: CitationSignalColor | null;
  /** Pre-computed CaseOps label from the backend (preferred when available). */
  label?: string | null;
  /** Fallback raw treatment code when only worst_treatment is present. */
  treatment?: string | null;
  /** Per-treatment counts for computing mixed signals client-side when needed. */
  countsByTreatment?: Record<string, number> | null;
  /** Active component colours when overall signal is mixed. */
  presentColors?: CitationSignalColor[] | null;
  /** Optional citing decision count to display beside the label. */
  count?: number | null;
  /** Explicit mixed flag from the backend. */
  isMixed?: boolean;
  /** Compact layout for inline cards and citation lists. */
  compact?: boolean;
  /** Show the colour code prefix (e.g. RED, ORANGE, YELLOW, GREEN, BLUE-A, BLUE-I, GREY). */
  showCodePrefix?: boolean;
  /** Optional safe in-app href to jump straight to the authority's treatment panel. */
  href?: string | null;
};

/**
 * CaseOps Shepard's-style citation treatment badge.
 *
 * Always pairs a colour indicator with an explicit text label (never colour
 * alone). Supports all 8 CaseOps citation colours plus Mixed treatment where
 * component dots stay visible because positive treatment never cancels
 * adverse or cautionary treatment.
 */
export function CitationTreatmentBadge({
  signalColor,
  label,
  treatment,
  countsByTreatment,
  presentColors,
  count,
  isMixed,
  compact = false,
  showCodePrefix = false,
  href,
}: CitationTreatmentBadgeProps) {
  let resolvedColor: CitationSignalColor = signalColor ?? "grey";
  let resolvedLabel = label?.trim() || "";
  let resolvedPresentColors: CitationSignalColor[] = presentColors ? [...presentColors] : [];

  if (!signalColor && countsByTreatment && Object.keys(countsByTreatment).length > 0) {
    const summary = summarizeMixedSignals(countsByTreatment);
    resolvedColor = summary.overallColor;
    if (!resolvedLabel) resolvedLabel = summary.overallLabel;
    if (resolvedPresentColors.length === 0) {
      resolvedPresentColors = summary.presentColors;
    }
  } else if (!signalColor && treatment) {
    resolvedColor = signalColorForTreatment(treatment);
    if (!resolvedLabel) resolvedLabel = treatmentLabelForCode(treatment);
  }

  if (isMixed) {
    resolvedColor = "mixed";
  }

  const spec = CITATION_SIGNAL_SPECS[resolvedColor] ?? CITATION_SIGNAL_SPECS.grey;
  if (!resolvedLabel) {
    resolvedLabel = treatment ? treatmentLabelForCode(treatment) : spec.defaultLabel;
  }

  const dotColors: CitationSignalColor[] =
    resolvedColor === "mixed" && resolvedPresentColors.length > 0
      ? resolvedPresentColors
      : [resolvedColor];

  const countSuffix =
    typeof count === "number" && count > 0
      ? ` (${count} citing ${count === 1 ? "decision" : "decisions"})`
      : "";
  const tooltip = `${spec.shortCode} — ${resolvedLabel}${countSuffix}. ${spec.meaning} ${spec.guidance}`;
  const safeHref = internalAppHref(href ?? null);

  const badge = (
    <span
      data-testid="citation-treatment-badge"
      data-signal-color={resolvedColor}
      data-signal-code={spec.shortCode}
      title={tooltip}
      className={`inline-flex items-center gap-1.5 rounded-full border font-medium ${spec.badgeClassName} ${
        compact ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-0.5 text-xs"
      }`}
    >
      <span className="inline-flex items-center gap-0.5" aria-hidden="true">
        {dotColors.map((dotColor) => {
          const dotSpec = CITATION_SIGNAL_SPECS[dotColor] ?? CITATION_SIGNAL_SPECS.grey;
          return (
            <span
              key={dotColor}
              className={`h-2 w-2 rounded-full ${dotSpec.dotClassName}`}
            />
          );
        })}
      </span>
      {showCodePrefix ? (
        <span className="font-mono text-[10px] font-semibold uppercase tracking-wide">
          {spec.shortCode}
        </span>
      ) : null}
      <span>{resolvedLabel}</span>
      {typeof count === "number" && count > 0 ? (
        <span
          className="rounded-full bg-white/80 px-1.5 py-0 text-[10px] font-semibold tabular-nums"
          aria-label={`${count} citing ${count === 1 ? "decision" : "decisions"}`}
        >
          {count}
        </span>
      ) : null}
    </span>
  );

  if (safeHref) {
    return (
      <Link
        href={safeHref}
        className="inline-flex rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
        aria-label={`Citation treatment: ${resolvedLabel}${countSuffix}. Open treatment details.`}
      >
        {badge}
      </Link>
    );
  }

  return badge;
}
