"use client";

import {
  Bell,
  Bookmark,
  BookOpenCheck,
  BookOpenText,
  Briefcase,
  CalendarClock,
  CalendarDays,
  ChevronDown,
  Contact,
  CreditCard,
  Database,
  FileSignature,
  FileClock,
  FileChartColumn,
  Gavel,
  Globe2,
  HardDrive,
  History,
  Inbox,
  LayoutDashboard,
  Languages,
  ListChecks,
  LibraryBig,
  ListTodo,
  type LucideIcon,
  PanelsTopLeft,
  PlugZap,
  Repeat2,
  Radar,
  Scale,
  ShieldCheck,
  Sparkles,
  Sun,
  Users,
  UserRoundCheck,
  Wrench,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useEffect, useId, useMemo, useState } from "react";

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

// Order is the reading order of the sidebar. The primary group is the short
// list a lawyer uses every day: it is always open and has no header. With 46
// destinations in view at once nobody could find a starting point, so every
// other group (Intellectual property, More, Admin) starts closed and is one
// click away (UX rework rule R1: eight links and three group headers in view).
const SECTION_LABEL = PRODUCT_GUIDE_CATALOG.navigation_groups;
const PRIMARY_GROUP: NavItem["section"] = "primary";

// Domain clusters inside the single "More" <ul>. Every link stays directly
// inside that <ul> (separated by <li role="presentation"> headings) so
// disclosure controls and E2E helpers reading closest("ul").id keep working.
const MORE_CLUSTERS: readonly {
  id: string;
  label: string;
  hrefs: readonly string[];
}[] = [
  {
    id: "ai-workflows",
    label: "AI & Workflows",
    hrefs: [
      "/app/assistant",
      "/app/workflows",
      "/app/recommendations",
      "/app/intake",
      "/app/portfolio",
    ],
  },
  {
    id: "contracts-diligence",
    label: "Contracts & Diligence",
    hrefs: [
      "/app/contracts",
      "/app/vaults",
      "/app/knowledge",
      "/app/shared-spaces",
      "/app/outside-counsel",
    ],
  },
  {
    id: "court-reference",
    label: "Court & Reference",
    hrefs: [
      "/app/hearings",
      "/app/cause-list",
      "/app/courts",
      "/app/courts/litigation-analytics",
      "/app/statutes",
      "/app/statutes/point-in-time",
      "/app/case-tracking",
      "/app/litigation-search",
    ],
  },
  {
    id: "workspace-files",
    label: "Workspace & Files",
    hrefs: [
      "/app/mailbox",
      "/app/drive",
      "/app/imports",
      "/app/notification-preferences",
      "/app/guide",
    ],
  },
];

function partitionMoreItems(items: NavItem[]): Array<{ id: string; label: string; items: NavItem[] }> {
  const byHref = new Map(items.map((item) => [item.href, item]));
  const placed = new Set<string>();
  const clusters = MORE_CLUSTERS.map((cluster) => {
    const matched: NavItem[] = [];
    for (const href of cluster.hrefs) {
      const item = byHref.get(href);
      if (item) {
        matched.push(item);
        placed.add(href);
      }
    }
    return { id: cluster.id, label: cluster.label, items: matched };
  });
  const unclustered = items.filter((item) => !placed.has(item.href));
  if (unclustered.length > 0) {
    clusters[clusters.length - 1].items.push(...unclustered);
  }
  return clusters.filter((cluster) => cluster.items.length > 0);
}

// Each group header expands and collapses its pages (Nov 24 workbook row 3).
// The groups a person has opened are remembered in this browser. The group
// that holds the current page also shows open while the person is on that
// page, without being remembered: arriving there by a link or a search must
// not leave a long list open for good.
export const SIDEBAR_EXPANDED_STORAGE_KEY = "caseops.sidebar.expanded-groups";

