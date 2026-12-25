"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/cn";

type Tab = { href: string; label: string };

type MatterTabGroup = {
  key: "overview" | "hearings" | "documents" | "tasks" | "billing" | "insights" | "activity";
  label: string;
  href: string;
  subTabs?: { ariaLabel: string; tabs: Tab[] };
  /** Extra routes that belong to this primary tab (e.g. Statutes launched from Overview). */
  extraSubTabs?: { ariaLabel: string; tabs: Tab[] };
};

// R9 (25 Dec 2026): Every matter has seven flat primary tabs — Overview,
// Hearings, Documents, Tasks, Billing, Insights, and Activity — with no More
// dropdown. Grouped sections (Documents/Drafts, Insights, Activity) show a
// quiet secondary strip directly beneath the primary tabs so every earlier
// matter URL keeps working natively without redirects. Research and Statutes
// live as Overview actions.
export function MatterCockpitNav({ matterId }: { matterId: string }) {
  const pathname = usePathname();
  const base = `/app/matters/${matterId}`;

  const groups: MatterTabGroup[] = [
    {
      key: "overview",
      label: "Overview",
      href: base,
      extraSubTabs: {
        ariaLabel: "Overview sections",
        tabs: [{ href: `${base}/statutes`, label: "Statutes" }],
      },
    },
    {
      key: "hearings",
      label: "Hearings",
      href: `${base}/hearings`,
    },
    {
      key: "documents",
      label: "Documents",
      href: `${base}/documents`,
      subTabs: {
        ariaLabel: "Documents sections",
        tabs: [
          { href: `${base}/documents`, label: "Files" },
          { href: `${base}/drafts`, label: "Drafts" },
        ],
      },
    },
    {
      key: "tasks",
      label: "Tasks",
      href: `${base}/tasks`,
    },
    {
      key: "billing",
      label: "Billing",
      href: `${base}/billing`,
    },
    {
      key: "insights",
      label: "Insights",
      href: `${base}/recommendations`,
      subTabs: {
        ariaLabel: "Insights sections",
        tabs: [
          { href: `${base}/recommendations`, label: "AI recommendations" },
          // MOD-LSE-5 (2026-05-03) — Litigation strategy + escalation planner.
          { href: `${base}/strategy`, label: "Strategy plan" },
          { href: `${base}/predictive-intelligence`, label: "Predictive intelligence" },
          { href: `${base}/litigation-intelligence`, label: "Intelligence review" },
          { href: `${base}/knowledge-graph`, label: "Knowledge graph" },
        ],
      },
    },
    {
      key: "activity",
      label: "Activity",
      href: `${base}/timeline`,
      subTabs: {
        ariaLabel: "Activity sections",
        tabs: [
          { href: `${base}/timeline`, label: "Timeline" },
          { href: `${base}/notices`, label: "Notices" },
          // Phase B / J12 / M11 — communications log.
          { href: `${base}/communications`, label: "Communications" },
          { href: `${base}/outside-counsel`, label: "Outside counsel" },
          { href: `${base}/audit`, label: "Matter audit" },
        ],
      },
    },
  ];

  const activeGroup =
    groups.find((group) => isGroupActive(pathname, group, base)) ?? groups[0];

  const activeSubStrip =
    activeGroup.subTabs ??
    (activeGroup.extraSubTabs &&
    isTabActive(pathname, `${base}/statutes`, base)
      ? activeGroup.extraSubTabs
      : null);

  return (
    <nav aria-label="Matter cockpit tabs" className="flex flex-col">
      <div
        data-testid="matter-tabs-primary"
        className="flex flex-wrap items-end gap-x-5 border-b border-[var(--color-line)]"
      >
        {groups.map((group) => {
          const isCurrentGroup = group.key === activeGroup.key;
          const markAsLeafPage = isCurrentGroup && !activeSubStrip;
          return (
            <Link
              key={group.key}
              href={group.href}
              aria-current={markAsLeafPage ? "page" : undefined}
              data-active={isCurrentGroup ? "true" : undefined}
              data-testid={`matter-tab-${group.key}`}
              className={cn(
                "-mb-px inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-0.5 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] md:min-h-9",
                isCurrentGroup
                  ? "border-[var(--color-ink)] text-[var(--color-ink)]"
                  : "border-transparent text-[var(--color-mute)] hover:text-[var(--color-ink)]",
              )}
            >
              {group.label}
            </Link>
          );
        })}
      </div>

      {activeSubStrip ? (
        <div
          role="group"
          aria-label={activeSubStrip.ariaLabel}
          data-testid="matter-tabs-sub"
          className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-[var(--color-line-2)] bg-[var(--color-bg-2)] px-3 py-1.5"
        >
          {activeSubStrip.tabs.map((tab) => {
            const active = isTabActive(pathname, tab.href, base);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 items-center whitespace-nowrap rounded-md px-2 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] md:min-h-8",
                  active
                    ? "bg-white text-[var(--color-ink)] shadow-xs ring-1 ring-[var(--color-line)]"
                    : "text-[var(--color-mute)] hover:text-[var(--color-ink)]",
                )}
              >
                {tab.label}
              </Link>
            );
          })}
        </div>
      ) : null}
    </nav>
  );
}

function isGroupActive(
  pathname: string | null,
  group: MatterTabGroup,
  base: string,
): boolean {
  if (!pathname) return false;
  if (isTabActive(pathname, group.href, base)) return true;
  if (group.subTabs?.tabs.some((tab) => isTabActive(pathname, tab.href, base))) {
    return true;
  }
  if (
    group.extraSubTabs?.tabs.some((tab) => isTabActive(pathname, tab.href, base))
  ) {
    return true;
  }
  return false;
}

function isTabActive(pathname: string | null, href: string, base: string): boolean {
  if (!pathname) return false;
  if (href === base) return pathname === base;
  return pathname === href || pathname.startsWith(`${href}/`);
}
