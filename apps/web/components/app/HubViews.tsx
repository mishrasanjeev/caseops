"use client";

import Link from "next/link";

import { type Capability, useCapability } from "@/lib/capabilities";
import { cn } from "@/lib/cn";

export type HubViewItem<K extends string = string> = {
  key: K;
  path: string;
  label: string;
  requiredCapability?: Capability;
};

function HubLink({
  path,
  label,
  active,
}: {
  path: string;
  label: string;
  active: boolean;
}) {
  return (
    <Link
      href={path}
      aria-current={active ? "page" : undefined}
      className={cn(
        "inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-0.5 text-sm font-semibold transition-colors md:min-h-9 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-brand-500)]",
        active
          ? "border-[var(--color-ink)] text-[var(--color-ink)]"
          : "border-transparent text-[var(--color-mute)] hover:text-[var(--color-ink)]",
      )}
    >
      {label}
    </Link>
  );
}

function CapabilityGatedHubLink({
  capability,
  path,
  label,
  active,
}: {
  capability: Capability;
  path: string;
  label: string;
  active: boolean;
}) {
  const allowed = useCapability(capability);
  if (!allowed) return null;
  return <HubLink path={path} label={label} active={active} />;
}

export function HubViews<K extends string>({
  ariaLabel,
  testId,
  items,
  current,
}: {
  ariaLabel: string;
  testId: string;
  items: readonly HubViewItem<K>[];
  current: K;
}) {
  return (
    <nav
      aria-label={ariaLabel}
      data-testid={testId}
      className="flex max-w-full flex-wrap items-end gap-x-5 gap-y-1 border-b border-[var(--color-line)]"
    >
      {items.map((view) =>
        view.requiredCapability ? (
          <CapabilityGatedHubLink
            key={view.key}
            capability={view.requiredCapability}
            path={view.path}
            label={view.label}
            active={view.key === current}
          />
        ) : (
          <HubLink
            key={view.key}
            path={view.path}
            label={view.label}
            active={view.key === current}
          />
        ),
      )}
    </nav>
  );
}

const MATTERS_VIEWS = [
  { key: "matters", path: "/app/matters", label: "Matters" },
  { key: "intake", path: "/app/intake", label: "Intake", requiredCapability: "intake:submit" },
  { key: "portfolio", path: "/app/portfolio", label: "Portfolio" },
  { key: "court-reports", path: "/app/court-reports", label: "Court monitoring" },
  {
    key: "case-tracking",
    path: "/app/case-tracking",
    label: "Case tracking",
    requiredCapability: "authorities:search",
  },
  { key: "imports", path: "/app/imports", label: "Import activity" },
] as const satisfies readonly HubViewItem[];

export type MattersViewKey = (typeof MATTERS_VIEWS)[number]["key"];

export function MattersViews({ current }: { current: MattersViewKey }) {
  return (
    <HubViews
      ariaLabel="Matters sections"
      testId="matters-hub-views"
      items={MATTERS_VIEWS}
      current={current}
    />
  );
}

const NOTICES_VIEWS = [
  { key: "notices", path: "/app/notices", label: "Notices" },
  { key: "mailbox", path: "/app/mailbox", label: "Mailbox" },
] as const satisfies readonly HubViewItem[];

export type NoticesViewKey = (typeof NOTICES_VIEWS)[number]["key"];

export function NoticesViews({ current }: { current: NoticesViewKey }) {
  return (
    <HubViews
      ariaLabel="Notices sections"
      testId="notices-hub-views"
      items={NOTICES_VIEWS}
      current={current}
    />
  );
}

const RESEARCH_VIEWS = [
  { key: "research", path: "/app/research", label: "Research" },
  {
    key: "litigation-search",
    path: "/app/litigation-search",
    label: "Litigant lookup",
    requiredCapability: "authorities:search",
  },
  { key: "statutes", path: "/app/statutes", label: "Statutes" },
  {
    key: "point-in-time",
    path: "/app/statutes/point-in-time",
    label: "Point-in-time & circulars",
  },
  { key: "courts", path: "/app/courts", label: "Courts" },
  {
    key: "litigation-analytics",
    path: "/app/courts/litigation-analytics",
    label: "Litigation analytics",
  },
] as const satisfies readonly HubViewItem[];

export type ResearchViewKey = (typeof RESEARCH_VIEWS)[number]["key"];

export function ResearchViews({ current }: { current: ResearchViewKey }) {
  return (
    <HubViews
      ariaLabel="Research sections"
      testId="research-hub-views"
      items={RESEARCH_VIEWS}
      current={current}
    />
  );
}

const DOCUMENTS_VIEWS = [
  { key: "documents", path: "/app/documents", label: "Overview" },
  { key: "drafting", path: "/app/drafting", label: "Drafting" },
  { key: "contracts", path: "/app/contracts", label: "Contracts" },
  { key: "vaults", path: "/app/vaults", label: "Vaults" },
  { key: "knowledge", path: "/app/knowledge", label: "Knowledge & clauses" },
  { key: "drive", path: "/app/drive", label: "Drive" },
  { key: "shared-spaces", path: "/app/shared-spaces", label: "Shared spaces" },
] as const satisfies readonly HubViewItem[];

export type DocumentsViewKey = (typeof DOCUMENTS_VIEWS)[number]["key"];

export function DocumentsViews({ current }: { current: DocumentsViewKey }) {
  return (
    <HubViews
      ariaLabel="Documents sections"
      testId="documents-hub-views"
      items={DOCUMENTS_VIEWS}
      current={current}
    />
  );
}

const CLIENTS_VIEWS = [
  { key: "clients", path: "/app/clients", label: "Clients", requiredCapability: "clients:view" },
  { key: "outside-counsel", path: "/app/outside-counsel", label: "Outside counsel" },
] as const satisfies readonly HubViewItem[];

export type ClientsViewKey = (typeof CLIENTS_VIEWS)[number]["key"];

export function ClientsViews({ current }: { current: ClientsViewKey }) {
  return (
    <HubViews
      ariaLabel="Clients sections"
      testId="clients-hub-views"
      items={CLIENTS_VIEWS}
      current={current}
    />
  );
}

const SETTINGS_VIEWS = [
  { key: "settings", path: "/app/settings", label: "Overview" },
  { key: "workflows", path: "/app/workflows", label: "Workflows" },
  { key: "notifications", path: "/app/notification-preferences", label: "Notifications" },
  { key: "security", path: "/app/account/security", label: "Account security" },
  { key: "admin", path: "/app/admin", label: "Admin", requiredCapability: "workspace:admin" },
  {
    key: "platform-admin",
    path: "/app/platform-admin",
    label: "Platform admin",
    requiredCapability: "platform:admin",
  },
] as const satisfies readonly HubViewItem[];

export type SettingsViewKey = (typeof SETTINGS_VIEWS)[number]["key"];

export function SettingsViews({ current }: { current: SettingsViewKey }) {
  return (
    <HubViews
      ariaLabel="Settings sections"
      testId="settings-hub-views"
      items={SETTINGS_VIEWS}
      current={current}
    />
  );
}
