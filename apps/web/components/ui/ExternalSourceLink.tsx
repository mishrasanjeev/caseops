import type { AnchorHTMLAttributes, ReactNode } from "react";

import { cn } from "@/lib/cn";
import { checkExternalHref } from "@/lib/safe-href";

type ExternalSourceLinkProps = Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  "href" | "target" | "rel" | "referrerPolicy"
> & {
  /** A stored or external value. It becomes a link only if it is an absolute http(s) URL. */
  href: string | null | undefined;
  children: ReactNode;
  /** Shown instead of the link when the value is not a web address; defaults to the children. */
  fallback?: ReactNode;
  /** Hide the reason text (it stays available to assistive technology). */
  quietReason?: boolean;
};

/**
 * The one way to link to a stored or external address (source URLs, official
 * registry pages, provider evidence). It opens in a new tab without a referrer.
 * A bare file name, relative path, `javascript:` or other non-web value is
 * rendered as plain text with the reason, never as an in-app navigation.
 */
export function ExternalSourceLink({
  href,
  children,
  fallback,
  quietReason = false,
  className,
  ...anchorProps
}: ExternalSourceLinkProps) {
  const check = checkExternalHref(href);
  if (check.href) {
    return (
      <a
        {...anchorProps}
        className={className}
        href={check.href}
        target="_blank"
        rel="noopener noreferrer"
        referrerPolicy="no-referrer"
      >
        {children}
      </a>
    );
  }
  return (
    <span
      className={cn("inline-flex min-w-0 flex-wrap items-baseline gap-x-1 break-words", className)}
      data-testid="external-link-unavailable"
      data-reason={check.reason ?? undefined}
      title={check.reason ?? undefined}
    >
      <span>{fallback ?? children}</span>
      <span className={quietReason ? "sr-only" : "text-xs font-normal text-[var(--color-mute)]"}>
        ({check.reason})
      </span>
    </span>
  );
}
