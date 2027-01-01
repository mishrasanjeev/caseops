import { File, Paths } from "expo-file-system";
import type { IconName } from "../components/BoundRegister";
import type { WorkspaceDestination } from "../application/screens/WorkspaceHubScreen";

export type MobileTourStatus = "completed" | "dismissed";

export type MobileTourEntry = {
  status: MobileTourStatus;
  updatedAt: string;
  lastStepId: string;
};

type MobileTourStoreFile = {
  version: 1;
  entries: Record<string, MobileTourEntry>;
};

export type MobileTourTarget =
  | { kind: "tab"; tab: "today" | "matters" | "calendar" | "work" | "workspace" }
  | { kind: "destination"; destination: WorkspaceDestination };

export type MobileTourStep = {
  id: string;
  shortLabel: string;
  title: string;
  summary: string;
  tips: readonly [string, string];
  icon: IconName;
  target: MobileTourTarget;
};

const STORE_FILENAME = "caseops-platform-tour-v1.json";
const MAX_STORED_ENTRIES = 64;
const utf8Decoder = new TextDecoder("utf-8");

const memoryEntries = new Map<string, MobileTourEntry>();

function principalTourKey(companyId: string, userId: string): string {
  return `${companyId}:${userId}`;
}

function storeFile(): File {
  return new File(Paths.document, STORE_FILENAME);
}

function isValidEntry(value: unknown): value is MobileTourEntry {
  const row = value as Partial<MobileTourEntry> | null | undefined;
  return Boolean(
    row &&
      (row.status === "completed" || row.status === "dismissed") &&
      typeof row.updatedAt === "string" &&
      typeof row.lastStepId === "string",
  );
}

async function readStoreEntries(): Promise<Record<string, MobileTourEntry>> {
  const out: Record<string, MobileTourEntry> = {};
  for (const [key, entry] of memoryEntries.entries()) {
    out[key] = entry;
  }
  try {
    const file = storeFile();
    if (!file.exists) {
      return out;
    }
    const raw = utf8Decoder.decode(await file.bytes());
    const parsed = JSON.parse(raw) as Partial<MobileTourStoreFile> | null;
    if (
      parsed &&
      parsed.version === 1 &&
      parsed.entries &&
      typeof parsed.entries === "object"
    ) {
      for (const [key, value] of Object.entries(parsed.entries)) {
        if (isValidEntry(value)) {
          out[key] = value;
          memoryEntries.set(key, value);
        }
      }
    }
  } catch {
    // Corrupted or unreadable local file falls back safely to in-memory state.
  }
  return out;
}

export async function readMobilePlatformTourState(
  companyId: string,
  userId: string,
): Promise<MobileTourEntry | null> {
  if (!companyId || !userId) return null;
  const key = principalTourKey(companyId, userId);
  const cached = memoryEntries.get(key);
  if (cached) return cached;
  const all = await readStoreEntries();
  return all[key] ?? null;
}

export async function writeMobilePlatformTourState(
  companyId: string,
  userId: string,
  status: MobileTourStatus,
  lastStepId: string,
): Promise<MobileTourEntry | null> {
  if (!companyId || !userId) return null;
  const key = principalTourKey(companyId, userId);
  const entry: MobileTourEntry = {
    status,
    updatedAt: new Date().toISOString(),
    lastStepId,
  };
  memoryEntries.set(key, entry);
  try {
    const all = await readStoreEntries();
    all[key] = entry;
    const keys = Object.keys(all);
    if (keys.length > MAX_STORED_ENTRIES) {
      keys
        .sort((a, b) => all[a].updatedAt.localeCompare(all[b].updatedAt))
        .slice(0, keys.length - MAX_STORED_ENTRIES)
        .forEach((oldest) => {
          delete all[oldest];
          memoryEntries.delete(oldest);
        });
    }
    const payload: MobileTourStoreFile = { version: 1, entries: all };
    storeFile().write(JSON.stringify(payload));
  } catch {
    // Keep in-memory completion even if sandbox write fails.
  }
  return entry;
}

export function resetMobilePlatformTourMemoryForTests(): void {
  memoryEntries.clear();
}