function readExpandedGroups(): NavItem["section"][] {
  try {
    const stored = JSON.parse(window.localStorage.getItem(SIDEBAR_EXPANDED_STORAGE_KEY) ?? "[]");
    return Array.isArray(stored)
      ? stored.filter((key): key is NavItem["section"] => typeof key === "string" && Object.hasOwn(SECTION_LABEL, key))
      : [];
  } catch {
    return [];
  }
}

function writeExpandedGroups(groups: NavItem["section"][]) {
  try {
    window.localStorage.setItem(SIDEBAR_EXPANDED_STORAGE_KEY, JSON.stringify(groups));
  } catch {
    // Storage can be unavailable (private mode); the choice then lasts for the page.
  }
}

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
  const activeHref = visible.reduce<string | undefined>((current, item) => {
    if (!isActive(pathname, item.href)) return current;
    return !current || item.href.length > current.length ? item.href : current;
  }, undefined);
  const grouped = Object.entries(SECTION_LABEL)
    .map(([key, label]) => ({
      key: key as NavItem["section"],
      label,
      items: visible.filter((n) => n.section === key),
    }))
    .filter((group) => group.items.length > 0);
  const activeGroup = visible.find((item) => item.href === activeHref)?.section;

  const [opened, setOpened] = useState<NavItem["section"][]>([]);
  // The current page's group shows open unless the person closed it while
  // there; that choice lasts until they move to a page in another group.
  const [closedForPage, setClosedForPage] = useState<NavItem["section"]>();
  // Nested single-open accordion cluster under "More" (BUG-03): collapsed initially
  // when opening More; expanding one cluster automatically collapses any other.
  const activeMoreClusterId = useMemo(() => {
    const moreGroup = grouped.find((g) => g.key === "more");
    if (!moreGroup || !activeHref) return undefined;
    const clusters = partitionMoreItems(moreGroup.items);
    return clusters.find((c) => c.items.some((item) => item.href === activeHref))?.id;
  }, [grouped, activeHref]);
  const [openMoreCluster, setOpenMoreCluster] = useState<string | null>(null);
  const [closedActiveCluster, setClosedActiveCluster] = useState<string | undefined>();
  useEffect(() => {
    setOpened(readExpandedGroups());
  }, []);
  useEffect(() => {
    setClosedForPage(undefined);
    setClosedActiveCluster(undefined);
    if (activeMoreClusterId) {
      setOpenMoreCluster(activeMoreClusterId);
    }
  }, [activeGroup, activeMoreClusterId]);
  const isExpanded = (key: NavItem["section"]) =>
    opened.includes(key) || (key === activeGroup && closedForPage !== key);
  const isMoreClusterExpanded = (clusterId: string) =>
    openMoreCluster === clusterId ||
    (openMoreCluster === null &&
      clusterId === activeMoreClusterId &&
      closedActiveCluster !== clusterId);
  function toggleMoreCluster(clusterId: string) {
    if (isMoreClusterExpanded(clusterId)) {
      setOpenMoreCluster(null);
      if (clusterId === activeMoreClusterId) {
        setClosedActiveCluster(clusterId);
      }
    } else {
      setOpenMoreCluster(clusterId);
      setClosedActiveCluster(undefined);
    }
  }
  function toggleGroup(key: NavItem["section"]) {
    const closing = isExpanded(key);
    const next = closing ? opened.filter((value) => value !== key) : [...opened, key];
    setClosedForPage(closing && key === activeGroup ? key : undefined);
    setOpened(next);
    writeExpandedGroups(next);
  }
  // Both the desktop sidebar and the phone drawer render this body; useId keeps
  // their list ids distinct, stripped to characters a CSS selector accepts.
  const idPrefix = `sidebar${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  return (
    <>
      <div className="flex h-13 shrink-0 items-center border-b border-[var(--color-side-line)] px-4">
        <Logo onInk interactive={false} />
      </div>
      {/* min-h-0 lets the nav shrink inside the fixed-height column so it,
          not the page, scrolls; overscroll-contain stops a scroll that
          reaches the end of the nav from moving the main content;
          scrollbar-none visually hides the vertical scrollbar while keeping scrollability. */}
      <nav
        data-testid="sidebar-nav-scroller"
        className="scrollbar-none flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-2.5 py-3"
      >
        {grouped.map((group) => {
          const listId = `${idPrefix}-nav-${group.key}`;
          if (group.key === PRIMARY_GROUP) {
            return (
              <ul
                key={group.key}
                id={listId}
                aria-label={group.label}
                data-testid="sidebar-primary"
                className="flex flex-col gap-0.5"
              >
                {group.items.map((item) => (
                  <li key={item.href}>
                    <NavLink
                      item={item}
                      active={item.href === activeHref}
                      onNavigate={onNavigate}
                    />
                  </li>
                ))}
              </ul>
            );
          }
          const expanded = isExpanded(group.key);
          const holdsActive = group.key === activeGroup;
          return (
            <div key={group.key} className="flex flex-col gap-0.5">
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={listId}
                onClick={() => toggleGroup(group.key)}
                data-testid={`sidebar-group-${group.key}`}
                className={cn(
                  "flex min-h-8 items-center justify-between gap-2 rounded-md px-2.5 py-1 text-left text-xs font-semibold tracking-[0.01em] transition-colors hover:bg-[var(--color-side-2)] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-300)] max-md:min-h-11",
                  // A closed group that holds the current page reads as
                  // current; the others stay in the sidebar's muted tone.
                  holdsActive && !expanded ? "text-white" : "text-[var(--color-side-mute)]",
                )}
              >
                <span>{group.label}</span>
                <ChevronDown
                  aria-hidden
                  className={cn("h-3.5 w-3.5 transition-transform", expanded ? "" : "-rotate-90")}
                />
              </button>
              <ul id={listId} hidden={!expanded} className="flex flex-col gap-0.5">
                {group.key === "more"
                  ? partitionMoreItems(group.items).map((cluster, clusterIndex) => {
                      const clusterExpanded = isMoreClusterExpanded(cluster.id);
                      const clusterHoldsActive = cluster.id === activeMoreClusterId;
                      return (
                        <Fragment key={cluster.id}>
                          <li className={clusterIndex > 0 ? "pt-1" : "pt-0.5"}>
                            <button
                              type="button"
                              aria-expanded={clusterExpanded}
                              onClick={() => toggleMoreCluster(cluster.id)}
                              data-testid={`sidebar-more-cluster-${cluster.id}`}
                              data-active-cluster={clusterHoldsActive ? "true" : undefined}
                              className={cn(
                                "flex min-h-8 w-full items-center justify-between gap-2 rounded-md px-2.5 py-1 text-left text-xs font-semibold tracking-[0.01em] transition-colors hover:bg-[var(--color-side-2)] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-300)] max-md:min-h-10",
                                clusterHoldsActive
                                  ? "bg-[var(--color-side-2)]/60 text-white"
                                  : "text-[var(--color-side-mute)]",
                              )}
                            >
                              <span>{cluster.label}</span>
                              <ChevronDown
                                aria-hidden
                                className={cn(
                                  "h-3 w-3 shrink-0 transition-transform",
                                  clusterExpanded ? "" : "-rotate-90",
                                )}
                              />
                            </button>
                          </li>
                          {cluster.items.map((item) => (
                            <li
                              key={item.href}
                              hidden={!clusterExpanded}
                              data-more-cluster-item={cluster.id}
                              className="pl-2"
                            >
                              <NavLink
                                item={item}
                                active={item.href === activeHref}
                                onNavigate={onNavigate}
                              />
                            </li>
                          ))}
                        </Fragment>
                      );
                    })
                  : group.items.map((item) => (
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
          );
        })}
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
          ? "bg-[var(--color-side-2)] font-semibold text-white before:absolute before:bottom-1.5 before:left-0 before:top-1.5 before:w-0.5 before:rounded-full before:bg-[var(--color-accent-500)]"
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

function isActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  if (href === "/app") return pathname === "/app";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export const APP_NAV = NAV_ITEMS;
export const APP_SECTIONS = SECTION_LABEL;
export { ListTodo };
