"use client";

import {
  Bell,
  BookOpenText,
  CreditCard,
  Inbox,
  Languages,
  ListChecks,
  PlugZap,
  ShieldCheck,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";

import { SettingsViews } from "@/components/app/HubViews";
import { PageHeader } from "@/components/ui/PageHeader";
import { useCapability } from "@/lib/capabilities";

type SettingsLink = {
  path: string;
  label: string;
  about: string;
  icon: LucideIcon;
  show: boolean;
};

function SettingsGroup({
  title,
  testId,
  links,
}: {
  title: string;
  testId: string;
  links: readonly SettingsLink[];
}) {
  const shown = links.filter((link) => link.show);
  if (shown.length === 0) return null;
  return (
    <section aria-labelledby={`${testId}-title`} data-testid={testId}>
      <h2 id={`${testId}-title`} className="text-sm font-semibold text-[var(--color-ink)]">
        {title}
      </h2>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((link) => (
          <li
            key={link.path}
            className="relative min-w-0 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-4 transition-colors hover:border-[var(--color-ink-3)] focus-within:border-[var(--color-ink-3)]"
          >
            <Link
              href={link.path}
              className="inline-flex max-w-full items-center gap-2 text-sm font-semibold text-[var(--color-ink)] after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-[var(--color-brand-500)]"
            >
              <link.icon className="h-4 w-4 shrink-0 text-[var(--color-brand-700)]" aria-hidden />
              {link.label}
            </Link>
            <p className="mt-1 text-sm leading-5 text-[var(--color-mute)]">{link.about}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function SettingsHubPage() {
  const canAdmin = useCapability("workspace:admin");
  const canPlatformAdmin = useCapability("platform:admin");
  const canPlatformCatalog = useCapability("platform:catalog_manage");

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Settings"
        description="Your notifications, security, workflows and workspace administration."
      />
      <SettingsViews current="settings" />

      <SettingsGroup
        title="Your workspace"
        testId="settings-group-personal"
        links={[
          {
            path: "/app/workflows",
            label: "Workflows",
            about: "Run and manage repeatable firm checklists and approvals.",
            icon: ListChecks,
            show: true,
          },
          {
            path: "/app/notification-preferences",
            label: "Notifications",
            about: "Choose how hearing, deadline and notice alerts reach you.",
            icon: Bell,
            show: true,
          },
          {
            path: "/app/account/security",
            label: "Account security",
            about: "Manage your sign-in method, two-factor authentication and sessions.",
            icon: ShieldCheck,
            show: true,
          },
          {
            path: "/app/guide",
            label: "User guide",
            about: "Read step-by-step instructions for every CaseOps workflow.",
            icon: BookOpenText,
            show: true,
          },
        ]}
      />

      <SettingsGroup
        title="Firm administration"
        testId="settings-group-admin"
        links={[
          {
            path: "/app/admin",
            label: "Admin",
            about: "People, roles, teams, portal access, ethical walls and AI policy.",
            icon: Wrench,
            show: canAdmin,
          },
          {
            path: "/app/admin/billing",
            label: "Billing",
            about: "Plan, usage, invoices and credit packs.",
            icon: CreditCard,
            show: canAdmin,
          },
          {
            path: "/app/admin/matter-billing",
            label: "Matter billing",
            about: "Time entries, fee rates, GST invoices and matter collections.",
            icon: CreditCard,
            show: canAdmin,
          },
          {
            path: "/app/admin/integrations",
            label: "Integrations",
            about: "Connect Google Workspace, Microsoft 365 and court feeds.",
            icon: PlugZap,
            show: canAdmin,
          },
          {
            path: "/app/admin/provider-operations",
            label: "Provider health & costs",
            about: "Court sync health, refresh costs, readiness gates and failed job replays.",
            icon: Wrench,
            show: canAdmin,
          },
          {
            path: "/app/admin/microsoft365",
            label: "Microsoft 365",
            about: "Manage Outlook, calendar and OneDrive connections.",
            icon: PlugZap,
            show: canAdmin,
          },
          {
            path: "/app/admin/enterprise-connectors",
            label: "DMS & Word Add-in",
            about: "Configure document management connectors and the Word Add-in.",
            icon: PlugZap,
            show: canAdmin,
          },
          {
            path: "/app/admin/enterprise-security",
            label: "Enterprise IAM & DPDP",
            about: "Single sign-on, provisioning and data protection controls.",
            icon: ShieldCheck,
            show: canAdmin,
          },
          {
            path: "/app/admin/inbound-email",
            label: "Inbound email",
            about: "Route forwarded notices and filings into your workspace.",
            icon: Inbox,
            show: canAdmin,
          },
          {
            path: "/app/admin/judge-aliases",
            label: "Judge aliases",
            about: "Map cause-list judge name spellings to canonical records.",
            icon: Languages,
            show: canAdmin,
          },
        ]}
      />

      <SettingsGroup
        title="Platform"
        testId="settings-group-platform"
        links={[
          {
            path: "/app/platform-admin",
            label: "Platform admin",
            about: "Platform readiness, health and super-admin controls.",
            icon: ShieldCheck,
            show: canPlatformAdmin,
          },
          {
            path: "/app/platform-admin/forum-aliases",
            label: "Forum aliases",
            about: "Maintain canonical court and tribunal alias mappings.",
            icon: Languages,
            show: canPlatformCatalog,
          },
          {
            path: "/app/platform-admin/costs",
            label: "Platform costs",
            about: "Review provider usage and cost controls across tenants.",
            icon: CreditCard,
            show: canPlatformAdmin,
          },
        ]}
      />
    </div>
  );
}
