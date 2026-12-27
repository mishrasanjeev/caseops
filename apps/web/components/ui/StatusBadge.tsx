import { cn } from "@/lib/cn";
import { DISPOSED_MATTER_LABEL, enumLabel, sentenceCase } from "@/lib/display-labels";

// A status is a state, drawn as a small square marker and the word. It is
// never drawn as a pill or a button, so it cannot be mistaken for an action.
// The word always carries the meaning; the marker's colour only repeats it.
const GOOD = "bg-[var(--color-success-600)]";
const NEW = "bg-[var(--color-info-500)]";
const WAITING = "bg-[var(--color-warning-600)]";
const STOPPED = "bg-[var(--color-danger-600)]";
// A finished or not-yet-started state: an outlined square, no fill.
const DONE = "border border-[var(--color-ink-3)]";

const MARKER: Record<string, string> = {
  active: GOOD,
  approved: GOOD,
  indexed: GOOD,
  reviewed: GOOD,
  intake: NEW,
  processing: NEW,
  submitted_for_review: NEW,
  on_hold: WAITING,
  review_required: WAITING,
  needs_ocr: WAITING,
  changes_requested: WAITING,
  disposed: DONE,
  closed: DONE,
  draft: DONE,
  issued: NEW,
  partially_paid: WAITING,
  paid: GOOD,
  void: STOPPED,
  rejected: STOPPED,
  pending: WAITING,
  created: NEW,
  failed: STOPPED,
  expired: STOPPED,
  cancelled: DONE,
  unknown: DONE,
};

export function StatusBadge({
  status,
  className,
}: {
  status: string | null | undefined;
  className?: string;
}) {
  const key = (status ?? "").toLowerCase();
  const label =
    key === "closed" || key === "disposed"
      ? DISPOSED_MATTER_LABEL
      : sentenceCase(enumLabel(key) || "Unknown");
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-[var(--color-ink-2)]",
        className,
      )}
    >
      <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-[1px]", MARKER[key] ?? DONE)} />
      {label}
    </span>
  );
}
