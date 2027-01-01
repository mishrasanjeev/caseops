"use client";

import { Menu, X } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { FragmentAnchor } from "@/components/ui/FragmentAnchor";
import { Tooltip } from "@/components/ui/Tooltip";
import { siteConfig } from "@/lib/site";

import { Logo } from "./Logo";

export function Nav() {
  const [open, setOpen] = useState(false);
  const marketingHref = (href: string) =>
    href.startsWith("#") ? `/${href}` : href;

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  return (
    <header className="sticky top-0 z-50 border-b border-[var(--color-line)] bg-[var(--color-bg)]">
      <Container className="flex h-16 items-center justify-between gap-4">
        <Logo />

        <nav className="hidden lg:flex lg:items-center lg:gap-5 xl:gap-7" aria-label="Primary">
          {siteConfig.nav.primary.map((item) => (
            <FragmentAnchor
              key={item.href}
              href={marketingHref(item.href)}
              className="whitespace-nowrap text-sm text-[var(--color-ink-2)] transition-colors hover:text-[var(--color-ink)]"
            >
              {item.label}
            </FragmentAnchor>
          ))}
        </nav>

        <div className="hidden shrink-0 items-center gap-2 lg:flex">
          <Button href="/sign-in" variant="ghost" size="sm" className="whitespace-nowrap">
            Sign in
          </Button>
          <Button href="/#cta" variant="outline" size="sm" className="whitespace-nowrap">
            Request a demo
          </Button>
          <Button href="/sign-in?tab=new" variant="primary" size="sm" className="whitespace-nowrap">
            Start 14-day trial
          </Button>
        </div>

        <Tooltip label={open ? "Close menu" : "Open menu"}>
          <button
            type="button"
            className="inline-flex items-center justify-center rounded-md p-2 text-[var(--color-ink-2)] lg:hidden"
            aria-expanded={open}
            aria-controls="mobile-nav"
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </Tooltip>
      </Container>

      {open ? (
        <div
          id="mobile-nav"
          className="border-t border-[var(--color-line)] bg-[var(--color-bg)] lg:hidden"
        >
          <Container className="flex flex-col gap-1 py-4">
            {siteConfig.nav.primary.map((item) => (
              <FragmentAnchor
                key={item.href}
                href={marketingHref(item.href)}
                onClick={() => setOpen(false)}
                className="rounded-md px-3 py-2 text-sm font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)]"
              >
                {item.label}
              </FragmentAnchor>
            ))}
            <div className="mt-3 flex flex-col gap-2">
              <Button href="/sign-in?tab=new" variant="primary" size="md" onClick={() => setOpen(false)}>
                Start 14-day trial
              </Button>
              <Button href="/#cta" variant="outline" size="md" onClick={() => setOpen(false)}>
                Request a demo
              </Button>
              <Button href="/sign-in" variant="ghost" size="md" onClick={() => setOpen(false)}>
                Sign in
              </Button>
            </div>
          </Container>
        </div>
      ) : null}
    </header>
  );
}
