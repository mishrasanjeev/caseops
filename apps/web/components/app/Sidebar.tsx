"use client";

import {
  Bell,
  Bookmark,
  BookOpenCheck,
  BookOpenText,
  Briefcase,
  CalendarClock,
  CalendarDays,
  Contact,
  CreditCard,
  Database,
  FileChartColumn,
  FileClock,
  FileSignature,
  FolderOpen,
  Gavel,
  Globe2,
  HardDrive,
  History,
  Inbox,
  Languages,
  LayoutDashboard,
  LibraryBig,
  ListChecks,
  ListTodo,
  type LucideIcon,
  PanelsTopLeft,
  PlugZap,
  Radar,
  Repeat2,
  Scale,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  UserRoundCheck,
  Users,
  Wrench,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId } from "react";

import { Logo } from "@/components/marketing/Logo";
import {
  type Capability,
  can,
  useResolvedCapabilities,
  useRole,
} from "@/lib/capabilities";
import { cn } from "@/lib/cn";
import {
  PRODUCT_GUIDE_CATALOG,
  type ProductGuideNavigationGroup,
} from "@/lib/product-guide";

type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  section: ProductGuideNavigationGroup;
  requiredCapabilities: readonly Capability[];
};

const ICON_BY_NAME: Record<string, LucideIcon> = {
  Bell,
  Bookmark,
  BookOpenCheck,
  BookOpenText,
  Briefcase,
  CalendarClock,
  CalendarDays,
  Contact,
  CreditCard,
  Database,
  FileChartColumn,
  FileClock,
  FileSignature,
  FolderOpen,
  Gavel,
  Globe2,
  HardDrive,
  History,
  Inbox,
  Languages,
  LayoutDashboard,
  LibraryBig,
  ListChecks,
  ListTodo,
  PanelsTopLeft,
  PlugZap,
  Radar,
  Repeat2,
  Scale,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  UserRoundCheck,
  Users,
  Wrench,
};

const NAV_ITEMS: NavItem[] = PRODUCT_GUIDE_CATALOG.commands.map((command) => {
  const icon = ICON_BY_NAME[command.icon];
  if (!icon) throw new Error(`Unknown Product Guide icon: ${command.icon}`);
  return {
    href: command.href,
    label: command.label,
    icon,
    section: command.group,
    requiredCapabilities: command.required_capabilities,
  };
});

// Simplification R5: flat sidebar with 7 daily links, plus IP (when enabled)
// and Settings. No nested menus or collapsible accordions. Every merged route
// still resolves directly, highlights its parent hub here, and remains indexed
// in WorkspaceSearch.
const SECTION_LABEL = PRODUCT_GUIDE_CATALOG.navigation_groups;
const PRIMARY_GROUP: NavItem["section"] = "primary";
const SECONDARY_GROUPS: readonly NavItem["section"][] = ["ip", "settings"];

const HUB_CHILD_PREFIXES: Record<string, readonly string[]> = {
  "/app/today": ["/app"],
  "/app/matters": [
    "/app/intake",
    "/app/portfolio",
    "/app/court-reports",
    "/app/case-tracking",
    "/app/imports",
  ],
  "/app/calendar": ["/app/hearings", "/app/cause-list"],
  "/app/notices": ["/app/mailbox"],
  "/app/research": [
    "/app/litigation-search",
    "/app/statutes",
    "/app/courts",
    "/app/recommendations",
  ],
  "/app/documents": [
    "/app/drafting",
    "/app/contracts",
    "/app/vaults",
    "/app/knowledge",
    "/app/drive",
    "/app/shared-spaces",
  ],
  "/app/clients": ["/app/outside-counsel"],
  "/app/settings": [
    "/app/admin",
    "/app/workflows",
    "/app/notification-preferences",
    "/app/account",
    "/app/platform-admin",
  ],
};

function matchesPrefix(pathname: string, prefix: string): boolean {
  if (prefix === "/app") return pathname === "/app";
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function isHubActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  if (matchesPrefix(pathname, href)) return true;
  const children = HUB_CHILD_PREFIXES[href];
  return children ? children.some((prefix) => matchesPrefix(pathname, prefix)) : false;
}

// Retained export for tests/callers cleaning up legacy sidebar storage state.
export const SIDEBAR_EXPANDED_STORAGE_KEY = "caseops.sidebar.expanded-groups";

