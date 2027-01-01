"use client";

import type { ComponentPropsWithoutRef, MouseEvent } from "react";

const HIGHLIGHT_MS = 1600;
const highlightTimers = new WeakMap<HTMLElement, number>();

/**
 * Extract the target element id if `href` points to a fragment on the current
 * page (either `#id` or `/#id` when already on `/`). Returns `null` when
 * navigation should cross pages.
 */
export function resolveSamePageFragmentId(href: string): string | null {
  if (href.startsWith("#") && href.length > 1) {
    return decodeURIComponent(href.slice(1));
  }
  if (href.startsWith("/#") && href.length > 2 && typeof window !== "undefined") {
    const pathname = window.location.pathname || "/";
    if (pathname === "/") {
      return decodeURIComponent(href.slice(2));
    }
  }
  return null;
}

/**
 * Scroll reliably to an in-page anchor target (even when `window.location.hash`
 * already matches `#id`), normalize the URL hash without duplicating it, briefly
 * highlight the destination, and transfer keyboard focus to a focusable control
 * or the target section itself.
 */
export function scrollAndFocusFragment(id: string): boolean {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return false;
  }
  const target = document.getElementById(id);
  if (!target) {
    return false;
  }

  const nextHash = `#${encodeURIComponent(id)}`;
  const nextUrl = `${window.location.pathname}${window.location.search}${nextHash}`;
  if (typeof window.history?.replaceState === "function") {
    window.history.replaceState(window.history.state, "", nextUrl);
  }

  const reducedMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const scrollTarget = () => {
    if (typeof target.scrollIntoView === "function") {
      target.scrollIntoView({
        behavior: reducedMotion ? "auto" : "smooth",
        block: "start",
      });
    }
  };

  scrollTarget();
  if (document.body.style.overflow === "hidden" && typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(scrollTarget);
  }

  const previousTimer = highlightTimers.get(target);
  if (previousTimer !== undefined) {
    window.clearTimeout(previousTimer);
  }
  target.setAttribute("data-fragment-highlight", "true");
  const timer = window.setTimeout(() => {
    target.removeAttribute("data-fragment-highlight");
    highlightTimers.delete(target);
  }, HIGHLIGHT_MS);
  highlightTimers.set(target, timer);

  const focusInput = target.querySelector<HTMLElement>(
    '[data-fragment-focus-input="true"]:not([disabled])',
  );
  if (focusInput && typeof focusInput.focus === "function") {
    focusInput.focus({ preventScroll: true });
    return true;
  }

  if (!target.hasAttribute("tabindex") && target.tabIndex < 0) {
    target.setAttribute("tabindex", "-1");
  }
  if (typeof target.focus === "function") {
    target.focus({ preventScroll: true });
  }
  return true;
}

export type FragmentAnchorProps = Omit<ComponentPropsWithoutRef<"a">, "href"> & {
  href: string;
};

export function FragmentAnchor({ href, onClick, children, ...rest }: FragmentAnchorProps) {
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    const fragmentId = resolveSamePageFragmentId(href);
    if (!fragmentId) {
      return;
    }

    if (scrollAndFocusFragment(fragmentId)) {
      event.preventDefault();
    }
  }

  return (
    <a href={href} onClick={handleClick} {...rest}>
      {children}
    </a>
  );
}
