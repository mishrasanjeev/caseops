import Link from "next/link";

import { cn } from "@/lib/cn";

// Calendar, Hearings and Cause list are three views of one schedule. Calendar
// is a daily link in the sidebar and the other two sit under More, so each of
// the three pages offers the other two one click away.
const VIEWS = [
  { key: "calendar", href: "/app/calendar", label: "Calendar" },
  { key: "hearings", href: "/app/hearings", label: "Hearings" },
  { key: "cause-list", href: "/app/cause-list", label: "Cause list" },
] as const;

export type ScheduleView = (typeof VIEWS)[number]["key"];

export function ScheduleViews({ current }: { current: ScheduleView }) {
  return (
    <nav
      aria-label="Schedule views"
      data-testid="schedule-views"
      className="flex max-w-full items-end gap-5 overflow-x-auto border-b border-[var(--color-line)]"
    >
      {VIEWS.map((view) => {
        const active = view.key === current;
        return (
          <Link
            key={view.key}
            href={view.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-0.5 text-sm font-semibold transition-colors md:min-h-9 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-brand-500)]",
              active
                ? "border-[var(--color-ink)] text-[var(--color-ink)]"
                : "border-transparent text-[var(--color-mute)] hover:text-[var(--color-ink)]",
            )}
          >
            {view.label}
          </Link>
        );
      })}
    </nav>
  );
}
