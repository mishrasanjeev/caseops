import Link from "next/link";
import type { ComponentPropsWithoutRef, ReactNode } from "react";

import { FragmentAnchor } from "@/components/ui/FragmentAnchor";
import { cn } from "@/lib/cn";

type Variant = "primary" | "secondary" | "ghost" | "outline" | "selected";
type Size = "sm" | "md" | "lg";

// Option A: a disabled button is plain grey (4.5:1), not a faded copy of the
// live colour, and the screen says why beside it (see DisabledReason).
const base =
  "inline-flex items-center justify-center gap-2 [font-weight:var(--button-weight)] rounded-[var(--radius-md)] transition-all disabled:pointer-events-none disabled:border-transparent disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)] disabled:shadow-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brand-500)]";

const variants: Record<Variant, string> = {
  // Fill and text come from tokens: on a dark band of a public page the
  // filled button is the light one; on product screens it is brand indigo.
  primary:
    "bg-[var(--button-primary-bg)] text-[var(--button-primary-text)] hover:bg-[var(--button-primary-bg-hover)] shadow-[var(--shadow-soft)]",
  // A second-rank action in the action colour: outlined, never filled, so it
  // cannot be mistaken for the primary.
  secondary:
    "bg-[var(--button-secondary-bg)] [border-width:var(--button-secondary-border-width)] border-[var(--color-brand-700)] text-[var(--button-secondary-text)] hover:bg-[var(--button-secondary-bg-hover)] shadow-[var(--shadow-soft)]",
  ghost:
    "bg-transparent text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)]",
  outline:
    "bg-[var(--button-outline-bg)] border border-[var(--button-outline-border)] text-[var(--color-ink-2)] hover:border-[var(--color-ink-3)] hover:text-[var(--color-ink)]",
  // The chosen option of a toggle. It is a state, not an action, so it is
  // filled in ink and never in the primary action colour.
  selected:
    "bg-[var(--color-ink)] border border-[var(--color-ink)] text-[var(--button-primary-text)]",
};

const sizes: Record<Size, string> = {
  sm: "h-8 px-3 text-sm",
  md: "h-10 px-4 text-[length:var(--button-text)]",
  lg: "h-12 px-6 text-base",
};

type CommonProps = {
  variant?: Variant;
  size?: Size;
  className?: string;
  children: ReactNode;
};

type ButtonAsButton = CommonProps &
  Omit<ComponentPropsWithoutRef<"button">, "className" | "children"> & {
    href?: undefined;
  };

type ButtonAsLink = CommonProps &
  Omit<ComponentPropsWithoutRef<"a">, "className" | "children" | "href"> & {
    href: string;
  };

export function Button(props: ButtonAsButton | ButtonAsLink) {
  const { variant = "primary", size = "md", className, children, ...rest } = props;
  const classes = cn(base, variants[variant], sizes[size], className);

  if ("href" in rest && rest.href) {
    const { href, ...anchorProps } = rest;
    const isExternal = /^https?:\/\//.test(href) || href.startsWith("mailto:");
    if (isExternal) {
      return (
        <a className={classes} href={href} {...anchorProps}>
          {children}
        </a>
      );
    }
    if (href.startsWith("#") || href.startsWith("/#")) {
      return (
        <FragmentAnchor className={classes} href={href} {...anchorProps}>
          {children}
        </FragmentAnchor>
      );
    }
    return (
      <Link className={classes} href={href} {...anchorProps}>
        {children}
      </Link>
    );
  }
  return (
    <button className={classes} {...(rest as ComponentPropsWithoutRef<"button">)}>
      {children}
    </button>
  );
}
