"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";
import { useCapability } from "@/lib/capabilities";
import { cn } from "@/lib/cn";

type IpSectionItem = {
  path: string;
  label: string;
  /** Disambiguates exact-name page links (such as Portfolio on /app/ip/portfolio/imports) while keeping Label-in-Name intact. */
  ariaLabel?: string;
  requiresPortalGrants?: boolean;
};

const IP_SECTIONS: readonly IpSectionItem[] = [
  { path: "/app/ip", label: "Overview" },
  { path: "/app/ip/portfolio", label: "Trademarks", ariaLabel: "IP Trademarks" },
  { path: "/app/ip/patents", label: "Patents" },
  { path: "/app/ip/docket", label: "Deadlines" },
  { path: "/app/ip/renewals", label: "Renewals" },
  { path: "/app/ip/watch", label: "Watch" },
  { path: "/app/ip/reports", label: "Reports" },
];

const IP_MORE_SECTIONS: readonly IpSectionItem[] = [
  { path: "/app/ip/madrid", label: "Madrid portfolio" },
  { path: "/app/ip/recordals", label: "Post-registration" },
  { path: "/app/ip/foreign-associates", label: "Foreign associates" },
  { path: "/app/ip/registry", label: "Registry reconciliation" },
  { path: "/app/ip/specialist", label: "Specialist IP" },
  { path: "/app/ip/journal-search", label: "Journal search" },
  { path: "/app/ip/official-search", label: "Official trade mark search" },
  {
    path: "/app/ip/client-portal",
    label: "IP client portal",
    requiresPortalGrants: true,
  },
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
  const canManagePortal = useCapability("portal:manage_grants");

  if (!canViewIp) {
    return <>{children}</>;
  }

  const visibleMoreSections = IP_MORE_SECTIONS.filter(
    (section) => !section.requiresPortalGrants || canManagePortal,
  );
  const activeMoreSection = visibleMoreSections.find((section) =>
    isSectionActive(pathname, section.path),
  );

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
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              data-testid="ip-subnav-more"
              aria-label={
                activeMoreSection
                  ? `More IP modules (${activeMoreSection.label})`
                  : "More IP modules"
              }
              className={cn(
                "inline-flex min-w-7 items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]",
                activeMoreSection
                  ? "bg-[var(--color-brand-50)] font-semibold text-[var(--color-brand-700)]"
                  : "text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)] hover:text-[var(--color-ink)]",
              )}
            >
              <span>{activeMoreSection ? `More: ${activeMoreSection.label}` : "More IP"}</span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            {visibleMoreSections.map((section) => {
              const active = isSectionActive(pathname, section.path);
              return (
                <DropdownMenuItem key={section.path} asChild>
                  <Link
                    href={section.path}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "w-full cursor-pointer text-xs",
                      active
                        ? "bg-[var(--color-brand-50)] font-semibold text-[var(--color-brand-700)]"
                        : "text-[var(--color-ink)]",
                    )}
                  >
                    {section.label}
                  </Link>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </nav>
      {children}
    </div>
  );
}