export function buildMobilePlatformTourSteps(
  capabilities: readonly string[] = [],
): MobileTourStep[] {
  const capSet = new Set(capabilities);
  const hasCaps = capabilities.length > 0;
  const canAsk = !hasCaps || capSet.has("ai:generate");
  const canResearch = !hasCaps || capSet.has("authorities:search");
  const canUseIp = !hasCaps || capSet.has("ip:read") || capSet.has("ip:view");

  return [
    {
      id: "today",
      shortLabel: "Today",
      title: "Start every morning on Today",
      summary:
        "Review upcoming hearings, deadlines, overdue tasks, and live court updates in one daily chambers brief.",
      tips: [
        "Tap any item under Today to jump straight into the linked matter or deadline.",
        "Pull down anytime to refresh your daily docket and court alerts.",
      ],
      icon: "today-outline",
      target: { kind: "tab", tab: "today" },
    },
    {
      id: "matters",
      shortLabel: "Matters",
      title: "Open any case in the Matter Cockpit",
      summary:
        "Keep parties, hearings, documents, compliance items, drafts, notices, and invoices connected inside each matter.",
      tips: [
        "Switch between Summary, Hearings, Work, Files, Drafts, and More inside a matter.",
        "Upload court orders or photos directly from your camera or device files.",
      ],
      icon: "briefcase-outline",
      target: { kind: "tab", tab: "matters" },
    },
    {
      id: "schedule",
      shortLabel: "Schedule",
      title: "Calendar & daily Cause-List PDF",
      summary:
        "Track hearing dates, filing deadlines, and bench-wise cause lists whether you are in chambers or outside court.",
      tips: [
        "Use the Calendar tab for dates and open Cause list for daily bench listings.",
        "Export or preview Cause-List PDFs directly on your phone or tablet.",
      ],
      icon: "calendar-outline",
      target: { kind: "destination", destination: "cause-list" },
    },
    {
      id: "research",
      shortLabel: canResearch ? "Research" : "Statutes",
      title: canResearch
        ? "Citation-grounded Research & Ask"
        : "Statutes & Matter Knowledge",
      summary: canResearch
        ? "Search Indian judgments and statutes with verifiable citations, and ask grounded questions across your files."
        : "Browse Indian bare acts and reference statutes right beside your active case files.",
      tips: [
        canResearch
          ? "Check source snippets beside every cited authority before relying on it."
          : "Open Statutes from More to inspect sections while preparing for hearings.",
        canAsk
          ? "Open Ask from Today or More to query permitted workspace matters and files."
          : "Open any matter to review linked authorities and notes on the go.",
      ],
      icon: "library-outline",
      target: {
        kind: "destination",
        destination: canResearch ? "research" : "statutes",
      },
    },
    {
      id: "contracts-ip",
      shortLabel: canUseIp ? "Contracts & IP" : "Contracts",
      title: canUseIp
        ? "Contracts AI & Complete IP Suite"
        : "Contracts & Agreement Review",
      summary: canUseIp
        ? "Track contract clauses and renewals alongside trade mark and patent dockets in the IP workspace."
        : "Review contract clauses, obligations, and renewal dates directly from the mobile app.",
      tips: [
        "Open Contracts from More to inspect obligations, redlines, and renewals.",
        canUseIp
          ? "Open IP Suite for trade mark & patent dockets, deadlines, and official registers."
          : "Link contracts to matters so deadlines stay visible on Calendar.",
      ],
      icon: "shield-checkmark-outline",
      target: { kind: "destination", destination: "contracts" },
    },
    {
      id: "more-help",
      shortLabel: "Help & Replay",
      title: "Global Search & replay anytime",
      summary:
        "Use More to search across every module in one tap — and launch this interactive tour whenever you want a quick refresher.",
      tips: [
        "Tap Tour inside More, Help → Product Guide, or Account to restart anytime.",
        "Enable optional Biometric screen lock in Account for extra chambers security.",
      ],
      icon: "compass-outline",
      target: { kind: "destination", destination: "product-guide" },
    },
  ];
}
