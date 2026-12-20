"use client";

import {
  AlertTriangle,
  CheckCircle2,
  CircleDot,
  GitBranch,
  HelpCircle,
  Info,
  MinusCircle,
  Slash,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

import {
  CITATION_SIGNAL_SPECS,
  type CitationSignalColor,
  signalColorForTreatment,
  summarizeMixedSignals,
  treatmentLabelForCode,
} from "@/lib/citation-treatment";
import { internalAppHref } from "@/lib/safe-href";

const SIGNAL_SHAPES: Record<
  CitationSignalColor,
  { name: string; Icon: LucideIcon }
> = {
  red: { name: "x-circle", Icon: XCircle },
  orange: { name: "alert-triangle", Icon: AlertTriangle },
  yellow: { name: "minus-circle", Icon: MinusCircle },
  green: { name: "check-circle", Icon: CheckCircle2 },
  blue_a: { name: "info", Icon: Info },
  blue_i: { name: "circle-dot", Icon: CircleDot },
  light_blue: { name: "slash", Icon: Slash },
  grey: { name: "help-circle", Icon: HelpCircle },
  mixed: { name: "git-branch", Icon: GitBranch },
};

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
 * Always pairs a colour indicator + distinct geometric shape icon with an
 * explicit text label (never colour alone) and provides an accessible
 * click/keyboard detail popover explaining the signal.
 *
 * Layout contract: ZERO `max-w-*` and ZERO `mt-*`/`mb-*`/`my-*` classes so
 * embedding inside `ResearchAnswerView` preserves its strict document grid.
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
  const [open, setOpen] = useState(false);
  const popoverId = useId();
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onPointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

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
  const shapeSpec = SIGNAL_SHAPES[resolvedColor] ?? SIGNAL_SHAPES.grey;
  const ShapeIcon = shapeSpec.Icon;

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

  const badgeClass = `inline-flex items-center gap-1.5 rounded-full border font-medium ${spec.badgeClassName} ${
    compact ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-0.5 text-xs"
  }`;

  const badgeInner = (
    <>
      <ShapeIcon
        className="h-3 w-3 shrink-0"
        aria-hidden="true"
        data-testid="citation-treatment-shape"
        data-signal-shape={shapeSpec.name}
      />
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
    </>
  );

  const popover = open ? (
    <span
      id={popoverId}
      role="region"
      aria-label={`${resolvedLabel} treatment details`}
      data-testid="citation-treatment-popover"
      className="absolute left-0 top-full z-20 pt-1.5 text-left"
    >
      <span className="flex w-72 flex-col gap-1.5 rounded-md border border-[var(--color-line)] bg-white p-3 text-xs font-normal text-[var(--color-ink-2)] shadow-md">
        <span className="flex items-center justify-between gap-2 font-semibold text-[var(--color-ink)]">
          <span>
            {spec.shortCode} · {resolvedLabel}
          </span>
          {typeof count === "number" && count > 0 ? (
            <span className="font-mono text-[11px] text-[var(--color-mute)]">
              {count} citing
            </span>
          ) : null}
        </span>
        <span>{spec.meaning}</span>
        <span className="text-[11px] text-[var(--color-mute)]">
          {spec.guidance}
        </span>
        {countsByTreatment && Object.keys(countsByTreatment).length > 0 ? (
          <span className="flex flex-wrap gap-1.5 border-t border-[var(--color-line)] pt-1.5 text-[11px]">
            {Object.entries(countsByTreatment)
              .filter(([, c]) => c > 0)
              .map(([code, c]) => (
                <span
                  key={code}
                  className="rounded border border-[var(--color-line)] bg-[var(--color-bg-2)] px-1.5 py-0.5 font-mono text-[10px]"
                >
                  {treatmentLabelForCode(code)}: {c}
                </span>
              ))}
          </span>
        ) : null}
        {safeHref ? (
          <Link
            href={safeHref}
            onClick={() => setOpen(false)}
            className="font-medium text-[var(--color-brand-700)] underline underline-offset-2"
          >
            Open treatment panel
          </Link>
        ) : null}
      </span>
    </span>
  ) : null;

  if (safeHref) {
    return (
      <span ref={containerRef} className="relative inline-flex items-center gap-1.5">
        <Link
          href={safeHref}
          className="inline-flex rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
          aria-label={`Citation treatment: ${resolvedLabel}${countSuffix}. Open treatment details.`}
        >
          <span
            data-testid="citation-treatment-badge"
            data-signal-color={resolvedColor}
            data-signal-code={spec.shortCode}
            data-signal-shape={shapeSpec.name}
            title={tooltip}
            className={badgeClass}
          >
            {badgeInner}
          </span>
        </Link>
        <button
          ref={triggerRef}
          type="button"
          aria-expanded={open}
          aria-controls={open ? popoverId : undefined}
          aria-label={`Treatment signal details: ${resolvedLabel}`}
          data-testid="citation-treatment-details-toggle"
          onClick={() => setOpen((prev) => !prev)}
          className="rounded px-1 py-0.5 text-[10px] font-medium text-[var(--color-mute)] underline underline-offset-2 hover:text-[var(--color-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
        >
          Signal info
        </button>
        {popover}
      </span>
    );
  }

  return (
    <span ref={containerRef} className="relative inline-flex items-center">
      <button
        ref={triggerRef}
        type="button"
        data-testid="citation-treatment-badge"
        data-signal-color={resolvedColor}
        data-signal-code={spec.shortCode}
        data-signal-shape={shapeSpec.name}
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        title={tooltip}
        onClick={() => setOpen((prev) => !prev)}
        className={`${badgeClass} cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]`}
      >
        {badgeInner}
      </button>
      {popover}
    </span>
  );
}
