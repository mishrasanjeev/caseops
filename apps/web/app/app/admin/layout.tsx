"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { type Capability, useCapability } from "@/lib/capabilities";
import { cn } from "@/lib/cn";

type AdminSectionItem = {
  path: string;
  label: string;
  capability: Capability;
  /** Disambiguates exact-name card links on /app/admin while preserving WCAG Label-in-Name. */
  ariaLabel?: string;
};

const ADMIN_SECTIONS: readonly AdminSectionItem[] = [
  { path: "/app/admin", label: "Overview", capability: "workspace:admin" },
  { path: "/app/admin/employees", label: "Employees", capability: "company:manage_users" },
  { path: "/app/admin/roles", label: "Roles", capability: "company:manage_users" },
  { path: "/app/admin/teams", label: "Teams", capability: "teams:manage" },
  { path: "/app/admin/billing", label: "Billing", capability: "workspace:admin" },
  { path: "/app/admin/integrations", label: "Integrations", capability: "workspace:admin" },
  {
    path: "/app/admin/enterprise-security",
    label: "Enterprise Security",
    capability: "workspace:admin",
  },
  {
    path: "/app/admin/enterprise-connectors",
    label: "DMS & Add-in",
    capability: "workspace:admin",
  },
  { path: "/app/admin/audit-export", label: "Audit Export", capability: "audit:export" },
  {
    path: "/app/admin/storage",
    label: "Storage",
    capability: "workspace:admin",
    ariaLabel: "Admin Storage",
  },
  { path: "/app/admin/readiness", label: "Readiness", capability: "workspace:admin" },
];

function isAdminSectionActive(pathname: string | null, sectionPath: string): boolean {
  if (!pathname) return false;
  if (sectionPath === "/app/admin") return pathname === "/app/admin";
  return pathname === sectionPath || pathname.startsWith(`${sectionPath}/`);
}

export default function AdminSectionLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const canAdmin = useCapability("workspace:admin");
  const canManageUsers = useCapability("company:manage_users");
  const canManageTeams = useCapability("teams:manage");
  const canAudit = useCapability("audit:export");

  const allowed: Record<Capability, boolean> = {
    "workspace:admin": canAdmin,
    "company:manage_users": canManageUsers,
    "teams:manage": canManageTeams,
    "audit:export": canAudit,
  } as Record<Capability, boolean>;

  const visibleSections = ADMIN_SECTIONS.filter((section) => allowed[section.capability]);

  if (visibleSections.length === 0 || pathname === "/app/admin") {
    return <>{children}</>;
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <nav
        aria-label="Admin sections"
        data-testid="admin-subnav"
        className="flex max-w-full flex-wrap items-center gap-1 border-b border-[var(--color-line)] pb-1.5"
      >
        {visibleSections.map((section) => {
          const active = isAdminSectionActive(pathname, section.path);
          return (
            <Link
              key={section.path}
              href={section.path}
              aria-label={section.ariaLabel}
              aria-current={active ? "page" : undefined}
              className={cn(
                "inline-flex items-center rounded-md px-2 py-1.5 text-xs font-medium whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]",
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
