"use client";

export type PlatformTourStatus = "completed" | "dismissed";

export type PlatformTourRecord = {
  version: 1;
  status: PlatformTourStatus;
  updatedAt: string;
  lastStepId: string;
};

export type PlatformTourStep = {
  id: string;
  shortLabel: string;
  title: string;
  summary: string;
  tips: readonly [string, string];
  href: string;
  matchPrefixes: readonly string[];
  actionLabel: string;
};

const STORAGE_PREFIX = "caseops.platform_tour.v1";
const OPEN_EVENT = "caseops:platform-tour:open";

function hasStorage(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

export function platformTourStorageKey(companyId: string, userId: string): string {
  return `${STORAGE_PREFIX}:${companyId}:${userId}`;
}

export function readPlatformTourState(
  companyId: string | null | undefined,
  userId: string | null | undefined,
): PlatformTourRecord | null {
  if (!companyId || !userId || !hasStorage()) return null;
  try {
    const raw = window.localStorage.getItem(platformTourStorageKey(companyId, userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PlatformTourRecord> | null;
    if (
      parsed &&
      parsed.version === 1 &&
      (parsed.status === "completed" || parsed.status === "dismissed") &&
      typeof parsed.updatedAt === "string" &&
      typeof parsed.lastStepId === "string"
    ) {
      return parsed as PlatformTourRecord;
    }
    return null;
  } catch {
    return null;
  }
}

export function writePlatformTourState(
  companyId: string | null | undefined,
  userId: string | null | undefined,
  status: PlatformTourStatus,
  lastStepId: string,
): void {
  if (!companyId || !userId || !hasStorage()) return;
  const record: PlatformTourRecord = {
    version: 1,
    status,
    updatedAt: new Date().toISOString(),
    lastStepId,
  };
  try {
    window.localStorage.setItem(
      platformTourStorageKey(companyId, userId),
      JSON.stringify(record),
    );
  } catch {
    // Ignore storage quota or private-mode restrictions; UI state still closes cleanly.
  }
}

export function clearPlatformTourState(
  companyId: string | null | undefined,
  userId: string | null | undefined,
): void {
  if (!companyId || !userId || !hasStorage()) return;
  try {
    window.localStorage.removeItem(platformTourStorageKey(companyId, userId));
  } catch {
    // Ignore storage errors.
  }
}

export function openPlatformTour(startStepId?: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<{ startStepId?: string }>(OPEN_EVENT, {
      detail: { startStepId },
    }),
  );
}

export function subscribePlatformTourOpen(
  listener: (startStepId?: string) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<{ startStepId?: string }>).detail;
    listener(detail?.startStepId);
  };
  window.addEventListener(OPEN_EVENT, handler);
  return () => window.removeEventListener(OPEN_EVENT, handler);
}