// Ram-BUG-005 (2026-04-22): the inner nav body is split out so the
// mobile hamburger trigger in Topbar can render the same content
// inside a Radix Dialog without copy-pasting the menu items.
export function SidebarBody({
  pathname,
  onNavigate,
}: {
  pathname: string;
  onNavigate?: () => void;
}) {
  const role = useRole();
  const resolvedCapabilities = useResolvedCapabilities();
  const visible = NAV_ITEMS.filter((item) => {
    if (item.requiredCapabilities.length === 0) return true;
    if (resolvedCapabilities) {
      return item.requiredCapabilities.every((capability) =>
        resolvedCapabilities.includes(capability),
      );
    }
    return item.requiredCapabilities.every((capability) => can(role, capability));
  });

  const primaryItems = visible.filter((item) => item.section === PRIMARY_GROUP);
  const secondaryItems = visible.filter((item) => SECONDARY_GROUPS.includes(item.section));
  const sidebarItems = [...primaryItems, ...secondaryItems];

  const activeHref = sidebarItems.find((item) => isHubActive(pathname, item.href))?.href;
  const idPrefix = `sidebar${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  return (
    <>
      <div className="flex h-13 shrink-0 items-center border-b border-[var(--color-side-line)] px-4">
        <Logo onInk interactive={false} />
      </div>
      <nav
        data-testid="sidebar-nav-scroller"
        className="scrollbar-none flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-2.5 py-3"
      >
        <ul
          id={`${idPrefix}-nav-primary`}
          aria-label={SECTION_LABEL.primary}
          data-testid="sidebar-primary"
          className="flex flex-col gap-0.5"
        >
          {primaryItems.map((item) => (
            <li key={item.href}>
              <NavLink
                item={item}
                active={item.href === activeHref}
                onNavigate={onNavigate}
              />
            </li>
          ))}
        </ul>

        {secondaryItems.length > 0 ? (
          <div className="border-t border-[var(--color-side-line)] pt-3">
            <ul
              id={`${idPrefix}-nav-secondary`}
              aria-label="Workspace modules"
              data-testid="sidebar-secondary"
              className="flex flex-col gap-0.5"
            >
              {secondaryItems.map((item) => (
                <li key={item.href}>
                  <NavLink
                    item={item}
                    active={item.href === activeHref}
                    onNavigate={onNavigate}
                  />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </nav>
    </>
  );
}

export function Sidebar() {
  const pathname = usePathname();
  return (
    <>
      {/* Holds the sidebar's width in the shell row; the sidebar itself is
          fixed to the viewport. A stretched or sticky sidebar moved with the
          page (sticky yields to the site footer below the shell). */}
      <div aria-hidden className="hidden w-56 shrink-0 md:block" data-testid="app-sidebar-spacer" />
      <aside
        aria-label="Primary navigation"
        data-testid="app-sidebar"
        className="fixed inset-y-0 left-0 z-30 hidden h-dvh w-56 flex-col border-r border-[var(--color-side-line)] bg-[var(--color-side)] text-[var(--color-side-text)] md:flex"
      >
        <SidebarBody pathname={pathname} />
      </aside>
    </>
  );
}

function NavLink({
  item,
  active,
  onNavigate,
}: {
  item: NavItem;
  active: boolean;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-label={item.label}
      aria-current={active ? "page" : undefined}
      onClick={onNavigate}
      className={cn(
        "group relative flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] transition-colors focus-visible:outline-[var(--color-brand-300)] max-md:min-h-11",
        active
          ? "bg-[var(--color-side-2)] font-semibold text-white before:absolute before:bottom-1.5 before:left-0 before:top-1.5 before:w-0.5 before:rounded-full before:bg-[var(--color-brand-700)]"
          : "font-medium text-[var(--color-side-text)] hover:bg-[var(--color-side-2)] hover:text-white",
      )}
    >
      <Icon
        className={cn("h-4 w-4 shrink-0", active ? "text-white" : "text-[var(--color-side-mute)] group-hover:text-white")}
        aria-hidden
      />
      <span className="flex-1" aria-hidden>
        {item.label}
      </span>
    </Link>
  );
}

export const APP_NAV = NAV_ITEMS;
export const SIDEBAR_NAV = NAV_ITEMS.filter(
  (item) => item.section === PRIMARY_GROUP || SECONDARY_GROUPS.includes(item.section),
);
export const APP_SECTIONS = SECTION_LABEL;
export { ListTodo };
