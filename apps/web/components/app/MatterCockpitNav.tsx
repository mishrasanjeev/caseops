"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useState } from "react";

import { cn } from "@/lib/cn";

type Tab = { href: string; label: string };

// A matter used to show seventeen tabs in one strip that scrolled sideways.
// The six a lawyer opens every day now stay in view and the rest sit one
// click away under More, grouped by what they are for (UX rework rule R1: at
// most seven tabs on a record). Every page keeps its address, and every link
// stays in this nav's markup whether or not More is open, so nothing that
// reads the matter's pages from here loses one.
//
// More stays closed until it is opened, also on its own pages: an open panel
// on every one of those pages pushed the page a screen down on a phone. The
// page being read then shows as a seventh tab, so the strip always carries a
// link marked as the current page.
export function MatterCockpitNav({ matterId }: { matterId: string }) {
  const pathname = usePathname();
  const base = `/app/matters/${matterId}`;
  const tabs: Tab[] = [
    { href: base, label: "Overview" },
    { href: `${base}/hearings`, label: "Hearings" },
    { href: `${base}/documents`, label: "Documents" },
    { href: `${base}/drafts`, label: "Drafts" },
    { href: `${base}/tasks`, label: "Tasks & deadlines" },
    { href: `${base}/billing`, label: "Billing" },
  ];
  const moreGroups: { label: string; tabs: Tab[] }[] = [
    {
      label: "Correspondence",
      tabs: [
        { href: `${base}/notices`, label: "Notices" },
        // Phase B / J12 / M11 — communications log.
        { href: `${base}/communications`, label: "Communications" },
        { href: `${base}/outside-counsel`, label: "Outside counsel" },
      ],
    },
    {
      label: "Analysis",
      tabs: [
        { href: `${base}/recommendations`, label: "AI recommendations" },
        // MOD-LSE-5 (2026-05-03) — Litigation strategy + escalation planner.
        { href: `${base}/strategy`, label: "Strategy plan" },
        { href: `${base}/predictive-intelligence`, label: "Predictive intelligence" },
        { href: `${base}/litigation-intelligence`, label: "Intelligence review" },
        { href: `${base}/knowledge-graph`, label: "Knowledge graph" },
      ],
    },
    {
      label: "Record",
      tabs: [
        { href: `${base}/timeline`, label: "Timeline" },
        // MOD-TS-017 Slice S4 (2026-04-25) — matter statute references.
        { href: `${base}/statutes`, label: "Statutes" },
        // J05/M04: research launched from a matter uses only its recorded facts.
        { href: `/app/research?tab=answer&matter=${encodeURIComponent(matterId)}`, label: "Research" },
        { href: `${base}/audit`, label: "Matter audit" },
      ],
    },
  ];

  const currentMoreTab = moreGroups
    .flatMap((group) => group.tabs)
    .find((tab) => isTabActive(pathname, tab.href, base));
  // What the person chose holds for the page they chose it on; moving to
  // another page closes More again.
  const [chosen, setChosen] = useState<{ path: string | null; open: boolean }>();
  const moreOpen = chosen?.path === pathname ? chosen.open : false;
  const panelId = `matter-more${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const link = (tab: Tab, className: string, testId?: string) => {
    const active = isTabActive(pathname, tab.href, base);
    return (
      <Link
        key={tab.href}
        href={tab.href}
        aria-current={active ? "page" : undefined}
        data-testid={testId}
        className={cn(
          // An underline marks the current page; the tabs sit on the rule
          // under the strip, as section tabs do in a printed register.
          "-mb-px inline-flex min-h-11 items-center border-b-2 px-0.5 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] md:min-h-9",
          className,
          active
            ? "border-[var(--color-ink)] text-[var(--color-ink)]"
            : "border-transparent text-[var(--color-mute)] hover:text-[var(--color-ink)]",
        )}
      >
        {tab.label}
      </Link>
    );
  };

  return (
    <nav aria-label="Matter cockpit tabs" className="flex flex-col">
      <div
        data-testid="matter-tabs-primary"
        // Wraps instead of scrolling sideways, so no tab is ever off screen:
        // one row from a laptop up, two or three on a tablet or phone.
        className="flex flex-wrap items-end gap-x-5 border-b border-[var(--color-line)]"
      >
        {tabs.map((tab) => link(tab, "whitespace-nowrap"))}
        {currentMoreTab ? link(currentMoreTab, "whitespace-nowrap", "matter-tabs-current") : null}
        <button
          type="button"
          aria-label="More matter pages"
          aria-expanded={moreOpen}
          aria-controls={panelId}
          onClick={() => setChosen({ path: pathname, open: !moreOpen })}
          data-testid="matter-tabs-more"
          className="-mb-px inline-flex min-h-11 items-center gap-1 whitespace-nowrap border-b-2 border-transparent px-0.5 text-sm font-semibold text-[var(--color-mute)] transition-colors hover:text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] md:min-h-9"
        >
          More
          <ChevronDown
            aria-hidden
            className={cn("h-3.5 w-3.5 transition-transform", moreOpen ? "rotate-180" : "")}
          />
        </button>
      </div>
      <div
        id={panelId}
        hidden={!moreOpen}
        data-testid="matter-tabs-more-panel"
        // Two columns until a laptop: beside the sidebar a tablet leaves too
        // little width for three columns of these names.
        className="grid gap-x-6 gap-y-3 border-b border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 pb-3 pt-2 sm:grid-cols-2 lg:grid-cols-3"
      >
        {moreGroups.map((group) => (
          <div key={group.label} role="group" aria-label={group.label} className="flex min-w-0 flex-col gap-1">
            <div
              aria-hidden
              className="px-0.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--color-mute)]"
            >
              {group.label}
            </div>
            {group.tabs.map((tab) => link(tab, "self-start"))}
          </div>
        ))}
      </div>
    </nav>
  );
}

function isTabActive(pathname: string | null, href: string, base: string): boolean {
  if (!pathname) return false;
  if (href === base) return pathname === base;
  return pathname === href || pathname.startsWith(`${href}/`);
}
