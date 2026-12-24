import { cn } from "@/lib/cn";

// Option A (caseops-design): an overdue or warning item stays a normal row.
// Its state is a small square marker plus coloured text, never a filled pink
// or amber box and never a coloured side stripe. The marker is decorative;
// the adjacent text must always say the state in words.
export type StatusTone = "danger" | "warning" | "success" | "neutral";

const MARKER_BG: Record<StatusTone, string> = {
  danger: "bg-[var(--color-danger-700)]",
  warning: "bg-[var(--color-warning-700)]",
  success: "bg-[var(--color-success-700)]",
  neutral: "bg-[var(--color-ink-3)]",
};

export const STATUS_TEXT: Record<StatusTone, string> = {
  danger: "text-[var(--color-danger-700)]",
  warning: "text-[var(--color-warning-700)]",
  success: "text-[var(--color-success-700)]",
  neutral: "text-[var(--color-mute)]",
};

export function StatusMarker({
  tone,
  className,
}: {
  tone: StatusTone;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      data-status-marker={tone}
      className={cn(
        "inline-block h-2 w-2 shrink-0 rounded-[2px] align-middle",
        MARKER_BG[tone],
        className,
      )}
    />
  );
}