export function buildPlatformTourSteps(capabilities: readonly string[] = []): PlatformTourStep[] {
  const capSet = new Set(capabilities);
  const canAsk = capSet.has("ai:generate");
  const canUseIp = capSet.has("ip:read") || capSet.has("ip:view");

  return [
    {
      id: "today",
      shortLabel: "Today",
      title: "Start your day on Today",
      summary:
        "See upcoming hearings, urgent tasks, overdue deadlines, and court updates in one place before court starts.",
      tips: [
        "Use the Needs you tiles to jump straight to hearings, tasks, and pending reviews.",
        "New workspace? Click Create a matter to open your first case file right away.",
      ],
      href: "/app",
      matchPrefixes: ["/app", "/app/today"],
      actionLabel: "Open Today",
    },
    {
      id: "matters",
      shortLabel: "Matters",
      title: "Run every case from the Matter Cockpit",
      summary:
        "Every matter brings together parties, eCourts tracking, hearings, documents, compliance items, drafting, notices, and billing.",
      tips: [
        "Link a CNR or case number to pull status, hearing dates, and court orders automatically.",
        "Use the matter tabs for Overview, Hearings, Documents, Research, Drafting, and More.",
      ],
      href: "/app/matters",
      matchPrefixes: ["/app/matters"],
      actionLabel: "Open Matters",
    },
    {
      id: "schedule",
      shortLabel: "Schedule",
      title: "Calendar, Hearings & Cause-List PDF",
      summary:
        "Keep court dates, statutory deadlines, and daily cause lists aligned across one schedule hub.",
      tips: [
        "Switch between Calendar, Hearings, and Cause list using the Schedule views bar.",
        "Export a clean Cause-List PDF or sync hearings with Google or Outlook Calendar.",
      ],
      href: "/app/calendar",
      matchPrefixes: ["/app/calendar", "/app/hearings", "/app/cause-list"],
      actionLabel: "Open Calendar",
    },
    {
      id: "notices",
      shortLabel: "Notices",
      title: "Notices, Clients & Outside Counsel",
      summary:
        "Log incoming and outgoing legal notices with reply dates, keep client files organised, and track external counsel.",
      tips: [
        "Attach notice PDFs and set response due dates so deadlines stay visible on Today.",
        "Open Clients or Outside counsel from the left navigation or global search.",
      ],
      href: "/app/notices",
      matchPrefixes: ["/app/notices", "/app/clients", "/app/outside-counsel"],
      actionLabel: "Open Notices",
    },
    {
      id: "research",
      shortLabel: "Research",
      title: "Citation-grounded Research & Drafting",
      summary:
        "Search Indian judgments and statutes with verifiable citations, then draft pleadings and hearing packs backed by your file.",
      tips: [
        "Every cited authority links back to source snippets so you can verify before filing.",
        canAsk
          ? "Click Ask in the top bar anytime to ask questions across permitted workspace records."
          : "Open Statutes and Drafting inside any matter to connect authorities to your work.",
      ],
      href: "/app/research",
      matchPrefixes: ["/app/research", "/app/assistant", "/app/statutes"],
      actionLabel: "Open Research",
    },
    {
      id: "contracts-ip",
      shortLabel: canUseIp ? "Contracts & IP" : "Contracts",
      title: canUseIp ? "Contracts AI & IP Workspace" : "Contracts & Agreement Review",
      summary: canUseIp
        ? "Review contract clauses, playbooks, and renewals alongside trade mark and patent dockets in the IP workspace."
        : "Upload contracts for structured clause review, redlines, and renewal tracking in one workspace.",
      tips: [
        "Upload agreements to review key obligations, risk clauses, and renewal reminders.",
        canUseIp
          ? "Open IP in the sidebar for trade mark & patent dockets, opposition, and official registers."
          : "Track contract status and linked matters from the Contracts list.",
      ],
      href: "/app/contracts",
      matchPrefixes: canUseIp ? ["/app/contracts", "/app/ip"] : ["/app/contracts"],
      actionLabel: "Open Contracts",
    },
    {
      id: "search-guide",
      shortLabel: "Search & Help",
      title: "Find anything fast & replay anytime",
      summary:
        "Press Ctrl+K (Cmd+K on Mac) from any page to jump straight to a matter, client, court, or action — and revisit this tour whenever you need a refresher.",
      tips: [
        "Click Tour in the top bar or open your avatar menu → Interactive tour to replay anytime.",
        "Open User guide for full module-by-module walkthroughs across Web and Mobile.",
      ],
      href: "/app/guide",
      matchPrefixes: ["/app/guide"],
      actionLabel: "Open User guide",
    },
  ];
}

export function isPathOnTourStep(pathname: string | null | undefined, step: PlatformTourStep): boolean {
  if (!pathname) return false;
  return step.matchPrefixes.some((prefix) => {
    if (prefix === "/app") return pathname === "/app";
    return pathname === prefix || pathname.startsWith(`${prefix}/`);
  });
}
