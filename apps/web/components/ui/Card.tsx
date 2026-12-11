import type { HTMLAttributes } from "react";

import { cn } from "@/lib/cn";

type CardProps = HTMLAttributes<HTMLDivElement> & {
  /**
   * A free-standing panel with its own border and padding, for a form that
   * sits alone on a page (sign-in, password reset). Inside a page a card is a
   * ruled section and takes no box.
   */
  boxed?: boolean;
};

// A card is a ruled section of the page, not a box: its title sits over one
// rule and the content follows on the page itself. A card with no header
// carries the rule on its top edge instead, so a list of such cards still
// reads as separate rows.
export function Card({ className, boxed = false, ...props }: CardProps) {
  return (
    <div
      data-card=""
      className={cn(
        "min-w-0",
        boxed
          ? "rounded-[var(--radius-lg)] border border-[var(--color-line)] bg-white [--card-px:1.25rem] [--card-top:1rem]"
          : "border-t border-[var(--color-rule)] has-[>[data-card-header]]:border-t-0",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-card-header=""
      className={cn(
        "flex flex-col gap-0.5 border-b border-[var(--color-rule)] px-[var(--card-px,0px)] pb-2 pt-[var(--card-top,0px)]",
        className,
      )}
      {...props}
    />
  );
}

type CardTitleProps = HTMLAttributes<HTMLHeadingElement> & {
  as?: "h1" | "h2" | "h3" | "h4";
};

export function CardTitle({ className, as: Tag = "h3", ...props }: CardTitleProps) {
  return (
    <Tag
      className={cn("text-[0.9375rem] font-semibold tracking-tight text-[var(--color-ink)]", className)}
      {...props}
    />
  );
}

export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p className={cn("text-xs text-[var(--color-mute)]", className)} {...props} />
  );
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("px-[var(--card-px,0px)] py-3", className)} {...props} />;
}

export function CardFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex items-center justify-end gap-2 border-t border-[var(--color-line)] px-[var(--card-px,0px)] py-3",
        className,
      )}
      {...props}
    />
  );
}
