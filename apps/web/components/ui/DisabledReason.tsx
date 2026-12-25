import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

// Option A ("Honest disabled state"): a disabled button is grey and the
// screen says why beside it. Pair it with the button through
// aria-describedby so assistive technology hears the same reason:
//
//   <Button disabled={!ready} aria-describedby={ready ? undefined : "x-why"}>Save</Button>
//   {ready ? null : <DisabledReason id="x-why">Add a client first.</DisabledReason>}
//
// The reason is plain text in the muted ink colour (AA on paper and white);
// it is never a tooltip-only hint, because touch screens cannot hover.
export function DisabledReason({
  id,
  children,
  className,
}: {
  id: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <p
      id={id}
      data-disabled-reason=""
      className={cn("text-[13px] leading-snug text-[var(--color-mute)]", className)}
    >
      {children}
    </p>
  );
}
