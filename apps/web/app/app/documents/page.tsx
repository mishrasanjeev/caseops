"use client";

import {
  BookOpenCheck,
  Database,
  FileSignature,
  HardDrive,
  LibraryBig,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";

import { DocumentsViews } from "@/components/app/HubViews";
import { PageHeader } from "@/components/ui/PageHeader";

type HubDestination = {
  path: string;
  label: string;
  about: string;
  icon: LucideIcon;
};

const DOCUMENT_AREAS: readonly HubDestination[] = [
  {
    path: "/app/drafting",
    label: "Drafting",
    about: "Create, review and export pleadings, notices and legal drafts.",
    icon: FileSignature,
  },
  {
    path: "/app/contracts",
    label: "Contracts",
    about: "Track agreements, renewal terms, obligations and approvals.",
    icon: BookOpenCheck,
  },
  {
    path: "/app/vaults",
    label: "Vaults",
    about: "Run diligence collections and structured review matrices.",
    icon: Database,
  },
  {
    path: "/app/knowledge",
    label: "Knowledge & clauses",
    about: "Browse approved firm clauses, precedents and Word playbooks.",
    icon: LibraryBig,
  },
  {
    path: "/app/drive",
    label: "Drive",
    about: "Review files synced from connected drives and link them to matters.",
    icon: HardDrive,
  },
  {
    path: "/app/shared-spaces",
    label: "Shared spaces",
    about: "Share reviewed files and comments with external clients and counsel.",
    icon: Users,
  },
];

export default function DocumentsHubPage() {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Documents"
        description="Drafts, contracts, vaults, clause library, connected drive and shared client spaces."
      />
      <DocumentsViews current="documents" />
      <ul
        aria-label="Document workspaces"
        data-testid="documents-hub-grid"
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
      >
        {DOCUMENT_AREAS.map((area) => (
          <li
            key={area.path}
            className="relative min-w-0 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-4 transition-colors hover:border-[var(--color-ink-3)] focus-within:border-[var(--color-ink-3)]"
          >
            <Link
              href={area.path}
              className="inline-flex max-w-full items-center gap-2 text-sm font-semibold text-[var(--color-ink)] after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-[var(--color-brand-500)]"
            >
              <area.icon className="h-4 w-4 shrink-0 text-[var(--color-brand-700)]" aria-hidden />
              {area.label}
            </Link>
            <p className="mt-1 text-sm leading-5 text-[var(--color-mute)]">{area.about}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
