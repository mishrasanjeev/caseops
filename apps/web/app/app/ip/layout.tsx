"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { useCapability } from "@/lib/capabilities";
import { cn } from "@/lib/cn";

type IpSectionItem = {
  path: string;
  label: string;
  /** Disambiguates exact-name page links (such as Portfolio on /app/ip/portfolio/imports) while keeping Label-in-Name intact. */
  ariaLabel?: string;
};

const IP_SECTIONS: readonly IpSectionItem[] = [
  { path: "/app/ip", label: "Overview" },
  { path: "/app/ip/portfolio", label: "Portfolio", ariaLabel: "IP Portfolio" },
  { path: "/app/ip/docket", label: "Deadline control" },
  { path: "/app/ip/patents", label: "Patents" },
  { path: "/app/ip/renewals", label: "Renewals" },
  { path: "/app/ip/watch", label: "Journal watch" },
  { path: "/app/ip/registry", label: "Registry" },
  { path: "/app/ip/reports", label: "Reports" },
];

function isSectionActive(pathname: string | null, sectionPath: string): boolean {
  if (!pathname) return false;
  if (sectionPath === "/app/ip") {
    return pathname === "/app/ip" || pathname.startsWith("/app/ip/trademarks/");
  }
  return pathname === sectionPath || pathname.startsWith(`${sectionPath}/`);
}

export default function IpSectionLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const canViewIp = useCapability("ip:read");

  if (!canViewIp) {
    return <>{children}</>;
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <nav
        aria-label="IP workspace sections"
        data-testid="ip-subnav"
        className="flex max-w-full flex-wrap items-center gap-1 border-b border-[var(--color-line)] pb-2"
      >
        {IP_SECTIONS.map((section) => {
          const active = isSectionActive(pathname, section.path);
          return (
            <Link
              key={section.path}
              href={section.path}
              aria-label={section.ariaLabel}
              aria-current={active ? "page" : undefined}
              className={cn(
                "inline-flex items-center rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]",
                active
                  ? "bg-[var(--color-brand-50)] font-semibold text-[var(--color-brand-700)]"
                  : "text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)] hover:text-[var(--color-ink)]",
              )}
            >
              {section.label}
            </Link>
          );
        })}
      </nav>
      {children}
    </div>
  );
}
